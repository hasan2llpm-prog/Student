# Student Admin v2 — isolated beta acceptance checklist
Base: stable-candidate-v2.11.0 (11dc7fd51e859e89a690c7cc3c09208700b7543d).
No deployment or APK build is performed by this change. Apply the feature controls draft first on an isolated Supabase database, then this admin draft. The new UI is not a production release.
## Acceptance gates (not yet run)
- Verify every RPC against the isolated schema, including role checks, invalid input and rollback. Test an ordinary user and a banned admin cannot invoke administrative RPCs.
- Verify wallet credit/debit balances and duplicate operation IDs, concurrent payment approvals, protected admin accounts.
- Verify remote labels, hidden/coming-soon states and countdown through the user app; verify reconnect and cached state.
- Verify store/product/package/task CRUD, account refresh, and notification retention using Baghdad time.
- Test post/reel/message reports while preserving access controls and audit data.
- Verify network telemetry contains no request data or private content.
- Remaining: signed private receipt upload and viewing, package image rendering if absent, audio server removal/monitor permissions, real-time forced JWT invalidation and RLS enforcement for banned sessions across every endpoint, dedicated browser desktop admin, independent dictionary policy, notification retention preference.
- No destructive actions may be executed on production without approval.
