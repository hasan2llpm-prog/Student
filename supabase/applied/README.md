# Student Stable 2.11.0 production change record (2026-12-24)

This directory is an audit archive, not a migration runner. These exact reviewed SQL snapshots were authorized and applied to the existing production database; do not replay them blindly. The identity application additionally used a 5-second lock timeout and a 90-second statement timeout around the reviewed SQL. The snapshots retain their original review comments and exact Git blob contents.

## Applied SQL
- `20261224_stage1_additive.sql` — reviewed production additive stage 1; respects the original legacy paths and data.
- `20261224_group_creation_v3_quoted.sql` — immediately revoked v2 execution to prevent older publicly distributed Beta clients with the free-creation label silently charging verified users; v3 accepts an explicit expected price and rejects a changed price before debit. Admin creation remains free and non-admin creation follows the configured price and eligibility.
- `20261224_smart_notifications.sql` — additive smart notifications, receipt scopes and indexes; no destructive notification reset.
- `20261224_identity_v2_compatibility.sql` — new accounts use required identity and 30-day lock; existing profiles were grandfathered so incomplete legacy accounts are not blocked. No teacher privilege escalation.

The new Store feature flag was restored to ACTIVE after validation to preserve the working legacy store. Existing account and content records were retained. Game diamond rewards remain disabled by default. Provider-dependent Live Study Rooms remain COMING_SOON; the old client room system is not overwritten. New private chat attachment creation and forwarding remain fail-closed until the private storage/provider and all-member client capability handshake can be verified; authorized legacy attachments remain readable. Do not make the private object bucket public. Release did not alter those held features or require immediate installation.

## Verified release

- Stable package: `com.studentiraq.app`; versionCode 51; versionName 2.11.0.
- Signed source commit: `11dc7fd51e859e89a690c7cc3c09208700b7543d`; [signed candidate run 51650675829](https://github.com/hasan2llpm-prog/Student/actions/runs/51650675829).
- Three JUnit identity regression test cases, Stable Kotlin compilation, Stable lint, signed APK/AAB packaging and APK verification passed. The actual app tap-to-create path, Android install/update, login, push and real charged group creation were not device-tested; no chargeable production test group was created.
- Production signature SHA-256: `a0741484437a9fb8f7965e80946c28797e5c3e33584361892d33dfd612a77115`, exact same certificate/package as the released v2.10.2 (code 46) and historical v2.0.0 (code 21). Current optional auto-download is implemented by the modern original app; old code 21 automatic update behavior has not been device-tested.
- [Release v2.11.0](https://github.com/hasan2llpm-prog/Student/releases/tag/v2.11.0), [public APK direct download](https://github.com/hasan2llpm-prog/Student/releases/download/v2.11.0/Student-v2.11.0.apk).
- APK 182,259,029 bytes, SHA-256 `b1e0983431f0f010b73061af28b917920558171fda1a06da80a089e192983d94`. Anonymous full-download digest verified by [publication run 51651963230](https://github.com/hasan2llpm-prog/Student/actions/runs/51651963230); anonymous HEAD returned HTTP 200 + APK MIME + exact length.
- AAB SHA-256 `36c92fc762676c2ca7954494017d247602188e01e9c83c3b931d40253e7183ac`.
- The versioned release `update.json` explicitly uses forceUpdate=false and minimumVersionCode=0. Do not use the retired historical Stable publication workflows or auto-sync endpoint blindly. This documentation commit does not change the released artifact, runtime remote config, production database, or main branch.

## Runtime rollout record

Following successful anonymous APK verification, the owner-approved production runtime update row was set and then read back via the database/API: `latest_version_code = 51`, `minimum_version_code = 0`, `force_update = false`, `apk_url = https://github.com/hasan2llpm-prog/Student/releases/download/v2.11.0/Student-v2.11.0.apk`. No other runtime config fields were changed. Existing clients may download the optional update when their updater supports it; Android still requires user installation approval. No other production mutation is performed by this source archive.
