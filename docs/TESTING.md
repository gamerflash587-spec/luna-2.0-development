# Export test scope and reproduction

## Default source checks

After separately approved dependency provisioning, run npm run lint and npm test from this export. The lint script is TypeScript checking, not a separate ESLint pass. Tests use mock provider responses; do not configure real provider keys for automated tests.

The original recording files are intentionally absent. Forty-four generated-WAV checks remain intact but are explicitly skipped unless LUNA_VERIFY_GENERATED_AUDIO=1. Two private-recording-helper tests are explicitly skipped because those helpers were held back; their assertions remain unchanged when the helpers are supplied after review. Skipped checks are not passes.

A deterministic in-memory PCM container checks the same WAV-header parser used by real-artifact checks, including truncated and invalid-container rejection. This tests the parser only. Silence is never labeled as synthesized speech, pronunciation success or voice quality.

## Real generated-audio checks (optional, not performed here)

Provision the licensed Inaya runtime outside the source folder. Run the manifest generator with the local tsx runtime to obtain the current synthetic text cases:

```powershell
node --import tsx scripts/generate-pronunciation-manifest.ts
$env:LUNA_VERIFY_GENERATED_AUDIO='1'
node --import tsx --test tests/pronunciationDataset.test.ts
```

The manifest generator produces a text manifest, NOT audio. Before the second command can pass, a reviewed local synthesis process must generate each listed sentence as a 24 kHz mono PCM16 WAV at its declared fixture path. That complete corpus-generation pipeline has not been provisioned or verified in this export. Missing files fail when the opt-in flag is enabled. Do not copy personal recordings into fixture paths. Keep generated WAVs and results ignored.

## Optional Python tests

Use the separately provisioned runtime's Python, not an implicit system Python:

```powershell
& $IndusPython -B tests/indus_worker_test.py
& $KokoroPython -B tests/kokoro_hindi_phonemizer_test.py
```

The first needs numpy; the second needs the verified Misaki/eSpeak environment. They test worker protocol/audio processing and G2P, not model synthesis or physical speakers.

## Listening lab

src/data/bilingualSamples.ts is deliberately empty. After generating and reviewing new non-private samples, populate its typed catalog and URL map locally, keeping audio ignored. Do not invent duration or latency fields. Empty state is not a missing-file crash. The historical recordings and measurements are not included.

## Preparation validation

See validation/RESULTS.md. Existing dependency installations were read, without installs, copies, links or edits. The offline-test-guard supports this special validation using LUNA_VALIDATION_DEPENDENCIES. It is not required after a normal npm ci. Tests used an empty configuration and export-contained temporary directories. No desktop app was launched, no microphone or speaker exercised and no cloud request authorized.
