# Local runtime provisioning (future developer steps)

No downloads or installs were performed for this export. These instructions are for a later, approved setup. Keep models and Python environments OUTSIDE this source directory. Do not reuse a production or another project's development profile.

## JavaScript and Electron

Install/use Node 24.15.0 in your chosen development environment. Run npm ci in this export after approval. package-lock.json resolves Electron 45.2.3. Its platform runtime must be present at node_modules/electron/dist/electron.exe; if installation downloads are blocked, restore that exact official Electron distribution using its published checksum. Do not borrow the installed LUNA EXE.

The source launcher uses port 3018, refuses an occupied port, starts its own Vite/API instance, checks readiness and shuts down only its own backend after its window closes. Logs and temporary Vite configuration go to ignored .local/runtime. The dedicated profile is LOCALAPPDATA/LUNA-Sanitized-Source-Dev, distinct from the existing application's profiles. Electron main-process origin/profile restrictions remain enforced. Do not run this launcher until owner review; it was syntax-checked, not launched in this task.

Run npm run electron:source. Missing Inaya assets are reported rather than preventing the setup window from opening. A key is still needed for real Gemini chat. The launcher does not read the export's .env.local and strips inherited provider configuration; enter credentials directly in the new development profile.

## Inaya / Indus

Observed Python: 3.12.10. Observed torch: 2.7.1+cpu. Observed pocket-tts distribution: 3.1.0. All observed installed distribution versions are recorded in indus-runtime-observed.txt. This is an inventory, NOT a fully reproducible hash-locked environment.

Pinned model repository: https://huggingface.co/Indus-Labs/indus-pocket-tts
Pinned revision found in the original download script: 39899d3c1dcda47a7ef167cd222419feb86abeb9
The model's own requirements recommend Kyutai pocket-tts commit 0c2db3b. This differs from the observed installed distribution metadata. Do not claim these are equivalent; verify the desired runtime against the recorded model checksums and regression tests.

Example future commands, with $PortablePython explicitly set to an approved local Python 3.12.10 executable:

```powershell
$VoiceRoot=Join-Path $env:LOCALAPPDATA 'LunaModelRuntimes/indus'
& $PortablePython -m venv (Join-Path $VoiceRoot 'venv')
$IndusPython=Join-Path $VoiceRoot 'venv/Scripts/python.exe'
& $IndusPython -m pip install 'torch==2.7.1+cpu' --index-url https://download.pytorch.org/whl/cpu
& $IndusPython -m pip install 'pocket-tts==3.1.0' 'huggingface_hub==2.4.0'
& (Join-Path $VoiceRoot 'venv/Scripts/hf.exe') download Indus-Labs/indus-pocket-tts --revision 39899d3c1dcda47a7ef167cd222419feb86abeb9 --local-dir (Join-Path $VoiceRoot 'model-39899d3') --include model.safetensors tokenizer.model config.yaml speak.py LICENSE.md requirements.txt 'voices/inaya.safetensors' 'normalizer/*'
$env:LUNA_INDUS_ROOT=$VoiceRoot
npm run electron:source
```

These are an explicit provisioning recipe, not a claim that upstream packages still install or that unpinned transitive dependencies reproduce the observed runtime. Consult the observed inventory and model-author instructions before choosing a runtime. Review the downloaded license before use. runtime-inventory.json records SHA-256 and size of the already observed assets; verify downloaded files using Get-FileHash -Algorithm SHA256. The main model is 438,033,312 bytes, voice conditioning 3,442,480 bytes and tokenizer 316,130 bytes, plus code/config. Python and dependencies add substantial disk use and are not included.

## Optional Kokoro

The active default remains Inaya; Kokoro is not required for V1/V2/V3 UI review. Observed worker Python: 3.12.16; kokoro-onnx 0.6.1; onnxruntime 1.32.0; misaki-fork 0.9.6; phonemizer 3.6.0; espeakng-loader 0.2.4. See kokoro-runtime-observed.txt.

Observed model files: kokoro-v1.0.onnx (325,505,369 bytes) and voices-v1.0.bin (28,214,398 bytes). SHA-256 values are in runtime-inventory.json. Exact upstream provenance/licence of that converted ONNX/combined voice pack is not fully established by this export. Provisioning/distribution is held pending that review; do not download arbitrary replacements or switch voices automatically. Base Kokoro weights are advertised under Apache 2.0, but conversion/voice/runtime components need their own verification.

No Python is installed system-wide by this project. No models or runtimes are bundled in this source export. Fresh installation, model synthesis and actual audio quality remain unverified here.
