# Dynamic Beta feature controls: validation checklist

Do not apply `20261224_feature_controls_v1.sql` to the shared Stable database.
After approval, use an isolated Beta Supabase project and the Beta app build.

- Confirm the sixteen default rows: Stories and game-diamonds hidden, Education and Store coming soon,
  and all other features (including four free games and the hub) active. Reapply the draft in the isolated environment and verify
  existing settings are not overwritten.
- Anonymous callers cannot read or write feature settings. Authenticated non-admin
  accounts can fetch the snapshot but cannot PATCH rows, insert rows or invoke
  admin save successfully. Admin can save each state on each feature. Stale
  expected_updated_at must cause a conflict instead of overriding another admin.
- Sign into two Beta devices. Switch a feature to Hidden. The second device loses
  the entry in menus, feed, profile, and bottom navigation without restart; an
  already-open corresponding screen stops exposing controls. Try a direct deep
  link to confirm it cannot bypass the guard.
- Set Coming Soon with Arabic custom message; tap the feature and verify the small
  modal displays the actual message without loading the underlying screen.
- Choose Scheduled, date and exact time in Asia/Baghdad. Confirm the modal shows
  days/hours/minutes/seconds and UTC timestamp equals the same instant. At the
  launch time, it becomes Active automatically even with no app restart.
- Test the schedule around midnight, after a device wall-clock change while
  online, after app suspension, and after reconnecting.
- Cache a hidden feature and disconnect a device. Reopen the app and check cached
  status is still enforced. Reconnect while another admin changes a state and
  confirm missed events are repaired by snapshot refresh. A different account
  must load its own cache or documented defaults, not another account's cache.
- Disconnect/Reconnect Realtime; a long-lived subscription uses Phoenix heartbeat
  and reconnects with bounded delay. Only the currently visible launch popup
  updates per second; no per-screen timer or repeated feed downloads.
- Verify all four game tiles independently obey visibility rules. With game-diamonds disabled, no game wallet operations occur. Admin reward rule defaults are disabled and zero; unsupported modes cannot enable server rewards.
- Verify Stable's legacy feature flags and existing UI remain untouched.

Pre-integration checks: read-only inspection confirmed `supabase_realtime`
publication exists and the existing admin helper checks the signed-in JWT user
against the actual admin profile role. A synthetic SELECT confirmed the snapshot
JSON and Baghdad-to-UTC conversion (2026-12-25 00:00 +03 → 2026-12-24 21:00 UTC).
No database migration, publication update, authenticated role write, APK build,
or runtime UI test has been performed.
