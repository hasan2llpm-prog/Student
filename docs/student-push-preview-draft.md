# Trusted Android Push (draft, no production deployment)

This draft does **not** re-enable `student_notifications_send_push` or the two disabled follow emitters. The previously verified `notifications-to-push` trigger remains the only enabled notification webhook. Read-only catalog inspection confirms that its Authorization Bearer credential has a service_role JWT claim; the credential itself was never printed/retrieved.

## Deployment order (only after owner authorizes)
1. Run the isolated SQL fixtures and mocked FCM test below. This branch is based on OTA68; room invitation preference and navigation are preserved.
2. Apply `supabase/student-migrations/202612280755_push_payload_privacy.sql`. Confirm authenticated/anon cannot execute `student_push_payload_v1`; service_role can. The existing notifications schema remains unchanged except a default-true `private_message_previews` owner preference. Request-review events use the separate canonical request-event migration and its `student_request_notice_push_v1(uuid)` service-only resolver; if absent or nonmatching, they produce no push. Apply those request-event migrations before enabling request notices.
3. Deploy the reviewed source of `supabase/functions/send-push/index.ts` with the current `verify_jwt=false` configuration. The function itself requires the exact configured `SUPABASE_SERVICE_ROLE_KEY` Bearer value, before reading HTTP body; it rejects every anonymous or arbitrary role claim and looks up the original notification ID via the locked SQL RPC. The established DB webhook is expected to send the injected legacy service key. If the key has ever rotated, replace the existing single trigger's confidential bearer securely, not by allowing anon requests or exposing keys. Probe with an authenticated synthetic UUID that has no DB row and ensure response is `skipped:unavailable` (no Firebase dispatch). Probe unauthorized access with an invalid bearer and expect 401. Never create a real notification as a test without the owner explicitly requesting it.
4. Publish OTA UI only after the backend and authorization checks pass. Do not send a broadcast update notice.
5. Handset test as the owner using a consensual test account: new direct chat, attachment, preview-off, followed user, game/room invitations, click through to the exact destination. Confirm old app retains compatible notification ID semantics; Android uses PRIVATE visibility, honors Android lockscreen settings, and the user's preview-off uses a generic title/body with no actor ID. This does not retroactively erase already delivered notifications.

## Local/offline tests
Run with pinned test dependencies (PGlite and TypeScript) available in the checkout or provide paths.
```sh
STUDENT_PGLITE=/path/to/@electric-sql/pglite/dist/index.js node production-migration/test-student-push-payload.mjs
STUDENT_TS_REQUIRE=/path/to/web/package.json node production-migration/test-student-push-webhook.mjs
```

The PGlite test creates synthetic schema/account/message fixtures in memory, not production; the webhook/FCM test replaces all network transports with mocks. Room invitation resolver accepts the existing `student_rooms_v3` schema, recipient-specific room_invite stored reference, active owner membership and optional room-invites preference. Existing direct/group chat messages use `chat_messages`; attachments have generic labels without filenames, storage paths, or previews. There is no new producer for unrelated legacy social-room messages; this draft only resolves established notification sources and the newly coordinated room invitations. The real handset, service bearer equality and live Firebase transport are intentionally unverified until deployment.
