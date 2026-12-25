@pbi-1150
Feature: A CI read that GitHub keeps failing counts as CI still running, so it stops the attempt without spending a retry
  After a stage pushes a commit, it asks the cell API for CI on that commit through `GET /checks`. When GitHub
  fails behind the cell API, the cell API answers 503. The cell tries the call again, at least 3 more times over
  at least 2 minutes (#259). Today, once those tries run out, the attempt ends failed and spends one of its
  stage's retries. That's true even though the stage's own work was done and pushed, and only the read of CI failed.
  A short GitHub outage can use up a stage's retries and fail an item whose code was fine.
  With this item, a `GET /checks` that still fails after all its tries counts as CI still running on that commit.
  The attempt is recorded as stopped and spends no retry. Its message names the call, the commit and the last
  answer. The claim ends through `ci_pending`, and the item goes back to Queued at the same stage, as for a first
  CI wait (#515). This holds at address, at Green's CI gate, at Open PR and at PR review. The item's next claim
  reads CI on the commit again. If CI has passed, the stage goes on as after a pass and its agent isn't called. If
  the repo's `ci_pending_minutes` have passed since the stage began waiting on the commit and the read fails
  once more, the item goes to Needs input with the pending-CI question. That question says the last read of CI
  failed and gives the last answer.
  Nothing else changes. A 400 from `GET /checks` because the run's branch doesn't hold the commit, or a 409
  because the lease moved on, is handled as today. Any other cell API call that still fails after its tries, such
  as opening the PR, fails the attempt and spends a retry as today.
  An attempt "charged" is one that counts against its stage's retries. Item 482 is an issue in the repo
  "acme/widgets", whose `ci_pending_minutes` is 60. These scenarios run the cell engine against a fake control
  plane, a fake cell API, a fake agent, a fake repo host and a fake clock, so waiting minutes takes none and cells
  run them all. "The cell's tries" are every try the cell makes at one call before it gives up on it. "The next
  claim's cell" is a second cell run for the same item, resuming where the first claim ended.

  Background:
    Given a run for item 482 whose scenarios were signed off
    And CI passes on every commit unless a scenario says otherwise

  Rule: At address, a CI read that fails on every try stops the attempt without charging it, and the item goes back to Queued at address through ci_pending

    Background:
      Given a run for item 482 whose PR is in review
      And a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And address pushes the commit "m3rge01"

    @ac-1
    Scenario: Address whose CI read answers 503 on every try ends its claim through ci_pending
      Given the cell API answers 503 to every one of the cell's tries at asking for checks on "m3rge01"
      When the cell runs
      Then the cell made every one of its tries at asking for checks on "m3rge01" before it ended its claim
      And the address attempt is recorded as stopped
      And the item's event log holds a "ci_pending" transition for "m3rge01"
      And the item moves to Queued
      And the item's run resumes from "address"

    @ac-1
    Scenario: The address attempt that ended on a failing CI read isn't charged
      Given the cell API answers 503 to every one of the cell's tries at asking for checks on "m3rge01"
      When the cell runs
      Then the address attempt doesn't count against the stage's retries
      And the address attempt doesn't end as failed
      And no attempt in the run says CI failed on "m3rge01"
      And the item doesn't move to Failed
      And the owner is asked no question
      And the item doesn't move to NeedsInput

    @ac-1
    Scenario: The stopped attempt's message names the call, the commit and the last answer
      Given the cell API answers 503 to every one of the cell's tries at asking for checks on "m3rge01", the last time with "GitHub answered 502 Bad Gateway"
      When the cell runs
      Then the address attempt's message names the call "GET /checks"
      And the address attempt's message names the commit "m3rge01"
      And the address attempt's message gives the last answer, 503 "GitHub answered 502 Bad Gateway"

    @ac-1
    Scenario: A failing CI read on address's commit doesn't send the item back to Green
      Given the cell API answers 503 to every one of the cell's tries at asking for checks on "m3rge01"
      When the cell runs
      Then the address attempt is recorded as stopped
      And the cell ran these stages, in order:
        | stage   |
        | address |
      And Green ran 0 times
      And the PR reviewer never reviewed "m3rge01"

  Rule: Green's CI gate, Open PR and PR review end their claims the same way, each at its own stage

    @ac-2
    Scenario: Green's CI gate whose CI read fails on every try ends its claim through ci_pending at Green
      Given the repo's Definition of Done line 1 is "Tests pass. `run: npm test` `ci: ci`"
      And Green's implementation is at commit "c0ffee1"
      And the cell API answers 503 to every one of the cell's tries at asking for checks on "c0ffee1"
      When the cell runs
      Then Green's gate pushed "c0ffee1" to the item's branch
      And the green attempt is recorded as stopped
      And the green attempt doesn't count against the stage's retries
      And the green attempt's message names the call "GET /checks", the commit "c0ffee1" and the last answer, 503
      And the item's event log holds a "ci_pending" transition for "c0ffee1"
      And the item moves to Queued
      And the item's run resumes from "green"

    @ac-2
    Scenario: Open PR whose CI read on the PR's first head fails on every try ends its claim through ci_pending at Open PR
      Given open-pr pushes the PR's first head "c0ffee1"
      And the cell API answers 503 to every one of the cell's tries at asking for checks on "c0ffee1"
      When the cell runs
      Then the open-pr attempt is recorded as stopped
      And the open-pr attempt doesn't count against the stage's retries
      And the open-pr attempt's message names the call "GET /checks", the commit "c0ffee1" and the last answer, 503
      And the item's event log holds a "ci_pending" transition for "c0ffee1"
      And the item moves to Queued
      And the item's run resumes from "open-pr"
      And no reviewers were asked to look at the PR

    @ac-2
    Scenario: PR review whose CI read on the PR addresser's fix fails on every try ends its claim through ci_pending at PR review
      Given the PR reviewer finds "Rename this variable." on its first review
      And the PR addresser's fix is the commit "f1x0001"
      And the cell API answers 503 to every one of the cell's tries at asking for checks on "f1x0001"
      When the cell runs
      Then the pr-review attempt is recorded as stopped
      And the pr-review attempt doesn't count against the stage's retries
      And the pr-review attempt's message names the call "GET /checks", the commit "f1x0001" and the last answer, 503
      And the item's event log holds a "ci_pending" transition for "f1x0001"
      And the item moves to Queued
      And the item's run resumes from "pr-review"
      And the PR reviewer never reviewed the PR addresser's fix

    @ac-2
    Scenario Outline: A failing CI read at <stage> sends nothing back to Green and asks the owner nothing
      Given <stage> pushed the commit "<commit>"
      And the cell API answers 503 to every one of the cell's tries at asking for checks on "<commit>"
      When the cell runs
      Then the <stage> attempt is recorded as stopped
      And no attempt in the run says CI failed on "<commit>"
      And the item doesn't move to Failed
      And the owner is asked no question
      And the item's run resumes from "<stage>"

      Examples:
        | stage     | commit  |
        | green     | c0ffee1 |
        | open-pr   | c0ffee1 |
        | pr-review | f1x0001 |

  Rule: The next claim reads CI on the same commit, and a pass goes on as after a pass without calling the stage's agent

    @ac-3
    Scenario: Address's next claim finds CI passed and goes on to PR review without the PR addresser running again
      Given a run for item 482 whose PR is in review
      And a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And address pushes the commit "m3rge01"
      And the cell API answers 503 to every one of the first claim's tries at asking for checks on "m3rge01"
      And CI has passed on "m3rge01" by the next claim
      And the PR reviewer finds nothing on its first review
      When the cell runs
      And the next claim's cell runs from address
      Then the first claim ended through ci_pending on "m3rge01"
      And in the next claim the PR addresser ran 0 times
      And in the next claim address pushed no commit
      And the PR reviewer reviewed "m3rge01"
      And no attempt in the run counts against a stage's retries
      And the item moves to InReview

    @ac-3
    Scenario: Green's next claim finds CI passed and goes straight to the Definition of Done check without Green running again
      Given the repo's Definition of Done line 1 is "Tests pass. `run: npm test` `ci: ci`"
      And Green's implementation is at commit "c0ffee1"
      And the cell API answers 503 to every one of the first claim's tries at asking for checks on "c0ffee1"
      And CI has passed on "c0ffee1" by the next claim
      When the cell runs
      And the next claim's cell runs from green
      Then the first claim ended through ci_pending on "c0ffee1"
      And in the next claim the green agent ran 0 times
      And line 1 of Green's gate passed at "c0ffee1", with the check "ci" as its reason
      And no attempt in the run counts against a stage's retries

    @ac-3
    Scenario: Open PR's next claim finds CI passed and asks for review without pushing again
      Given open-pr pushes the PR's first head "c0ffee1"
      And the cell API answers 503 to every one of the first claim's tries at asking for checks on "c0ffee1"
      And CI has passed on "c0ffee1" by the next claim
      And the PR reviewer finds nothing on its first review
      When the cell runs
      And the next claim's cell runs from open-pr
      Then the first claim ended through ci_pending on "c0ffee1"
      And in the next claim the open-pr agent ran 0 times
      And in the next claim open-pr pushed no commit and opened no new PR
      And no attempt in the run counts against a stage's retries
      And the item moves to InReview

    @ac-3
    Scenario: PR review's next claim finds CI passed on the PR addresser's fix and reviews it without the addresser running again
      Given the PR reviewer finds "Rename this variable." on its first review
      And the PR addresser's fix is the commit "f1x0001"
      And the cell API answers 503 to every one of the first claim's tries at asking for checks on "f1x0001"
      And CI has passed on "f1x0001" by the next claim
      And the PR reviewer finds nothing on its next review
      When the cell runs
      And the next claim's cell runs from pr-review
      Then the first claim ended through ci_pending on "f1x0001"
      And in the next claim the PR addresser ran 0 times
      And in the next claim the PR reviewer reviewed "f1x0001"
      And no attempt in the run counts against a stage's retries
      And the item moves to InReview

    @ac-3
    Scenario: A next claim that finds CI still running on the commit ends through ci_pending again, still uncharged
      Given a run for item 482 whose PR is in review
      And a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And address pushes the commit "m3rge01"
      And the cell API answers 503 to every one of the first claim's tries at asking for checks on "m3rge01"
      And the check "ci" is still running on "m3rge01" when the next claim reads CI on it
      When the cell runs
      And the next claim's cell runs from address, 20 minutes after address began waiting on "m3rge01"
      Then the item's event log holds 2 "ci_pending" transitions for "m3rge01"
      And in the next claim the PR addresser ran 0 times
      And no attempt in the run counts against a stage's retries
      And the item moves to Queued
      And the item's run resumes from "address"

  Rule: Once ci_pending_minutes have passed since the stage began waiting, a read that fails again asks the pending-CI question, saying the last read failed

    @ac-4
    Scenario: A read that fails again after ci_pending_minutes moves the item to Needs input with the pending-CI question
      Given a run for item 482 whose PR is in review
      And a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And address pushes the commit "m3rge01"
      And the cell API answers 503 to every one of the cell's tries at asking for checks on "m3rge01", in every claim
      When the cell runs
      And the next claim's cell runs from address, 60 minutes after address began waiting on "m3rge01"
      Then the first claim ended through ci_pending on "m3rge01"
      And the item moves to NeedsInput, with the pending-CI question about "m3rge01"
      And the question says the last read of CI on "m3rge01" failed
      And the question gives the last answer, 503
      And in the next claim the PR addresser ran 0 times
      And no attempt in the run counts against a stage's retries

    @ac-4
    Scenario: The question gives the last answer the cell got, not an earlier one
      Given open-pr pushes the PR's first head "c0ffee1"
      And the cell API answers 503 "GitHub answered 502 Bad Gateway" to every one of the first claim's tries at asking for checks on "c0ffee1"
      And the cell API answers 503 "GitHub answered 504 Gateway Timeout" to every one of the next claim's tries at asking for checks on "c0ffee1"
      When the cell runs
      And the next claim's cell runs from open-pr, 60 minutes after open-pr began waiting on "c0ffee1"
      Then the item moves to NeedsInput, with the pending-CI question about "c0ffee1"
      And the question gives the last answer, 503 "GitHub answered 504 Gateway Timeout"
      And the question doesn't say "GitHub answered 502 Bad Gateway"

    @ac-4
    Scenario: A read that fails again before ci_pending_minutes have passed ends the claim through ci_pending again, with no question
      Given the PR reviewer finds "Rename this variable." on its first review
      And the PR addresser's fix is the commit "f1x0001"
      And the cell API answers 503 to every one of the cell's tries at asking for checks on "f1x0001", in every claim
      When the cell runs
      And the next claim's cell runs from pr-review, 40 minutes after pr-review began waiting on "f1x0001"
      Then the item's event log holds 2 "ci_pending" transitions for "f1x0001"
      And the owner is asked no question
      And the item doesn't move to NeedsInput
      And the item moves to Queued
      And the item's run resumes from "pr-review"

    @ac-4
    Scenario: The 60 minutes count from when the stage began waiting on the commit, not from when the reads began failing
      Given open-pr pushes the PR's first head "c0ffee1" at "2026-12-06 09:00" UTC
      And the check "ci" is still running on "c0ffee1" when the first claim reads CI on it
      And the cell API answers 503 to every one of the cell's tries at asking for checks on "c0ffee1" from "2026-12-06 09:40" UTC on
      When the cell runs
      And the next claim's cell runs from open-pr at "2026-12-06 09:40" UTC
      And a third claim's cell runs from open-pr at "2026-12-06 10:00" UTC
      Then the second claim ended through ci_pending on "c0ffee1"
      And the item moves to NeedsInput, with the pending-CI question about "c0ffee1"
      And the question says the last read of CI on "c0ffee1" failed
      And no attempt in the run counts against a stage's retries

    @ac-4
    Scenario: A read at the cap that finds CI passed goes on as after a pass, with no question
      Given a run for item 482 whose PR is in review
      And a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And address pushes the commit "m3rge01"
      And the cell API answers 503 to every one of the first claim's tries at asking for checks on "m3rge01"
      And CI has passed on "m3rge01" by the next claim
      And the PR reviewer finds nothing on its first review
      When the cell runs
      And the next claim's cell runs from address, 60 minutes after address began waiting on "m3rge01"
      Then the owner is asked no question
      And the item doesn't move to NeedsInput
      And in the next claim the PR addresser ran 0 times
      And the item moves to InReview

  Rule: A 400 for a commit the branch doesn't hold, and a 409 for a lost lease, are handled as today

    @ac-5 @regression
    Scenario: A 400 because the run's branch doesn't hold the commit fails the attempt and spends a retry
      Given a run for item 482 whose PR is in review
      And a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And address pushes the commit "m3rge01"
      And the cell API answers 400, saying the run's branch doesn't hold "m3rge01", when the cell asks for checks on it
      When the cell runs
      Then the cell asked for checks on "m3rge01" exactly once
      And the address attempt ends failed
      And the address attempt counts against the stage's retries
      And the attempt's message says the commit isn't on the run's branch
      And the item's event log holds no "ci_pending" transition for "m3rge01"

    @ac-5 @regression
    Scenario: A 400 after some 503s is still handled as a 400, not as CI still running
      Given open-pr pushes the PR's first head "c0ffee1"
      And the cell API answers 503 the first two times the cell asks for checks on "c0ffee1"
      And answers 400, saying the run's branch doesn't hold "c0ffee1", the third time
      When the cell runs
      Then the cell asked for checks on "c0ffee1" exactly 3 times
      And the open-pr attempt ends failed
      And the open-pr attempt counts against the stage's retries
      And the attempt's message says the commit isn't on the run's branch
      And the attempt's message doesn't say it failed on a network or GitHub error
      And the item's event log holds no "ci_pending" transition for "c0ffee1"

    @ac-5 @regression
    Scenario: A 409 because the lease moved on stops the cell at once, with no ci_pending
      Given the PR reviewer finds "Rename this variable." on its first review
      And the PR addresser's fix is the commit "f1x0001"
      And the cell API answers 503 the first time the cell asks for checks on "f1x0001"
      And answers 409 the second time, because the run's lease generation moved on
      When the cell runs
      Then the cell asked for checks on "f1x0001" exactly twice
      And the cell ends stopped
      And the cell pushes nothing more and makes no further call
      And the item's event log holds no "ci_pending" transition for "f1x0001"

  Rule: Any other cell API call that still fails after its tries fails the attempt and spends a retry, as today

    @ac-6 @regression
    Scenario: Opening the PR failing on every try fails the open-pr attempt and spends a retry
      Given the cell API answers 503 to every one of the cell's tries at the call "POST /pr"
      When the cell runs as far as open-pr
      Then the open-pr attempt ends failed
      And the open-pr attempt counts against the stage's retries
      And the attempt's message names the call "POST /pr"
      And the attempt's message says it failed on a network or GitHub error after the number of tries the cell made
      And the item's event log holds no "ci_pending" transition
