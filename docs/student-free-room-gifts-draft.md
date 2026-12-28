# Free room gift allowance (draft)
- Default 5,000,000 non-cash points for active completed accounts: a recent server-timed foreground heartbeat (5-minute window), valid non-banned account, no registered educational bot. No legacy profile edit can award a bonus. Active users receive the allowance on their next heartbeat; wallet/send also lazily guarantees initial allocation.
- Separate private balance and cumulative grant count, independent of task-earned room gift points, XP, legacy diamonds, store/paid balances. Free funding recorded on each actual gift receipt. No transfer, conversion, real benefit, cash-out or recipient balance increase. Existing gift receipt/room realtime hint and 6/minute send limit retained.
- Exact-once per sender advisory transaction lock, conditional upsert only at zero, gift request UUID existing idempotency. At most one subsequent allowance can contribute to a single gift crossing depletion; failure rolls the whole transaction back. Refill at zero; no credit on repeated heartbeat or RPC retry.
- Admin `خزنة النقاط والهدايا` controls eligibility feature switch and next-refill amount (default 5M; allowed 1–50M). Disable immediately freezes free allowance spending; earned points remain usable. Changing amount applies to next refill, does not add to existing free balance. Uses existing owner authorization and admin audit.
- The vault shows earned/free balances and collected/spent stats separately. When disabled/inactive, displayed free available balance is zero.
- Existing auth-scoped treasury/send/admin endpoints are retained. Migration is additive except CREATE OR REPLACE of existing three functions; applied after existing room-gift and presence migrations. No production execution or APK/OTA publication has occurred. No notification send or live account test was performed. 
## Verify
Apply `supabase/student-migrations/202612280815_free_room_gift_allowance.sql` only after review and explicit approval.
```sh
STUDENT_PGLITE=/path/to/@electric-sql/pglite/dist/index.js node production-migration/test-student-free-room-gifts.mjs
cd web
STUDENT_TS_REQUIRE=$PWD/package.json STUDENT_JSDOM=/path/to/test-deps/package.json node scripts/test-free-room-gifts-ui.mjs
```
SQL fixtures test legacy rewards, default initial/refill, repeated heartbeat and same request burst, disabled/inactive/incomplete/bot/banned users, recipient isolation, authorization, changed amount, and idempotency. PGlite's single connection serializes parallel calls; true multi-session production contention is not exercised; existing same advisory lock and transactional conditional upsert are the independent concurrency controls. React test mounts actual components with mocked RPC and checks separate balances, real send RPC, and owner form payload.
