# Student — لوحة الإدارة الجديدة (Web)

## Integration and rollout

- Entry point: the existing web application at `/#admin`; existing sign-in remains the entry point. An admin can also open the menu on desktop or the admin icon on mobile.
- Strict server gate: `student_is_dashboard_admin_v1()`. Authentication/authorization is rechecked on mount, focus and every 20s; each admin RPC independently enforces authorization. No service-role credentials are used by this console.
- All mutations use the additive administration RPC contracts, with exact feature revision tokens and stable per-operation UUIDs for money, moderation, catalog and notification actions. Production SQL must be applied and verified before replacing the live UI. The branch does not deploy itself.
- Admin event subscription: `student_admin_client_events_v1`, scope admin only, with 20-second polling fallback. The web admin console does not contain the native user-app listener implementation.
- Catalog images use the existing `store-media` product-image bucket and the authorized admin-catalog upload path. Recharge proofs use `student-recharge-proof-v1` signed URLs, admin-only, 60s. If a legacy request has no receipt image, it displays its actual payment reference and says no receipt is attached.
- Product/archive operations preserve history; generic product editing is not presented for special entitlement products. Task choices use the existing verified server conditions; reader-page rewards are not represented as real automated tasks because no trusted reader counter is available yet.
- Notification cleanup requires a server preview and separate confirmation, and is limited to retired actor-null static notifications; it preserves daily vocabulary, real activity and administrative announcements.
- **No voice/study room changes:** excluded from the feature editor and from every endpoint and UI action. Native admin/room controls and student-facing behavior are not changed by this web branch.

## Tests (isolated)

`pnpm install --frozen-lockfile` and `pnpm build` completed before the user's later no-build instruction. TypeScript and Vite compiled successfully. Browser smoke test `tests/admin-console.smoke.cjs` passed with desktop and 390px mobile viewports using temporary headless Chromium. Every backend HTTP and WebSocket connection is intercepted with synthetic test responses; this is UI/contract verification, not claimed production integration.

To repeat when authorized: install the test browser with `pnpm exec playwright install chromium --only-shell`, build the web client, start `pnpm preview --host 127.0.0.1 --port 4175`, then run `pnpm test:admin` in the same network environment. `CHROMIUM_EXECUTABLE` may point to an existing compatible local test browser.

Covered: strict role denial, room exclusion, feature concurrency token, server-side user filters, wallet amount and UUID, catalog image upload target, all data sections, private proof signing TTL, recharge approval, moderation, cleanup preview/confirmation, official notice, dark mode, accessible mobile section navigation and modal, and no horizontal overflow.

Actual Supabase admin authorization, production mutations, native listener behavior, service publication permissions, and Cloudflare deployment must be verified separately before release. The new web admin replaces only the old web AdminView; the native admin is managed as a separate candidate.

