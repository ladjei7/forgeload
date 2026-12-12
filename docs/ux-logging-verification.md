# Logging a set you can trust: UX-01, UX-02, UX-03, UX-17

Branch `ux-logging-trust`, from `main` at `7043dff` (the latest integrated code: Phases 1–6 and high-to-low targets).
The `dev` branch is stale at `2d700e1`, the audit's baseline, 13 commits behind `main`, and the dev preview alias still
serves that commit. All four issues were reproduced on `main` before any change: none had been fixed since the audit.

Write-based tests ran locally against the stand-in database (`tests/e2e/pgmock.cjs`, seed `ux`: one lift in two blocks
after one finished workout). The PR's own Vercel preview is checked by CI's hosted job (commit and forgeload-dev, schema,
signed-in pass) before anyone uses it.

## Results

Same script (`tests/e2e/ux-logging.cjs`), same steps, on `main` and on this branch. CI gate checks: 3/14 pass on `main`
(Retry after a rejected set, keyboard toggling and no page errors already worked), 14/14 on this branch. The full UI
gate is 55/55 on this branch (the 41 earlier checks protect the FL fixes); unit tests 401/401.

### UX-17 · fast confirmation

| Yes tapped after Done | `main` | this branch |
|---|---|---|
| 0, 100, 300, 599, 600 ms | not logged (0 of 3) | logged once, survives reload |
| 900 ms | logged once | logged once |
| Yes tapped 3 times quickly | **not logged** | logged once, never undone |
| ✓ tapped twice quickly (untouched suggestion) | prompt stays, nothing logged | same (a double tap is not consent) |
| Change | logs nothing | logs nothing |

Cause: the 600 ms double-tap guard was stamped when the prompt opened, so the separate Yes button within 600 ms was
dropped. Now (`app/lib/tapGuard.ts`) opening the prompt and answering it are different actions: the guard starts at a
commit (log or undo), a second ✓ within 600 ms of opening the prompt is still ignored, Yes never undoes a set, and in
Focus a double tap on the big button cannot log the next set as well. Exact boundaries (599/600 ms) are unit-tested in
`tests/tapGuard.test.ts`; the browser test taps at the listed delays.

![before](ux/evidence/before-confirm-300ms.jpg) ![after](ux/evidence/after-confirm-300ms.jpg)

### UX-01 · save status

| Case | `main` | this branch |
|---|---|---|
| Finish tapped while the set is still being acknowledged | "Reconnect, then tap Finish again" stays, next to "✓ All sets saved to your account"; not finished | Finish shows "Saving…", waits for the set, then the summary |
| Acknowledgement slower than Finish waits (12 s) | (same as above) | "Not finished yet: 1 set is still saving…", then it clears by itself when the set lands, with no tap |
| Server rejects the set | Retry offered | Retry offered; warning points to it; nothing finished until saved |
| Focus, offline, all sets of the exercise logged | "✓ All sets saved for this exercise" while the set is only on the device | "All sets logged. One is saved on this device and will sync when you reconnect." |

Cause: when a sync was already running (the set just logged), the outbox answered Finish with "not done", and the
warning was fixed text that nothing cleared. Now Finish waits for the running sync (up to 8 s), and the warning is
drawn from the live queue, so it disappears as soon as nothing for the workout is pending. Focus's per-exercise line
uses the same states as the top status (saving / on this device / failed / saved to your account). The "0 sets" wording
for non-set details is gone. Incomplete workouts still ask before skipping sets.

![before](ux/evidence/before-finish-after.jpg) ![after](ux/evidence/after-finish-after.jpg)
![slow: blocked](ux/evidence/after-finish-slow-blocked.jpg) ![slow: cleared](ux/evidence/after-finish-slow-cleared.jpg)
![before focus](ux/evidence/before-focus-offline.jpg) ![after focus](ux/evidence/after-focus-offline.jpg)

### UX-02 · correcting a saved set in Focus

| Step | `main` | this branch |
|---|---|---|
| Saved set in Focus | text only, no control (0 edit buttons) | "Set 1: 90×4 (drop) … Edit" button (44 px) |
| Edit, change reps, Cancel | — | original kept; nothing queued (queue still holds 90 × 4) |
| Edit to 90 × 3 offline, Save tapped twice | — | one save; rest timer kept running (2:58 → 2:55, not restarted) |
| Refresh with the account unreachable | — | 90 × 3 restored, shown as on this device; 0 sets on the server |
| Reconnect | — | server has exactly one set: 90 lb × 3, RIR 2, type drop, same block and set number |
| History after Finish | — | 90 lb × 3 once (the seeded earlier workout's 90 × 4 is the only other) |

The correction is the same set (same id, block, set number and type), queued like any set, so it replaces a
not-yet-sent version and the server updates the row in place. Undo is not involved, so the saved record never disappears.

![before](ux/evidence/before-focus-offline.jpg) ![editing](ux/evidence/after-focus-editing.jpg) ![synced](ux/evidence/after-focus-synced.jpg) ![history](ux/evidence/after-history.jpg)

### UX-03 · progress, Focus and Deload

axe (`nested-interactive`, `aria-allowed-role`, `aria-required-children`, `aria-prohibited-attr`, `button-name`,
`aria-toggle-field-name`, `aria-progressbar-name`) on the workout screen, Standard/Focus × Deload off/on:
`main` 1 `nested-interactive` violation in all four states; this branch 0.

Accessibility tree, before and after:

```
main                                         this branch
  progressbar "Sets logged":                   progressbar "Sets logged"   (value text "0 of 3 sets logged")
    text: 0 of 3 sets logged                   group "Workout options":
    switch "Deload workout": Deload              switch "Deload"           (checked / not checked)
    button "Focus mode"   (pressed)              switch "Focus mode"       (checked / not checked)
```

The bar holds no controls; reading order is count, bar, switches, save status (layout unchanged). Both switches
toggle with Space and Enter (they already did as buttons). The switch names no longer change with their state
("Focus mode on" was the old name when on); state is announced as checked.

## Still needs a physical phone

- VoiceOver (iOS Safari/PWA) and TalkBack (Android Chrome): progress value, the two switches and their states, and
  the save status read separately; the editor's fields and Save/Cancel are reachable.
- Tap timing with real fingers: Done then Yes quickly, and a double tap on Focus's big button (browser tests use
  synthetic clicks at exact delays).
- The numeric keyboard on the editor's fields, and the editor with the keyboard open on short phones (Save visible).
- Airplane mode during a set, then back online: the status and Focus line change without reloading.
- Known limit, not changed here: the app does not load at all with no connection (the service worker does not cache
  pages), so "refresh while offline" was tested with the page reachable and account writes refused.
