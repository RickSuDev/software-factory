@pbi-907 @db
Feature: An InReview item whose PR head fails 3 or more tests goes back to address on the same poll, with no re-run
  When CI fails on the head of an InReview item's PR, the worker re-runs the failed checks once before it sends the
  item back to address (#233, #235), so a flaky check doesn't cost the item a claim. A failure that names 3 or more
  tests has never been flaky, so the re-run only delays the fix.
  With this item, when the failed checks on the head name 3 or more failing tests between them, each counted once,
  the worker asks for no re-run and records none. The same poll, or the same webhook delivery, moves the item to
  Queued at address with the failure as its findings. Below 3 the failed checks are re-run once, as before. A failure
  whose tests the default branch's head fails too still leaves the item in review.
  In every scenario, item 482's open run has PR 57 in "acme/widgets", and nothing else sends the item back: its PR
  merges cleanly with its base and no review asks for changes. GitHub, the board, the repo host, the webhook
  deliveries and the clock are fakes. GitHub accepts every re-run it is asked for, and unless a scenario says how a
  re-run ends, it is still running at every later read, which leaves the item in review. Every scenario needs
  Postgres, which each test starts for itself, so cells and CI both run them.

  Background:
    Given the factory holds item 482 in state "InReview" with PR 57 in "acme/widgets"
    And the head of PR 57 is "c0ffee1"
    And PR 57 merges cleanly with its base
    And nobody has asked for changes on PR 57
    And the head of "main" is "b4se001"

  Rule: When the failed checks on the head name 3 or more failing tests, the item goes back to address at once with no re-run

    @ac-8
    Scenario: The poll that reads a failure of 3 tests moves the item to Queued at address, with the failure as its findings
      Given CI passed on "b4se001"
      And CI reports the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7301", failing the tests "totals include VAT", "rounds to cents" and "signs in"
      When the poller runs once
      Then the factory asked for no re-run on "c0ffee1"
      And the factory has no re-run on record for "c0ffee1"
      And the factory holds item 482 in state "Queued"
      And the item's run resumes from "address"
      And the item's findings say CI failed on "c0ffee1"
      And the item's findings name the check "ci" and "https://github.com/acme/widgets/actions/runs/7301"
      And the item's findings name the tests "totals include VAT", "rounds to cents" and "signs in"
      And the item's "changes_requested" event names CI failing on "c0ffee1" as its cause

    @ac-8
    Scenario: Two failed checks that name 3 different tests between them both go back on the same poll
      Given CI passed on "b4se001"
      And these checks report on "c0ffee1":
        | check | status | url                                               | failing tests                       |
        | ci    | failed | https://github.com/acme/widgets/actions/runs/7301 | totals include VAT, rounds to cents |
        | e2e   | failed | https://github.com/acme/widgets/actions/runs/7302 | rounds to cents, signs in           |
      When the poller runs once
      Then the factory asked for no re-run on "c0ffee1"
      And the factory holds item 482 in state "Queued"
      And the item's findings name the check "ci" and "https://github.com/acme/widgets/actions/runs/7301"
      And the item's findings name the check "e2e" and "https://github.com/acme/widgets/actions/runs/7302"

    @ac-8
    Scenario: GitHub's delivery that a check suite completed sends the item back with no re-run and no poll
      Given CI passed on "b4se001"
      And CI reports the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7301", failing the tests "totals include VAT", "rounds to cents" and "signs in"
      When GitHub delivers that a check suite completed on "c0ffee1" in "acme/widgets"
      Then the factory asked for no re-run on "c0ffee1"
      And the factory holds item 482 in state "Queued"
      And the item's run resumes from "address"
      And the item's findings name the tests "totals include VAT", "rounds to cents" and "signs in"

    @ac-8
    Scenario: While another check on the head still runs the item stays in review, and the poll after it finishes sends the item back
      Given CI passed on "b4se001"
      And CI reports the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7301", failing the tests "totals include VAT", "rounds to cents" and "signs in"
      And the check "e2e" is still running on "c0ffee1"
      When the poller runs once
      Then the factory holds item 482 in state "InReview"
      When the check "e2e" finishes on "c0ffee1" and passes
      And the poller runs once
      Then the factory asked for no re-run on "c0ffee1"
      And the factory holds item 482 in state "Queued"
      And the item's findings name the check "ci" and "https://github.com/acme/widgets/actions/runs/7301"
      And the item's findings don't name the check "e2e"

  Rule: The default branch's head is still read before the item goes back

    @ac-8
    Scenario: 3 tests of which the default branch's head fails only 2 send the item back with no re-run
      Given CI reports the check "ci" failed on "b4se001" at "https://github.com/acme/widgets/actions/runs/7001", failing the tests "totals include VAT" and "rounds to cents"
      And CI reports the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7301", failing the tests "totals include VAT", "rounds to cents" and "signs in"
      When the poller runs once
      Then the factory asked for no re-run on "c0ffee1"
      And the factory holds item 482 in state "Queued"
      And the item's run resumes from "address"

    @ac-9
    Scenario: 3 tests the default branch's head fails too leave the item in review, with no re-run
      Given CI reports the check "ci" failed on "b4se001" at "https://github.com/acme/widgets/actions/runs/7001", failing the tests "totals include VAT", "rounds to cents" and "signs in"
      And CI reports the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7301", failing the tests "totals include VAT", "rounds to cents" and "signs in"
      When the poller runs once
      Then the factory asked for no re-run on "c0ffee1"
      And the factory holds item 482 in state "InReview"
      And item 482 has no "changes_requested" event since it came to InReview

  Rule: Below 3 failing tests, the failed checks on the head are still re-run once before the item goes back

    @ac-4 @regression
    Scenario: A failed check that names 2 tests is re-run once, and a pass on the re-run keeps the item in review
      Given CI passed on "b4se001"
      And CI reports the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7301", failing the tests "totals include VAT" and "rounds to cents"
      And the check "ci" passes when it is re-run on "c0ffee1"
      When the poller runs once
      And the poller runs once
      Then the factory re-ran the check "ci" on "c0ffee1" 1 time
      And the factory holds item 482 in state "InReview"
      And item 482 has no "changes_requested" event since it came to InReview
