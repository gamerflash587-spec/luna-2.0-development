# Third-party licence review

This document does NOT license LUNA itself. No root project open-source licence has been assigned. Third-party licences continue to apply independently.

## Indus / Inaya

The pinned local model licence is preserved verbatim in third-party/INDUS_LICENSE.md. It states CC BY 4.0 for weights, voice assets, tokenizer and config, and MIT for speak.py/benchmark.py/normalizer. It credits Kyutai Pocket TTS and describes the derivative changes. It also incorporates prohibited-use conditions, including non-consensual impersonation and fraudulent calls. Retain attribution, licence links and change notices when redistribution is separately approved. Read the actual licence and applicable upstream terms before bundling.

https://huggingface.co/Indus-Labs/indus-pocket-tts
https://creativecommons.org/licenses/by/4.0/
https://huggingface.co/kyutai/pocket-tts

## Kokoro and speech dependencies

The base Kokoro repository lists Apache 2.0: https://huggingface.co/hexgrad/Kokoro-82M
This does not establish rights for every ONNX conversion, voice pack or local runtime. Exact converted-asset provenance remains unresolved. Phonemizer and eSpeak NG include GPL terms; review their exact installed licences and source/notice obligations before bundling. Misaki, ONNX Runtime and other dependencies retain separate licences. No runtime or weights are copied here.

https://github.com/bootphon/phonemizer/blob/master/LICENSE
https://github.com/espeak-ng/espeak-ng/blob/master/COPYING

## JavaScript / Electron

package-lock.json retains dependency licence metadata. Most packages use MIT, Apache, BSD or ISC. Notable additional metadata: Lightning CSS uses MPL-2.0; caniuse-lite uses CC-BY-4.0; argparse uses Python-2.0; some utilities use WTFPL/dual licences. Electron's own licence does not replace Chromium and bundled third-party notices. Preserve upstream notices if binaries are ever distributed. No binaries/node_modules are included here, and no redistribution compliance certification is claimed.

Application icon assets are retained as required UI/build resources; their ownership/provenance must be confirmed by the owner before distribution. No private screenshots are included.
