# Device compatibility of this source export

The app retains the responsive React UI, PWA manifest/service worker and Electron desktop bridge. This export task did not perform real-device or desktop-window testing.

Windows Electron source development uses the isolated launcher described in docs/LOCAL_RUNTIME_SETUP.md. Local Inaya/Kokoro workers require separately provisioned compatible runtimes. Browser speech recognition, microphone permissions, audio autoplay and available system voices differ by browser and operating system. An installed Windows voice is not necessarily exposed by browser speechSynthesis.

Browser/PWA use on desktop and mobile is not a native Android/iOS application. Microphone access generally requires a secure context or localhost. HTTPS, authentication, provider configuration and real-device verification are separate deployment work; no deployment is included or authorized by this export.

No claim is made that macOS/Linux Python voice paths, iOS background audio, mobile microphone behavior or PWA installation have been verified for this export. Existing feature code is retained, but platform verification remains necessary.
