@pbi-853
Feature: A repo sets its own pending-CI cap, and a claim reads CI once more before it asks the pending-CI question
  Today every repo waits at most 60 minutes for CI on a commit a stage pushed. CI still running after 60 minutes
  makes the item claimable, and its claim asks the pending-CI question of PBI 234. A repo whose CI often runs longer
  than an hour gets that question about runs that would soon have finished.
  With this item, a repo sets the cap in ".factory/config.yml" as `ci_pending_minutes`, a whole number of minutes
  above zero. A repo without the key keeps the 60 minutes. The scheduler passes an item over while CI on its commit
  is running and the repo's cap hasn't passed, and the cell waits the same cap while it waits on CI on a fix in
  pr-review or address.
  Before the claim made once the cap has passed asks the pending-CI question, it reads CI on the commit once more.
  A run that passed by then goes on as after a pass. A run that failed goes back to Green with its failed checks as
  findings. A question is asked only when CI is still running then, and it names each check still pending.
  This repo sets `ci_pending_minutes` to 90, and the design spec's §5 and §6 say how the cap works.
  Scenarios tagged @db need Postgres, which each test starts for itself, so cells and CI both run them. In those,
  the board, GitHub and the cells are fakes. The rest run the cell engine against a fake control plane, a fake agent,
  a fake repo host and a fake clock, so no scenario waits an hour.

  Rule: The scheduler passes an item over while CI on its commit runs, until the repo's ci_pending_minutes has passed

    Background:
      Given the control plane is running with a fake board
      And the factory has 2 WIP slots

    @ac-1 @db
    Scenario: With ci_pending_minutes set to 90, an item whose CI has run for 61 minutes is still passed over
      Given the repo's ".factory/config.yml" sets `ci_pending_minutes` to 90
      And item "A"'s open-pr stage began waiting on CI for its PR's head "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And the check "ci" is still running on "c0ffee1"
      And item "A" is Queued at open-pr
      And no other item is Queued
      When the clock reads "2026-12-06 10:01" UTC
      And the scheduler ticks once
      Then item "A" is "Queued"
      And no cell has started for item "A"
      And Floor shows item "A" as waiting on CI
      And the owner is asked no question about item "A"

    @ac-1 @db
    Scenario: With ci_pending_minutes set to 90, an item whose CI has run for 89 minutes is still passed over for the next item in line
      Given the repo's ".factory/config.yml" sets `ci_pending_minutes` to 90
      And item "A"'s address stage began waiting on CI for the commit "m3rge01" at "2026-12-06 09:00" UTC and ended its claim
      And the check "ci" is still running on "m3rge01"
      And item "A" is Queued at address, and has priority 1
      And item "B" is Queued, has priority 5, and is last on the board
      When the clock reads "2026-12-06 10:29" UTC
      And the scheduler ticks once
      Then item "A" is "Queued"
      And item "B" is "InProgress"
      And the owner is asked no question about item "A"

    @ac-1 @db
    Scenario: With ci_pending_minutes set to 90, an item passed over at 61 minutes becomes claimable once 90 minutes have passed
      Given the repo's ".factory/config.yml" sets `ci_pending_minutes` to 90
      And item "A"'s pr-review stage began waiting on CI for the commit "f1x0001" at "2026-12-06 09:00" UTC and ended its claim
      And the check "ci" is still running on "f1x0001"
      And item "A" is Queued at pr-review
      And no other item is Queued
      When the clock reads "2026-12-06 10:01" UTC
      And the scheduler ticks once
      And the clock reads "2026-12-06 10:30" UTC
      And the scheduler ticks once
      Then item "A" was passed over at "2026-12-06 10:01" UTC
      And item "A" was claimed at "2026-12-06 10:30" UTC

    @ac-1 @db
    Scenario: Each repo's own cap holds for its own items
      Given repo "acme/widgets" has a ".factory/config.yml" that sets `ci_pending_minutes` to 90
      And repo "acme/gadgets" has a ".factory/config.yml" with no `ci_pending_minutes` key
      And item "A" of "acme/widgets" began waiting on CI for its PR's head "c0ffee1" at "2026-12-06 09:00" UTC at open-pr and ended its claim
      And item "B" of "acme/gadgets" began waiting on CI for its PR's head "beef002" at "2026-12-06 09:00" UTC at open-pr and ended its claim
      And the check "ci" is still running on "c0ffee1" and on "beef002"
      And items "A" and "B" are Queued at open-pr
      When the clock reads "2026-12-06 10:01" UTC
      And the scheduler ticks once
      Then item "A" is "Queued"
      And item "B" is "InProgress"

  Rule: A repo without ci_pending_minutes keeps the 60-minute cap

    Background:
      Given the control plane is running with a fake board
      And the factory has 2 WIP slots

    @ac-2 @db @regression
    Scenario: Without ci_pending_minutes, an item whose CI has run for 60 minutes becomes claimable
      Given the repo's ".factory/config.yml" has no `ci_pending_minutes` key
      And item "A"'s open-pr stage began waiting on CI for its PR's head "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And the check "ci" is still running on "c0ffee1"
      And item "A" is Queued at open-pr
      And no other item is Queued
      When the clock reads "2026-12-06 10:00" UTC
      And the scheduler ticks once
      Then item "A" is "InProgress"

    @ac-2 @db @regression
    Scenario: Without ci_pending_minutes, an item whose CI has run for 59 minutes is still passed over
      Given the repo's ".factory/config.yml" has no `ci_pending_minutes` key
      And item "A"'s open-pr stage began waiting on CI for its PR's head "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And the check "ci" is still running on "c0ffee1"
      And item "A" is Queued at open-pr
      And no other item is Queued
      When the clock reads "2026-12-06 09:59" UTC
      And the scheduler ticks once
      Then item "A" is "Queued"
      And no cell has started for item "A"

    @ac-2 @regression
    Scenario: Without ci_pending_minutes, CI still pending on a fix for 60 minutes sends the item to NeedsInput
      Given a run for item 482 whose scenarios were signed off
      And CI passes on every commit unless a scenario says otherwise
      And the repo's ".factory/config.yml" has no `ci_pending_minutes` key
      And the PR reviewer finds "Rename this variable." on its first review
      And the check "ci" stays pending on the PR addresser's fix
      When the cell runs
      Then the cell stopped waiting for CI 60 minutes after it began waiting on the PR addresser's fix
      And the item moves to NeedsInput, with a question that names the check "ci"

  Rule: A ci_pending_minutes that isn't a whole number above zero makes the repo's config invalid

    @ac-3
    Scenario Outline: The readiness check reports the config invalid, naming ci_pending_minutes, for the value <value>
      Given the repo's ".factory/config.yml" sets `ci_pending_minutes` to <value>
      When the factory checks the repo's readiness for item 482
      Then the readiness check reports the repo's config as invalid
      And the reason names `ci_pending_minutes`

      Examples:
        | value    |
        | 0        |
        | -5       |
        | 2.5      |
        | "ninety" |

    @ac-3
    Scenario: An invalid ci_pending_minutes is named even when every other setting is valid
      Given the repo's ".factory/config.yml" has valid `bdd` and `commands` settings
      And it sets `command_timeout_minutes` to 40
      And it sets `ci_pending_minutes` to -90
      When the factory checks the repo's readiness for item 482
      Then the readiness check reports the repo's config as invalid
      And the reason names `ci_pending_minutes`
      And the reason doesn't name `command_timeout_minutes`

  Rule: Once ci_pending_minutes has passed, the claim reads CI once more and asks the pending-CI question only when CI is still running

    Background:
      Given a run for item 482 whose scenarios were signed off

    @ac-4
    Scenario: CI that passed by the last read lets open-pr go on as after a pass, and no question is asked
      Given open-pr began waiting on CI for the PR's first head "c0ffee1" and ended its claim while CI on it was still running
      And the check "ci" is still running on "c0ffee1" when the next claim's cell first reads CI, 60 minutes after open-pr began waiting on it
      And the check "ci" has passed on "c0ffee1" when the cell reads CI on it once more
      When the next claim's cell runs from open-pr
      Then the owner is asked no question
      And the item never moved to NeedsInput
      And reviewers were asked to look at the PR
      And the item moves to InReview

    @ac-4
    Scenario: CI that passed by the last read lets address go on as after a pass
      Given a run for item 482 whose PR is in review
      And a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And address began waiting on CI for the commit "m3rge01" and ended its claim while CI on it was still running
      And the check "ci" is still running on "m3rge01" when the next claim's cell first reads CI, 60 minutes after address began waiting on it
      And the check "ci" has passed on "m3rge01" when the cell reads CI on it once more
      When the next claim's cell runs from address
      Then the owner is asked no question
      And the item never moved to NeedsInput
      And the item moves to InReview
      And in the next claim the PR addresser ran 0 times

    @ac-4
    Scenario: In a repo with ci_pending_minutes set to 90, CI that passed by the last read after 90 minutes asks no question
      Given the repo's ".factory/config.yml" sets `ci_pending_minutes` to 90
      And open-pr began waiting on CI for the PR's first head "c0ffee1" and ended its claim while CI on it was still running
      And the check "ci" is still running on "c0ffee1" when the next claim's cell first reads CI, 90 minutes after open-pr began waiting on it
      And the check "ci" has passed on "c0ffee1" when the cell reads CI on it once more
      When the next claim's cell runs from open-pr
      Then the owner is asked no question
      And the item moves to InReview

    @ac-5
    Scenario: CI that failed by the last read sends the item back to Green with the failed checks as findings
      Given open-pr began waiting on CI for the PR's first head "c0ffee1" and ended its claim while CI on it was still running
      And the check "ci" is still running on "c0ffee1" when the next claim's cell first reads CI, 60 minutes after open-pr began waiting on it
      And the check "ci" has failed on "c0ffee1" when the cell reads CI on it once more, at "https://github.com/acme/widgets/actions/runs/7101"
      And the check "ci" fails again when the factory re-runs it
      And CI passes after Green's fix
      When the next claim's cell runs from open-pr
      Then the owner is not asked the pending-CI question
      And the item never moved to NeedsInput
      And Green ran again after the next claim began
      And Green's brief names the check "ci" and "https://github.com/acme/widgets/actions/runs/7101"

    @ac-5
    Scenario: Only the checks that failed are Green's findings, not the ones that passed
      Given open-pr began waiting on CI for the PR's first head "c0ffee1" and ended its claim while CI on it was still running
      And the checks "lint" and "ci" are still running on "c0ffee1" when the next claim's cell first reads CI, 60 minutes after open-pr began waiting on it
      And these checks report on "c0ffee1" when the cell reads CI on it once more:
        | check | status | url                                               |
        | lint  | passed | https://github.com/acme/widgets/actions/runs/7200 |
        | ci    | failed | https://github.com/acme/widgets/actions/runs/7201 |
      And the check "ci" fails again when the factory re-runs it
      And CI passes after Green's fix
      When the next claim's cell runs from open-pr
      Then the owner is not asked the pending-CI question
      And Green's brief names the check "ci"
      And Green's brief doesn't name the check "lint" as failed

    @ac-6
    Scenario: CI still running at the last read sends the item to NeedsInput with a question naming each check still pending
      Given open-pr began waiting on CI for the PR's first head "c0ffee1" and ended its claim while CI on it was still running
      And the repo's ".factory/config.yml" sets `ci_pending_minutes` to 90
      And these checks report on "c0ffee1" when the next claim's cell reads CI, 90 minutes after open-pr began waiting on it, and again when it reads CI once more:
        | check | status  |
        | lint  | passed  |
        | ci    | running |
        | e2e   | running |
      When the next claim's cell runs from open-pr
      Then the item moves to NeedsInput, with a question that names the checks "ci" and "e2e"
      And the question doesn't name the check "lint"
      And the question says CI stayed pending for 90 minutes
      And Green ran 0 times after the next claim began

    @ac-6
    Scenario: The question names only the checks still pending at the last read
      Given open-pr began waiting on CI for the PR's first head "c0ffee1" and ended its claim while CI on it was still running
      And the repo's ".factory/config.yml" sets `ci_pending_minutes` to 90
      And the checks "ci" and "e2e" are still running on "c0ffee1" when the next claim's cell first reads CI, 90 minutes after open-pr began waiting on it
      And when the cell reads CI on it once more, "e2e" has passed and "ci" is still running
      When the next claim's cell runs from open-pr
      Then the item moves to NeedsInput, with a question that names the check "ci"
      And the question doesn't name the check "e2e"
      And the question says CI stayed pending for 90 minutes

    @ac-6
    Scenario: CI pending on a fix in address past ci_pending_minutes sends the item to NeedsInput after that many minutes
      Given a run for item 482 whose PR is in review
      And the repo's ".factory/config.yml" sets `ci_pending_minutes` to 90
      And a trusted reviewer commented "rename foo to bar" on the PR
      And the check "ci" stays pending on the fix pushed in address
      When the cell runs
      Then the cell stopped waiting for CI 90 minutes after it began waiting on the fix
      And the item moves to NeedsInput, with a question that names the check "ci"
      And the question says CI stayed pending for 90 minutes

  Rule: A fix's CI that passes inside the repo's ci_pending_minutes lets the stage pass

    Background:
      Given a run for item 482 whose scenarios were signed off
      And CI passes on every commit unless a scenario says otherwise
      And the repo's ".factory/config.yml" sets `ci_pending_minutes` to 90

    @ac-7
    Scenario: pr-review whose addresser's fix passes CI after 61 minutes passes without going to NeedsInput
      Given the PR reviewer finds "Rename this variable." on its first review
      And the PR reviewer finds nothing on its second review
      And the check "ci" stays pending on the PR addresser's fix for 61 minutes and then passes
      When the cell runs
      Then the PR reviewer reviewed the PR addresser's fix
      And pr-review passes
      And the item never moved to NeedsInput
      And the owner is asked no question

    @ac-7
    Scenario: address whose fix passes CI after 61 minutes passes without going to NeedsInput
      Given a run for item 482 whose PR is in review
      And a trusted reviewer commented "rename foo to bar" on the PR
      And the check "ci" stays pending on the fix pushed in address for 61 minutes and then passes
      When the cell runs
      Then address passes
      And the item moves to InReview
      And the item never moved to NeedsInput
      And the owner is asked no question

    @ac-7
    Scenario: A fix's CI that passes after 89 minutes still lets pr-review pass
      Given the PR reviewer finds "Rename this variable." on its first review
      And the PR reviewer finds nothing on its second review
      And the check "ci" stays pending on the PR addresser's fix for 89 minutes and then passes
      When the cell runs
      Then pr-review passes
      And the item never moved to NeedsInput

  Rule: This repo waits 90 minutes on CI, and the design spec says how the cap works

    @ac-8
    Scenario: This repo's own config sets ci_pending_minutes to 90
      When the factory reads this repo's ".factory/config.yml"
      Then the config is valid
      And its `ci_pending_minutes` is 90

    @ac-8
    Scenario: The design spec's §6 repo config lists ci_pending_minutes and what it sets
      When I read the design spec's §6 "Repo config"
      Then its example ".factory/config.yml" has an optional `ci_pending_minutes` line
      And it says `ci_pending_minutes` sets how many minutes the factory waits on CI still running on a commit a stage pushed before it asks the pending-CI question
      And it says the cap is 60 minutes when the key is missing
      And it says a value that isn't a whole number above zero makes the config invalid

    @ac-8
    Scenario: The design spec's §5 says the scheduler passes an item over until the repo's ci_pending_minutes has passed
      When I read the design spec's §5
      Then the rule for an item waiting on CI says it is passed over until CI finishes or the repo's `ci_pending_minutes` has passed
      And that rule doesn't give the cap as a fixed 60 minutes

    @ac-8
    Scenario: The design spec's §6 says the claim reads CI once more before it asks the pending-CI question
      When I read the design spec's §6 "SOP"
      Then its text on CI still running on a commit a stage pushed gives the cap as `ci_pending_minutes`
      And it says the claim made once the cap has passed reads CI once more before it asks the pending-CI question
      And it says CI that passed by then goes on as after a pass, and CI that failed goes back to Green
      And it gives the pending-CI cap nowhere as a fixed 60 minutes
