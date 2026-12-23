@pbi-947
Feature: A claim that resumes a CI wait after a person pushed to the branch reads CI on the person's commit, not the old one
  Since #515, a stage that pushes a commit and finds CI on it still running ends its claim, and the next claim
  goes on from where the stage stopped once that CI run finishes. Since #233, a failed check is re-run once
  before the failure is charged to an attempt. But a person can push to the item's branch while the item
  waits. When CI on the factory's commit then fails, the next claim still acts on the factory's commit. It
  re-runs that commit's failed checks, which starts CI on the branch again and cancels the CI run on the
  person's newer commit. The factory then charges a failure on a commit that is no longer the branch's head.
  With this item, a claim that resumes a CI wait first looks at the branch. If a person pushed a newer commit
  there, the claim re-runs no check on the old commit and leaves CI on the person's commit running. It reads
  CI on the person's commit instead and acts on that as it does on any commit: it ends the claim while CI there
  is still running, goes on when it passes, and on a failure re-runs the failed checks once and charges what
  still fails. When nobody pushed to the branch, the claim re-runs the failed checks on the old commit once,
  as it does today.
  In every scenario "c0ffee1" and "m3rge01" are commits the factory pushed, and "c0ffee2" and "m3rge02" are
  commits a person pushed. The scenarios run the cell engine against a fake control plane, a fake agent, a fake
  repo host and a fake clock, so cells run them all.

  Background:
    Given a run for item 482 whose scenarios were signed off
    And CI passes on every commit unless a scenario says otherwise

  Rule: A resumed claim re-runs no check on the old commit once a person pushed a newer one, and leaves CI on the person's commit running

    @ac-1
    Scenario: open-pr's next claim re-runs no check on its own head when a person pushed onto the branch during the wait
      Given open-pr pushed the PR's first head "c0ffee1" and ended its claim while CI on it was still running
      And a person pushes the commit "c0ffee2" to the item's branch
      And CI has since reported the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the test "totals include VAT"
      And the check "ci" is still running on "c0ffee2"
      When the next claim's cell runs from open-pr
      Then the factory re-ran no check on "c0ffee1"
      And the factory cancelled no CI run on "c0ffee2"
      And the check "ci" is still running on "c0ffee2" when the next claim ends

    @ac-1
    Scenario: address's next claim re-runs no check on its own commit when a person pushed onto the branch during the wait
      Given a run for item 482 whose PR is in review
      And a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And address pushed the commit "m3rge01" and ended its claim while CI on it was still running
      And a person pushes the commit "m3rge02" to the item's branch
      And CI has since reported the check "ci" failed on "m3rge01" at "https://github.com/acme/widgets/actions/runs/7101", failing the test "parses the config"
      And the check "ci" is still running on "m3rge02"
      When the next claim's cell runs from address
      Then the factory re-ran no check on "m3rge01"
      And the factory cancelled no CI run on "m3rge02"
      And the check "ci" is still running on "m3rge02" when the next claim ends

    @ac-1
    Scenario: A person who pushes after CI on the old commit already failed, but before the next claim, is treated the same way
      Given open-pr pushed the PR's first head "c0ffee1" and ended its claim while CI on it was still running
      And CI has since reported the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the test "totals include VAT"
      And a person then pushes the commit "c0ffee2" to the item's branch
      And the check "ci" is still running on "c0ffee2"
      When the next claim's cell runs from open-pr
      Then the factory re-ran no check on "c0ffee1"
      And the factory cancelled no CI run on "c0ffee2"

    @ac-1
    Scenario: Every failed check on the old commit is left alone, not just the first
      Given open-pr pushed the PR's first head "c0ffee1" and ended its claim while CI on it was still running
      And a person pushes the commit "c0ffee2" to the item's branch
      And CI has since reported these checks on "c0ffee1":
        | check | status |
        | lint  | passed |
        | ci    | failed |
        | e2e   | failed |
      And the check "ci" is still running on "c0ffee2"
      When the next claim's cell runs from open-pr
      Then the factory re-ran the check "ci" on "c0ffee1" 0 times
      And the factory re-ran the check "e2e" on "c0ffee1" 0 times
      And the factory cancelled no CI run on "c0ffee2"

  Rule: A resumed claim reads CI on the person's commit and acts on it as on any commit

    @ac-2
    Scenario: CI still running on the person's commit ends the claim without charging the attempt
      Given open-pr pushed the PR's first head "c0ffee1" and ended its claim while CI on it was still running
      And a person pushes the commit "c0ffee2" to the item's branch
      And CI has since reported the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the test "totals include VAT"
      And the check "ci" is still running on "c0ffee2"
      When the next claim's cell runs from open-pr
      Then in the next claim the factory read CI on "c0ffee2"
      And the cell ended its claim while CI on "c0ffee2" was still running
      And the item moves to Queued
      And the item's run resumes from "open-pr"
      And no attempt in the run says CI failed on "c0ffee1"
      And no open-pr attempt counts against the stage's retries
      And Green ran 1 time

    @ac-2
    Scenario: CI passing on the person's commit lets the claim go on to PR review
      Given open-pr pushed the PR's first head "c0ffee1" and ended its claim while CI on it was still running
      And a person pushes the commit "c0ffee2" to the item's branch
      And CI has since reported the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the test "totals include VAT"
      And CI has since passed on "c0ffee2"
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from open-pr
      Then in the next claim the factory read CI on "c0ffee2"
      And the factory re-ran no check on "c0ffee1"
      And no attempt in the run says CI failed on "c0ffee1"
      And in the next claim the open-pr agent ran 0 times
      And in the next claim the PR reviewer reviewed "c0ffee2"
      And the cell ran these stages, in order:
        | stage     |
        | open-pr   |
        | pr-review |
      And the item moves to InReview

    @ac-2
    Scenario: CI passing on the person's commit lets address's claim go on, without the PR addresser running again
      Given a run for item 482 whose PR is in review
      And a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And address pushed the commit "m3rge01" and ended its claim while CI on it was still running
      And a person pushes the commit "m3rge02" to the item's branch
      And CI has since reported the check "ci" failed on "m3rge01" at "https://github.com/acme/widgets/actions/runs/7101", failing the test "parses the config"
      And CI has since passed on "m3rge02"
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from address
      Then in the next claim the factory read CI on "m3rge02"
      And in the next claim the PR addresser ran 0 times
      And no attempt in the run says CI failed on "m3rge01"
      And Green ran 0 times
      And the item moves to InReview

    @ac-2
    Scenario: A failure on the person's commit is re-run once and, failing again, is charged and goes back to Green with its own checks
      Given open-pr pushed the PR's first head "c0ffee1" and ended its claim while CI on it was still running
      And a person pushes the commit "c0ffee2" to the item's branch
      And CI has since reported the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the test "totals include VAT"
      And CI has since reported the check "e2e" failed on "c0ffee2" at "https://github.com/acme/widgets/actions/runs/7202", failing the test "signs in"
      And the check "e2e" fails again when it is re-run on "c0ffee2"
      And CI passes after Green's fix
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from open-pr
      Then the factory re-ran the check "e2e" on "c0ffee2" 1 time
      And the factory re-ran no check on "c0ffee1"
      And exactly 1 attempt in the run says CI failed on "c0ffee2"
      And no attempt in the run says CI failed on "c0ffee1"
      And Green's brief names the check "e2e" and "https://github.com/acme/widgets/actions/runs/7202"
      And Green's brief names the test "signs in"
      And Green's brief doesn't name the test "totals include VAT"
      And the item moves to InReview

    @ac-2
    Scenario: A failure on the person's commit that passes when re-run counts as green
      Given open-pr pushed the PR's first head "c0ffee1" and ended its claim while CI on it was still running
      And a person pushes the commit "c0ffee2" to the item's branch
      And CI has since reported the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the test "totals include VAT"
      And CI has since reported the check "e2e" failed on "c0ffee2" at "https://github.com/acme/widgets/actions/runs/7202", failing the test "signs in"
      And the check "e2e" passes when it is re-run on "c0ffee2"
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from open-pr
      Then the factory re-ran the check "e2e" on "c0ffee2" 1 time
      And the factory re-ran no check on "c0ffee1"
      And no attempt in the run says CI failed on "c0ffee1"
      And no attempt in the run says CI failed on "c0ffee2"
      And Green ran 1 time
      And the item moves to InReview

  Rule: When nobody pushed to the branch, the resumed claim re-runs the failed checks on the old commit once, as it does today

    @ac-3 @regression
    Scenario: open-pr's next claim re-runs its head's failed check once and, failing again, goes back to Green
      Given open-pr pushed the PR's first head "c0ffee1" and ended its claim while CI on it was still running
      And CI has since reported the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the test "totals include VAT"
      And the check "ci" fails again when it is re-run on "c0ffee1"
      And CI passes after Green's fix
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from open-pr
      Then the factory re-ran the check "ci" on "c0ffee1" 1 time
      And exactly 1 attempt in the run says CI failed on "c0ffee1"
      And Green's brief names the check "ci" and "https://github.com/acme/widgets/actions/runs/7201"
      And the item moves to InReview

    @ac-3 @regression
    Scenario: open-pr's next claim re-runs its head's failed check once and, passing, goes on to PR review
      Given open-pr pushed the PR's first head "c0ffee1" and ended its claim while CI on it was still running
      And CI has since reported the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the test "totals include VAT"
      And the check "ci" passes when it is re-run on "c0ffee1"
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from open-pr
      Then the factory re-ran the check "ci" on "c0ffee1" 1 time
      And no attempt in the run says CI failed on "c0ffee1"
      And the item moves to InReview

    @ac-3 @regression
    Scenario: address's next claim re-runs its commit's failed check once when nobody pushed to the branch
      Given a run for item 482 whose PR is in review
      And a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And address pushed the commit "m3rge01" and ended its claim while CI on it was still running
      And CI has since reported the check "ci" failed on "m3rge01" at "https://github.com/acme/widgets/actions/runs/7101", failing the test "parses the config"
      And the check "ci" fails again when it is re-run on "m3rge01"
      And CI passes after Green's fix
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from address
      Then the factory re-ran the check "ci" on "m3rge01" 1 time
      And exactly 1 attempt in the run says CI failed on "m3rge01"
      And the item moves to InReview
