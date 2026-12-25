# Student

Student for Android uses Kotlin and Jetpack Compose. The `web/` directory is a separate web client, not the Android runtime.

- `app/`, `core/`, `feature/`: Android application source
- `supabase/`: database migrations, functions and backend records
- `services/`: auxiliary services
- `web/`: web client
- `docs/`: project documentation; `docs/archive/` contains historical release notes, not current installation instructions.

Android Stable: `com.studentiraq.app`; Beta: `com.studentiraq.app.beta`. Builds and publication are separate approval steps. Validate installation and in-place upgrades on a device before promoting a release or enabling a forced update. Do not unpack old source archives over current code. Historical APKs are kept in GitHub Releases for recovery; Git history retains removed files.

## بالعربي
المستودع يحتوي على تطبيق Student للأندرويد وكود الويب والخادم. اختبر النسخة التجريبية أولاً، ولا تنشر للمستخدمين أو تفعّل تحديثاً إجبارياً قبل موافقة المالك والتحقق من التثبيت. الوثائق القديمة للأرشيف فقط وليست خطوات نشر حالية.
