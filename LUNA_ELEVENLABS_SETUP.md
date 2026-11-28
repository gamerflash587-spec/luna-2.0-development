# ElevenLabs in this source export

V3 uses the existing ElevenLabs v4 route; Gemini remains the text-generation provider. This document describes the current source, not a guarantee of provider availability or account eligibility.

1. Provision the export's development runtime and open its separate profile.
2. Open Settings > Privacy & Security/provider management.
3. Enter the ElevenLabs key and selected Voice ID directly in LUNA, then save. Do not paste either into shared reports or source code.
4. Choose V3 in Voice Settings and explicitly allow cloud voice usage if desired.
5. Only after owner authorization, use one short voice preview. Generation success and audible playback are separate checks.

Authentication, voice permissions, plan restrictions, rate limits and quota errors have distinct recovery paths. A paid_plan_required result cannot be solved by key rotation; stop testing that voice until account/voice eligibility is resolved. Do not buy anything or replace the chosen voice automatically.

V1 Gemini TTS and V2 Inaya remain selectable. The current strict selection must not be described as automatic fallback to another identity. Legacy fallback handling remains in the source, but automatic voice switching is not enabled by this export.

No live account, voice eligibility, credits, current provider model availability or physical audio was tested. No reference recording is included or uploaded. For non-desktop development, blank environment placeholders are provided; restart the server after changing local configuration.
