# LUNA source architecture

React and TypeScript render Chat, Talk, setup, categorized Settings, memory and account controls. Vite hosts development assets and mounts the Express API. The standalone Express entry serves production frontend output when separately configured.

Gemini generates conversation text through the backend. Streaming text and queued sentence speech are retained. Provider keys are held in the backend/main-process boundary; Electron uses context isolation, disabled renderer Node integration, a restricted preload bridge and safeStorage. Browser mode relies on server-side configuration, not renderer credential storage.

Voice selection keeps V1 Gemini/Leda, V2 local Indus/Inaya and V3 ElevenLabs v4 distinct. Existing strict-provider, consent, interruption and queue controls are unchanged. Kokoro's modular worker remains present as an optional existing local capability, not a new default. Model files and Python runtimes must be provisioned separately.

Local conversation/profile/persona/memory state uses browser storage. Provider credentials do not use that storage. Supabase authentication and optional per-user synchronization use the included row-level-security migration and optimistic revision/conflict handling. No database, account or remote was provisioned during export.

The development listening lab now imports an empty typed catalog instead of private historical recordings and results. It explicitly reports missing samples. The recorder-independent playback logic remains. The source export begins with a neutral display name and omits the original owner-specific seeded memory and legacy owner-data reset. The remaining personality instructions, core conversation behavior and three-voice selection logic are preserved.

Main areas: src/App.tsx; src/components; src/services; server; electron/main.cjs; electron/preload.cjs; electron/*_worker.py; supabase/migrations; public/manifest.json and public/sw.js.
