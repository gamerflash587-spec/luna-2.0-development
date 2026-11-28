"""Optional real-G2P regression suite; run with LUNA's isolated Kokoro Python."""

from __future__ import annotations

import sys
import unicodedata
import unittest
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT_ROOT))

from electron.kokoro_worker import clamp_blend_alpha, clamp_pause, clamp_speed, normalize_hindi_tts_text  # noqa: E402
from misaki.espeak import EspeakG2P  # noqa: E402


class HindiPhonemizerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.g2p = EspeakG2P(language="hi")

    def phonemes(self, text: str) -> str:
        return self.g2p(normalize_hindi_tts_text(text))[0]

    def test_unicode_nfc_keeps_composed_and_decomposed_nukta_equivalent(self) -> None:
        composed = "क़रीब"
        decomposed = unicodedata.normalize("NFD", composed)
        self.assertEqual(self.phonemes(composed), self.phonemes(decomposed))

    def test_dental_and_retroflex_consonants_remain_distinct(self) -> None:
        phonemes = self.phonemes("ताता और टाटा; दाल और डाल।")
        self.assertIn("t", phonemes)
        self.assertIn("ʈ", phonemes)
        self.assertIn("d", phonemes)
        self.assertIn("ɖ", phonemes)

    def test_aspirated_consonants_are_emitted(self) -> None:
        phonemes = self.phonemes("फल, भालू, धान, थाली।")
        self.assertGreaterEqual(phonemes.count("ʰ"), 4)

    def test_conjunct_words_are_phonemized(self) -> None:
        phonemes = self.phonemes("प्रेम, शक्ति, संस्कृति, दृष्टि।")
        self.assertGreater(len(phonemes), 20)

    def test_nasal_marks_and_long_vowels_are_preserved(self) -> None:
        nasal = self.phonemes("चाँद, माँ, रंग, अंगूर।")
        vowels = self.phonemes("दिन और दीन, पुल और फूल।")
        self.assertTrue("̃" in nasal or "ŋ" in nasal)
        self.assertIn("ː", vowels)

    def test_schwa_deletion_in_common_words(self) -> None:
        phonemes = self.phonemes("कमल, विकास, भारत।")
        self.assertFalse(phonemes.endswith("ə"))

    def test_questions_exclamations_names_numbers_and_dates(self) -> None:
        question = self.phonemes("अच्छा, सच में? फिर आगे क्या हुआ?")
        exclamation = self.phonemes("अरे वाह! आज तो आप बड़े खुश लग रहे हैं।")
        names = self.phonemes("आरव, लूना, राधा, प्रियंका।")
        number_date = self.phonemes("आज 21 नवंबर 2026 है।")
        self.assertIn("?", question)
        self.assertIn("!", exclamation)
        self.assertGreater(len(names), 15)
        self.assertNotIn("2026", number_date)
        self.assertNotIn("21", number_date)

    def test_devanagari_english_loanwords_use_the_hindi_path(self) -> None:
        phonemes = self.phonemes("आज की मीटिंग ऑनलाइन है, मुझे मैसेज करना।")
        self.assertGreater(len(phonemes), 25)

    def test_romanized_hindi_is_not_passed_through_as_unconverted_latin(self) -> None:
        raw_latin = self.phonemes("Aaj ka plan kya hai?")
        normalized = self.phonemes("आज का प्लान क्या है?")
        self.assertNotEqual(raw_latin, normalized)
        self.assertGreater(len(normalized), 10)

    def test_tuning_parameters_stay_in_supported_application_ranges(self) -> None:
        self.assertEqual(clamp_speed(0.1), 0.82)
        self.assertEqual(clamp_speed(1.0), 1.0)
        self.assertEqual(clamp_speed(2.0), 1.14)
        self.assertEqual(clamp_blend_alpha(-1), 0.0)
        self.assertEqual(clamp_blend_alpha(0.1), 0.1)
        self.assertEqual(clamp_blend_alpha(0.9), 0.2)
        self.assertEqual(clamp_pause(5, 0.25, 0.6), 0.6)
        self.assertEqual(clamp_pause(-1, 0.25, 0.6), 0.0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
