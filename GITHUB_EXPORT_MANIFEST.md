# LUNA sanitized source export — owner review manifest

Prepared 2026-11-26; finalized 2026-11-28. LOCAL PREPARATION ONLY. No Git initialization, commits, GitHub account connection, repository, remote, workflow publication, deployment or upload was performed.

## Provenance and inventory

Snapshot of CURRENT WORKING FILES on branch codex/electron-desktop, base commit 36145a0a31920e5aaf2aef78dc982b2e6af6c15e. Includes reviewed uncommitted and untracked implementation. Not an export of HEAD alone.

- 115 deliverable files in 20 subdirectories (excluding export root).
- 95 reviewed implementation/configuration/assets files derived from working source.
- 69 remain byte-identical; 26 contain export-only adaptations.
- Other files are new sanitized documentation, templates, notices, empty sample data and validation records.
- Original baseline: 25 modified tracked files; 59 untracked entries containing 837 files. All remain intact. The 95 source checksums recorded here match again at finalization.
- FILE_INVENTORY.json records SHA-256 and bytes for every deliverable except itself (self-hashing would be circular). validation/source-comparison.json records source/export checksums and adaptations without owner absolute paths.

## Excluded before copying

Original .git/history; .aistudio; public/assets/aistudio; .env.local and real environment files; credential vaults/keys; private voice configuration and assets/voice; local checkpoints; release/installer directories; historical evidence/playback recordings and screenshots; conversation/memory/profile databases; generated pronunciation recordings; node_modules; Python environments; weights/caches; logs/crash dumps; installed applications. No excluded private asset was copied and then deleted. Only newly generated export validation scratch output was cleaned up.

## Held for owner review

scripts/create-luna-voice.mjs and scripts/prepare-voice-sample.mjs (private-recording workflows); private-recording-derived prosody document; original personal/historical audit and deployment reports; generated WAV corpus, historical measurement JSON and screenshots; exact Kokoro conversion/voice-pack redistribution provenance; application icon ownership; future root LUNA licensing decision. These are not silently included. Their local originals are preserved.

## Export-only adaptations

Neutral first-launch display name; removal of owner-specific seeded memory/legacy reset; synthetic proper-name examples; no change to core personality, Chat/Talk/memory CRUD or V1/V2/V3 selection. Separate development profile and port; npm-provisioned Electron; missing Inaya reports unavailable instead of blocking setup. No runtime downloads. Blank configuration template and stronger ignore rules. Removed npm commands for held helpers. Private listening evidence replaced with a typed empty catalog and unavailable controls/status. Forty-four real-audio checks are explicitly opt-in; two held-helper checks explicitly unavailable; shared parser tested separately with synthetic PCM. Documentation rewritten for this source snapshot, not copied from private reports.

Per-file adaptations:

- .gitignore: Expanded export-only exclusions
- electron/main.cjs: Anonymized owner examples and/or isolated development profile name
- package.json: Removed commands for excluded private-recording helpers; added source-launch alias
- server/api.ts: Anonymized owner examples and/or isolated development profile name
- src/App.tsx: Anonymized owner examples and/or isolated development profile name; Neutral first-launch profile defaults
- src/components/PersonaSelectorModal.tsx: Anonymized owner examples and/or isolated development profile name
- src/components/SettingsModal.tsx: Anonymized owner examples and/or isolated development profile name
- src/services/memoryService.ts: Anonymized owner examples and/or isolated development profile name; Removed owner-specific seeded memory and owner-specific legacy reset; memory CRUD retained
- tests/chatService.test.ts: Anonymized owner examples and/or isolated development profile name
- tests/serverApi.test.ts: Anonymized owner examples and/or isolated development profile name
- tests/voiceService.test.ts: Two held private-recording-helper checks explicitly skipped when helpers absent
- scripts/bilingual-voice-evaluation.py: Anonymized owner examples and/or isolated development profile name
- scripts/inaya-electron-check.cjs: Anonymized owner examples and/or isolated development profile name; Matched isolated export launcher port
- scripts/launch-electron-source-dev.ps1: Anonymized owner examples and/or isolated development profile name; Export-local runtime/log output, separate profile/port, npm Electron runtime, optional Inaya provisioning; Separate export profile/port, npm Electron, optional externally provisioned Inaya, export-only logs
- scripts/three-voice-electron-check.cjs: Anonymized owner examples and/or isolated development profile name; Matched isolated export launcher port
- scripts/three-voice-samples.json: Anonymized owner examples and/or isolated development profile name
- scripts/ui-design-electron-check.cjs: Anonymized owner examples and/or isolated development profile name; Matched isolated export launcher port
- scripts/voice-settings-electron-check.cjs: Anonymized owner examples and/or isolated development profile name; Matched isolated export launcher port
- src/components/BilingualListeningLab.tsx: Anonymized owner examples and/or isolated development profile name; Private historical imports replaced with empty typed catalog and unavailable notice
- src/utils/hindiPronunciation.ts: Anonymized owner examples and/or isolated development profile name; Owner-name examples and historical screenshot example anonymized
- tests/fixtures/pronunciationCases.ts: Anonymized owner examples and/or isolated development profile name; Marked proper-name fixture as synthetic; Synthetic proper-name example; generated-audio status now requires-local-generation
- tests/hindiPronunciation.test.ts: Anonymized owner examples and/or isolated development profile name
- tests/indusQueue.test.ts: Anonymized owner examples and/or isolated development profile name
- tests/kokoro_hindi_phonemizer_test.py: Anonymized owner examples and/or isolated development profile name
- tests/pronunciationDataset.test.ts: Anonymized owner examples and/or isolated development profile name; 44 real-audio checks explicitly opt-in; shared header parser checked with synthetic in-memory PCM
- tests/voiceSelection.test.ts: Anonymized owner examples and/or isolated development profile name

## Reproduction and dependencies

Node 24.15.0; npm lockfile resolves Electron 45.2.3, TypeScript 7.0.2 and current React/Vite/Express dependencies. See README.md and docs/LOCAL_RUNTIME_SETUP.md. Model/Python assets stay outside the export. Observed runtime inventories and model-file checksums are included; they are NOT complete wheel-hash locks or proof of a fresh install. The model-author Pocket TTS commit recommendation differs from installed distribution metadata and needs verification. Generated WAV corpus provisioning remains an explicit limitation.

## Validation and limitations

173 Node tests passed, 46 explicitly skipped, 0 failed; 15 Python checks passed; TypeScript and frontend build passed using existing dependencies read-only. No clean npm install was performed. No live cloud calls, Electron launch or hardware tests. See validation/RESULTS.md for issues resolved, skip reasons and exact limits. Large frontend chunk warning remains.

## Licences

Pinned Indus model notice preserved at docs/third-party/INDUS_LICENSE.md; separate CC BY 4.0 weights/voices and MIT inference terms, including referenced prohibited-use conditions. Python GPL components and npm MPL/CC-BY/other notices require redistribution review. No model/runtime is bundled, and no open-source licence is assigned to LUNA. See docs/THIRD_PARTY_NOTICES.md.

## Included directories

- build-resources/
- docs/
- docs/third-party/
- electron/
- public/
- public/icons/
- scripts/
- server/
- src/
- src/components/
- src/data/
- src/hooks/
- src/services/
- src/types/
- src/utils/
- supabase/
- supabase/migrations/
- tests/
- tests/fixtures/
- validation/

## Exact included files

- .env.example
- .gitignore
- .node-version
- FILE_INVENTORY.json
- GITHUB_EXPORT_MANIFEST.md
- LUNA_ARCHITECTURE.md
- LUNA_DEVICE_COMPATIBILITY.md
- LUNA_ELEVENLABS_SETUP.md
- LUNA_LOCAL_HINDI_VOICE_ATTRIBUTION.md
- README.md
- build-resources/luna.ico
- docs/DEPLOYMENT_BOUNDARY.md
- docs/LOCAL_RUNTIME_SETUP.md
- docs/TESTING.md
- docs/THIRD_PARTY_NOTICES.md
- docs/indus-runtime-observed.txt
- docs/kokoro-runtime-observed.txt
- docs/runtime-inventory.json
- docs/third-party/INDUS_LICENSE.md
- electron/indus_worker.py
- electron/kokoro_worker.py
- electron/main.cjs
- electron/preload.cjs
- index.html
- package-lock.json
- package.json
- public/icons/apple-touch-icon.png
- public/icons/icon-192.png
- public/icons/icon-512.png
- public/icons/icon-maskable-512.png
- public/manifest.json
- public/sw.js
- scripts/bilingual-voice-evaluation.py
- scripts/build-desktop.mjs
- scripts/generate-icons.mjs
- scripts/generate-pronunciation-manifest.ts
- scripts/inaya-electron-check.cjs
- scripts/inaya-renderer-check.mjs
- scripts/launch-electron-source-dev.ps1
- scripts/three-voice-electron-check.cjs
- scripts/three-voice-samples.json
- scripts/ui-design-electron-check.cjs
- scripts/voice-settings-electron-check.cjs
- server.ts
- server/api.ts
- server/auth.ts
- server/credentialManager.ts
- server/runtimeConfig.ts
- server/securityHeaders.ts
- src/App.tsx
- src/buildInfo.ts
- src/components/AccountModal.tsx
- src/components/ArcReactorCore.tsx
- src/components/BilingualListeningLab.tsx
- src/components/ChatHUD.tsx
- src/components/CommandBar.tsx
- src/components/LunaVoicePanel.tsx
- src/components/MemoryVaultModal.tsx
- src/components/PersonaSelectorModal.tsx
- src/components/ProviderCredentialsPanel.tsx
- src/components/SettingsModal.tsx
- src/components/SetupWizard.tsx
- src/components/TalkView.tsx
- src/components/TopStatusBar.tsx
- src/data/bilingualSamples.ts
- src/hooks/useCloudAccount.ts
- src/hooks/useConnectionStatus.ts
- src/hooks/useDialogAccessibility.ts
- src/index.css
- src/main.tsx
- src/services/audioService.ts
- src/services/chatService.ts
- src/services/cloudSyncService.ts
- src/services/memoryService.ts
- src/services/speechDiagnostics.ts
- src/services/speechService.ts
- src/services/supabaseClient.ts
- src/types/desktop.d.ts
- src/types/index.ts
- src/utils/appMode.ts
- src/utils/hindiPronunciation.ts
- src/utils/indusAudio.ts
- src/utils/proactive.ts
- src/utils/settingsNavigation.ts
- src/utils/voiceDelivery.ts
- src/utils/voiceSelection.ts
- src/utils/voiceTiming.ts
- supabase/migrations/20261110000000_luna_user_state.sql
- tests/auth.test.ts
- tests/chatService.test.ts
- tests/cloudSync.test.ts
- tests/credentialManager.test.ts
- tests/desktopServer.test.ts
- tests/fixtures/pronunciationCases.ts
- tests/hindiPronunciation.test.ts
- tests/indusAudio.test.ts
- tests/indusMain.test.ts
- tests/indusQueue.test.ts
- tests/indus_worker_test.py
- tests/kokoro_hindi_phonemizer_test.py
- tests/proactive.test.ts
- tests/pronunciationDataset.test.ts
- tests/pwa.test.ts
- tests/securityHeaders.test.ts
- tests/serverApi.test.ts
- tests/settingsNavigation.test.ts
- tests/speechDiagnostics.test.ts
- tests/voiceSelection.test.ts
- tests/voiceService.test.ts
- tests/voiceTiming.test.ts
- tsconfig.json
- validation/RESULTS.md
- validation/offline-test-guard.mjs
- validation/source-comparison.json
- vite.config.ts

## Owner review required

Review this manifest, source comparison and remaining licensing/runtime/test limitations. No Git initialization or GitHub action is authorized by preparation alone. Private recordings and credentials need a separate protected backup; they are intentionally absent here.
