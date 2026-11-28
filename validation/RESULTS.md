# Export validation results

Validation performed 2026-11-26; preservation and final inventory checked 2026-11-28. The finalization pause did not require application changes or repeating unchanged tests.

- TypeScript check: PASS using the existing TypeScript 7.0.2 installation read-only and temporary dependency resolution. The export's files were checked; no dependency install or original-project write occurred.
- Node tests: 219 total; 173 passed; 0 failed; 46 explicitly skipped. Forty-four need generated Inaya WAVs; two refer to deliberately held private-recording helpers. No skipped test is counted as verified.
- Python: 5 Indus worker tests passed; 10 Kokoro G2P tests passed using existing isolated Python environments with bytecode writing disabled. No model inference or speaker test was performed.
- Frontend production build: PASS using existing Vite dependencies read-only, empty configuration and temporary output inside this export. Large JavaScript chunk warning remains (over 500 kB); it is not a build failure. No desktop bundle, EXE or installer was built.
- Export launcher PowerShell parsing: 0 errors. The launcher and actual Electron window were NOT run in this task.
- Dependency consistency: package.json dependencies/devDependencies match the npm lockfile root and each direct dependency has a resolved lock entry.
- Template review: all 11 .env.example fields are blank placeholders; no real environment file was read or copied.
- Secret/privacy scan: no matches for checked provider-key formats, private-key blocks, URL-embedded passwords, personal absolute paths or known owner/profile identifiers in the deliverable source/documents. Synthetic keys used by unit tests remain test fixtures. This is bounded static detection, not a guarantee against every secret format.
- Exclusions: no Git metadata, node_modules, recordings, model weights, EXEs, private screenshots, credentials or user profiles in the deliverable inventory. Newly generated scratch output is removed after recording these results.
- Original preservation: all 95 copied-source baseline hashes match on 2026-11-28; branch/HEAD and 25 modified tracked files, 59 untracked entries/837 files remain unchanged. The earlier preparation check also matched 97 candidate hashes, Git refs/status and path inventories. No running application process was stopped or restarted.

## Intermediate issues

The first validation command used a Windows backslash import spelling; it was corrected. Borrowed dependency resolution needed explicit declaration-file mapping. The first executable test run exposed two held-helper tests; these are now transparently skipped rather than removed. Type checking found private evidence imports in the listening lab; the export now has an empty typed catalog and honest missing-sample UI. The temporary build runner needed Vite's normal config-directory context. No original-project change was required.

## Not verified

Fresh npm installation, fresh Python environment reconstruction, upstream package availability, the optional generated-audio corpus, actual Electron launch of this export, live Gemini/ElevenLabs requests, account/voice eligibility, microphone input, physical speakers, audio quality, hosting and full redistribution licence compliance. No network vulnerability audit was run. No claim of a fully reproducible clean-machine environment is made.
