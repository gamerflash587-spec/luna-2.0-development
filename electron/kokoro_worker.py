"""Private local Kokoro worker. The line protocol never logs speech text."""

from __future__ import annotations

import base64
import io
import json
import sys
import time
import unicodedata
import wave
from pathlib import Path


def emit(payload: dict) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def configure_protocol_encoding() -> bool:
    """Keep Hindi JSON text intact when Python is launched with -I on Windows."""
    try:
        sys.stdin.reconfigure(encoding="utf-8", errors="strict")
        sys.stdout.reconfigure(encoding="utf-8", errors="strict")
        return True
    except (AttributeError, OSError, ValueError):
        return False


def normalize_hindi_tts_text(text: str) -> str:
    """Canonicalize Unicode without changing the visible chat answer."""
    normalized = unicodedata.normalize("NFC", text)
    return " ".join(normalized.replace("\r", " ").replace("\n", " ").split())


def clamp_speed(value: object) -> float:
    try:
        speed = float(value)
    except (TypeError, ValueError):
        speed = 0.98
    if speed != speed:  # NaN
        speed = 0.98
    return max(0.82, min(1.14, speed))


def clamp_blend_alpha(value: object) -> float:
    try:
        ratio = float(value)
    except (TypeError, ValueError):
        ratio = 0.0
    if ratio != ratio:  # NaN
        ratio = 0.0
    return max(0.0, min(0.2, ratio))


def clamp_pause(value: object, default: float, maximum: float) -> float:
    try:
        pause = float(value)
    except (TypeError, ValueError):
        pause = default
    if pause != pause:  # NaN
        pause = default
    return max(0.0, min(maximum, pause))


def main() -> int:
    # -I intentionally ignores PYTHONIOENCODING, so configure the streams here.
    if not configure_protocol_encoding():
        emit({"type": "startup-error", "category": "utf8-io-unavailable"})
        return 2

    if len(sys.argv) != 3:
        emit({"type": "startup-error", "category": "invalid-runtime-arguments"})
        return 2

    model_path = Path(sys.argv[1]).resolve()
    voices_path = Path(sys.argv[2]).resolve()
    if not model_path.is_file() or not voices_path.is_file():
        emit({"type": "startup-error", "category": "model-assets-missing"})
        return 2

    try:
        import numpy as np
        from kokoro_onnx import Kokoro
        from misaki.espeak import EspeakG2P

        g2p = EspeakG2P(language="hi")
        kokoro = Kokoro(str(model_path), str(voices_path))
        beta_style = np.asarray(kokoro.get_voice_style("hf_beta"), dtype=np.float32)
        alpha_style = np.asarray(kokoro.get_voice_style("hf_alpha"), dtype=np.float32)
        if beta_style.shape != alpha_style.shape:
            raise ValueError("incompatible voice styles")
    except Exception as error:  # Report only a safe category, never details or paths.
        error_name = type(error).__name__
        category = "runtime-dependency-missing" if error_name in {"ModuleNotFoundError", "ImportError"} else "engine-initialization-failed"
        emit({"type": "startup-error", "category": category})
        return 2

    emit({"type": "ready", "provider": "kokoro-onnx", "voice": "hf_beta", "language": "hi-IN"})
    for line in sys.stdin:
        try:
            request = json.loads(line)
        except (json.JSONDecodeError, TypeError):
            emit({"type": "protocol-error", "category": "invalid-json"})
            continue

        if not isinstance(request, dict):
            emit({"type": "protocol-error", "category": "invalid-request"})
            continue
        if request.get("type") == "shutdown":
            emit({"type": "stopped"})
            return 0
        if request.get("type") != "synthesize":
            emit({"type": "protocol-error", "category": "unsupported-operation"})
            continue

        request_id = request.get("requestId")
        text = request.get("text")
        voice = request.get("voice", "hf_beta")
        speed = clamp_speed(request.get("speed", 0.98))
        blend_alpha = clamp_blend_alpha(request.get("blendAlpha", 0.0))
        sentence_pause = clamp_pause(request.get("sentencePause", 0.25), 0.25, 0.6)
        clause_pause = clamp_pause(request.get("clausePause", 0.10), 0.10, 0.3)
        if not isinstance(request_id, str) or len(request_id) > 80:
            emit({"type": "result", "requestId": str(request_id)[:80], "ok": False, "category": "invalid-request"})
            continue
        if not isinstance(text, str) or not text.strip() or len(text) > 1200:
            emit({"type": "result", "requestId": request_id, "ok": False, "category": "invalid-text"})
            continue
        if voice not in {"hf_beta", "hf_alpha"}:
            emit({"type": "result", "requestId": request_id, "ok": False, "category": "unsupported-voice"})
            continue
        if blend_alpha > 0 and voice != "hf_beta":
            emit({"type": "result", "requestId": request_id, "ok": False, "category": "unsupported-voice-blend"})
            continue

        started = time.perf_counter()
        try:
            clean_text = normalize_hindi_tts_text(text)
            phonemes, _ = g2p(clean_text)
            if not phonemes.strip():
                raise ValueError("empty-phonemes")
            voice_style = beta_style if voice == "hf_beta" else alpha_style
            if blend_alpha > 0:
                voice_style = beta_style * (1.0 - blend_alpha) + alpha_style * blend_alpha
            audio, sample_rate = kokoro.create(
                phonemes,
                voice=voice_style,
                speed=speed,
                lang="hi",
                is_phonemes=True,
                sentence_pause=sentence_pause,
                clause_pause=clause_pause,
            )
            samples = np.asarray(audio, dtype=np.float32).reshape(-1)
            if samples.size == 0 or not int(sample_rate):
                raise ValueError("empty-audio")
            peak = float(np.max(np.abs(samples)))
            rms = float(np.sqrt(np.mean(samples * samples)))
            clipped_samples = int(np.count_nonzero(np.abs(samples) >= 0.999))
            active_samples = np.flatnonzero(np.abs(samples) > 0.001)
            if active_samples.size:
                leading_silence_ms = round(int(active_samples[0]) * 1000 / int(sample_rate))
                trailing_silence_ms = round((samples.size - int(active_samples[-1]) - 1) * 1000 / int(sample_rate))
            else:
                leading_silence_ms = round(samples.size * 1000 / int(sample_rate))
                trailing_silence_ms = 0
            pcm = (np.clip(samples, -1.0, 1.0) * 32767.0).astype("<i2", copy=False)
            output = io.BytesIO()
            with wave.open(output, "wb") as wav:
                wav.setnchannels(1)
                wav.setsampwidth(2)
                wav.setframerate(int(sample_rate))
                wav.writeframes(pcm.tobytes())
            elapsed_ms = round((time.perf_counter() - started) * 1000)
            emit({
                "type": "result",
                "requestId": request_id,
                "ok": True,
                "audioBase64": base64.b64encode(output.getvalue()).decode("ascii"),
                "mimeType": "audio/wav",
                "sampleRate": int(sample_rate),
                "durationMs": round(samples.size * 1000 / int(sample_rate)),
                "generationMs": elapsed_ms,
                "phonemeLength": len(phonemes),
                "peakAmplitude": round(peak, 6),
                "rmsAmplitude": round(rms, 6),
                "clippedSamples": clipped_samples,
                "leadingSilenceMs": leading_silence_ms,
                "trailingSilenceMs": trailing_silence_ms,
            })
        except Exception:
            emit({"type": "result", "requestId": request_id, "ok": False, "category": "synthesis-failed"})

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
