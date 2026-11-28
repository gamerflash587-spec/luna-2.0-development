"""Source-development-only adapter for the existing local Indus/Inaya POC."""

from __future__ import annotations

import base64
import io
import json
import os
import queue
import sys
import tempfile
import threading
import time
import wave
from pathlib import Path

SAMPLE_RATE = 24000
THREADS = 2
OUTPUT_LOCK = threading.Lock()
COMMANDS: queue.Queue[dict] = queue.Queue()
ACTIVE_LOCK = threading.Lock()
ACTIVE: dict | None = None


def emit(message: dict) -> None:
    with OUTPUT_LOCK:
        sys.stdout.write(json.dumps(message, separators=(",", ":")) + "\n")
        sys.stdout.flush()


def decode_command_line(raw_line: bytes | str) -> dict | None:
    """Decode Electron's UTF-8 JSON regardless of Windows' active console code page."""
    try:
        line = raw_line.decode("utf-8", errors="strict") if isinstance(raw_line, bytes) else raw_line
        item = json.loads(line)
    except (UnicodeDecodeError, json.JSONDecodeError):
        return None
    return item if isinstance(item, dict) else None


def limit_float_audio(samples):
    """Gently tame only near-full-scale peaks before PCM16 conversion."""
    import numpy as np

    values = np.asarray(samples, dtype=np.float32)
    magnitude = np.abs(values)
    knee = np.float32(0.98)
    ceiling = np.float32(0.999)
    over_knee = magnitude > knee
    if not np.any(over_knee):
        return values

    width = ceiling - knee
    limited_magnitude = knee + width * np.tanh((magnitude[over_knee] - knee) / width)
    output = values.copy()
    output[over_knee] = np.sign(values[over_knee]) * np.minimum(limited_magnitude, ceiling)
    return output


def read_commands() -> None:
    input_stream = getattr(sys.stdin, "buffer", sys.stdin)
    for raw_line in input_stream:
        item = decode_command_line(raw_line)
        if item is None:
            continue
        if item.get("type") == "cancel":
            with ACTIVE_LOCK:
                if ACTIVE and (not item.get("requestId") or ACTIVE.get("requestId") == item.get("requestId")):
                    ACTIVE["cancel"].set()
            continue
        if item.get("type") in ("shutdown", "stdin-closed"):
            with ACTIVE_LOCK:
                if ACTIVE:
                    ACTIVE["cancel"].set()
        COMMANDS.put(item)
        if item.get("type") in ("shutdown", "stdin-closed"):
            return
    COMMANDS.put({"type": "stdin-closed"})


def audio_packet(chunk) -> tuple[bytes, int]:
    import numpy as np

    value = np.asarray(chunk.detach().to("cpu").float().numpy(), dtype=np.float32).reshape(-1)
    if not value.size:
        return b"", 0
    pcm = limit_float_audio(value)
    pcm = (pcm * 32767.0).astype("<i2", copy=False)
    output = io.BytesIO()
    with wave.open(output, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(SAMPLE_RATE)
        wav.writeframes(pcm.tobytes())
    return output.getvalue(), int(pcm.size)


def run_synthesis(request_id: str, text: str, cancel: threading.Event, model, voice, speak) -> None:
    global ACTIVE
    started = time.perf_counter()
    first_audio_ms = None
    total_samples = 0
    packet_index = 0
    result_message = None
    try:
        for chunk in speak.stream(model, voice, text, normalize_text=True):
            if cancel.is_set():
                break
            audio, sample_count = audio_packet(chunk)
            if not audio:
                continue
            if first_audio_ms is None:
                first_audio_ms = round((time.perf_counter() - started) * 1000)
            total_samples += sample_count
            emit({
                "type": "chunk",
                "requestId": request_id,
                "index": packet_index,
                "audioBase64": base64.b64encode(audio).decode("ascii"),
                "durationMs": round(sample_count * 1000 / SAMPLE_RATE),
            })
            packet_index += 1

        if cancel.is_set():
            result_message = {"type": "result", "requestId": request_id, "ok": False, "category": "cancelled"}
        elif packet_index == 0:
            result_message = {"type": "result", "requestId": request_id, "ok": False, "category": "empty-audio"}
        else:
            result_message = {
                "type": "result",
                "requestId": request_id,
                "ok": True,
                "firstAudioMs": first_audio_ms or 0,
                "synthesisMs": round((time.perf_counter() - started) * 1000),
                "durationMs": round(total_samples * 1000 / SAMPLE_RATE),
                "sampleRate": SAMPLE_RATE,
                "chunkCount": packet_index,
            }
    except Exception as error:
        # Keep logs useful without ever echoing the spoken text or a provider's
        # internal exception message into the renderer or diagnostic report.
        error_type = type(error).__name__.lower()
        safe_error_type = "".join(character for character in error_type if character.isascii() and character.isalpha())[:32]
        result_message = {
            "type": "result",
            "requestId": request_id,
            "ok": False,
            "category": f"synthesis-{safe_error_type or 'failed'}",
        }
    finally:
        with ACTIVE_LOCK:
            if ACTIVE and ACTIVE.get("requestId") == request_id:
                ACTIVE = None
    # Publish completion only after the worker is ready for the next request.
    # This prevents a fast renderer from racing the previous request's cleanup.
    if result_message:
        emit(result_message)


def main() -> int:
    global ACTIVE
    if len(sys.argv) != 3:
        emit({"type": "startup-error", "category": "invalid-worker-arguments"})
        return 2

    model_dir = Path(sys.argv[1]).resolve()
    temporary_dir = Path(sys.argv[2]).resolve()
    entry = model_dir / "speak.py"
    voice_path = model_dir / "voices" / "inaya.safetensors"
    required = [entry, model_dir / "config.yaml", model_dir / "model.safetensors", model_dir / "tokenizer.model", voice_path]
    if not all(item.is_file() for item in required) or not temporary_dir.is_dir():
        emit({"type": "startup-error", "category": "model-files-unavailable"})
        return 2

    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    os.environ["TOKENIZERS_PARALLELISM"] = "false"
    tempfile.tempdir = str(temporary_dir)
    sys.path.insert(0, str(model_dir))
    startup = time.perf_counter()
    try:
        import speak

        config_path = None

        def isolated_config() -> str:
            nonlocal config_path
            text = (model_dir / "config.yaml").read_text(encoding="utf-8").replace("hf://__REPO__", str(model_dir))
            fd, config_path = tempfile.mkstemp(prefix="luna_indus_", suffix=".yaml", dir=str(temporary_dir))
            with os.fdopen(fd, "w", encoding="utf-8") as config_file:
                config_file.write(text)
            return config_path

        speak._local_config = isolated_config
        model, voice = speak.load(int8=True, threads=THREADS)
    except Exception:
        emit({"type": "startup-error", "category": "engine-initialization-failed"})
        return 1
    finally:
        if "config_path" in locals() and config_path:
            try:
                os.unlink(config_path)
            except OSError:
                pass

    emit({"type": "ready", "startupMs": round((time.perf_counter() - startup) * 1000), "voice": "Inaya"})
    threading.Thread(target=read_commands, name="luna-indus-command-reader", daemon=True).start()
    running = True
    while running:
        try:
            command = COMMANDS.get(timeout=0.25)
        except queue.Empty:
            continue
        command_type = command.get("type")
        if command_type in ("shutdown", "stdin-closed"):
            with ACTIVE_LOCK:
                if ACTIVE:
                    ACTIVE["cancel"].set()
            running = False
            continue
        if command_type == "cancel":
            # The stdin reader sets active cancellation events immediately.
            with ACTIVE_LOCK:
                if ACTIVE and (not command.get("requestId") or ACTIVE.get("requestId") == command.get("requestId")):
                    ACTIVE["cancel"].set()
            continue
        if command_type != "synthesize":
            continue
        request_id = command.get("requestId")
        text = command.get("text")
        if not isinstance(request_id, str) or not isinstance(text, str) or not text.strip():
            continue
        with ACTIVE_LOCK:
            if ACTIVE:
                emit({"type": "result", "requestId": request_id, "ok": False, "category": "worker-busy"})
                continue
            cancel = threading.Event()
            ACTIVE = {"requestId": request_id, "cancel": cancel}
        # The pinned Pocket TTS runtime fails if its model is loaded on the
        # main thread and inference is later moved to a different Python thread.
        # Keep inference here; the stdin reader remains free to cancel it.
        run_synthesis(request_id, text, cancel, model, voice, speak)
    with ACTIVE_LOCK:
        if ACTIVE:
            ACTIVE["cancel"].set()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
