# Physical device checklist (per release candidate)

Copy this file to `docs/release/devices-<date>.md` and fill it in. Record what was actually used; "not tested" is
an acceptable answer, a guess is not.

Release candidate: commit `________` (from `https://forgeload.vercel.app/api/version`)

| | Device 1 | Device 2 |
|---|---|---|
| Phone model | | |
| OS version | | |
| Browser and version | | |
| Installed to home screen (PWA)? | | |
| Light / dark | | |

Mark each: pass, FAIL (with what happened), or not tested.

## Logging and recovery
- [ ] Sign in, start a workout, log 3 sets, finish. History and Progress show exactly those sets.
- [ ] Airplane mode mid-workout: log 2 sets (shown as saved on this device), reconnect: they sync once; Finish works.
- [ ] Lock the screen with sets waiting to sync, wait 2 minutes, unlock: still there, then synced.
- [ ] Close the app completely mid-workout, reopen: workout resumes with every set.
- [ ] Rest timer: start, +15 / -15, pause, resume, skip.
- [ ] Rest timer: pause, lock the phone past the original end time, reopen: still paused with its time.
- [ ] Rest timer in the background (other app open): alert arrives (if notifications on); note the delay.

## Phone behaviour
- [ ] iOS: number keyboard appears for weight and reps; nothing hidden behind the keyboard or the home indicator.
- [ ] Android: Back button from Train, Plan and Settings goes where expected and never loses typed sets.
- [ ] Landscape on Train: usable, nothing cut off.
- [ ] Smallest phone available (320-375 px wide): no sideways scrolling.

## Accessibility
- [ ] VoiceOver (iOS): log a set, answer an effort question, open "How to do it", finish.
- [ ] TalkBack (Android): same.

## Notifications (if offered in this release)
- [ ] Permission denied: the app says so; nothing breaks.
- [ ] Granted: rest alert arrives with the app in the background. Delays seen (seconds): ____, ____, ____
- [ ] Turned off in the app: no further alerts.
- [ ] Revoked in phone settings: the app shows notifications as off.
- [ ] Sign out, then a reminder time passes: no alert for the signed-out account.

## Beginner guidance
- [ ] Someone new to the gym sets up and does the first machine exercise using only "How to do it".

Tester: ________   Date: ________
