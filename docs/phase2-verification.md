# Phase 2 verification: device data belongs to one account (FL-05, FL-08, onboarding drafts)

Date: 2026-12-10. Database: forgeload-dev (lwngtnwpycohbqimwqoh). Production was not touched. No migration.
Deployment: branch `phase2-owner-fencing` pushed to `dev`; the preview's compiled Supabase host was checked
to be forgeload-dev only (no production host in any bundle) before any sign-in.
Accounts (disposable, dev only): A = leslieadjei+fl01qa@yahoo.com (plan "FL-01 QA", lb),
B = leslieadjei+fl02b@yahoo.com (new, no plan). Passwords typed by the account owner, not by the agent.
"Offline" was simulated inside the page by failing write requests to the REST API (reads untouched) until
the next full page load. Sign-out does a full page load, so the patch ends there.

## Before (local, main 90b912e, two accounts on a stand-in database with the same ownership rules)

| Step | Result |
|---|---|
| A logs a set offline, signs out, B signs in | A's queue sent with B's login: A's log rejected by ownership rules ("rejected"), set and effort stuck behind it |
| Update/delete ops for another account | acknowledged with 0 rows changed (silent loss) |
| Sign-out | no notification detach call |
| B opens onboarding after A left a draft | lands on "Any known injuries?" with A's "left knee ACL reconstruction" filled in |

## After (forgeload-dev, real login, built-in browser)

| # | Step | Screen / device | forgeload-dev |
|---|---|---|---|
| 1 | B creates account, starts onboarding, types injury "QA-B right wrist sprain" | draft stored as `fl-u:<B>:start` | |
| 2 | B signs out (Settings) | draft and login token removed; only `fl-device-id` left | |
| 3 | A signs in | no B keys on the device; A's unit loaded | |
| 4 | A starts workout, logs block 1 set 1 85x6 while writes fail | "Offline. 1 set is saved on this device and will sync when you reconnect."; queue `fl-outbox-<A>` = log + set | 0 logs for the workout |
| 5 | A taps Finish | blocked: "1 set is saved on this device but not on your account yet. Reconnect, then tap Finish again. Nothing is lost." | workout still open |
| 6 | A signs out | warning shown first; workout draft and rest timer removed; A's queue kept under A; rest alert cancelled as A while still signed in | still 0 logs |
| 7 | B signs in | B's home; A's queue unchanged; no exercise log/set requests | B: 0 sessions, 0 logs, 0 sets |
| 8 | B refreshes, opens Train | "You do not have a plan yet"; nothing of A's shown; A's queue unchanged; no writes | unchanged |
| 9 | Second tab opened as B; B signs out in tab 1 | tab 2 goes to the sign-in screen by itself | |
| 10 | A signs in (tab 1) | tab 2 switches to A's home by itself; A's queue empties | 1 log (A, block 1 occurrence, sort_order 0) with 1 set 85x6, owned by A |
| 11 | A resumes and taps Finish | succeeds once: 1 exercise, 1 set, 510 lb, new record 85x6 | workout completed; still 1 log, 1 set; B still 0 rows |

Also: 0 push subscriptions exist for A or B (notifications were never turned on in this run; see below).

## Verified locally only (stand-in database)

- Storage refused (private mode / full): account unit stays kg for a kg account, the set saves, and the page says
  "This browser is not keeping an offline copy (private mode or storage full). Stay connected while you log."
- A sync run in flight when the account changes only updates its own owner's stored queue (unit test).
- Another tab signs in B between two sends: the second send is stopped and kept for A (unit test).
- Sign-out calls the notification `unsubscribe` as the signing-out account while still authenticated.

## Not verified

- A real phone receiving (or not receiving) notifications after sign-out. The built-in browser cannot grant
  notification permission, so no subscription row was created on dev. A notification already sent to the phone
  before sign-out cannot be recalled.
- Pre-update shared device data is handed to the first account that signs in after the update. On a shared
  device that could be the wrong person; onboarding drafts (which can hold injury notes) are dropped rather than
  handed over.

## Device-wide preferences (intentionally shared by everyone on this browser)

Theme, Focus mode, rest-timer beep, device id, the recovery flag, the design-preview flag, the storage probe,
and which account this device's notifications are bound to (`fl-push-bound`). Everything else is filed per account.
