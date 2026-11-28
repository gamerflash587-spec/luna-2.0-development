"""Regression tests for the UTF-8 Electron-to-Inaya worker protocol."""

import importlib.util
import json
from pathlib import Path
import unittest
from unittest.mock import patch
import threading
from types import SimpleNamespace

import numpy as np


WORKER_PATH = Path(__file__).resolve().parents[1] / "electron" / "indus_worker.py"
SPEC = importlib.util.spec_from_file_location("luna_indus_worker", WORKER_PATH)
assert SPEC and SPEC.loader
WORKER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(WORKER)


class DecodeCommandLineTests(unittest.TestCase):
    def test_decodes_hindi_and_hinglish_utf8_json_bytes(self):
        text = "अच्छा सुनो, आज हम LUNA में नया feature add करेंगे।"
        command = {"type": "synthesize", "requestId": "unit_test_001", "text": text}

        self.assertEqual(WORKER.decode_command_line(json.dumps(command, ensure_ascii=False).encode("utf-8")), command)

    def test_ignores_invalid_utf8_and_non_object_json(self):
        self.assertIsNone(WORKER.decode_command_line(b"\xff\xfe"))
        self.assertIsNone(WORKER.decode_command_line(b"[1, 2, 3]"))

    def test_accepts_text_stream_input_for_test_and_fallback_streams(self):
        command = {"type": "cancel", "requestId": "unit_test_002"}

        self.assertEqual(WORKER.decode_command_line(json.dumps(command)), command)


class AudioPeakLimiterTests(unittest.TestCase):
    def test_each_packet_is_available_before_the_next_model_chunk(self):
        import torch
        messages = []
        def generate(*args, **kwargs):
            for index in range(11):
                yield torch.zeros(1920)
                self.assertEqual(len(messages), index + 1)
                self.assertEqual(messages[-1]['type'], 'chunk')
        with patch.object(WORKER, 'emit', side_effect=messages.append):
            WORKER.run_synthesis('test', 'नमस्ते।', threading.Event(), None, None, SimpleNamespace(stream=generate))
        self.assertTrue(messages[-1]['ok'])
        self.assertEqual(messages[-1]['durationMs'], 880)
        self.assertEqual([m['index'] for m in messages[:-1]], list(range(messages[-1]['chunkCount'])))

    def test_peak_limiter_preserves_normal_speech_and_prevents_pcm_full_scale(self):
        source = np.asarray([-1.8, -1.0, -0.7, 0.0, 0.7, 1.0, 1.8], dtype=np.float32)
        limited = WORKER.limit_float_audio(source)

        self.assertEqual(limited[2], source[2])
        self.assertEqual(limited[3], source[3])
        self.assertEqual(limited[4], source[4])
        self.assertTrue(np.all(np.abs(limited) <= 0.999))
        self.assertTrue(np.all(np.signbit(limited[:3]) == np.signbit(source[:3])))
        self.assertTrue(np.all(np.diff(np.abs(limited[4:])) >= 0))


if __name__ == "__main__":
    unittest.main()
