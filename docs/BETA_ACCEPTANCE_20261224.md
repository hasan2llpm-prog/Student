# Student Beta change set — 2026-12-24

This change set is for the `beta-next` source branch. It has not been compiled into an APK. Do not publish a release, trigger a build, or apply any other backend migration without the project owner's separate authorization. Only the explicitly authorized shared legacy-notification cleanup was applied; its exact SQL and read-only verification are documented in SHARED_LEGACY_NOTIFICATION_CLEANUP_20261224.md.

## Implemented source areas

- Auth / keyboard: scroll-safe sign-in, recovery and onboarding; global IME insets; focus controls; bounded avatar JPEG compression.
- Identity and profile: real username availability contract, 19 governorates, account-type request (not a privilege grant), gender, server-timestamped 30-day identity lock, countdown, profile stats, posts/reels grids, profile sharing.
- Settings: installed version/icon, existing internal support, remotely configurable official links and legal documents. If official support/legal details are not configured, do not invent them.
- Messaging: conversation and group previews, read receipts, guarded loading of 20 messages at a time, realtime tail merge, scoped offline history, typing expiry, reply/pin, attachment metadata, authenticated reader/export flows. New Beta attachments use a separate private 20 MiB bucket and time-limited signed URLs; the existing public Stable bucket/legacy references remain unchanged. The group creation fix has a separate RPC and no payment fallback.
- Reader: continuous vertical page/part list; bounded PDF text extraction, DOCX/TXT streaming, page labels, English-to-Arabic word selection, actual local vocabulary, optional network lookup, US/UK TTS and private review list. PDF pages with no extractable text may display as scanned page images; they are not falsely treated as OCR text. Actual APK size and older-device compatibility require a later test.
- Notifications: rich actor/event feed, aggregation, 15-item pagination and private read receipts; no shared broadcast `is_read` PATCH; historic static notification cleanup is restricted to confirmed retired campaigns.
- Study rooms: server-owned timestamps, password/membership checks, heartbeat/presence, host transfer, closing stale/empty rooms, room files and existing LiveKit audio. Closed-room history is retained; LiveKit stale-token/server disconnect behavior requires isolated testing.
- Dynamic feature controls: ACTIVE, HIDDEN, COMING_SOON, SCHEDULED; admin-only writes, server clock, shared websocket plus bounded snapshot fallback and offline settings. Stories are HIDDEN by default; Education and Store are COMING_SOON by default; other currently available features stay ACTIVE. UI flags are not a replacement for server authorization.
- Stories: per-author tray, viewed/unviewed ordering, gradient ring, optional enablement, viewer gestures/timers using existing real story media.
- Games Hub: shared actual Oxford 5000 source, visual/definition guessing, context gaps, listen/spell, and a clearly labeled bot duel; free by default. The licensed WordNet 3.0 subset includes 4,709 matched English definitions, 2,129 genuine exact-word examples and 53 vetted visual noun senses. Word modes use applicable source data rather than inventing missing clues. Optional live friend invite and reward rules require authenticated server verification and isolated deployment. The Guess reward rule is server-capable but disabled, other modes are planned-only for rewards until server-verified. No local wallet credits and no enabled diamond wagering.
- Appearance: central light/dark palette, local appearance preference, Arabic font provider with fallback, accessible vector navigation, adaptive UI surfaces, no change to entitlement/payment logic.

## Backend isolation — do not apply to production

Except for the separately authorized legacy cleanup, no shared schema, Edge Function or game/wallet migration has been applied. The Android Beta and Stable package names differ, but the current Student Supabase project is shared. The new private chat reference format is not understood by old APKs; do not activate it for messages delivered to old clients. A function name containing “beta” is not itself isolation. An isolated environment must be prepared and configured before applying backend drafts. Review migrations against that environment in dependency order:

1. `supabase/beta-drafts/20261224_profile_identity_lock_v2.sql` — review profile field privacy and existing username uniqueness first.
2. `supabase/beta-drafts/20261224_student_chat_beta_v2.sql` followed by `20261224_student_chat_private_media_v1.sql` — group creation, cursors, typing, pins/read receipts, private signed attachments and permissions.
3. `supabase/beta-drafts/20261224_smart_notifications.sql` and its test plan — notification receipt semantics and flag rollout.
4. `supabase/beta-drafts/20261224_live_study_rooms.sql` and the matching `supabase/functions/livekit-room-token/index.ts` — authorization and storage, host delegation, token and room closure.
5. `supabase/beta-drafts/20261224_feature_controls_v1.sql` and its test plan — all 16 feature settings, game-hub/mode visibility, realtime and admin writes.
6. Optional static-campaign vocabulary alignment draft — the narrow shared legacy cleanup is already applied and the current Oxford sender was preserved; do not reapply the full draft automatically.
7. Private Beta chat-media and optional authenticated game/duel/reward drafts — review dependencies and default-off reward/diamond rules.

Do not deploy SQL or the Edge Function simply because source tests succeed. Credentials must come from the configured test environment and never be committed to the repository.

## Before any release (only after explicit build authorization)

- Compile the Beta variant; check Android 24/25/28/36 compatibility and APK size. No Stable build or release.
- New student and requested teacher: valid/duplicate username (including simultaneous claim), profile photo, all governorates, real 30-day server lock; direct PATCH tamper rejected, role does not elevate, legacy profiles do not get stuck.
- Switch light/system/dark themes, font download failure/fallback, small device with keyboard, all text and button contrast; verify no blank cards.
- Two test accounts: create group, send text/file/voice, 45+ messages, load old pages and receive new messages while viewing them, rapid switches, offline reopening, read/typing/pin state, unauthorized group access.
- Reader: real text PDF, PDF with scanned pages, 200+ pages, TXT, DOCX; rapid word taps, offline translation, TTS voice unavailable, save/reopen, memory and disposal; verify PDF dependency packaging and size.
- Notifications: personal and broadcast read receipts, grouping/timezones, pagination, exact deep links, mark-all, offline; verify only retired campaign types are suppressed and today's Oxford vocabulary/admin/real activity are preserved.
- Rooms: public/password-protected join, wrong password, two participants, host leaves/transfer, sudden connection loss/freshness, 4h close, unauthorized file/token attempts, microphone grants and cleanup, authenticated download when reader hidden.
- Admin: save each of four feature states; two devices update without restart; hidden entrypoint/deep link, scheduled expiry, offline cache; ordinary user cannot change flags.
- Stories: unread order, own story, image/video load, tap navigation, pause/resume, video duration progress, dismiss, reaction/reply, repeat visits, no leaked player/timer, defaults hidden.
- Games: all four controls hidden/coming/active, free local mode with no wallet calls, actual word/definition/example/choice content, no broken image, timeout, correct/incorrect, audio and accent fallback, offline and disposal, real friend invite authorization and server timing. Attempt replay/duplicate reward or hint calls with disabled settings; expect no ledger mutation.
- Verify Stable branch metadata and the existing shared backend remain unchanged except the verified legacy-notification cleanup.

## Current verification level

Source comparisons, conflict-free shared-file merges, Git object read-back and selected logic/read-only schema checks are not Android compilation, device testing or deployed migration tests. No claim of a bug-free release is made until these acceptance checks pass. Source QA also found and corrected malformed SQL delimiters, missing requested-role schema/identity privacy, group permission defaults and direct-member pin authorization; private-media and room-stage constraints are staged for isolated verification.
