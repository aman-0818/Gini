"""
Gamma API Service
=================
Wraps the Gamma Public API v1.0 for AI-powered presentation generation.
Gamma provides high-quality visual presentations with AI-generated
images, artwork, icons, and professional layouts.

API reference: https://developers.gamma.app
Base URL: https://public-api.gamma.app/v1.0
Auth: X-API-KEY header (NOT Bearer token)

Flow:
  1. POST /v1.0/generations  → returns { generationId }
  2. Poll GET /v1.0/generations/{generationId} every 5s
     until status == "completed" or "failed"
  3. Result includes gammaUrl, exportUrl, credits
"""
import logging
import time
import time as _time
from typing import Optional

import httpx
from django.conf import settings

logger = logging.getLogger(__name__)

_KEY_CACHE: dict = {'value': None, 'ts': 0.0}
_KEY_TTL = 300  # seconds — refresh cache every 5 minutes

# Gamma Public API v1.0 base URL
GAMMA_API_BASE = "https://public-api.gamma.app/v1.0"

# Retry config for transient errors
MAX_RETRIES = 3
RETRY_BACKOFF_BASE = 1.0
RETRYABLE_STATUS_CODES = {429, 500, 502, 503, 504}

# Polling config
POLL_INTERVAL = 5          # seconds between polls
POLL_MAX_ATTEMPTS = 240    # 240 * 5s = 20 minutes max wait

_http_client = httpx.Client(
    timeout=httpx.Timeout(connect=10.0, read=60.0, write=30.0, pool=10.0),
    limits=httpx.Limits(max_connections=10, max_keepalive_connections=5, keepalive_expiry=120),
    http2=True,
)


def _get_api_key() -> str:
    """Retrieve Gamma API key with 5-minute cache to avoid repeated DB hits."""
    now = _time.monotonic()
    if _KEY_CACHE['value'] is not None and (now - _KEY_CACHE['ts']) < _KEY_TTL:
        return _KEY_CACHE['value']

    key = ''
    # 1) Check DB-stored key (AppConfig)
    try:
        from admin_portal.models import AppConfig as AC
        cfg = AC.objects.filter(key='GAMMA_API_KEY').first()
        if cfg and cfg.value.strip():
            if cfg.is_sensitive and len(cfg.value) > 50:
                try:
                    from admin_portal.encryption import decrypt_api_key
                    decrypted = decrypt_api_key(cfg.value)
                    if decrypted:
                        key = decrypted
                except Exception:
                    pass
            if not key:
                key = cfg.value.strip()
    except Exception:
        pass

    # 2) Fall back to settings / .env
    if not key:
        key = getattr(settings, 'GAMMA_API_KEY', '') or ''

    _KEY_CACHE.update({'value': key, 'ts': now})
    return key


def invalidate_api_key_cache() -> None:
    """Call this when the Gamma API key is updated via admin to force a cache refresh."""
    _KEY_CACHE.update({'value': None, 'ts': 0.0})


def _get_headers() -> dict:
    """Build standard Gamma API headers with X-API-KEY auth."""
    api_key = _get_api_key()
    if not api_key:
        raise ValueError("Gamma API key not configured. Add GAMMA_API_KEY via Admin Panel or .env")
    return {
        "X-API-KEY": api_key,
        "Content-Type": "application/json",
    }


def is_gamma_available() -> bool:
    """Check if Gamma API key is configured."""
    return bool(_get_api_key().strip())


def _with_retry(fn, *args, **kwargs):
    """Execute with retry on transient errors."""
    last_exc = None
    for attempt in range(MAX_RETRIES + 1):
        try:
            return fn(*args, **kwargs)
        except httpx.HTTPStatusError as exc:
            last_exc = exc
            status = exc.response.status_code
            if status not in RETRYABLE_STATUS_CODES:
                raise
            if attempt == MAX_RETRIES:
                raise
            retry_after = exc.response.headers.get('Retry-After')
            wait = float(retry_after) if retry_after else RETRY_BACKOFF_BASE * (2 ** attempt)
            logger.warning("Gamma API %d (attempt %d/%d). Retrying in %.1fs...",
                           status, attempt + 1, MAX_RETRIES, wait)
            time.sleep(wait)
        except httpx.TimeoutException as exc:
            last_exc = exc
            if attempt == MAX_RETRIES:
                raise
            wait = RETRY_BACKOFF_BASE * (2 ** attempt)
            logger.warning("Gamma timeout (attempt %d/%d). Retrying in %.1fs...",
                           attempt + 1, MAX_RETRIES, wait)
            time.sleep(wait)
    raise last_exc


def _poll_generation(generation_id: str, headers: dict) -> dict:
    """
    Poll GET /v1.0/generations/{generationId} until completed or failed.

    Returns the completed response dict with gammaUrl, exportUrl, credits, etc.
    Raises ValueError on failure or timeout.
    """
    logger.info("Gamma: Polling generation %s ...", generation_id)

    for attempt in range(POLL_MAX_ATTEMPTS):
        time.sleep(POLL_INTERVAL)

        try:
            resp = _http_client.get(
                f"{GAMMA_API_BASE}/generations/{generation_id}",
                headers={"X-API-KEY": headers["X-API-KEY"]},
            )
            resp.raise_for_status()
            result = resp.json()
        except httpx.HTTPStatusError as e:
            if e.response.status_code == 404:
                raise ValueError(f"Gamma generation not found: {generation_id}")
            logger.warning("Gamma poll error %d (attempt %d), will retry...",
                           e.response.status_code, attempt + 1)
            continue
        except Exception as e:
            logger.warning("Gamma poll network error (attempt %d): %s", attempt + 1, e)
            continue

        status = result.get("status", "")

        if status == "completed":
            logger.info("Gamma generation %s completed! gammaUrl=%s",
                        generation_id, result.get("gammaUrl", "")[:80])
            return result

        elif status == "failed":
            error = result.get("error", {})
            error_msg = error.get("message", str(error)) if isinstance(error, dict) else str(error)
            logger.error("Gamma generation %s failed: %s", generation_id, error_msg)
            raise ValueError(f"Gamma generation failed: {error_msg}")

        # status == "pending" — keep polling
        if (attempt + 1) % 12 == 0:  # log every ~60 seconds
            logger.info("Gamma generation %s still pending (attempt %d/%d)...",
                        generation_id, attempt + 1, POLL_MAX_ATTEMPTS)

        # Adaptive polling: slow down if rate-limited
        remaining_burst = resp.headers.get("x-ratelimit-remaining-burst")
        if remaining_burst and int(remaining_burst) < 100:
            time.sleep(10)  # extra wait when rate-limited

    raise ValueError(f"Gamma generation timed out after {POLL_MAX_ATTEMPTS * POLL_INTERVAL}s (id: {generation_id})")


def generate_presentation(
    topic: str,
    *,
    slide_count: int = 10,
    style: str = "professional",
    document_context: Optional[str] = None,
    export_format: str = "pptx",
) -> dict:
    """
    Generate a full presentation via Gamma Public API v1.0.

    Uses the async generation pattern:
      1. POST /v1.0/generations — start generation
      2. Poll GET /v1.0/generations/{id} — wait for completion
      3. Return gammaUrl + exportUrl

    Args:
        topic: The presentation topic/prompt
        slide_count: Number of cards/slides to generate (1-60)
        style: Tone/style hint (e.g. "professional", "creative", "casual")
        document_context: Optional document text to include in the prompt
        export_format: Export format — "pptx", "pdf", or "png"

    Returns:
        {
            "generation_id": str,
            "gamma_url": str,        # Live Gamma presentation URL
            "export_url": str,       # Download URL for exported file (PPTX/PDF/PNG)
            "gamma_id": str,         # Gamma file ID
            "credits_deducted": int,
            "credits_remaining": int,
            "slide_count": int,
        }
    """
    headers = _get_headers()

    # Build the inputText — combine topic with any document context
    input_text = topic
    if document_context:
        max_context = 50000  # Gamma supports up to 400k chars, but keep reasonable
        if len(document_context) > max_context:
            document_context = document_context[:max_context] + "\n\n[Document truncated...]"
        input_text = f"{topic}\n\n--- REFERENCE DOCUMENT ---\n{document_context}"

    # Build the generation payload per Gamma API spec
    payload = {
        "inputText": input_text,
        "textMode": "generate",
        "format": "presentation",
        "numCards": min(max(slide_count, 1), 60),  # Gamma limits: 1-60
        "exportAs": export_format if export_format in ("pptx", "pdf", "png") else "pptx",
        "textOptions": {
            "tone": style,
            "amount": "medium",
        },
        "imageOptions": {
            "source": "aiGenerated",
        },
        "cardOptions": {
            "dimensions": "16x9",
        },
    }

    logger.info("Gamma API: Starting generation - topic='%s', numCards=%d, exportAs=%s",
                topic[:80], payload["numCards"], payload["exportAs"])

    # Step 1: Start generation
    def _do_start():
        resp = _http_client.post(
            f"{GAMMA_API_BASE}/generations",
            headers=headers,
            json=payload,
        )
        resp.raise_for_status()
        return resp.json()

    try:
        start_result = _with_retry(_do_start)
        generation_id = start_result.get("generationId")

        if not generation_id:
            raise ValueError(f"Gamma API did not return a generationId: {start_result}")

        warnings = start_result.get("warnings")
        if warnings:
            logger.warning("Gamma API warnings: %s", warnings)

        logger.info("Gamma: Generation started, id=%s", generation_id)

    except httpx.HTTPStatusError as e:
        status_code = e.response.status_code
        error_body = e.response.text[:300]
        logger.error("Gamma API start error %d: %s", status_code, error_body)

        if status_code == 401:
            raise ValueError("Gamma API authentication failed. Check your API key (X-API-KEY header).")
        elif status_code == 402:
            raise ValueError("Gamma: Insufficient credits. Purchase more at gamma.app/settings/billing.")
        elif status_code == 403:
            raise ValueError("Gamma: Access denied. Your plan may not support API access.")
        else:
            raise ValueError(f"Gamma API error: {status_code} - {error_body}")
    except Exception as e:
        logger.error("Gamma API start call failed: %s", e)
        raise

    # Step 2: Poll for completion
    try:
        result = _poll_generation(generation_id, headers)
    except Exception as e:
        logger.error("Gamma polling failed for %s: %s", generation_id, e)
        raise

    # Step 3: Extract results
    credits = result.get("credits", {})

    return {
        "generation_id": generation_id,
        "gamma_url": result.get("gammaUrl", ""),
        "export_url": result.get("exportUrl", ""),
        "gamma_id": result.get("gammaId", ""),
        "credits_deducted": credits.get("deducted", 0),
        "credits_remaining": credits.get("remaining", 0),
        "slide_count": slide_count,
    }


def enhance_slides_with_visuals(
    slides: list,
    topic: str,
    style: str = "professional",
) -> list:
    """
    Enhance existing slide data with image descriptions for PPTX generation.

    Note: Gamma's Public API does not have a standalone image generation endpoint.
    For Standard/Pro tiers, this function adds image context hints to slides
    that have image_placeholder layout. The PPTX generator can use these hints
    for placeholder text or future image sourcing.

    Args:
        slides: List of slide dicts from LLM output
        topic: Presentation topic for context
        style: Visual style preference

    Returns:
        Enhanced slides list (passthrough — no Gamma API calls)
    """
    # Gamma Public API only supports full generation, not standalone image gen.
    # Pass through slides as-is. The PPTX generator handles image placeholders.
    logger.info("Gamma: Visual enhancement passthrough for %d slides (no standalone image API)", len(slides))
    return slides


def get_gamma_status() -> dict:
    """
    Check Gamma API availability by listing themes (lightweight endpoint).

    Returns:
        {"available": bool, "message": str}
    """
    api_key = _get_api_key()
    if not api_key:
        return {"available": False, "message": "Gamma API key not configured"}

    try:
        resp = _http_client.get(
            f"{GAMMA_API_BASE}/themes",
            headers={"X-API-KEY": api_key},
            params={"limit": 1},
        )
        if resp.status_code == 200:
            return {"available": True, "message": "Gamma API is available"}
        elif resp.status_code == 401:
            return {"available": False, "message": "Gamma API key is invalid"}
        return {"available": False, "message": f"Gamma API returned {resp.status_code}"}
    except Exception as e:
        return {"available": False, "message": f"Gamma API unreachable: {str(e)[:100]}"}
