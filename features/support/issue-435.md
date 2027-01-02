Fixes a flaky scenario in `features/pbi-157-worker-lock.feature`, which tests "Exactly one worker" from spec `docs/superpowers/specs/2026-11-07-control-plane-redesign.html` §07 (PBI 157). No state or stage in spec `docs/superpowers/specs/2026-11-05-software-factory-design.html` §5 or §6 changes.

## What happens

The scenario "When the working worker loses its lock connection, the standby takes over within 30 seconds" (`:162`) still fails on CI after #386 and #404, which both merged on 2026-11-21. On 2026-11-25 it failed #319's PR #415 twice, in run 45646806738 on `52551a6` and in run 45650000132 on `9d90339`. Run 45650000132's log shows the sequence:

```
[first worker] The worker took the worker lock, so it starts work.
[second worker] Another worker holds the worker lock, so this worker is standing by. It tries again every 15 seconds.
[first worker] the worker lost the worker lock: its lock connection closed (terminating connection due to administrator command), so it stops ticking and exits
PBI376: the takeover Then for item "H" waited 30 seconds and gave up 30000 ms after the lock loss
AssertionError [ERR_ASSERTION]: timed out waiting until the second worker launches item H's cell
```

The step is "within 30 seconds the second worker launches a cell for item "H"" (`features/steps/pbi-157.steps.ts:718`). The log has no line from the second worker after it starts standing by, so it isn't known whether it took the lock and failed to launch, or never took the lock. `9d90339` is an empty commit, and `ci` passed on `f0265e3` before it, so the branch's code isn't at fault. The failures sent #319 to NeedsInput.

## Acceptance criteria

- [ ] When the working worker's lock connection closes, the standby launches a cell for a queued item within 30 seconds of the lock loss, measured on the clock the test controls. That holds with each fault the PBI 376 steps inject, and with one more that delays the first worker's lock-loss notice.
- [ ] When the standby takes over, its log has one line for each step, with the time: it retried the lock, it took the lock, and it launched the item's cell.
- [ ] A standby that hasn't launched the cell 30 seconds after the lock loss logs which of those steps it last reached.

## Notes

- **Related.** #376 and its fix #386 removed one race behind this scenario's timeout. #396 and its PR #404 gave the worker a clock the test controls. #392 adds a scenario that fails if #386's race comes back. #419 is a separate flake on the same runs, in the PBI 284 heartbeat scenario.
- **Where.** The standby's retry in `src/worker/main.ts`, the takeover steps in `features/steps/pbi-157.steps.ts` and the fault faker in `features/steps/pbi-376.steps.ts`.
- **Check.** `npm run bdd:repeat -- --times 10 --name "When the working worker loses its lock connection, the standby takes over within 30 seconds"` passing in a cell and on CI is the evidence for the PR.
- **Cost.** No AI call of its own.

Source: `gh run view 45650000132 --log-failed`, and `gh pr view 386` and `gh pr view 404` for their merge times.
