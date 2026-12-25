# Student Capacitor Preview — clean Android shell
This isolated branch contains the current Student Lab web application and a fresh Capacitor Android shell. It does **not** contain or build legacy Android source. It does not change the production database, existing users, rooms, or the old APK updater.

## Preview vs stable
- Preview package: `com.studentiraq.app.capacitorpreview`; installs alongside the old app. It connects only to Student Lab.
- The signing workflow reuses the already-authorized GitHub signing secrets and verifies the known APK certificate. It uploads an artifact only; it does not create a public release or push a mandatory update.
- Production package is `com.studentiraq.app`. A later native candidate must use that package, the original certificate, and a versionCode higher than every distributed version. Production backend compatibility and actual in-place device installation must be tested before release. A new WebView cannot automatically read Kotlin-stored sessions; preserve the old data and use an authenticated migration or request one login if necessary. Never clear app data.
- The bundled Oxford source has precisely 5,000 entries and matches the previous JSON byte-for-byte. Vocabulary is cached in IndexedDB; translation uses native Google ML Kit after Wi-Fi model download, with a clearly labeled dictionary fallback. No production educational progress is migrated yet.
- The original Firebase public client configuration is reused programmatically. Native token registration is isolated to Student Lab, not the production token table. Real remote test delivery requires a properly authorized Firebase sender credential in the lab. Never put a service-account private key in the app or repository.

## Build
1. Open this branch in a terminal and run `cd web; pnpm install --frozen-lockfile`.
2. Run `pnpm build:mobile; pnpm exec cap sync android`.
3. Android Studio / CI needs Android SDK 36 and JDK 21. The preview workflow verifies the signed APK and package.
4. Keep `STUDENT_KEYSTORE_B64`, `STUDENT_KEYSTORE_PASSWORD`, `STUDENT_KEY_ALIAS`, and `STUDENT_KEY_PASSWORD` in GitHub Actions secrets only. Do not upload a keystore or its password to a public repository.

## Silent preview OTA
- On every app start/resume the shell checks a signed HTTPS `version.json` from the dedicated `student-ota-preview` branch. The native code verifies the APK signer's public key, channel, package, compatible native version, per-file SHA-256, byte sizes and paths. No server URL is used as the main page.
- Unchanged files are reused from the installed local bundle; only absent or changed content-addressed files are downloaded. The complete new bundle stages atomically and activates on the next cold start. A missing/invalid update preserves the current bundle. If the next launch does not acknowledge a successful render, the previous healthy bundle is retained.
- To publish a web-only preview change, review and push the clean preview source to the **capacitor-ota-source** branch. That workflow builds web files only, signs the manifest using the authorized CI keystore, and updates the isolated preview data branch. It never builds or releases another APK.
- Do not publish native/plugin changes through OTA; native changes require a new APK. For stable use a separate protected OTA signing key/channel and explicit approval; this preview cannot target the old APK.
- The signing key remains in CI. The update branch stores only signed manifest and web asset bytes.
