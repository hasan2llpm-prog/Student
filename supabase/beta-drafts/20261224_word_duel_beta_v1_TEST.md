# Free Word Duel Beta verification checklist

Apply only to an approved isolated Beta project, after feature-controls v1 with
game_hub and word_duel keys and the existing translated Oxford vocabulary bank.
Do not apply this to the shared live Student database.

- Offline: airplane mode; open hub and start the clearly labelled local bot.
  Questions use genuine shared Oxford words and four unique meanings. Each
  correct answer increments one point, wrong answers add local review items.
  The bot chooses options locally; it is never represented as a real user.
  Timer ends after 60 monotonic seconds. No charge, reward, or wallet mutation.
  Completion records own correct/answered once under its stable game UUID.
- Live: two authenticated users with mutual follows, not blocked or banned.
  Username invitation appears in the actual invitee lobby, can be declined or
  cancelled, and starts only on invitee acceptance. Test single concurrent
  active/pending challenge per account, duplicate taps and expired invitations.
- Both devices receive the same question order and choices, server start/end
  deadline, live player names/scores. Private question/answer tables are not
  readable directly; clients cannot set score, select future questions, submit
  for the opponent or reuse a question with a changed option.
- Reject anonymous, unrelated, blocked and banned callers. Confirm a third
  authenticated account cannot SELECT/subscribe to match rows or invoke
  snapshot/answer RPC for someone else's duel.
- Submit wrong/correct options, duplicate network retry, simultaneous answers,
  too-early/late answers and future question positions. Points must be
  server-calculated from stored selections and finish after 60 seconds.
- Disable game_hub or word_duel while a match is active; subsequent answer
  cannot add points, pending/active match resolves cancelled. A missing key or
  future scheduled key must deny new invitations. Cancel/decline is still safe.
- Test Realtime reconnect and missed events; polling repairs state. If backend
  draft is not deployed or connection fails, UI explains live mode is unavailable
  instead of showing a fictitious opponent or claiming a score.
- Confirm no wallet/diamond tables, wagers or financial reward paths are touched.

Pre-integration read-only checks: 5000 active English/Arabic Oxford entries
present in english_vocabulary (2000 in oxford_5000_words lack translations);
the exact server question generator was executed as a synthetic SELECT only
and returned 40/40 questions with four unique choices and valid answer index.
Synthetic feature state test passed both-active, due scheduled, missing, hidden,
and future-scheduled cases. Dollar quote delimiters checked. Neither migration,
an authenticated multiplayer integration test, nor APK Build was run.
