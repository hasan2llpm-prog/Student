# Smart notifications: Beta validation checklist

Do not apply the SQL draft to the shared Stable database or enable the remote
feature flag until an isolated Beta environment has been approved. The existing
flag is `notifications.smart_feed_enabled` and stays disabled by default.

1. Apply the SQL draft on the isolated test project. Confirm anonymous RPC calls
   cannot read or change notifications; confirm an admin sees only their own feed
   plus eligible broadcasts, not all other users' private notifications.
2. With two independent signed-in test users, generate a post like, post/reel
   comment, comment reply, follow, private chat message and diamond status event.
   The actor name must come from the real profile, with a real image if uploaded.
   The tap must open the correct existing destination. For deleted content the
   row remains readable and explains that the content is unavailable. Text-only
   posts have no image preview; do not invent a thumbnail for them.
3. Add likes and comments from at least three actors on the same post on the
   same Baghdad date. Verify the server groups by event kind and target, uses two
   real actor previews and the exact number of other distinct actors; different
   dates and unrelated targets are separate. Comments show the latest actual
   excerpt, if available.
4. Generate more than 30 grouped rows; scroll and verify the keyset pages are
   15 rows each, newest first, with no duplicate group keys. Equal-timestamp
   events tie-break by notification UUID. Verify day/week/month boundaries in
   Asia/Baghdad.
5. Open the feed online, turn airplane mode on, reopen it; cached rows must be
   immediately available for the same user. Tap a row and then reconnect; pending
   receipts must sync and the unread blue dot must not reappear.
6. While the page is loading, mark a row, then navigate away and back; ensure an
   earlier server response cannot undo the read state and pending receipts survive.
7. Use Mark all; a new event after the last loaded timestamp stays unread. Read a
   broadcast on one user and confirm the other user remains unread. Verify receipts
   in `notification_reads`, not a global broadcast PATCH. Confirm logout and entering
   a different account do not reveal the previous account's cache.

Pre-integration checks: the SQL page query was parsed and planned with a read-only
EXPLAIN against the existing Student schema, with both null and explicit keyset
cursors. This is not an execution or integration test. No SQL draft was applied,
no flag was changed, no test accounts or notification rows were created on the
shared database, and no APK build was run.
