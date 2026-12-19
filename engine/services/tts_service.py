"""PDF to Audio / TTS service: clean script preview, offline Windows SAPI5 WAV, and opt-in Edge neural MP3."""

from __future__ import annotations

import asyncio
import json
import subprocess
import sys
import wave
from pathlib import Path
from typing import Any, Literal

from core.jobs import JobContext
from services.organize import _open_authenticated, parse_page_ranges
from services.text_cleaning import extract_clean_pages, split_into_chunks

NEURAL_VOICES: list[dict[str, str]] = [
    {"id": "en-US-AriaNeural", "name": "Aria (US English, Natural)", "locale": "en-US"},
    {"id": "en-US-GuyNeural", "name": "Guy (US English, Natural)", "locale": "en-US"},
    {"id": "en-GB-SoniaNeural", "name": "Sonia (UK English, Natural)", "locale": "en-GB"},
    {"id": "tr-TR-EmelNeural", "name": "Emel (Turkish, Natural)", "locale": "tr-TR"},
    {"id": "tr-TR-AhmetNeural", "name": "Ahmet (Turkish, Natural)", "locale": "tr-TR"},
    {"id": "de-DE-KatjaNeural", "name": "Katja (German, Natural)", "locale": "de-DE"},
]

_SAPI_SUBPROCESS_SCRIPT = """
import gc, json, sys
from pathlib import Path
import pythoncom, win32com.client

cfg = json.loads(sys.argv[1])
action = cfg["action"]
pythoncom.CoInitialize()
try:
    voice = win32com.client.Dispatch("SAPI.SpVoice")
    if action == "voices":
        out = []
        tokens = voice.GetVoices()
        for i in range(tokens.Count):
            t = tokens.Item(i)
            out.append({"id": str(t.Id), "name": str(t.GetDescription())})
        print(json.dumps(out))
    elif action == "speak":
        want = (cfg.get("voice") or "").strip().lower()
        if want:
            tokens = voice.GetVoices()
            for i in range(tokens.Count):
                t = tokens.Item(i)
                if want == str(t.Id).lower() or want in str(t.GetDescription()).lower():
                    voice.Voice = t
                    break
        voice.Rate = max(-10, min(10, int(cfg.get("rate", 0))))
        out_wav = Path(cfg["out_wav"]).resolve()
        out_wav.parent.mkdir(parents=True, exist_ok=True)
        stream = win32com.client.Dispatch("SAPI.SpFileStream")
        fmt = win32com.client.Dispatch("SAPI.SpAudioFormat")
        fmt.Type = 22  # SAFT22kHz16BitMono
        stream.Format = fmt
        stream.Open(str(out_wav), 3, False)
        try:
            voice.AudioOutputStream = stream
            voice.Speak(cfg["text"], 0)
        finally:
            stream.Close()
finally:
    gc.collect()
    pythoncom.CoUninitialize()
"""


def _run_sapi_subprocess(cfg: dict[str, Any], timeout_sec: int = 20) -> str:
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    proc = subprocess.run(
        [sys.executable, "-c", _SAPI_SUBPROCESS_SCRIPT, json.dumps(cfg)],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        timeout=timeout_sec,
        creationflags=creationflags,
    )
    if proc.returncode != 0:
        err = (proc.stderr or proc.stdout or "").strip()
        raise RuntimeError(f"Windows SAPI subprocess failed: {err or proc.returncode}")
    return proc.stdout.strip()


def list_sapi_voices() -> list[dict[str, str]]:
    """Query installed offline Windows SAPI5 voices in an isolated subprocess."""
    raw = _run_sapi_subprocess({"action": "voices"}, timeout_sec=20)
    data = json.loads(raw or "[]")
    return [{"id": str(v["id"]), "name": str(v["name"])} for v in data]


def preview_tts_script(
    file_path: str,
    page_range: str = "all",
    strip_headers_footers: bool = True,
    password: str | None = None,
) -> dict[str, Any]:
    """Extract cleaned reading script per page and estimate narration duration at 150 wpm."""
    doc = _open_authenticated(file_path, password)
    try:
        indices = parse_page_ranges(page_range, doc.page_count)
        pages = extract_clean_pages(
            doc, indices, strip_headers_footers=strip_headers_footers, dehyphenate=True
        )
        page_entries = [{"page": p_num, "text": txt} for p_num, txt in pages if txt]
        joined = "\n\n".join(entry["text"] for entry in page_entries)
        word_count = len(joined.split())
        estimated_minutes = round(word_count / 150.0, 2)
        return {
            "pages": page_entries,
            "total_chars": len(joined),
            "estimated_minutes": estimated_minutes,
        }
    finally:
        doc.close()


def _concat_wav_files(parts: list[Path], out_wav: Path) -> float:
    total_frames = 0
    framerate = 22050
    params = None
    with wave.open(str(out_wav), "wb") as out_wf:
        for p in parts:
            with wave.open(str(p), "rb") as in_wf:
                if params is None:
                    params = in_wf.getparams()
                    framerate = params.framerate or 22050
                    out_wf.setparams(params)
                frames = in_wf.readframes(in_wf.getnframes())
                total_frames += in_wf.getnframes()
                out_wf.writeframes(frames)
    return round(total_frames / max(1, framerate), 2)


def pdf_to_audio_job(
    ctx: JobContext,
    *,
    output_path: str,
    file_path: str | None = None,
    script_text: str | None = None,
    page_range: str = "all",
    strip_headers_footers: bool = True,
    engine: Literal["sapi", "neural"] = "sapi",
    voice: str | None = None,
    rate: int = 0,
    allow_cloud: bool = False,
    password: str | None = None,
) -> dict[str, Any]:
    """Synthesize PDF text into a WAV (offline Windows SAPI5) or MP3 (opt-in Edge neural) track."""
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    clamped_rate = max(-10, min(10, int(rate)))

    text = (script_text or "").strip()
    if not text:
        if not file_path:
            raise ValueError("Provide either script_text or file_path.")
        ctx.update_progress(10, "Extracting clean reading script...")
        doc = _open_authenticated(file_path, password)
        try:
            indices = parse_page_ranges(page_range, doc.page_count)
            cleaned_pages = extract_clean_pages(
                doc, indices, strip_headers_footers=strip_headers_footers, dehyphenate=True
            )
            text = "\n\n".join(txt for _p, txt in cleaned_pages if txt).strip()
        finally:
            doc.close()

    if not text:
        raise ValueError("No readable text found to synthesize audio.")

    chunks = split_into_chunks(text, max_chars=1800)
    if not chunks:
        raise ValueError("No speakable text chunks produced.")

    if engine == "neural":
        if not allow_cloud:
            raise ValueError(
                "Neural voices send text to Microsoft's online speech service. "
                "Enable Hybrid mode and cloud consent in Settings first."
            )
        if out.suffix.lower() != ".mp3":
            raise ValueError("Neural online TTS outputs .mp3 files. Please use a .mp3 extension.")

        import edge_tts

        selected_voice = (voice or "en-US-AriaNeural").strip()
        rate_str = f"{clamped_rate * 10:+d}%"
        mp3_parts: list[Path] = []
        total = len(chunks)

        async def _synth_chunk(chunk_txt: str, dest: Path) -> None:
            comm = edge_tts.Communicate(chunk_txt, selected_voice, rate=rate_str)
            await comm.save(str(dest))

        for i, chunk in enumerate(chunks, start=1):
            ctx.update_progress(
                int((i - 1) / max(1, total) * 80) + 12,
                f"Synthesizing neural audio chunk {i}/{total}...",
            )
            part_path = ctx.temp_dir / f"neural_{i:04d}.mp3"
            asyncio.run(_synth_chunk(chunk, part_path))
            mp3_parts.append(part_path)

        with open(out, "wb") as dst_f:
            for part_p in mp3_parts:
                dst_f.write(part_p.read_bytes())

        out_bytes = out.stat().st_size
        # edge-tts default stream bitrate is 48 kbps = 6000 bytes/sec
        duration_sec = round(out_bytes / 6000.0, 2)
        engine_used = "edge-tts-neural"
    else:
        if out.suffix.lower() != ".wav":
            raise ValueError("Offline Windows SAPI5 TTS outputs .wav files. Please use a .wav extension.")

        selected_voice = (voice or "").strip() or "Windows Default"
        wav_parts: list[Path] = []
        total = len(chunks)
        for i, chunk in enumerate(chunks, start=1):
            ctx.update_progress(
                int((i - 1) / max(1, total) * 80) + 12,
                f"Synthesizing offline voice chunk {i}/{total}...",
            )
            part_wav = ctx.temp_dir / f"sapi_{i:04d}.wav"
            timeout_s = max(60, len(chunk) // 5)
            _run_sapi_subprocess(
                {
                    "action": "speak",
                    "text": chunk,
                    "out_wav": str(part_wav),
                    "voice": voice or "",
                    "rate": clamped_rate,
                },
                timeout_sec=timeout_s,
            )
            if not part_wav.exists() or part_wav.stat().st_size <= 44:
                raise RuntimeError("Windows SAPI5 produced an empty audio chunk.")
            wav_parts.append(part_wav)

        ctx.update_progress(95, "Combining WAV audio chunks...")
        duration_sec = _concat_wav_files(wav_parts, out)
        out_bytes = out.stat().st_size
        engine_used = "windows-sapi5"

    ctx.update_progress(100, "Audio synthesis completed.")
    return {
        "output_path": str(out),
        "engine_used": engine_used,
        "voice": selected_voice,
        "chunk_count": len(chunks),
        "char_count": len(text),
        "duration_seconds": duration_sec,
        "output_bytes": out_bytes,
    }
