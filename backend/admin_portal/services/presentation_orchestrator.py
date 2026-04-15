"""
Presentation Orchestrator — Multi-Model AI Pipeline
====================================================
Orchestrates GPT + Claude + Gamma for top-notch presentation creation.

Pipeline Modes:
  - STANDARD:  Single LLM → PPTX generation (fast, lower cost)
  - PRO:       GPT (creative) + Claude (structure) parallel → Merge → PPTX
  - GINI PRO:  Claude outline → Gamma full generation (best visuals)

The Pro pipeline:
  Stage 1 — Content Generation (parallel):
      - GPT gets a creative-writing-optimized prompt (rich narratives, hooks, storytelling)
      - Claude gets a structure-optimized prompt (precise JSON, logical flow, data layouts)
      Both return slide JSON independently.

  Stage 2 — Merge & Refine:
      A "judge" LLM merges the best content from both outputs:
      Claude's structure + GPT's prose → one polished slide JSON.

  Stage 3 — PPTX Generation:
      The existing generate_pptx() builds the final themed .pptx file.

The Gini Pro pipeline:
  Stage 1 — LLM Outline:
      Claude generates a rich structured markdown outline (slide-by-slide).

  Stage 2 — Gamma Generation:
      Gamma uses the outline as inputText for a professional AI-designed presentation.
"""
import json
import logging
import re as _re
from concurrent.futures import ThreadPoolExecutor
from typing import Optional

from ..llm_engine import call_llm, get_system_prompt
from ..llm_queue import llm_request_queue
from .pptx_generator import generate_pptx, parse_llm_slides, extract_presentation_metadata
from .gamma_service import generate_presentation as gamma_generate

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
#  Specialized System Prompts for Multi-Model Pipeline
# ---------------------------------------------------------------------------

_GPT_CREATIVE_PROMPT = """You are a world-class presentation content writer. Create COMPELLING, PERSUASIVE slide content that tells a STORY.

CRITICAL: Your ENTIRE response must be a SINGLE JSON code block and NOTHING ELSE.

```json
{"theme": "...", "style_suggestions": [...], "slides": [...]}
```

YOUR STRENGTHS — focus on:
- Rich, engaging narratives that captivate the audience
- Powerful opening hooks and memorable closing statements
- Business storytelling with emotional resonance
- Vivid metaphors and analogies to explain complex ideas
- Action-oriented language that inspires and motivates
- Concise but impactful bullet points (not generic filler)

Slide layouts: title, section, content, two_column, key_metrics, timeline, quote, icon_grid, comparison, image_placeholder, thank_you

Each layout schema:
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

Rules: 5+ different layouts. Start with title, end with thank_you. Include key_metrics/timeline/icon_grid and a quote. Max 6 bullets per slide. Add detailed speaker_notes. Use emojis in icon_grid.
Output ONLY the JSON code block. No other text."""

_CLAUDE_STRUCTURE_PROMPT = """You are a precision slide architect. Create PERFECTLY STRUCTURED presentation JSON with FLAWLESS data organization.

CRITICAL: Your ENTIRE response must be a SINGLE JSON code block and NOTHING ELSE.

```json
{"theme": "...", "style_suggestions": [...], "slides": [...]}
```

YOUR STRENGTHS — focus on:
- Perfect JSON schema adherence with zero errors
- Logical information flow (introduction → context → details → insights → conclusion)
- Strategic use of varied layouts for visual diversity
- Data-driven slides with precise metrics and comparisons
- Well-balanced two-column and comparison layouts
- Comprehensive speaker notes that serve as a script

Slide layouts: title, section, content, two_column, key_metrics, timeline, quote, icon_grid, comparison, image_placeholder, thank_you

Each layout schema:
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

Rules: 5+ different layouts. Start with title, end with thank_you. Include key_metrics/timeline/icon_grid and a quote. Max 6 bullets per slide. Add detailed speaker_notes. Use emojis in icon_grid.
Output ONLY the JSON code block. No other text."""

_MERGE_JUDGE_PROMPT = """You are a presentation quality judge. You will receive TWO versions of a slide deck (Version A and Version B) for the same topic.

Your job: Create ONE SUPERIOR presentation by merging the BEST elements from both versions.

Take from Version A: Better written content, more compelling language, stronger narratives, more engaging bullet points.
Take from Version B: Better structure, more logical flow, better data organization, more varied layouts.

CRITICAL: Your ENTIRE response must be a SINGLE JSON code block and NOTHING ELSE.

```json
{"theme": "...", "style_suggestions": [...], "slides": [...]}
```

Slide layouts available: title, section, content, two_column, key_metrics, timeline, quote, icon_grid, comparison, image_placeholder, thank_you

Rules:
- Start with the best title slide
- Use the most logical flow/ordering
- Pick the most compelling content per slide
- Ensure 5+ different layout types
- Include key_metrics, timeline or icon_grid, and at least one quote
- Max 6 bullet points per slide
- Include speaker_notes on all content slides
- Use emojis in icon_grid items
- End with thank_you

Output ONLY the JSON code block. No other text."""


# ---------------------------------------------------------------------------
#  Orchestrator
# ---------------------------------------------------------------------------

def _find_provider_by_type(provider_type: str):
    """Find an active LLM provider by type."""
    from ..models import LLMProvider
    providers = LLMProvider.objects.filter(
        provider_type=provider_type,
        is_active=True,
    ).order_by('sort_order')
    for p in providers:
        if p.get_api_key():
            return p
    return None


def _call_llm_for_slides(provider, user_prompt: str, system_prompt: str,
                          slide_count: int, theme: str) -> dict:
    """Call a single LLM to generate slide JSON."""
    full_system = system_prompt
    if slide_count:
        full_system += f"\n\nIMPORTANT: Generate exactly {slide_count} slides total."
    if theme:
        full_system += f'\n\nUse theme: "{theme}" in the JSON response.'

    messages = [
        {"role": "system", "content": full_system},
        {"role": "user", "content": user_prompt},
    ]

    result = call_llm(provider, messages)
    return result


def create_presentation_standard(
    user_prompt: str,
    *,
    provider,
    slide_count: int = 10,
    theme: str = "",
    document_context: Optional[str] = None,
) -> dict:
    """
    Standard pipeline: Single LLM → PPTX.

    Returns:
        {
            "pptx_path": str,
            "theme": str,
            "style_suggestions": list,
            "slide_count": int,
            "models_used": list,
            "content": str,   # raw LLM response
            "stages_completed": list,
        }
    """
    stages = []

    # Stage 1: Generate content with single LLM
    system_prompt = get_system_prompt(provider, 'presentation', document_context)
    if slide_count:
        system_prompt += f"\n\nIMPORTANT: Generate exactly {slide_count} slides total."
    if theme:
        system_prompt += f'\n\nUse theme: "{theme}" in the JSON response.'

    messages = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt},
    ]

    result = llm_request_queue.submit(call_llm, provider, messages)
    ai_content = result.get("content", "")
    stages.append({"stage": "content_generation", "model": provider.display_name, "status": "completed"})

    # Parse slides
    pptx_theme, style_suggestions = extract_presentation_metadata(ai_content)
    effective_theme = theme or pptx_theme
    slides = parse_llm_slides(ai_content)

    if not slides:
        raise ValueError("Failed to parse slides from LLM response")

    # Stage 2: Generate PPTX
    pptx_path = generate_pptx(slides, title=user_prompt[:50], theme=effective_theme)
    stages.append({"stage": "pptx_generation", "status": "completed"})

    return {
        "pptx_path": pptx_path,
        "theme": effective_theme or pptx_theme,
        "style_suggestions": style_suggestions or [],
        "slide_count": len(slides),
        "models_used": [provider.display_name],
        "content": ai_content,
        "stages_completed": stages,
        "usage": result.get("usage", {}),
        "latency_ms": result.get("latency_ms", 0),
    }


def create_presentation_pro(
    user_prompt: str,
    *,
    primary_provider=None,
    slide_count: int = 10,
    theme: str = "",
    document_context: Optional[str] = None,
    progress_callback=None,
) -> dict:
    """
    Pro pipeline: GPT + Claude parallel → Merge → PPTX.

    Falls back gracefully:
    - If only one of GPT/Claude is available, uses single model + enhanced prompt
    - If neither is available, uses primary_provider with standard pipeline

    Args:
        user_prompt: The presentation topic/prompt
        primary_provider: Fallback LLM provider if GPT/Claude unavailable
        slide_count: Number of slides
        theme: Preferred theme
        document_context: Optional document text for context
        progress_callback: Optional callable(stage_name, status, detail) for live progress

    Returns: Same structure as create_presentation_standard plus multi-model details
    """
    stages = []
    models_used = []

    def _report(stage, status, detail=""):
        stages.append({"stage": stage, "status": status, "detail": detail})
        if progress_callback:
            try:
                progress_callback(stage, status, detail)
            except Exception:
                pass

    # Resolve GPT and Claude providers
    gpt_provider = _find_provider_by_type('openai') or _find_provider_by_type('azure_openai') or _find_provider_by_type('azure_ai_foundry')
    claude_provider = _find_provider_by_type('anthropic')

    # Build context-aware user prompt
    effective_user_prompt = user_prompt
    if document_context:
        effective_user_prompt += f"\n\n--- REFERENCE DOCUMENT ---\n{document_context[:6000]}"

    # ===== Stage 1: Parallel Content Generation =====
    _report("content_generation", "in_progress", "Generating content with AI models...")

    gpt_content = None
    claude_content = None
    gpt_result = None
    claude_result = None

    if gpt_provider and claude_provider:
        # Both available: run in parallel
        with ThreadPoolExecutor(max_workers=2) as executor:
            gpt_future = executor.submit(
                _call_llm_for_slides, gpt_provider, effective_user_prompt,
                _GPT_CREATIVE_PROMPT, slide_count, theme,
            )
            claude_future = executor.submit(
                _call_llm_for_slides, claude_provider, effective_user_prompt,
                _CLAUDE_STRUCTURE_PROMPT, slide_count, theme,
            )

            try:
                gpt_result = gpt_future.result(timeout=120)
                gpt_content = gpt_result.get("content", "")
                models_used.append(gpt_provider.display_name)
                _report("gpt_generation", "completed", f"Generated by {gpt_provider.display_name}")
            except Exception as e:
                logger.warning("GPT generation failed: %s", e)
                _report("gpt_generation", "failed", str(e))

            try:
                claude_result = claude_future.result(timeout=120)
                claude_content = claude_result.get("content", "")
                models_used.append(claude_provider.display_name)
                _report("claude_generation", "completed", f"Generated by {claude_provider.display_name}")
            except Exception as e:
                logger.warning("Claude generation failed: %s", e)
                _report("claude_generation", "failed", str(e))

    elif gpt_provider:
        # Only GPT available
        try:
            gpt_result = _call_llm_for_slides(
                gpt_provider, effective_user_prompt,
                _GPT_CREATIVE_PROMPT, slide_count, theme,
            )
            gpt_content = gpt_result.get("content", "")
            models_used.append(gpt_provider.display_name)
            _report("gpt_generation", "completed", f"Generated by {gpt_provider.display_name}")
        except Exception as e:
            logger.warning("GPT generation failed: %s", e)
            _report("gpt_generation", "failed", str(e))

    elif claude_provider:
        # Only Claude available
        try:
            claude_result = _call_llm_for_slides(
                claude_provider, effective_user_prompt,
                _CLAUDE_STRUCTURE_PROMPT, slide_count, theme,
            )
            claude_content = claude_result.get("content", "")
            models_used.append(claude_provider.display_name)
            _report("claude_generation", "completed", f"Generated by {claude_provider.display_name}")
        except Exception as e:
            logger.warning("Claude generation failed: %s", e)
            _report("claude_generation", "failed", str(e))

    # ===== Stage 2: Merge (if we have both outputs) =====
    final_content = None

    if gpt_content and claude_content:
        _report("merge", "in_progress", "Merging best content from both models...")
        # Use the judge to merge both outputs
        merge_provider = claude_provider or gpt_provider  # Prefer Claude for structured output
        merge_user_msg = (
            f"TOPIC: {user_prompt}\n\n"
            f"=== VERSION A (Creative/Narrative) ===\n{gpt_content}\n\n"
            f"=== VERSION B (Structured/Data-driven) ===\n{claude_content}\n\n"
            f"Merge the best elements into one superior presentation with exactly {slide_count} slides."
        )
        if theme:
            merge_user_msg += f'\nUse theme: "{theme}".'

        merge_messages = [
            {"role": "system", "content": _MERGE_JUDGE_PROMPT},
            {"role": "user", "content": merge_user_msg},
        ]

        try:
            merge_result = llm_request_queue.submit(call_llm, merge_provider, merge_messages)
            final_content = merge_result.get("content", "")
            models_used.append(f"{merge_provider.display_name} (Judge)")
            _report("merge", "completed", f"Merged by {merge_provider.display_name}")
        except Exception as e:
            logger.warning("Merge failed, using best single output: %s", e)
            _report("merge", "failed", str(e))
            # Fallback: use whichever has more parseable slides
            gpt_slides = parse_llm_slides(gpt_content) if gpt_content else []
            claude_slides = parse_llm_slides(claude_content) if claude_content else []
            final_content = gpt_content if len(gpt_slides) >= len(claude_slides) else claude_content
    elif gpt_content:
        final_content = gpt_content
        _report("merge", "skipped", "Only GPT output available")
    elif claude_content:
        final_content = claude_content
        _report("merge", "skipped", "Only Claude output available")
    else:
        # Fallback: Use primary provider with standard prompt
        if not primary_provider:
            raise ValueError("No LLM providers available for presentation generation")
        _report("merge", "skipped", "Falling back to primary provider")
        return create_presentation_standard(
            user_prompt,
            provider=primary_provider,
            slide_count=slide_count,
            theme=theme,
            document_context=document_context,
        )

    # Parse the final content
    pptx_theme, style_suggestions = extract_presentation_metadata(final_content)
    effective_theme = theme or pptx_theme
    slides = parse_llm_slides(final_content)

    if not slides:
        # Last resort: try parsing from individual outputs
        if gpt_content:
            slides = parse_llm_slides(gpt_content)
        if not slides and claude_content:
            slides = parse_llm_slides(claude_content)
        if not slides:
            raise ValueError("Failed to parse slides from any model output")

    # ===== Stage 3: Generate PPTX =====
    _report("pptx_generation", "in_progress", "Building your presentation...")
    pptx_path = generate_pptx(slides, title=user_prompt[:50], theme=effective_theme)
    _report("pptx_generation", "completed", f"Generated {len(slides)} slides")

    # Aggregate usage
    total_usage = {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}
    total_latency = 0
    for r in [gpt_result, claude_result]:
        if r:
            u = r.get("usage", {})
            total_usage["prompt_tokens"] += u.get("prompt_tokens", 0)
            total_usage["completion_tokens"] += u.get("completion_tokens", 0)
            total_usage["total_tokens"] += u.get("total_tokens", 0)
            total_latency += r.get("latency_ms", 0)

    return {
        "pptx_path": pptx_path,
        "theme": effective_theme or pptx_theme,
        "style_suggestions": style_suggestions or [],
        "slide_count": len(slides),
        "models_used": models_used,
        "content": final_content,
        "stages_completed": stages,
        "quality_tier": "pro",
        "usage": total_usage,
        "latency_ms": total_latency,
    }


def create_presentation_gamma(
    user_prompt: str,
    *,
    slide_count: int = 10,
    style: str = "professional",
    document_context: Optional[str] = None,
    export_format: str = "pptx",
) -> dict:
    """
    Pure Gamma pipeline: Generate entire presentation via Gamma Public API v1.0.

    Uses async generation with polling:
      1. POST /v1.0/generations → generationId
      2. Poll GET /v1.0/generations/{id} until completed
      3. Return gammaUrl + exportUrl

    Returns:
        {
            "gamma_url": str,        # Live Gamma presentation URL
            "export_url": str,       # Download URL (PPTX/PDF/PNG)
            "download_url": str,     # Alias for export_url (backward compat)
            "gamma_id": str,         # Gamma file ID
            "generation_id": str,    # Generation job ID
            "title": str,
            "slide_count": int,
            "models_used": ["Gamma"],
            "stages_completed": list,
            "credits_deducted": int,
            "credits_remaining": int,
        }
    """
    if not is_gamma_available():
        raise ValueError("Gamma API key not configured. Add GAMMA_API_KEY via Admin Panel or .env")

    result = gamma_generate(
        topic=user_prompt,
        slide_count=slide_count,
        style=style,
        document_context=document_context,
        export_format=export_format,
    )

    gamma_url = result.get("gamma_url", "")
    export_url = result.get("export_url", "")

    return {
        "gamma_url": gamma_url,
        "export_url": export_url,
        "download_url": export_url,  # backward compat alias
        "gamma_id": result.get("gamma_id", ""),
        "generation_id": result.get("generation_id", ""),
        "title": user_prompt[:60].rsplit(' ', 1)[0] if len(user_prompt) > 60 else user_prompt,
        "slide_count": result.get("slide_count", slide_count),
        "models_used": ["Gamma"],
        "stages_completed": [
            {"stage": "gamma_generation", "status": "completed",
             "detail": f"gammaUrl={gamma_url[:80]}"},
        ],
        "credits_deducted": result.get("credits_deducted", 0),
        "credits_remaining": result.get("credits_remaining", 0),
    }


# ---------------------------------------------------------------------------
#  Outline Generator — LLM-refined outline as Gamma seed
# ---------------------------------------------------------------------------

_OUTLINE_SYSTEM_PROMPT = """You are a presentation outline architect. Your job is to transform a user's topic and any reference material into a richly detailed, structured markdown outline that will be used as a creative seed for Gamma AI to build a stunning visual presentation.

RESPOND WITH VALID JSON ONLY. No preamble, no commentary, no markdown fences around the JSON.

{
  "outline": "Full markdown outline text here...",
  "suggestions": ["Specific suggestion 1", "Specific suggestion 2", "Specific suggestion 3", "Specific suggestion 4"]
}

Outline format rules:
- Produce exactly the requested number of slides
- Use this heading format: ## Slide N: [Compelling Title]
- Add 3-5 focused bullet points per slide (prefix with -)
- Add **Key Takeaway:** at the end of content-heavy slides
- Vary slide types across: opening hook, executive summary, context/problem, main content, data/metrics, comparison, process/timeline, quote/testimonial, closing/CTA
- First slide: powerful title + subtitle that grabs attention
- Last slide: strong conclusion with clear call to action
- Write CONCRETE content — real statistics, named concepts, vivid language (NOT generic placeholders)
- Weave in document/reference context naturally where relevant

Suggestion rules:
- Provide exactly 4 suggestions
- Each must be SPECIFIC to the topic (not generic "add more data")
- Written as short action phrases (e.g. "Add competitive landscape comparison", "Include ROI calculation slide")
- Should represent genuinely valuable additions the user might have missed
"""


def generate_outline_for_gamma(
    user_prompt: str,
    *,
    slide_count: int = 10,
    theme: str = "",
    document_context: Optional[str] = None,
) -> dict:
    """
    Generate a structured markdown outline using Claude (preferred) or GPT.
    The outline is returned to the frontend for user review/editing before
    being sent to Gamma as a rich creative seed (inputText).

    Returns:
        {
            "outline": str,           # Markdown slide-by-slide outline
            "suggestions": list[str], # 4 actionable improvement suggestions
            "model_used": str,        # Which LLM generated this
        }
    """
    # Provider priority: Claude → GPT/Azure → any active
    provider = (
        _find_provider_by_type('anthropic')
        or _find_provider_by_type('openai')
        or _find_provider_by_type('azure_openai')
        or _find_provider_by_type('azure_ai_foundry')
    )
    if not provider:
        raise ValueError("No LLM provider available for outline generation")

    system_prompt = _OUTLINE_SYSTEM_PROMPT
    if theme:
        system_prompt += f"\n\nAdditional instruction: Align language and tone with a '{theme}' visual theme."

    effective_prompt = user_prompt
    if document_context:
        effective_prompt += f"\n\n--- REFERENCE MATERIAL ---\n{document_context[:8000]}"

    messages = [
        {"role": "system", "content": system_prompt},
        {
            "role": "user",
            "content": (
                f"Create a {slide_count}-slide presentation outline for:\n\n{effective_prompt}"
            ),
        },
    ]

    result = llm_request_queue.submit(call_llm, provider, messages)
    content = result.get("content", "").strip()

    outline = ""
    suggestions: list = []

    # Parse JSON response (provider may wrap in markdown fences)
    try:
        import re as _re
        # Strip markdown code fences if present
        clean = _re.sub(r'^```(?:json)?\s*', '', content, flags=_re.MULTILINE)
        clean = _re.sub(r'```\s*$', '', clean, flags=_re.MULTILINE).strip()
        # Find the outermost JSON object
        json_match = _re.search(r'\{[\s\S]*\}', clean)
        if json_match:
            data = json.loads(json_match.group())
            outline = data.get("outline", "")
            suggestions = data.get("suggestions", [])
    except (json.JSONDecodeError, AttributeError, Exception) as e:
        logger.warning("Outline JSON parse failed (%s), using raw content", e)

    # Fallback: use the entire response as the outline
    if not outline:
        outline = content

    # Fallback suggestions if none returned
    if not suggestions:
        suggestions = [
            "Add a competitive landscape comparison",
            "Include a data-driven metrics or KPI slide",
            "Add a customer testimonial or case study",
            "Include a process or timeline visualization",
        ]

    return {
        "outline": outline,
        "suggestions": suggestions[:4],
        "model_used": provider.display_name,
    }
