@pbi-1483
Feature: Open-pr acts on a failed CI read of the head before it starts its agent session
  Since #701 open-pr reads CI on the head before each attempt's agent session, and starts no session while CI is still
  running. When that read finds CI failed, though, the session starts anyway. It writes a PR summary for a commit that
  has to change, and only afterwards does the factory re-run the failed checks or send the item back to Green.
  With this item, open-pr acts on the failure first:
  - Failed checks that haven't been re-run on the commit are re-run once, and no session starts before the re-run
    finishes. While it runs, the claim ends through ci_pending and nothing is charged, as #974 has it.
  - Checks that failed again on their re-run, or that GitHub refused to re-run, send the item back to Green.
  - When the base commit fails the same tests, the item goes to Needs input with the base question (#215). The bug item
    of a standing break on main is the exception (#564), and goes back to Green.
  This replaces the one scenario of #701 in which a first attempt on a commit whose CI failed starts the agent session.
  A re-run that GitHub's rate limit refuses isn't a refusal here: it is asked for again after the reset (#1167).
  The scenarios run the cell engine against a fake control plane, a fake agent, a fake repo host and a fake clock, so
  cells and CI both run them. Every scenario takes place before the repo's `ci_pending_minutes` have passed. "The next
  claim's cell" is a second cell run for the same item, resuming where the first claim ended.

  Background:
    Given a run for item 482 whose scenarios were signed off
    And the run is at open-pr with the item's branch at commit "c0ffee1"

  Rule: Checks that failed again on their re-run send the item back to Green with no agent session

    @ac-1
    Scenario: A check that failed again on its re-run sends the item back to Green
      Given the check "ci" failed on "c0ffee1", was re-run there once, and failed again at "https://github.com/acme/widgets/actions/runs/7203", failing the test "totals include VAT"
      When the cell runs
      Then no open-pr agent session started on "c0ffee1"
      And the item goes back to Green
      And the findings Green gets name the check "ci" and "https://github.com/acme/widgets/actions/runs/7203"
      And the findings Green gets name the test "totals include VAT"
      And the factory asked for no re-run on "c0ffee1" in this claim

    @ac-1
    Scenario: The findings name every check that failed again, and no check that passed
      Given the check "lint" has passed on "c0ffee1"
      And the check "ci" failed on "c0ffee1", was re-run there once, and failed again at "https://github.com/acme/widgets/actions/runs/7203", failing the test "totals include VAT"
      And the check "e2e" failed on "c0ffee1", was re-run there once, and failed again at "https://github.com/acme/widgets/actions/runs/7204", failing the test "signs in"
      When the cell runs
      Then no open-pr agent session started on "c0ffee1"
      And the item goes back to Green
      And the findings Green gets name the check "ci" and "https://github.com/acme/widgets/actions/runs/7203"
      And the findings Green gets name the check "e2e" and "https://github.com/acme/widgets/actions/runs/7204"
      And the findings Green gets don't name the check "lint"

    @ac-1
    Scenario: A failed check that names no failing test still sends the item back to Green
      Given the check "ci" failed on "c0ffee1", was re-run there once, and failed again at "https://github.com/acme/widgets/actions/runs/7203", naming no failing test
      When the cell runs
      Then no open-pr agent session started on "c0ffee1"
      And the item goes back to Green
      And the findings Green gets name the check "ci" and "https://github.com/acme/widgets/actions/runs/7203"

  Rule: Failed checks that haven't been re-run on the commit are re-run once before any agent session starts

    @ac-2
    Scenario: A failed check is re-run, and no agent session starts while the re-run runs
      Given the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201" and hasn't been re-run there
      And the re-run of "ci" on "c0ffee1" is still running whenever open-pr reads CI
      When the cell runs
      Then the factory asked for exactly 1 re-run on "c0ffee1", of the check "ci"
      And no open-pr agent session started on "c0ffee1"

    @ac-2
    Scenario: One request re-runs every failed check and leaves the passed ones alone
      Given the check "lint" has passed on "c0ffee1"
      And the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201" and hasn't been re-run there
      And the check "e2e" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7202" and hasn't been re-run there
      And the re-runs of "ci" and "e2e" on "c0ffee1" are still running whenever open-pr reads CI
      When the cell runs
      Then the factory asked for exactly 1 re-run on "c0ffee1", of the checks "ci" and "e2e"
      And no open-pr agent session started on "c0ffee1"

    @ac-2
    Scenario: A re-run that has already passed when open-pr reads CI again lets the session start, after the re-run and not before
      Given the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201" and hasn't been re-run there
      And the re-run of "ci" on "c0ffee1" has passed by the time open-pr reads CI again
      When the cell runs
      Then the factory asked for exactly 1 re-run on "c0ffee1", of the check "ci"
      And the first open-pr agent session started only after the re-run of "ci" had passed

    @ac-2
    Scenario: A re-run that has already failed when open-pr reads CI again sends the item back to Green in the same claim
      Given the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201" and hasn't been re-run there
      And the re-run of "ci" on "c0ffee1" has failed again at "https://github.com/acme/widgets/actions/runs/7203" by the time open-pr reads CI again
      When the cell runs
      Then the factory asked for exactly 1 re-run on "c0ffee1", of the check "ci"
      And no open-pr agent session started on "c0ffee1"
      And the item goes back to Green
      And the findings Green gets name the check "ci" and "https://github.com/acme/widgets/actions/runs/7203"

  Rule: While the re-run asked for before the session is still running, the claim ends through ci_pending and spends no retry

    Background:
      Given the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201" and hasn't been re-run there

    @ac-3
    Scenario Outline: The claim ends through ci_pending when CI shows the re-run as <what CI shows>
      Given CI shows the re-run of "ci" on "c0ffee1" as <what CI shows> when open-pr reads CI again
      When the cell runs
      Then no open-pr agent session started on "c0ffee1"
      And the claim ended through ci_pending for "c0ffee1"
      And the open-pr attempt is recorded as stopped
      And the open-pr attempt doesn't count against the stage's retries
      And the item moves to Queued
      And the item's run resumes from "open-pr"

      Examples:
        | what CI shows                    |
        | queued                           |
        | in progress                      |
        | not listed yet                   |
        | the old failed run, not replaced |

    @ac-3
    Scenario: A retry that ends on the re-run leaves open-pr the retries it had
      Given open-pr's attempts 1 to 2 failed in earlier claims of the run
      And the re-run of "ci" on "c0ffee1" is still running whenever open-pr reads CI
      When the cell runs
      Then no open-pr agent session started on "c0ffee1"
      And the open-pr attempt is recorded as stopped
      And open-pr has as many retries left for the next claim as it had before this one
      And the item doesn't move to Failed

    @ac-3
    Scenario: A next claim that finds the re-run still running ends through ci_pending again, with no second re-run
      Given the re-run of "ci" on "c0ffee1" is still running whenever open-pr reads CI
      When the cell runs
      And the next claim's cell runs from open-pr
      Then no open-pr agent session started on "c0ffee1" in either claim
      And both claims ended through ci_pending for "c0ffee1"
      And neither claim's open-pr attempt counts against the stage's retries
      And the factory asked for exactly 1 re-run on "c0ffee1", of the check "ci"

  Rule: Once the re-run and every other check have passed, the next claim starts the agent session

    @ac-4
    Scenario Outline: The next claim starts the session that the first claim held back, with <pr> for the item
      Given there is <pr> for the item
      And the check "lint" has passed on "c0ffee1"
      And the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201" and hasn't been re-run there
      And the re-run of "ci" on "c0ffee1" is still running in the first claim and has passed by the next claim
      When the cell runs
      And the next claim's cell runs from open-pr
      Then no open-pr agent session started in the first claim
      And an open-pr agent session started in the next claim
      And the factory asked for exactly 1 re-run on "c0ffee1", of the check "ci"
      And the item didn't go back to Green

      Examples:
        | pr         |
        | no PR yet  |
        | an open PR |

    @ac-4
    Scenario: A re-run that passed starts no session while another re-run check has failed again
      Given the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201" and hasn't been re-run there
      And the check "e2e" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7202" and hasn't been re-run there
      And the re-run of "ci" on "c0ffee1" is still running in the first claim and has passed by the next claim
      And the re-run of "e2e" on "c0ffee1" is still running in the first claim and has failed again at "https://github.com/acme/widgets/actions/runs/7204" by the next claim
      When the cell runs
      And the next claim's cell runs from open-pr
      Then no open-pr agent session started on "c0ffee1" in either claim
      And the item goes back to Green
      And the findings Green gets name the check "e2e" and "https://github.com/acme/widgets/actions/runs/7204"
      And the findings Green gets don't name the check "ci"

  Rule: Checks GitHub refuses to re-run send the item back to Green with the reason, and no agent session starts

    @ac-5
    Scenario: GitHub refuses to re-run the only failed check
      Given the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201" and hasn't been re-run there
      And GitHub refuses to re-run "ci" on "c0ffee1" with the reason "Resource not accessible by integration"
      When the cell runs
      Then no open-pr agent session started on "c0ffee1"
      And the item goes back to Green
      And the findings Green gets name the check "ci" and "https://github.com/acme/widgets/actions/runs/7201"
      And the findings Green gets say the check "ci" couldn't be re-run, with the reason "Resource not accessible by integration"

    @ac-5
    Scenario: GitHub refuses to re-run each of two failed checks, for reasons of their own
      Given the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201" and hasn't been re-run there
      And the check "e2e" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7202" and hasn't been re-run there
      And GitHub refuses to re-run "ci" on "c0ffee1" with the reason "Resource not accessible by integration"
      And GitHub refuses to re-run "e2e" on "c0ffee1" with the reason "This workflow run is too old to re-run"
      When the cell runs
      Then no open-pr agent session started on "c0ffee1"
      And the item goes back to Green
      And the findings Green gets say the check "ci" couldn't be re-run, with the reason "Resource not accessible by integration"
      And the findings Green gets say the check "e2e" couldn't be re-run, with the reason "This workflow run is too old to re-run"

    @ac-5
    Scenario: When GitHub re-runs one failed check and refuses another, the refused one goes back to Green once the re-run has passed
      Given the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201" and hasn't been re-run there
      And the check "e2e" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7202" and hasn't been re-run there
      And GitHub refuses to re-run "e2e" on "c0ffee1" with the reason "Resource not accessible by integration"
      And the re-run of "ci" on "c0ffee1" is still running in the first claim and has passed by the next claim
      When the cell runs
      And the next claim's cell runs from open-pr
      Then no open-pr agent session started on "c0ffee1" in either claim
      And the item goes back to Green
      And the findings Green gets name the check "e2e" and "https://github.com/acme/widgets/actions/runs/7202"
      And the findings Green gets say the check "e2e" couldn't be re-run, with the reason "Resource not accessible by integration"

  Rule: When the base commit fails the same tests, the item goes to Needs input with the base question instead of to Green

    Background:
      Given the check "ci" failed on "c0ffee1", was re-run there once, and failed again at "https://github.com/acme/widgets/actions/runs/7203", failing the test "parses the config"

    @ac-6
    Scenario: Every failing test also fails on the base commit
      Given the check "ci" also failed on the item's base commit, failing the test "parses the config"
      And the item isn't the bug item of a standing break on main
      When the cell runs
      Then no open-pr agent session started on "c0ffee1"
      And the item moves to NeedsInput
      And the question says the base fails in the cell
      And the question names the test "parses the config"
      And the item didn't go back to Green

    @ac-6
    Scenario: A second failed check whose test passes on the base commit sends the item back to Green
      Given the check "e2e" failed on "c0ffee1", was re-run there once, and failed again at "https://github.com/acme/widgets/actions/runs/7204", failing the test "signs in"
      And the check "ci" also failed on the item's base commit, failing the test "parses the config"
      And the check "e2e" passed on the item's base commit
      And the item isn't the bug item of a standing break on main
      When the cell runs
      Then no open-pr agent session started on "c0ffee1"
      And the item goes back to Green
      And the owner is asked no base question

    @ac-6
    Scenario: The bug item of a standing break on main goes back to Green, even though the base commit fails the same test
      Given the check "ci" also failed on the item's base commit, failing the test "parses the config"
      And the item is the bug item of a standing break on main
      When the cell runs
      Then no open-pr agent session started on "c0ffee1"
      And the item goes back to Green
      And the owner is asked no base question

  Rule: However the open-pr attempt comes about, CI that failed again after its re-run starts no agent session

    @ac-7
    Scenario: A first attempt
      Given this claim's open-pr attempt is open-pr's attempt 1
      And the check "ci" failed on "c0ffee1", was re-run there once, and failed again at "https://github.com/acme/widgets/actions/runs/7203", failing the test "totals include VAT"
      When the cell runs
      Then no open-pr agent session started on "c0ffee1"
      And the item goes back to Green

    @ac-7
    Scenario: A retry carried from an earlier claim
      Given open-pr's attempts 1 to 2 failed in earlier claims of the run
      And the check "ci" failed on "c0ffee1", was re-run there once, and failed again at "https://github.com/acme/widgets/actions/runs/7203", failing the test "totals include VAT"
      When the cell runs
      Then no open-pr agent session started on "c0ffee1"
      And the item goes back to Green

    @ac-7
    Scenario: A retry within the same claim, when CI failed again after its re-run during the first attempt
      Given this claim's open-pr attempt is open-pr's attempt 1
      And the check "ci" has passed on "c0ffee1" when the claim begins
      And open-pr's attempt 1 replies with a summary that doesn't start with "## Problem"
      And by the end of attempt 1 the check "ci" has failed on "c0ffee1", been re-run there once, and failed again at "https://github.com/acme/widgets/actions/runs/7203"
      When the cell runs
      Then exactly 1 open-pr agent session started on "c0ffee1"
      And the item goes back to Green

    @ac-7
    Scenario: A claim that resumes open-pr
      Given an earlier claim of the item started open-pr's attempt 2 and its lease expired
      And the item has been claimed again and resumes at open-pr
      And the check "ci" failed on "c0ffee1", was re-run there once, and failed again at "https://github.com/acme/widgets/actions/runs/7203", failing the test "totals include VAT"
      When the cell runs
      Then no open-pr agent session started on "c0ffee1"
      And the item goes back to Green

    @ac-7
    Scenario: The first attempt of a claim after an earlier claim's lease expired
      Given an earlier claim of the item started open-pr's attempt 1 and its lease expired
      And the item has been claimed again at open-pr
      And the check "ci" failed on "c0ffee1", was re-run there once, and failed again at "https://github.com/acme/widgets/actions/runs/7203", failing the test "totals include VAT"
      When the cell runs
      Then no open-pr agent session started on "c0ffee1"
      And the item goes back to Green

  Rule: When every check on the head has passed, the agent session starts, as it did before this item

    @ac-8 @regression
    Scenario: A first attempt on a head whose checks have all passed
      Given this claim's open-pr attempt is open-pr's attempt 1
      And the check "lint" has passed on "c0ffee1"
      And the check "ci" has passed on "c0ffee1"
      When the cell runs
      Then an open-pr agent session started

    @ac-8 @regression
    Scenario: A retry on a head whose checks have all passed
      Given open-pr's attempts 1 to 2 failed in earlier claims of the run
      And the check "ci" has passed on "c0ffee1"
      When the cell runs
      Then an open-pr agent session started

  Rule: The worker says at startup that open-pr acts on a failed CI read before its agent session

    @ac-9
    Scenario: One of the worker's startup lines says so
      When the worker starts
      Then exactly one line it prints as it starts says that open-pr acts on a failed CI read of the head before it starts its agent session
