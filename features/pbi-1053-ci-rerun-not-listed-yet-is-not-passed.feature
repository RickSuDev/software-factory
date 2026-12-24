@pbi-1053
Feature: A CI re-run whose check run the repo host doesn't list yet hasn't passed, so Green's gate waits for it instead of running in the cell
  When CI fails on a commit a stage pushed, the factory re-runs the failed checks once before it charges the failure
  (PBI 233). Since #974, a stage that asked for a re-run reads CI once more at once, and ends its claim through
  `ci_pending` while the re-run still runs. Right after the ask, the repo host may not list the re-run's check run
  at all: the old failed run is gone and the new one isn't there yet. Today the factory reads that as a pass. The
  attempt's message says the check "passed on the re-run", and Green's gate, finding no passed run of the check
  the Definition of Done names, runs the whole gate in the cell, which takes about 23 minutes in this repo.
  With this item, a re-run check the repo host doesn't list yet is one that hasn't finished. The attempt's message
  says so, and Green's gate ends its claim as it does while CI is pending: the attempt isn't charged and the item
  goes back to Queued at Green. The next claim reads CI again and acts on what the re-run left. A pass passes the
  gate on that check, with the re-run's URL as its reason. A failure is charged as it is today.
  An attempt "charged" is one that counts against its stage's retries. These scenarios run the cell engine against
  a fake control plane, a fake agent, a fake repo host and a fake clock, so cells run them all. The repo's commands
  leave a mark in the checkout when they run, so a scenario can tell which commands the cell ran. "The next
  claim's cell" is a second cell run for the same item, resuming where the first claim ended.

  Background:
    Given a run for item 482 whose scenarios were signed off
    And the repo's "bdd.run" is "npm run bdd -- --tags \"not @local\""
    And the repo's "commands.test" is "npm test"
    And the repo's "commands.lint" is "npm run lint"
    And the repo's Definition of Done line 1 is "Tests pass. `run: npm test` `ci: ci`"
    And Green's implementation is at commit "c0ffee1"
    And CI reports the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the scenario "Totals include VAT"

  Rule: A re-run check the repo host doesn't list yet hasn't finished, and the attempt's message says so

    @ac-1
    Scenario: When the repo host lists no check run at all after the re-run is asked for, the message says the re-run hadn't finished
      Given the repo host lists no check run on "c0ffee1" when the cell reads CI after asking for the re-run of the check "ci"
      When the cell runs
      Then the factory re-ran the check "ci" on "c0ffee1" 1 time
      And the green attempt's message says the re-run of the check "ci" on "c0ffee1" hadn't finished when CI was read
      And the green attempt's message doesn't say the check "ci" passed on the re-run

    @ac-1
    Scenario: When another check has passed but the re-run's check run isn't listed yet, the message still says the re-run hadn't finished
      Given the check "lint" passed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7200"
      And the repo host lists only the check "lint" on "c0ffee1" when the cell reads CI after asking for the re-run of the check "ci"
      When the cell runs
      Then the factory re-ran the check "ci" on "c0ffee1" 1 time
      And the factory didn't re-run the check "lint" on "c0ffee1"
      And the green attempt's message says the re-run of the check "ci" on "c0ffee1" hadn't finished when CI was read
      And the green attempt's message doesn't say the check "ci" passed on the re-run

    @ac-1
    Scenario: No attempt in the run says the re-run passed while its check run isn't listed
      Given the repo host lists no check run on "c0ffee1" when the cell reads CI after asking for the re-run of the check "ci"
      When the cell runs
      Then no attempt in the run says the check "ci" passed on the re-run on "c0ffee1"
      And no attempt in the run says CI failed on "c0ffee1"

  Rule: Green's gate doesn't run in the cell on that read, and the claim ends as it does for pending CI, without charging the attempt

    @ac-2
    Scenario: Green's gate runs none of its commands in the cell when the re-run's check run isn't listed yet
      Given the repo host lists no check run on "c0ffee1" when the cell reads CI after asking for the re-run of the check "ci"
      When the cell runs
      Then the cell didn't run "npm run bdd -- --tags \"not @local\""
      And the cell didn't run "npm test"
      And the cell didn't run "npm run lint"
      And the green attempt's message doesn't say Green's gate ran in the cell

    @ac-2
    Scenario: Green's gate runs none of its commands in the cell when only another check is listed
      Given the check "lint" passed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7200"
      And the repo host lists only the check "lint" on "c0ffee1" when the cell reads CI after asking for the re-run of the check "ci"
      When the cell runs
      Then the cell didn't run "npm run bdd -- --tags \"not @local\""
      And the cell didn't run "npm test"
      And the cell didn't run "npm run lint"

    @ac-2
    Scenario: The claim ends through ci_pending and the item goes back to Queued at Green
      Given the repo host lists no check run on "c0ffee1" when the cell reads CI after asking for the re-run of the check "ci"
      When the cell runs
      Then the cell ended its claim while the re-run of the check "ci" on "c0ffee1" was still running
      And the item's event log holds a "ci_pending" transition for "c0ffee1"
      And the item moves to Queued
      And the item's run resumes from "green"
      And the item never moved to InReview

    @ac-2
    Scenario: The Green attempt that ended on the unlisted re-run isn't charged and asks nothing
      Given the repo host lists no check run on "c0ffee1" when the cell reads CI after asking for the re-run of the check "ci"
      When the cell runs
      Then the cell ended its claim while the re-run of the check "ci" on "c0ffee1" was still running
      And the green attempt doesn't count against the stage's retries
      And the green attempt doesn't end as failed
      And the owner is asked no question
      And the item doesn't move to Failed
      And the item doesn't move to NeedsInput

    @ac-2
    Scenario: A claim that finds CI failed after a first CI wait, and reads before the re-run is listed, also ends through ci_pending
      Given Green pushed "c0ffee1" and ended its claim while CI on it was still running
      And the repo host lists no check run on "c0ffee1" when the cell reads CI after asking for the re-run of the check "ci"
      When the next claim's cell runs from green
      Then the factory re-ran the check "ci" on "c0ffee1" 1 time
      And the next claim ended while the re-run of the check "ci" on "c0ffee1" was still running
      And in the next claim the cell didn't run "npm test"
      And in the next claim Green's agent ran 0 times
      And the item moves to Queued
      And the item's run resumes from "green"

  Rule: When the re-run's check run later passes, the next claim passes Green's gate on it, with the re-run's URL as the reason

    Background:
      Given the repo host lists no check run on "c0ffee1" when the first claim reads CI after asking for the re-run of the check "ci"
      And by the next claim the re-run of the check "ci" has passed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7203"

    @ac-3
    Scenario: Each of Green's gate lines passes with the re-run's check and URL as its reason
      When the cell runs
      And the next claim's cell runs from green
      Then the cell ended its first claim while the re-run of the check "ci" on "c0ffee1" was still running
      And Green's gate line for "bdd.run" passes, with a reason naming the check "ci" and "https://github.com/acme/widgets/actions/runs/7203"
      And Green's gate line for "commands.test" passes, with a reason naming the check "ci" and "https://github.com/acme/widgets/actions/runs/7203"
      And Green's gate line for "commands.lint" passes, with a reason naming the check "ci" and "https://github.com/acme/widgets/actions/runs/7203"
      And no Green gate line names "https://github.com/acme/widgets/actions/runs/7201"

    @ac-3
    Scenario: The next claim goes on to the Definition of Done check without a second re-run or a gate run in the cell
      Given the self-reviewer approves in its first round without a new commit
      And the PR reviewer finds nothing on its first review
      When the cell runs
      And the next claim's cell runs from green
      Then the cell ended its first claim while the re-run of the check "ci" on "c0ffee1" was still running
      And the factory re-ran the check "ci" on "c0ffee1" 1 time
      And in the next claim the factory asked for no re-run
      And in the next claim Green's agent ran 0 times
      And in the next claim the cell didn't run "npm test"
      And in the next claim Green checked the Definition of Done at "c0ffee1"
      And no attempt in the run says CI failed on "c0ffee1"
      And the item moves to InReview

  Rule: When the re-run's check run fails again, the next claim charges the failure as today

    Background:
      Given the repo host lists no check run on "c0ffee1" when the first claim reads CI after asking for the re-run of the check "ci"
      And by the next claim the re-run of the check "ci" has failed again on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7203", failing the scenario "Totals include VAT"
      And Green's fix is the commit "c0ffee2"
      And CI passes after Green's fix

    @ac-4
    Scenario: The next claim charges one attempt for the re-run's failure and sends Green's agent the failing scenario
      When the cell runs
      And the next claim's cell runs from green
      Then the cell ended its first claim while the re-run of the check "ci" on "c0ffee1" was still running
      And exactly 1 attempt in the run says CI failed on "c0ffee1"
      And that attempt is the next claim's green attempt, and it counts against the stage's retries
      And in the next claim Green's agent ran 1 time
      And Green's brief names the check "ci" and "https://github.com/acme/widgets/actions/runs/7203"
      And Green's brief names the scenario "Totals include VAT"
      And the factory re-ran the check "ci" on "c0ffee1" 1 time

    @ac-4
    Scenario: The charged failure says the check was re-run and failed again, not that it passed
      When the cell runs
      And the next claim's cell runs from green
      Then the attempt that says CI failed on "c0ffee1" says the check "ci" was re-run on "c0ffee1" and failed again
      And no attempt in the run says the check "ci" passed on the re-run on "c0ffee1"
      And in the next claim the cell didn't run "npm test" at "c0ffee1"
