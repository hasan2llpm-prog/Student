# Beta Study Room audio enforcement — deployment prerequisites

**Not enabled or deployed by this source change. Isolated Beta only.** Existing DB room reconciliation remains a one-minute server-clock job, with 90-second presence timeout and four-hour absolute expiry. The room row immediately blocks new authorized operations once expired/closed. A short JWT limits new admission only; it does **not** terminate a connected LiveKit participant.

## Isolated provider

Provision a separate LiveKit project and isolated Supabase project. In the **isolated Beta Edge environment only**, configure:
- `STUDY_LIVEKIT_URL` (HTTPS/WSS), `STUDY_LIVEKIT_API_KEY`, `STUDY_LIVEKIT_API_SECRET` — different from Stable LiveKit environment.
- `STUDY_SUPABASE_PROJECT_URL` — must exactly match that environment's SUPABASE_URL.
- `STUDY_RECONCILE_SECRET` — high entropy random secret (at least 32 chars), never placed in APK, repository, request body, or logs.
- `STUDY_RECONCILE_ENABLED=true` only after tests.

Beta tokens require those Beta provider credentials and actual server-authorized membership identity. Legacy token issuance uses existing LIVEKIT_* settings unchanged. Apply the reviewed SQL to the isolated DB first. Deploy the authorized token edge and the **separate** `study-livekit-reconcile` function only there. The worker implements its own HMAC authentication, so configure gateway JWT verification for this worker only to allow the trusted scheduler's POST. Do not relax JWT verification on the normal token function.

## Trusted scheduler (not provisioned in the draft)

Schedule an authenticated POST every minute (or shorter verified isolated interval) after verifying all tests. Send no room names or member IDs. Header `x-study-timestamp` is current Unix seconds in decimal. Header `x-study-signature` is hex HMAC-SHA256 with STUDY_RECONCILE_SECRET over the UTF-8 string:
`<unix seconds>:student-study-reconcile-beta`.
Worker rejects stale timestamps (>90 seconds), invalid signatures, nonmatching project URL and missing Beta config.

For Supabase pg_cron/pg_net, store scheduler secret in isolated Vault and compute HMAC server-side. Only timestamp/signature are sent; never place a service-role credential or raw signing secret in pg_net headers/queued body. Restrict function/Vault to postgres scheduler role. Do not create schedule on shared project. No scheduling SQL is auto-executed by this draft.

The worker enumerates actual active LiveKit rooms, then uses its server-only service-role RPC to get known matching **Beta DB** room records and valid current audio identities. It removes stale/disallowed identities and forcibly deletes closed/expired rooms. Closed DB rows are retained as tombstones, so any recreated provider room is picked up on a subsequent sweep. Rechecks current snapshots before participant removal, uses unique membership/permission generation IDs, and never modifies unknown names or Stable rooms. Failures are retried on subsequent runs. Provider revocation/reconnect behavior depends on deployment; worker repeatedly reconciles, rather than treating JWT expiry as disconnection.

## Test gate

1. Isolated room, authorized listener role: no publish token; speaker only after approved unique assigned unlocked slot.
2. Remove mic or close/max expiry while participant client does not cooperate: verify provider participant/room disappears on successful scheduled sweep; attempt old token reconnect and verify denied or promptly removed again.
3. Kick/ban/stale presence: verify DB actions denied immediately and provider identity absent after sweep. New authorized join must get a different audio identity.
4. Host exit with every unlocked slot reserved: promoted owner remains listener, cannot publish, can manage.
5. Confirm Stable-provider room untouched and no network call when disabled/missing/incorrect HMAC, project URL or dedicated provider credentials.
6. Fail provider action once; verify next scheduled sweep retries without touching unrelated rooms/files.

**Until the independently authorized worker and secrets are deployed/scheduled, only database access, cooperative app disconnect, and best-effort explicit host End Room provider deletion are enforced. A five/ two-minute token expiry alone cannot terminate an already connected stale participant.** Even with the worker, forced disconnect occurs on first successful sweep; do not promise hard real-time termination during provider/network failure.

Provider references: https://docs.livekit.io/frontends/reference/tokens-grants/ and https://docs.livekit.io/reference/other/roomservice-api/ ; scheduler https://supabase.com/docs/guides/functions/schedule-functions .
