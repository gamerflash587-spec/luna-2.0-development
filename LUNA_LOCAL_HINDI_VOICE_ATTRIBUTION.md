# Local Hindi voice attribution

The current three-voice selection maps V2 to Indus Pocket TTS / Inaya. Existing explicit saved cloud choices remain respected; no saved profile is included in this export. Kokoro remains an optional worker, not the default selected voice.

Indus/Inaya model assets are separately provisioned under the pinned model's CC BY 4.0 terms; its inference/normalizer code is MIT. The licence also references Kyutai prohibited-use terms. See docs/third-party/INDUS_LICENSE.md and docs/THIRD_PARTY_NOTICES.md. Model/runtime metadata and hashes are in docs/runtime-inventory.json. No model weights, voice conditioning files, private recordings or Python environments are included.

Kokoro converted model/voice-pack provenance and runtime redistribution still need review. A base model licence must not be treated as a blanket licence for all components. This source export does not grant permission to bundle any voice engine into an installer.
