# Shared legacy-notification cleanup — applied 2026-12-24

The project owner authorized **only** legacy notification cleanup on the shared
Student Supabase project. No other Beta draft or Edge Function was deployed, and
no APK was built.

Migration name: `retire_legacy_static_notifications_only_20261224`.
Exact applied SQL: `supabase/applied/20261224_shared_legacy_notifications_only.sql`
(audit copy; not an instruction to reapply).

## What was changed on the shared server

- Paused (kept recoverable, not deleted) six confirmed old producer cron jobs:
  `student-complete-today-0900-v1`, `student-complete-today-1500-v1`,
  `student-complete-today-2100-v1`, `student-motivation-morning-v1`,
  `student-motivation-evening-v1`, `student-v200-update-reminders-v3`.
- Paused two obsolete cleanup jobs:
  `student-v200-update-push-cleanup-v3` and `student-learning-cleanup-v20`.
- Neutralized known obsolete generating RPCs, installed an exact campaign /
  fingerprint before-insert guard, and a restrictive authenticated SELECT
  policy to hide only retired records. No notification history was physically
  deleted, and already delivered device or queued FCM alerts cannot be recalled
  by SQL.
- Kept the production Oxford vocabulary sender definition and its five active
  cron slots unchanged. The optional alignment to each student's actual
  assigned 20-word batch remains in the separate Beta draft.

## Verification (read-only, after successful migration)

- All eight named retired jobs have `active=false`.
- All five Oxford producer jobs, Oxford retention and standard notification
  retention remain active.
- Pre/post MD5 for `student_send_vocabulary_reminder_v21(text)` is identical.
- The retired-row insert guard is enabled and the historical SELECT filter is present.
- Classifier matched 20 old daily-learning, 21 old app-update and 19 old
  app-update-push rows (60 total), and matched **none** of the 394 daily-vocabulary,
  45 admin-activity, 2 message, 1 post-like or 10 real app-update records.
- Pure classifier tests preserve vocabulary, admin and real message types.
  No synthetic user notifications or push requests were sent.

## Android and repo code cleanup report

In commit `ef6d1b53c39da6af52b33fa05b4b5abf6ea84842` and preceding local-cleanup commit:

- `app/src/main/java/com/student/app/StudentMessagingService.kt` lines 38–43:
  reject exact retired pushes before notification-channel work; lines 127–132
  record provenance for targeted cleanup.
- `app/src/main/java/com/student/app/StudentLegacyNotificationCleanup.kt`
  lines 14–24 click guard, 27–73 targeted cache and receipt filtering,
  76–101 OS notification and badge adjustment.
- `core/data/src/main/java/com/student/core/data/StudentLegacyNotifications.kt`
  lines 13–130 exact retired markers/fingerprints.
- `core/data/src/main/java/com/student/core/data/SupabaseApi.kt` cleanup
  change around 823–840, 910–916, 949–968 and unread fallback around 2632.
- `core/data/src/main/java/com/student/core/data/OfflineStore.kt` 87–102 and
  `feature/home/src/main/java/com/student/feature/home/SmartNotificationState.kt`
  15–30, 69–71 preserve legitimate cache rows.
- `supabase/beta-drafts/20261224_smart_notifications.sql` classifier and feed
  filtering; `supabase/beta-drafts/20261224_retire_legacy_static_notifications.sql`
  contains broader isolated-test vocabulary alignment, not deployed wholesale.
- `supabase/functions/send-push/index.ts` includes a draft guard, but the live
  Edge Function was not replaced: the SQL guard already prevents future
  obsolete producer inserts and avoids changing genuine push payload behavior.
- Historical migrations remain intact for reproducibility; there was no local
  static AlarmManager/WorkManager scheduler to cancel. Existing real version
  update checks remain.

References are to the cleanup commit, not necessarily current line numbers
after additional Beta changes. Native cache/OS cleanup becomes available in
the installed Beta after the owner authorizes its build and installation.
