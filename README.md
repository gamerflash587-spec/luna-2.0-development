# LUNA 2.0 — sanitized source review copy

This is a local source export, not a release or a new installation. No Git history, credentials, personal recordings, saved conversations, model weights or dependencies are included. Review GITHUB_EXPORT_MANIFEST.md before any Git initialization or upload. No open-source licence is granted for LUNA by this export.

## Development after owner approval to provision dependencies

Use Node 24.15.0 and the npm lockfile. From this export directory:

```powershell
npm ci
npm run lint
npm test
npm run build
```

These are future setup commands. No dependencies were installed while preparing this export. The validation report explains the read-only reuse of an existing installation. A clean-machine install has not been tested.

For browser source development, use `npm run dev -- --port 3019`. For Windows Electron source development, use `npm run electron:source`. The latter uses the lockfile's Electron 45.2.3, loopback port 3018, and a distinct development profile. It never launches the installed LUNA. See docs/LOCAL_RUNTIME_SETUP.md before starting it.

Do not use `npm run electron:dev` for this review: that older command runs the desktop bundle build. Do not run package:win, package:win:dir or build:desktop without separate approval. No EXE is needed to review this source.

## Configuration

Desktop: enter provider credentials directly in Setup or Settings. The preload/main-process/backend bridge persists keys using Electron safeStorage; saved values are not returned in full to the renderer. This export has no real keys. Cloud previews require explicit consent and may consume quota.

Browser mode: configure server-owned credentials in a local ignored environment file. Never put Gemini or ElevenLabs secrets in VITE_ variables. The .env.example contains blank placeholders only. Browser account/sync configuration remains optional and requires a separately configured Supabase project.

The original Gemini/Leda V1, Inaya V2 and ElevenLabs v4 V3 routes are retained. V2 remains the default for legacy local/Auto profiles. Switching is explicit; cloud consent and strict-provider behavior are preserved. No real provider connection or physical playback was verified in this export task.

See docs/TESTING.md, docs/LOCAL_RUNTIME_SETUP.md, docs/THIRD_PARTY_NOTICES.md and validation/RESULTS.md.
