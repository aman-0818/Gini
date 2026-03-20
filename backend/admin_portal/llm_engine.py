"""
Universal LLM Engine — routes requests to any provider based on DB configuration.
No hardcoded provider logic; everything is read from the LLMProvider model.

All calls use direct httpx — zero third-party LLM SDK dependencies.
"""
import json
import logging
import re
import time
from typing import Optional
from urllib.parse import urlparse

import httpx
from django.conf import settings

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
#  Retry configuration
#  These constants control how the engine retries failed LLM API calls.
#
#  MAX_RETRIES: Total number of retry attempts after the first failure.
#
#  RETRY_BACKOFF_BASE: Base multiplier in seconds for exponential backoff.
#    Delay formula: RETRY_BACKOFF_BASE * (2 ** attempt)
#    Attempt 0 → 1s wait, Attempt 1 → 2s wait, Attempt 2 → 4s wait
#
#  RETRYABLE_STATUS_CODES: HTTP status codes that are worth retrying.
#    429 = rate limited by provider (too many requests, wait and retry)
#    500/502/503/504 = transient server-side errors on the provider's end
#    We do NOT retry 400 (bad request) or 401/403 (auth errors) because
#    retrying those will never succeed — they need a config fix.
# ---------------------------------------------------------------------------
MAX_RETRIES = 3
RETRY_BACKOFF_BASE = 1.0
RETRYABLE_STATUS_CODES = {429, 500, 502, 503, 504}


def _with_retry(fn, *args, **kwargs):
    """
    Execute a callable with automatic retry on transient LLM API errors.

    Uses exponential backoff: waits RETRY_BACKOFF_BASE * (2 ** attempt) seconds
    between retries. This prevents hammering the provider when it is rate-limiting
    or temporarily unavailable.

    If the provider returns a Retry-After header (common on 429 responses),
    that value is respected instead of the calculated backoff, because the
    provider explicitly tells us how long to wait.

    Raises the last exception if all retry attempts are exhausted.
    """
    last_exc = None
    for attempt in range(MAX_RETRIES + 1):
        try:
            return fn(*args, **kwargs)
        except httpx.HTTPStatusError as exc:
            last_exc = exc
            status = exc.response.status_code

            # Do not retry client errors that will never succeed (auth, bad input)
            if status not in RETRYABLE_STATUS_CODES:
                raise

            if attempt == MAX_RETRIES:
                # All retries exhausted — raise the last error
                logger.error(
                    "LLM API call failed after %d retries. Status: %d",
                    MAX_RETRIES, status
                )
                raise

            # Respect Retry-After header if present (provider tells us when to retry)
            retry_after = exc.response.headers.get('Retry-After')
            if retry_after:
                wait = float(retry_after)
            else:
                # Exponential backoff: 1s, 2s, 4s, ...
                wait = RETRY_BACKOFF_BASE * (2 ** attempt)

            logger.warning(
                "LLM API returned %d (attempt %d/%d). Retrying in %.1fs...",
                status, attempt + 1, MAX_RETRIES, wait
            )
            time.sleep(wait)

        except httpx.TimeoutException as exc:
            # Network timeout — worth retrying as it may be a transient blip
            last_exc = exc
            if attempt == MAX_RETRIES:
                logger.error("LLM API timed out after %d retries.", MAX_RETRIES)
                raise
            wait = RETRY_BACKOFF_BASE * (2 ** attempt)
            logger.warning(
                "LLM API timeout (attempt %d/%d). Retrying in %.1fs...",
                attempt + 1, MAX_RETRIES, wait
            )
            time.sleep(wait)

    raise last_exc

# ---------------------------------------------------------------------------
#  Persistent HTTP client with connection pooling / keepalive
#  Eliminates TCP+TLS handshake overhead on repeat calls (~200-500ms saved)
# ---------------------------------------------------------------------------
_http_client = httpx.Client(
    timeout=httpx.Timeout(connect=10.0, read=120.0, write=30.0, pool=10.0),
    limits=httpx.Limits(max_connections=50, max_keepalive_connections=20, keepalive_expiry=120),
    http2=True,
)


def call_llm(provider, messages: list, **kwargs) -> dict:
    """
    Route a chat completion request to the correct LLM backend.

    Args:
        provider: LLMProvider model instance
        messages: List of {"role": ..., "content": ...} dicts
        **kwargs: Override max_tokens, temperature, etc.

    Returns:
        {
            "content": str,
            "usage": {"prompt_tokens": int, "completion_tokens": int, "total_tokens": int},
            "model": str,
            "latency_ms": int,
        }
    """
    api_key = provider.get_api_key()
    model = provider.model_name
    endpoint = provider.api_endpoint
    max_tokens = kwargs.pop('max_tokens', provider.max_tokens)
    temperature = kwargs.pop('temperature', provider.temperature)

    start = time.time()

    handler = _PROVIDER_HANDLERS.get(provider.provider_type, _call_openai_compatible)

    # Wrap the provider call with retry logic so transient failures (rate limits,
    # temporary 5xx errors) are automatically retried with exponential backoff
    # instead of immediately returning an error to the user.
    result = _with_retry(
        handler,
        provider=provider,
        messages=messages,
        api_key=api_key,
        model=model,
        endpoint=endpoint,
        max_tokens=max_tokens,
        temperature=temperature,
        **kwargs,
    )

    latency_ms = int((time.time() - start) * 1000)
    result['latency_ms'] = latency_ms
    result.setdefault('model', model)
    return result


# ---------------------------------------------------------------------------
#  Provider-specific handlers  (all use direct httpx — no litellm)
# ---------------------------------------------------------------------------

def _call_azure_openai(*, provider, messages, api_key, model, endpoint, max_tokens, temperature, **kw):
    """
    Azure OpenAI — direct HTTP to the Chat Completions deployment endpoint.
    URL pattern: https://<resource>.openai.azure.com/openai/deployments/<deployment>/chat/completions?api-version=...
    """
    api_version = provider.api_version or getattr(settings, 'AZURE_OPENAI_API_VERSION', '2024-06-01')
    deployment = provider.extra_config.get('deployment') or getattr(settings, 'AZURE_OPENAI_DEPLOYMENT', None) or model
    base_url = (endpoint or getattr(settings, 'AZURE_OPENAI_ENDPOINT', '')).rstrip('/')
    key = api_key or getattr(settings, 'AZURE_OPENAI_API_KEY', '')

    url = f"{base_url}/openai/deployments/{deployment}/chat/completions?api-version={api_version}"
    headers = {'api-key': key, 'Content-Type': 'application/json'}
    payload = {
        'messages': messages,
        'max_tokens': max_tokens,
        'temperature': temperature,
    }

    logger.info("Azure OpenAI -> %s (deployment=%s)", url[:80], deployment)
    resp = _http_client.post(url, headers=headers, json=payload)
    resp.raise_for_status()
    return _parse_openai_response(resp.json(), model)


def _call_openai(*, provider, messages, api_key, model, endpoint, max_tokens, temperature, **kw):
    """OpenAI — direct HTTP to the Chat Completions API."""
    key = api_key or getattr(settings, 'OPENAI_API_KEY', '')
    base_url = (endpoint or 'https://api.openai.com').rstrip('/')
    url = f"{base_url}/v1/chat/completions"

    headers = {'Authorization': f'Bearer {key}', 'Content-Type': 'application/json'}
    payload = {
        'model': model,
        'messages': messages,
        'max_tokens': max_tokens,
        'temperature': temperature,
    }

    logger.info("OpenAI -> %s (model=%s)", url[:80], model)
    resp = _http_client.post(url, headers=headers, json=payload)
    resp.raise_for_status()
    return _parse_openai_response(resp.json(), model)


def _call_google(*, provider, messages, api_key, model, endpoint, max_tokens, temperature, **kw):
    """
    Google Gemini — direct HTTP to the generateContent API.
    Converts OpenAI-style messages to Gemini contents format.
    """
    key = api_key or getattr(settings, 'GEMINI_API_KEY', '')
    clean_model = model.removeprefix('gemini/')  # strip litellm-style prefix if present
    base_url = (endpoint or 'https://generativelanguage.googleapis.com').rstrip('/')
    url = f"{base_url}/v1beta/models/{clean_model}:generateContent?key={key}"

    # Convert messages to Gemini format: extract system, map roles
    system_text = ''
    contents = []
    for msg in messages:
        role = msg.get('role', 'user')
        text = msg.get('content', '')
        if role == 'system':
            system_text += text + '\n'
        else:
            # Gemini uses 'model' instead of 'assistant'
            gemini_role = 'model' if role == 'assistant' else 'user'
            contents.append({'role': gemini_role, 'parts': [{'text': text}]})

    payload = {
        'contents': contents,
        'generationConfig': {
            'temperature': temperature,
            'maxOutputTokens': max_tokens,
        },
    }
    if system_text.strip():
        payload['systemInstruction'] = {'parts': [{'text': system_text.strip()}]}

    headers = {'Content-Type': 'application/json'}

    logger.info("Google Gemini -> %s (model=%s)", url[:80], clean_model)
    resp = _http_client.post(url, headers=headers, json=payload)
    resp.raise_for_status()
    data = resp.json()

    # Parse Gemini response
    content = ''
    if 'candidates' in data and data['candidates']:
        parts = data['candidates'][0].get('content', {}).get('parts', [])
        content = ''.join(p.get('text', '') for p in parts)

    usage = {'prompt_tokens': 0, 'completion_tokens': 0, 'total_tokens': 0}
    if 'usageMetadata' in data:
        u = data['usageMetadata']
        usage = {
            'prompt_tokens': u.get('promptTokenCount', 0),
            'completion_tokens': u.get('candidatesTokenCount', 0),
            'total_tokens': u.get('totalTokenCount', 0),
        }

    return {'content': content, 'usage': usage, 'model': model}


def _call_anthropic(*, provider, messages, api_key, model, endpoint, max_tokens, temperature, **kw):
    """
    Anthropic Claude — direct HTTP to the Messages API.
    Extracts system messages (Anthropic uses a top-level 'system' field).
    """
    key = api_key or getattr(settings, 'CLAUDE_API_KEY', '')
    clean_model = model.removeprefix('anthropic/')  # strip prefix if present
    base_url = (endpoint or 'https://api.anthropic.com').rstrip('/')
    # Strip /v1/messages if admin saved the full URL in the endpoint field
    if base_url.endswith('/v1/messages'):
        base_url = base_url[:-len('/v1/messages')]
    url = f"{base_url}/v1/messages"

    headers = {
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'Content-Type': 'application/json',
    }

    # Anthropic: system is a top-level param, not a message
    system_text = ''
    api_messages = []
    for msg in messages:
        role = msg.get('role', 'user')
        text = msg.get('content', '')
        if role == 'system':
            system_text += text + '\n'
        else:
            api_messages.append({'role': role, 'content': text})

    payload = {
        'model': clean_model,
        'messages': api_messages,
        'max_tokens': max_tokens or 4096,  # required by Anthropic
        'temperature': temperature,
    }
    if system_text.strip():
        payload['system'] = system_text.strip()

    logger.info("Anthropic -> %s (model=%s)", url[:80], clean_model)
    resp = _http_client.post(url, headers=headers, json=payload)
    resp.raise_for_status()
    data = resp.json()

    # Parse Anthropic response
    content = ''
    for block in data.get('content', []):
        if block.get('type') == 'text':
            content += block.get('text', '')

    u = data.get('usage', {})
    input_tokens = u.get('input_tokens', 0)
    output_tokens = u.get('output_tokens', 0)
    usage = {
        'prompt_tokens': input_tokens,
        'completion_tokens': output_tokens,
        'total_tokens': input_tokens + output_tokens,
    }

    return {'content': content, 'usage': usage, 'model': model}


def _call_ollama(*, provider, messages, api_key, model, endpoint, max_tokens, temperature, **kw):
    """
    Ollama (local) — direct HTTP to the native /api/chat endpoint.
    No auth required for local models.
    """
    base_url = (endpoint or getattr(settings, 'OLLAMA_BASE_URL', 'http://localhost:11434')).rstrip('/')
    url = f"{base_url}/api/chat"

    payload = {
        'model': model,
        'messages': messages,
        'stream': False,
        'options': {
            'temperature': temperature,
        },
    }
    if max_tokens:
        payload['options']['num_predict'] = max_tokens

    headers = {'Content-Type': 'application/json'}

    logger.info("Ollama -> %s (model=%s)", url[:80], model)
    resp = _http_client.post(url, headers=headers, json=payload)
    resp.raise_for_status()
    data = resp.json()

    content = data.get('message', {}).get('content', '')
    usage = {
        'prompt_tokens': data.get('prompt_eval_count', 0) or 0,
        'completion_tokens': data.get('eval_count', 0) or 0,
        'total_tokens': (data.get('prompt_eval_count', 0) or 0) + (data.get('eval_count', 0) or 0),
    }

    return {'content': content, 'usage': usage, 'model': model}


def _call_huggingface(*, provider, messages, api_key, model, endpoint, max_tokens, temperature, **kw):
    """
    HuggingFace Inference API — OpenAI-compatible chat completions endpoint.
    """
    key = api_key or getattr(settings, 'HUGGINGFACE_API_KEY', '')
    base_url = (endpoint or 'https://router.huggingface.co').rstrip('/')
    url = f"{base_url}/v1/chat/completions"

    headers = {'Authorization': f'Bearer {key}', 'Content-Type': 'application/json'}
    payload = {
        'model': model,
        'messages': messages,
        'max_tokens': max_tokens,
        'temperature': temperature,
        'stream': False,
    }

    logger.info("HuggingFace -> %s (model=%s)", url[:80], model)
    resp = _http_client.post(url, headers=headers, json=payload)
    resp.raise_for_status()
    return _parse_openai_response(resp.json(), model)


def _is_responses_api(uri: str) -> bool:
    """Detect if a Target URI uses the Azure OpenAI Responses API."""
    from urllib.parse import urlparse
    path = urlparse(uri).path.rstrip('/')
    return path.endswith('/responses')


def _build_azure_target_uri(endpoint: str, model: str, api_version: str) -> str:
    """
    Auto-build the full Azure endpoint URL when admin provides just a base URL.

    If the endpoint already ends with a known API action path
    (/chat/completions, /responses, /completions), it is treated as complete.
    Otherwise any partial path fragments (e.g. /openai/v1/) are stripped and
    the standard Chat Completions URL is built from the base hostname:
      {base}/openai/deployments/{model}/chat/completions?api-version={api_version}
    """
    parsed = urlparse(endpoint)
    path = parsed.path.rstrip('/')

    # Already a fully-formed Target URI (ends with a known API action)
    if path.endswith('/chat/completions') or path.endswith('/responses') or path.endswith('/completions'):
        # Ensure api-version query param is present
        if 'api-version' not in (parsed.query or ''):
            version = api_version or '2024-12-01-preview'
            sep = '&' if parsed.query else '?'
            return f"{endpoint.rstrip('?&')}{sep}api-version={version}"
        return endpoint

    # Base URL or partial path — strip to scheme://host and rebuild
    base = f"{parsed.scheme}://{parsed.netloc}"
    version = api_version or '2024-12-01-preview'
    return f"{base}/openai/deployments/{model}/chat/completions?api-version={version}"


def _call_azure_ai_foundry(*, provider, messages, api_key, model, endpoint, max_tokens, temperature, **kw):
    """
    Azure AI Foundry — direct HTTP, fully DB-driven.

    Admin pastes the **Target URI** from Azure AI Foundry portal into api_endpoint:
      Chat Completions: https://<res>.cognitiveservices.azure.com/openai/deployments/<model>/chat/completions?api-version=...
      Serverless:       https://<res>.services.ai.azure.com/models/chat/completions?api-version=...
      Responses API:    https://<res>.cognitiveservices.azure.com/openai/responses?api-version=...

    The handler auto-detects the endpoint type (Chat Completions vs Responses API)
    and formats the request/response accordingly.  Works with any Azure endpoint,
    including multi-region deployments with different API keys.
    """
    target_uri = endpoint  # stored in DB api_endpoint field
    if not target_uri:
        raise ValueError('Azure AI Foundry models require an Endpoint URL in the API endpoint field.')

    # Auto-build full URL if admin only provided a base endpoint
    api_version = getattr(provider, 'api_version', '') or ''
    target_uri = _build_azure_target_uri(target_uri, model, api_version)

    key = api_key or getattr(settings, 'AZURE_OPENAI_API_KEY', '')

    headers = {
        'api-key': key,
        'Content-Type': 'application/json',
    }

    use_responses_api = _is_responses_api(target_uri)

    if use_responses_api:
        # ---- Azure OpenAI Responses API ----
        payload = {
            'model': model,
            'input': messages,
            'temperature': temperature,
        }
        if max_tokens:
            payload['max_output_tokens'] = max_tokens

        logger.info("Azure AI Foundry (Responses API) -> %s (model=%s)", target_uri[:80], model)
    else:
        # ---- Standard Chat Completions API ----
        payload = {
            'messages': messages,
            'temperature': temperature,
            'model': model,
        }
        # Use max_completion_tokens (required by newer Azure models like GPT-5.2;
        # also accepted by older models like GPT-4o on api-version 2024-12-01+)
        if max_tokens:
            payload['max_completion_tokens'] = max_tokens

        logger.info("Azure AI Foundry (Chat Completions) -> %s (model=%s)", target_uri[:80], model)

    resp = _http_client.post(target_uri, headers=headers, json=payload)

    # Some models reject unsupported optional params or values
    # (e.g. GPT-5.2 only accepts temperature=1, some models reject max_completion_tokens).
    # On a 400, detect the offending parameter, strip it, and retry once.
    if resp.status_code == 400:
        try:
            err_data = resp.json()
            err_obj = err_data.get('error', {})
            err_msg = str(err_obj.get('message', ''))
            err_param = err_obj.get('param', '')  # Azure returns "param": "temperature"
        except Exception:
            err_msg = resp.text
            err_param = ''
        err_lower = err_msg.lower()
        if 'unsupported' in err_lower or 'unrecognized' in err_lower:
            # Try to identify the bad parameter:
            # 1. Azure error object "param" field
            bad_param = err_param if err_param and err_param in payload else None
            # 2. Regex extraction from message
            if not bad_param:
                match = re.search(r"'(\w+)'(?:\s+does not support|\s+is not supported)", err_msg)
                if not match:
                    match = re.search(r"[Uu]nsupported (?:parameter|value):\s*'(\w+)'", err_msg)
                if not match:
                    match = re.search(r"[Uu]nrecognized request argument.*?:\s*(\w+)", err_msg)
                bad_param = match.group(1) if match and match.group(1) in payload else None
            if bad_param:
                logger.info("Retrying without unsupported param '%s' for model %s", bad_param, model)
                del payload[bad_param]
                resp = _http_client.post(target_uri, headers=headers, json=payload)

    resp.raise_for_status()
    data = resp.json()

    # --- Parse response ---
    content = ''
    usage = {'prompt_tokens': 0, 'completion_tokens': 0, 'total_tokens': 0}

    if use_responses_api:
        # Responses API: output[].content[].text
        for output_item in data.get('output', []):
            if output_item.get('type') == 'message':
                for block in output_item.get('content', []):
                    if block.get('type') == 'output_text':
                        content += block.get('text', '')
        # Fallback: some responses put content directly
        if not content:
            for output_item in data.get('output', []):
                if isinstance(output_item, dict) and 'content' in output_item:
                    c = output_item['content']
                    if isinstance(c, str):
                        content += c
        if 'usage' in data:
            u = data['usage']
            usage = {
                'prompt_tokens': u.get('input_tokens', 0) or u.get('prompt_tokens', 0),
                'completion_tokens': u.get('output_tokens', 0) or u.get('completion_tokens', 0),
                'total_tokens': u.get('total_tokens', 0),
            }
    else:
        # Chat Completions API: choices[].message.content
        if 'choices' in data and data['choices']:
            msg = data['choices'][0].get('message', {})
            content = msg.get('content') or msg.get('reasoning_content') or ''
        if 'usage' in data:
            u = data['usage']
            usage = {
                'prompt_tokens': u.get('prompt_tokens', 0),
                'completion_tokens': u.get('completion_tokens', 0),
                'total_tokens': u.get('total_tokens', 0),
            }

    return {'content': content, 'usage': usage, 'model': model}


def _call_openai_compatible(*, provider, messages, api_key, model, endpoint, max_tokens, temperature, **kw):
    """
    Generic fallback for any OpenAI-compatible API.
    Also used for provider_type='custom'.
    Works with any server that implements the /v1/chat/completions contract.
    """
    # Check for API key in extra_config if not provided via api_key_env_var
    if not api_key and provider.extra_config.get('api_key'):
        api_key = provider.extra_config['api_key']

    base_url = (endpoint or '').rstrip('/')
    # If endpoint already includes the full path (e.g. /v1/chat/completions), use as-is
    if '/chat/completions' in base_url:
        url = base_url
    else:
        url = f"{base_url}/v1/chat/completions"

    headers = {'Content-Type': 'application/json'}
    if api_key:
        headers['Authorization'] = f'Bearer {api_key}'

    payload = {
        'model': model,
        'messages': messages,
        'max_tokens': max_tokens,
        'temperature': temperature,
    }

    logger.info("OpenAI-compatible -> %s (model=%s)", url[:80], model)
    resp = _http_client.post(url, headers=headers, json=payload)
    resp.raise_for_status()
    return _parse_openai_response(resp.json(), model)


# ---------------------------------------------------------------------------
#  Response parsers
# ---------------------------------------------------------------------------

def _parse_openai_response(data: dict, model: str) -> dict:
    """Parse a standard OpenAI-format chat completion response."""
    content = ''
    if 'choices' in data and data['choices']:
        msg = data['choices'][0].get('message', {})
        content = msg.get('content') or msg.get('reasoning_content') or ''

    usage = {'prompt_tokens': 0, 'completion_tokens': 0, 'total_tokens': 0}
    if 'usage' in data:
        u = data['usage']
        usage = {
            'prompt_tokens': u.get('prompt_tokens', 0),
            'completion_tokens': u.get('completion_tokens', 0),
            'total_tokens': u.get('total_tokens', 0),
        }

    return {'content': content, 'usage': usage, 'model': model}


def get_system_prompt(provider, chat_mode: str = 'general', document_context: Optional[str] = None) -> str:
    """
    Build the system prompt from DB configuration.
    Priority: AppConfig chat-mode prompt > LLMProvider.system_prompt > default.
    """
    from .models import AppConfig

    # 1. Check AppConfig for chat-mode specific prompt
    mode_prompt = AppConfig.get(f'system_prompt_{chat_mode}')
    if mode_prompt:
        base_prompt = mode_prompt
    elif provider.system_prompt:
        base_prompt = provider.system_prompt
    else:
        base_prompt = _DEFAULT_PROMPTS.get(chat_mode, _DEFAULT_PROMPTS['general'])

    # 2. Append document context if present (kept minimal to save tokens)
    if document_context:
        base_prompt += f"\n\nDocument context:\n{document_context}"

    return base_prompt


_DEFAULT_PROMPTS = {
    'general': 'You are a helpful AI assistant. Be concise.',
    'code': 'You are a coding assistant. Write clean code with markdown code blocks.',
    'summarize': 'Summarize concisely. Highlight key points.',
    'document': 'Answer from the provided document context only.',
    'presentation': '''CRITICAL: You are a PPTX slide generator. Your ENTIRE response must be a SINGLE JSON code block and NOTHING ELSE. No explanations, no markdown, no text before or after the JSON. If you output anything other than JSON, the system will break.

Respond with ONLY this format (no other text):
```json
{"theme": "...", "style_suggestions": [...], "slides": [...]}
```

JSON structure:
- "theme": pick one of: midnight, sunset, forest, ocean, royal, clean_light, coral, arctic
- "style_suggestions": array of 3 short enhancement tips like "Try: Use a warm sunset theme"
- "slides": array of slide objects, each with a "layout" field

Slide layouts:
- title: {"layout":"title", "title":"...", "subtitle":"...", "author":"..."}
- section: {"layout":"section", "title":"...", "subtitle":"...", "section_number":"01"}
- content: {"layout":"content", "title":"...", "points":["..."], "speaker_note":"..."}
- two_column: {"layout":"two_column", "title":"...", "left_column":{"title":"...","points":[...]}, "right_column":{"title":"...","points":[...]}, "speaker_note":"..."}
- key_metrics: {"layout":"key_metrics", "title":"...", "metrics":[{"value":"42%","label":"Growth","description":"YoY"}], "speaker_note":"..."}
- timeline: {"layout":"timeline", "title":"...", "steps":[{"title":"Step 1","description":"..."}], "speaker_note":"..."}
- quote: {"layout":"quote", "quote":"...", "author":"...", "speaker_note":"..."}
- icon_grid: {"layout":"icon_grid", "title":"...", "items":[{"icon":"emoji","title":"...","description":"..."}], "speaker_note":"..."}
- comparison: {"layout":"comparison", "title":"...", "left":{"title":"...","points":[...]}, "right":{"title":"...","points":[...]}, "speaker_note":"..."}
- image_placeholder: {"layout":"image_placeholder", "title":"...", "points":[...], "image_description":"...", "speaker_note":"..."}
- thank_you: {"layout":"thank_you", "title":"Thank You!", "subtitle":"...", "contact":"..."}

Rules: Use 5+ different layouts. 10-16 slides. Start with title, end with thank_you. Include key_metrics, timeline or icon_grid, and a quote. Concise bullets (max 6 per slide). Add speaker_notes. Use emojis in icon_grid. Pick theme matching topic mood.

REMEMBER: Output ONLY the JSON code block. No other text. No markdown descriptions. No slide-by-slide explanations. JUST THE JSON.''',
}


# ---------------------------------------------------------------------------
#  Handler registry — maps provider_type to callable
# ---------------------------------------------------------------------------

_PROVIDER_HANDLERS = {
    'azure_openai': _call_azure_openai,
    'azure_ai_foundry': _call_azure_ai_foundry,
    'openai': _call_openai,
    'google': _call_google,
    'anthropic': _call_anthropic,
    'ollama': _call_ollama,
    'huggingface': _call_huggingface,
    'custom': _call_openai_compatible,
}


# ---------------------------------------------------------------------------
#  Streaming support
# ---------------------------------------------------------------------------

def _stream_openai_sse(*, url, headers, payload):
    """
    Parse an OpenAI-format SSE stream.
    Yields text chunks (str), then a final usage dict.
    """
    payload = {**payload, 'stream': True, 'stream_options': {'include_usage': True}}
    usage = {'prompt_tokens': 0, 'completion_tokens': 0, 'total_tokens': 0}
    with _http_client.stream('POST', url, headers=headers, json=payload) as resp:
        resp.raise_for_status()
        for line in resp.iter_lines():
            if not line:
                continue
            if line.startswith('data: '):
                data_str = line[6:]
            elif line == 'data: [DONE]':
                break
            else:
                continue
            if data_str == '[DONE]':
                break
            try:
                data = json.loads(data_str)
                if data.get('usage'):
                    u = data['usage']
                    usage = {
                        'prompt_tokens': u.get('prompt_tokens', 0),
                        'completion_tokens': u.get('completion_tokens', 0),
                        'total_tokens': u.get('total_tokens', 0),
                    }
                choices = data.get('choices', [])
                if choices:
                    delta = choices[0].get('delta', {})
                    content = delta.get('content', '')
                    if content:
                        yield content
            except (json.JSONDecodeError, KeyError):
                pass
    yield {'usage': usage}


def _stream_azure_openai(*, provider, messages, api_key, model, endpoint, max_tokens, temperature, **kw):
    api_version = provider.api_version or getattr(settings, 'AZURE_OPENAI_API_VERSION', '2024-06-01')
    deployment = provider.extra_config.get('deployment') or getattr(settings, 'AZURE_OPENAI_DEPLOYMENT', None) or model
    base_url = (endpoint or getattr(settings, 'AZURE_OPENAI_ENDPOINT', '')).rstrip('/')
    key = api_key or getattr(settings, 'AZURE_OPENAI_API_KEY', '')
    url = f"{base_url}/openai/deployments/{deployment}/chat/completions?api-version={api_version}"
    headers = {'api-key': key, 'Content-Type': 'application/json'}
    payload = {'messages': messages, 'max_tokens': max_tokens, 'temperature': temperature}
    yield from _stream_openai_sse(url=url, headers=headers, payload=payload)


def _stream_azure_ai_foundry(*, provider, messages, api_key, model, endpoint, max_tokens, temperature, **kw):
    if not endpoint:
        raise ValueError('Azure AI Foundry models require an Endpoint URL.')
    api_version = getattr(provider, 'api_version', '') or ''
    target_uri = _build_azure_target_uri(endpoint, model, api_version)
    if _is_responses_api(target_uri):
        # Responses API doesn't support streaming yet — fall back to batch
        result = _call_azure_ai_foundry(
            provider=provider, messages=messages, api_key=api_key, model=model,
            endpoint=endpoint, max_tokens=max_tokens, temperature=temperature, **kw
        )
        yield result['content']
        yield {'usage': result['usage']}
        return
    key = api_key or getattr(settings, 'AZURE_OPENAI_API_KEY', '')
    headers = {'api-key': key, 'Content-Type': 'application/json'}
    payload = {'messages': messages, 'temperature': temperature, 'model': model}
    if max_tokens:
        payload['max_completion_tokens'] = max_tokens
    yield from _stream_openai_sse(url=target_uri, headers=headers, payload=payload)


def _stream_openai(*, provider, messages, api_key, model, endpoint, max_tokens, temperature, **kw):
    key = api_key or getattr(settings, 'OPENAI_API_KEY', '')
    base_url = (endpoint or 'https://api.openai.com').rstrip('/')
    url = f"{base_url}/v1/chat/completions"
    headers = {'Authorization': f'Bearer {key}', 'Content-Type': 'application/json'}
    payload = {'model': model, 'messages': messages, 'max_tokens': max_tokens, 'temperature': temperature}
    yield from _stream_openai_sse(url=url, headers=headers, payload=payload)


def _stream_huggingface(*, provider, messages, api_key, model, endpoint, max_tokens, temperature, **kw):
    key = api_key or getattr(settings, 'HUGGINGFACE_API_KEY', '')
    base_url = (endpoint or 'https://router.huggingface.co').rstrip('/')
    url = f"{base_url}/v1/chat/completions"
    headers = {'Authorization': f'Bearer {key}', 'Content-Type': 'application/json'}
    payload = {'model': model, 'messages': messages, 'max_tokens': max_tokens, 'temperature': temperature}
    yield from _stream_openai_sse(url=url, headers=headers, payload=payload)


def _stream_openai_compatible(*, provider, messages, api_key, model, endpoint, max_tokens, temperature, **kw):
    if not api_key and provider.extra_config.get('api_key'):
        api_key = provider.extra_config['api_key']
    base_url = (endpoint or '').rstrip('/')
    url = base_url if '/chat/completions' in base_url else f"{base_url}/v1/chat/completions"
    headers = {'Content-Type': 'application/json'}
    if api_key:
        headers['Authorization'] = f'Bearer {api_key}'
    payload = {'model': model, 'messages': messages, 'max_tokens': max_tokens, 'temperature': temperature}
    yield from _stream_openai_sse(url=url, headers=headers, payload=payload)


def _stream_anthropic(*, provider, messages, api_key, model, endpoint, max_tokens, temperature, **kw):
    key = api_key or getattr(settings, 'CLAUDE_API_KEY', '')
    clean_model = model.removeprefix('anthropic/')
    base_url = (endpoint or 'https://api.anthropic.com').rstrip('/')
    # Strip /v1/messages if admin saved the full URL in the endpoint field
    if base_url.endswith('/v1/messages'):
        base_url = base_url[:-len('/v1/messages')]
    url = f"{base_url}/v1/messages"
    headers = {'x-api-key': key, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json'}

    system_text = ''
    api_messages = []
    for msg in messages:
        role = msg.get('role', 'user')
        if role == 'system':
            system_text += msg.get('content', '') + '\n'
        else:
            api_messages.append({'role': role, 'content': msg.get('content', '')})

    payload = {
        'model': clean_model,
        'messages': api_messages,
        'max_tokens': max_tokens or 4096,
        'temperature': temperature,
        'stream': True,
    }
    if system_text.strip():
        payload['system'] = system_text.strip()

    usage = {'prompt_tokens': 0, 'completion_tokens': 0, 'total_tokens': 0}
    with _http_client.stream('POST', url, headers=headers, json=payload) as resp:
        resp.raise_for_status()
        for line in resp.iter_lines():
            if not line or not line.startswith('data: '):
                continue
            data_str = line[6:]
            try:
                data = json.loads(data_str)
                evt = data.get('type', '')
                if evt == 'content_block_delta':
                    delta = data.get('delta', {})
                    if delta.get('type') == 'text_delta':
                        text = delta.get('text', '')
                        if text:
                            yield text
                elif evt == 'message_start':
                    u = data.get('message', {}).get('usage', {})
                    usage['prompt_tokens'] = u.get('input_tokens', 0)
                elif evt == 'message_delta':
                    u = data.get('usage', {})
                    out = u.get('output_tokens', 0)
                    usage['completion_tokens'] = out
                    usage['total_tokens'] = usage['prompt_tokens'] + out
            except (json.JSONDecodeError, KeyError):
                pass
    yield {'usage': usage}


def _stream_google(*, provider, messages, api_key, model, endpoint, max_tokens, temperature, **kw):
    key = api_key or getattr(settings, 'GEMINI_API_KEY', '')
    clean_model = model.removeprefix('gemini/')
    base_url = (endpoint or 'https://generativelanguage.googleapis.com').rstrip('/')
    url = f"{base_url}/v1beta/models/{clean_model}:streamGenerateContent?key={key}&alt=sse"

    system_text = ''
    contents = []
    for msg in messages:
        role = msg.get('role', 'user')
        text = msg.get('content', '')
        if role == 'system':
            system_text += text + '\n'
        else:
            gemini_role = 'model' if role == 'assistant' else 'user'
            contents.append({'role': gemini_role, 'parts': [{'text': text}]})

    payload = {
        'contents': contents,
        'generationConfig': {'temperature': temperature, 'maxOutputTokens': max_tokens},
    }
    if system_text.strip():
        payload['systemInstruction'] = {'parts': [{'text': system_text.strip()}]}

    usage = {'prompt_tokens': 0, 'completion_tokens': 0, 'total_tokens': 0}
    with _http_client.stream('POST', url, headers={'Content-Type': 'application/json'}, json=payload) as resp:
        resp.raise_for_status()
        for line in resp.iter_lines():
            if not line or not line.startswith('data: '):
                continue
            data_str = line[6:]
            try:
                data = json.loads(data_str)
                candidates = data.get('candidates', [])
                if candidates:
                    parts = candidates[0].get('content', {}).get('parts', [])
                    for part in parts:
                        text = part.get('text', '')
                        if text:
                            yield text
                if 'usageMetadata' in data:
                    u = data['usageMetadata']
                    usage = {
                        'prompt_tokens': u.get('promptTokenCount', 0),
                        'completion_tokens': u.get('candidatesTokenCount', 0),
                        'total_tokens': u.get('totalTokenCount', 0),
                    }
            except (json.JSONDecodeError, KeyError):
                pass
    yield {'usage': usage}


def _stream_ollama(*, provider, messages, api_key, model, endpoint, max_tokens, temperature, **kw):
    base_url = (endpoint or getattr(settings, 'OLLAMA_BASE_URL', 'http://localhost:11434')).rstrip('/')
    url = f"{base_url}/api/chat"
    payload = {
        'model': model,
        'messages': messages,
        'stream': True,
        'options': {'temperature': temperature},
    }
    if max_tokens:
        payload['options']['num_predict'] = max_tokens

    usage = {'prompt_tokens': 0, 'completion_tokens': 0, 'total_tokens': 0}
    with _http_client.stream('POST', url, headers={'Content-Type': 'application/json'}, json=payload) as resp:
        resp.raise_for_status()
        for line in resp.iter_lines():
            if not line:
                continue
            try:
                data = json.loads(line)
                content = data.get('message', {}).get('content', '')
                if content:
                    yield content
                if data.get('done'):
                    usage = {
                        'prompt_tokens': data.get('prompt_eval_count', 0) or 0,
                        'completion_tokens': data.get('eval_count', 0) or 0,
                        'total_tokens': (data.get('prompt_eval_count', 0) or 0) + (data.get('eval_count', 0) or 0),
                    }
                    break
            except (json.JSONDecodeError, KeyError):
                pass
    yield {'usage': usage}


_STREAM_HANDLERS = {
    'azure_openai': _stream_azure_openai,
    'azure_ai_foundry': _stream_azure_ai_foundry,
    'openai': _stream_openai,
    'google': _stream_google,
    'anthropic': _stream_anthropic,
    'ollama': _stream_ollama,
    'huggingface': _stream_huggingface,
    'custom': _stream_openai_compatible,
}


def stream_llm(provider, messages: list, **kwargs):
    """
    Stream a chat completion from any provider.

    Yields:
        str: Text chunks as they arrive from the LLM
        dict: Final item with {"content", "usage", "model", "latency_ms"}
    """
    api_key = provider.get_api_key()
    model = provider.model_name
    endpoint = provider.api_endpoint
    max_tokens = kwargs.pop('max_tokens', provider.max_tokens)
    temperature = kwargs.pop('temperature', provider.temperature)

    stream_handler = _STREAM_HANDLERS.get(provider.provider_type)
    if stream_handler is None:
        # No streaming handler — fall back to batch and yield full content at once
        result = call_llm(provider, messages, max_tokens=max_tokens, temperature=temperature, **kwargs)
        yield result['content']
        yield result
        return

    start = time.time()
    content_parts = []
    final_usage = {'prompt_tokens': 0, 'completion_tokens': 0, 'total_tokens': 0}

    for item in stream_handler(
        provider=provider,
        messages=messages,
        api_key=api_key,
        model=model,
        endpoint=endpoint,
        max_tokens=max_tokens,
        temperature=temperature,
        **kwargs,
    ):
        if isinstance(item, str):
            content_parts.append(item)
            yield item
        elif isinstance(item, dict):
            final_usage = item.get('usage', final_usage)

    latency_ms = int((time.time() - start) * 1000)
    full_content = ''.join(content_parts)

    # Some providers (e.g., certain Ollama models, custom endpoints) do not
    # return token usage in the streaming response. In that case, final_usage
    # will have all zeros. We fall back to a word-count estimate so that cost
    # calculations and usage logs are still meaningful rather than showing $0.
    # Estimation formula: words * 1.3 approximates the GPT-4 tokenizer average.
    # This is an approximation — not billing-grade — but far better than zero.
    if final_usage.get('total_tokens', 0) == 0 and full_content:
        estimated_completion = int(len(full_content.split()) * 1.3)
        # Estimate prompt tokens from the messages passed to the provider
        prompt_text = ' '.join(m.get('content', '') for m in messages)
        estimated_prompt = int(len(prompt_text.split()) * 1.3)
        final_usage = {
            'prompt_tokens': estimated_prompt,
            'completion_tokens': estimated_completion,
            'total_tokens': estimated_prompt + estimated_completion,
            'estimated': True,  # Flag so logs can mark this as an estimate
        }
        logger.debug(
            "Provider returned no token usage — using word-count estimate: "
            "prompt=%d, completion=%d",
            estimated_prompt, estimated_completion
        )

    yield {
        'content': full_content,
        'usage': final_usage,
        'model': model,
        'latency_ms': latency_ms,
    }
