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

## Follow-up: undo and Discard during Finish (13 Dec)

Independent testing confirmed the fix (2 sets / 1,050 lb in the summary and in History after reload) and found two
edge cases, both reproduced on `3a2f2a5`:

| Case | `3a2f2a5` | now |
|---|---|---|
| Log one set (save held 5 s), Finish, undo it during "Saving…" | prompt "3 sets … skipped"; confirming finished a workout with 0 sets ("Workout done", 0 sets; empty workout in History) | "No sets are logged. Discard this workout?" Cancel: editable workout, nothing stored, and a later Finish works (1 set, 600 lb). Discard: workout removed, no summary, History unchanged |
| Discard during "Finishing…" (closing held 4 s) | Discard tappable; confirming deleted the workout but the app showed "Workout done, 1 set / 450 lb" | Discard disabled during "Saving…" and "Finishing…"; the workout finishes with its set and is in History |
| Finish while discarding (delete held 3 s) | Finish tappable; summary shown for a deleted workout | Finish disabled ("Discarding…"); workout removed, no summary |
| Closing fails | error, editable, Discard enabled | same; Discard then removes the workout |

Changes: after the wait, Finish rechecks whether any logged sets remain (sets in blocks and legacy sets shown under
"Also saved in this workout"); if none, it shows the existing discard prompt instead of finishing. Finish and Discard
exclude each other (both buttons disabled and both functions refusing while the other runs); a failed close ends the
pause and re-enables editing and Discard.

The legacy-set part of the emptiness check is covered by the code path (orphan sets count as logged, as in the summary)
but not by its own browser fixture.

## Results

Same script (`tests/e2e/r01-finish.cjs`) on `main`, on `3a2f2a5` and on this branch. The gate's R-01 checks: 5/8 of the
first eight on `main`; 9/13 on `3a2f2a5` (the 4 undo/Discard checks fail); 13/13 here. Unit tests 401/401.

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
