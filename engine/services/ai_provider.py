"""Unified Hybrid Consent-Gated AI Provider (Strict Offline Default + Ollama + Cloud Opt-In)."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import Any, Literal
from urllib.parse import urlparse

import httpx

AiMode = Literal["offline", "hybrid"]
CloudProvider = Literal["gemini", "openai", "anthropic", "openrouter"]
PreferProvider = Literal["auto", "cloud", "ollama", "offline_builtin"]
ActiveTier = Literal["cloud", "ollama", "offline_builtin"]


@dataclass
class AiConfig:
    """Privacy-gated AI configuration passed per request or default offline."""

    ai_mode: AiMode = "offline"
    cloud_consent_granted: bool = False
    cloud_provider: CloudProvider = "gemini"
    cloud_api_key: str = ""
    cloud_model: str = "gemini-2.5-flash"
    ollama_base_url: str = "http://127.0.0.1:11434"
    ollama_model: str = "gemma4:e4b"
    prefer_provider: PreferProvider = "auto"

    @classmethod
    def from_dict(cls, data: dict[str, Any] | None) -> "AiConfig":
        if not data:
            return cls()
        return cls(
            ai_mode="hybrid" if data.get("ai_mode") == "hybrid" else "offline",
            cloud_consent_granted=bool(data.get("cloud_consent_granted", False)),
            cloud_provider=data.get("cloud_provider", "gemini")
            if data.get("cloud_provider") in ("gemini", "openai", "anthropic", "openrouter")
            else "gemini",
            cloud_api_key=str(data.get("cloud_api_key") or ""),
            cloud_model=str(data.get("cloud_model") or "gemini-2.5-flash"),
            ollama_base_url=str(data.get("ollama_base_url") or "http://127.0.0.1:11434"),
            ollama_model=str(data.get("ollama_model") or "gemma4:e4b"),
            prefer_provider=data.get("prefer_provider", "auto")
            if data.get("prefer_provider") in ("auto", "cloud", "ollama", "offline_builtin")
            else "auto",
        )


def is_cloud_consented(cfg: AiConfig) -> bool:
    """Return True ONLY when Hybrid mode, explicit consent, and an API key are all present."""
    return (
        cfg.ai_mode == "hybrid"
        and bool(cfg.cloud_consent_granted)
        and len(cfg.cloud_api_key.strip()) > 0
    )


def _is_loopback_url(url: str) -> bool:
    try:
        host = (urlparse(url).hostname or "").strip().lower()
        return host in ("127.0.0.1", "localhost", "::1")
    except Exception:
        return False


def check_ollama_available(
    base_url: str = "http://127.0.0.1:11434",
    timeout: float = 1.2,
) -> tuple[bool, list[str]]:
    """Probe local loopback Ollama endpoint safely without external network traffic."""
    base = (base_url or "http://127.0.0.1:11434").strip().rstrip("/")
    if not _is_loopback_url(base):
        return (False, [])
    try:
        with httpx.Client(timeout=timeout) as client:
            resp = client.get(f"{base}/api/tags")
        if resp.status_code != 200:
            return (False, [])
        payload = resp.json()
        models = [
            str(m.get("name"))
            for m in (payload.get("models") or [])
            if isinstance(m, dict) and m.get("name")
        ]
        return (True, models)
    except Exception:
        return (False, [])


def resolve_active_provider(cfg: AiConfig) -> tuple[ActiveTier, str]:
    """Determine execution tier strictly honoring offline defaults and cloud consent."""
    pref = cfg.prefer_provider

    if pref == "offline_builtin":
        return ("offline_builtin", "offline-builtin")

    if pref == "cloud":
        if not is_cloud_consented(cfg):
            raise ValueError(
                "Cloud AI requires Hybrid mode, explicit cloud consent, and an API key in Settings."
            )
        return ("cloud", f"{cfg.cloud_provider}:{cfg.cloud_model}")

    if pref == "ollama":
        ok, models = check_ollama_available(cfg.ollama_base_url)
        if not ok:
            raise ValueError(
                f"Local Ollama is not reachable on {cfg.ollama_base_url}."
            )
        chosen = cfg.ollama_model.strip() or (models[0] if models else "gemma4:e4b")
        return ("ollama", f"ollama:{chosen}")

    # Auto mode: consented cloud -> reachable local Ollama -> built-in 100% offline engine
    if is_cloud_consented(cfg):
        return ("cloud", f"{cfg.cloud_provider}:{cfg.cloud_model}")

    ok, models = check_ollama_available(cfg.ollama_base_url, timeout=0.6)
    if ok and models:
        chosen = cfg.ollama_model.strip() or models[0]
        return ("ollama", f"ollama:{chosen}")

    return ("offline_builtin", "offline-builtin")


def probe_ai_provider(cfg: AiConfig) -> dict[str, Any]:
    """Return non-throwing diagnostic status for UI badges and capability checks."""
    consented = is_cloud_consented(cfg)
    ollama_ok, ollama_models = check_ollama_available(cfg.ollama_base_url, timeout=0.8)

    if cfg.prefer_provider == "offline_builtin":
        tier: ActiveTier = "offline_builtin"
        label = "offline-builtin"
    elif cfg.prefer_provider == "cloud":
        if consented:
            tier = "cloud"
            label = f"{cfg.cloud_provider}:{cfg.cloud_model}"
        else:
            tier = "offline_builtin"
            label = "cloud-locked-needs-consent"
    elif cfg.prefer_provider == "ollama":
        if ollama_ok:
            tier = "ollama"
            label = f"ollama:{cfg.ollama_model}"
        else:
            tier = "offline_builtin"
            label = "ollama-unreachable"
    else:
        if consented:
            tier = "cloud"
            label = f"{cfg.cloud_provider}:{cfg.cloud_model}"
        elif ollama_ok and ollama_models:
            tier = "ollama"
            label = f"ollama:{cfg.ollama_model}"
        else:
            tier = "offline_builtin"
            label = "offline-builtin"

    return {
        "active_tier": tier,
        "engine_label": label,
        "cloud_consented": consented,
        "ollama_reachable": ollama_ok,
        "ollama_models": ollama_models,
    }


def extract_json_payload(raw_text: str) -> Any:
    """Parse JSON from an LLM response, stripping optional markdown code fences."""
    txt = (raw_text or "").strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", txt, flags=re.IGNORECASE)
    if fence:
        txt = fence.group(1).strip()

    try:
        return json.loads(txt)
    except Exception:
        pass

    # Scan for outermost JSON object or array
    obj_start = txt.find("{")
    arr_start = txt.find("[")
    candidates: list[tuple[int, str, str]] = []
    if obj_start != -1:
        candidates.append((obj_start, "{", "}"))
    if arr_start != -1:
        candidates.append((arr_start, "[", "]"))
    candidates.sort(key=lambda x: x[0])

    for start_idx, opener, closer in candidates:
        end_idx = txt.rfind(closer)
        if end_idx > start_idx:
            snippet = txt[start_idx : end_idx + 1]
            try:
                return json.loads(snippet)
            except Exception:
                continue
    raise ValueError("Model output did not contain valid JSON.")


def generate_text(
    cfg: AiConfig,
    *,
    system_prompt: str,
    user_prompt: str,
    json_mode: bool = False,
    temperature: float = 0.2,
    max_tokens: int = 2048,
) -> tuple[str, str]:
    """Invoke consented Cloud API or local Ollama chat endpoint and return (text, engine_label)."""
    tier, label = resolve_active_provider(cfg)
    if tier == "offline_builtin":
        raise ValueError("generate_text called with offline_builtin tier; caller should use local algorithm.")

    if tier == "ollama":
        base = cfg.ollama_base_url.strip().rstrip("/")
        model = cfg.ollama_model.strip() or "gemma4:e4b"
        body: dict[str, Any] = {
            "model": model,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "stream": False,
            "options": {"temperature": float(temperature)},
        }
        if json_mode:
            body["format"] = "json"
        with httpx.Client(timeout=120.0) as client:
            resp = client.post(f"{base}/api/chat", json=body)
            if resp.status_code >= 400:
                raise ValueError(f"Ollama error ({resp.status_code}): {resp.text[:250]}")
            data = resp.json()
            msg = data.get("message") or {}
            return (str(msg.get("content") or ""), f"ollama:{model}")

    # Cloud tier — already verified by resolve_active_provider
    key = cfg.cloud_api_key.strip()
    prov = cfg.cloud_provider
    model = cfg.cloud_model.strip() or "gemini-2.5-flash"

    with httpx.Client(timeout=90.0) as client:
        if prov == "gemini":
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={key}"
            gen_cfg: dict[str, Any] = {
                "temperature": float(temperature),
                "maxOutputTokens": int(max_tokens),
            }
            if json_mode:
                gen_cfg["responseMimeType"] = "application/json"
            body = {
                "system_instruction": {"parts": [{"text": system_prompt}]},
                "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
                "generationConfig": gen_cfg,
            }
            resp = client.post(url, json=body)
            if resp.status_code >= 400:
                raise ValueError(f"Gemini API error ({resp.status_code}): {resp.text[:250]}")
            data = resp.json()
            text_out = data["candidates"][0]["content"]["parts"][0]["text"]
            return (str(text_out), f"gemini:{model}")

        if prov == "anthropic":
            resp = client.post(
                "https://api.anthropic.com/v1/messages",
                headers={
                    "x-api-key": key,
                    "anthropic-version": "2023-06-01",
                    "content-type": "application/json",
                },
                json={
                    "model": model if "claude" in model.lower() else "claude-sonnet-4-5",
                    "max_tokens": int(max_tokens),
                    "temperature": float(temperature),
                    "system": system_prompt,
                    "messages": [{"role": "user", "content": user_prompt}],
                },
            )
            if resp.status_code >= 400:
                raise ValueError(f"Anthropic API error ({resp.status_code}): {resp.text[:250]}")
            data = resp.json()
            blocks = data.get("content") or []
            text_out = "\n".join(
                str(b.get("text") or "")
                for b in blocks
                if isinstance(b, dict) and b.get("type") == "text"
            ).strip()
            return (text_out, f"anthropic:{model}")

        endpoint = (
            "https://openrouter.ai/api/v1/chat/completions"
            if prov == "openrouter"
            else "https://api.openai.com/v1/chat/completions"
        )
        body = {
            "model": model,
            "temperature": float(temperature),
            "max_tokens": int(max_tokens),
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
        }
        if json_mode and prov == "openai":
            body["response_format"] = {"type": "json_object"}
        resp = client.post(
            endpoint,
            headers={"Authorization": f"Bearer {key}"},
            json=body,
        )
        if resp.status_code >= 400:
            raise ValueError(f"{prov} API error ({resp.status_code}): {resp.text[:250]}")
        data = resp.json()
        text_out = data["choices"][0]["message"]["content"]
        return (str(text_out), f"{prov}:{model}")
