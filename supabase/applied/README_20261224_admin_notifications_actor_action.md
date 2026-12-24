# Admin notification actor/action source archive — 2026-12-24

These exact two SQL sources were applied atomically in production migration `student_admin_notifications_actor_action_20261224`:

- `20261224_admin_activity_notification_actor_action.sql`
- `20261224_store_admin_notification_actor_action.sql`

The applied change only enriched existing admin notification generators with actual account and action details. Root verified all three generator definitions updated and the existing 394 daily vocabulary notifications unchanged. No historical notification row rewrite, no new notification campaign, no voice/study room change, no wallet change. This is source archival of already-applied server work only; it did not modify or rebuild Student 2.11.1 APK.
