# R-01: Finish reports the workout it actually saved

Branch `r01-finish-counts`, from `main` at `bfc8137` (PR #3 merged; same tree as the audited candidate `c4feb59`).
Reproduced on that build before any change. Write tests ran locally against the stand-in database (seed `ux`: one
lift in two blocks, 1 + 2 prescribed sets, after one finished workout).

## Cause

`finishWorkout` (`app/log/page.tsx`) is a closure. After it waits for saves (`settle`, added in UX-01), it still used
`rows`, `doneCount`, `orphans`, `exercises` and `deload` from the render where Finish was tapped. Sets logged or
corrected during "Saving…" were saved but left out of the skip prompt and the summary. Only the Finish button was
disabled while waiting.

## Change

- **One set of rows for finishing.** After the wait, the prompt and summary are built from the workout as it is then
  (a ref kept in step with `rows`, `orphans`, `exercises`, `deload`). Sets logged or corrected during the wait are
  accepted and counted.
- **No changes after the count.** From the moment the lifter confirms until the summary, set entry, set correction and
  the Deload switch pause visibly: the button reads "Finishing…", the exercises are dimmed and inert, and a status line
  says "Finishing your workout. Logging is paused for a moment." Anything still pending is sent before the workout is
  marked finished.
- **Nothing lost if it fails.** If closing fails, the pause ends, the error shows and the workout is editable. Cancel
  at the prompt returns to the workout unchanged. A rejected save still holds Finish with Retry (UX-01).
- `settle` also sends a set logged during its last sync instead of reporting "still saving".

## Results

Same script (`tests/e2e/r01-finish.cjs`) on `main` and on this branch. The gate's 8 R-01 checks: 5/8 on `main` (Cancel,
Retry, failed closing, plain Finish and no page errors already worked), 8/8 here. The full UI gate is 63/63 here (41
earlier checks for the FL fixes, 14 for UX-01/02/03/17, 8 for R-01). Unit tests 401/401.

| Case | `main` | this branch | Saved (both) |
|---|---|---|---|
| 90 × 5 (save held 5 s), Finish, 60 × 10 during "Saving…" | prompt "2 sets … skipped"; summary **1 set, 450 lb** | prompt "1 set … skipped"; summary **2 sets, 1,050 lb** | 2 sets, 1,050 lb; History after reload lists both |
| 90 × 5 corrected to 90 × 3 during "Saving…" | summary 3 sets, **1,590 lb** | summary 3 sets, **1,410 lb** | 90 × 3, 60 × 10, 60 × 9 = 1,410 lb; History shows 90 × 3, no 90 × 5 |
| Cancel at the prompt | editable, 2 sets kept | same | Finish later: 3 sets, 1,590 lb |
| Rejected save | held with Retry; Retry then Finish works | same | 1 set |
| Log during "Finishing…" (closing held 3 s) | no pause | button "Finishing…", notice shown, Log set blocked | 1 set, matches the summary |
| Closing fails | error, editable, Finish again works | same | 2 sets, 1,050 lb |
| Ordinary Finish | one tap, no prompt, 3 sets, 1,590 lb | same | 3 sets |

Reported sequence, summary on `main` and on this branch, and the pause while closing:

![main](r01/before-during-summary.jpg) ![this branch](r01/after-during-summary.jpg) ![closing](r01/after-pause-closing.jpg)

## Still needs a physical phone

- The same sequence with real taps on a slow connection: logging a set while "Saving…", and the "Finishing…" pause.
- VoiceOver and TalkBack announcing the pause notice and the dimmed workout as unavailable.
