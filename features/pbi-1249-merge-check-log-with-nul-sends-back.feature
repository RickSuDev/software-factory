@pbi-1249 @db
Feature: A PR that fails its merge check goes back to Green even when the check's log holds a NUL character
  A merge check that fails, and fails again on its one re-run on GitHub, sends the item back to Queued at green.
  Green then gets the check's log as a finding. Today the factory can't store a log that holds a NUL character
  (U+0000). The send-back fails, so the item stays in InReview. The poller has already deleted the merge check branch
  by then. So the next poll has GitHub make a new merge of the pair, CI runs on it again, it fails again, and the item
  never leaves InReview.
  With this item, the factory stores the log with U+FFFD, the replacement character, in place of each NUL. A send-back
  that can't be stored on one poll is stored by a later poll from the same failed check, and the factory makes no
  second merge of the pair while it waits. A log with no NUL reaches Green unchanged, and the merge check branch is
  deleted once the item is back in Queued, as today.
  In the outputs below, "[NUL]" stands for one NUL character (U+0000) in the check's log and "[U+FFFD]" stands for one
  replacement character. Neither stands for its own letters.
  In every scenario the repo is "acme/widgets", the PR's base is "main" and its merge check is "merge-check". "kim" is
  an allowlisted user. The repo host (GitHub), the board and the clock are fakes. Every scenario needs Postgres, which
  each test starts for itself. A log with no NUL already reaches Green unchanged and its branch is already deleted, so
  the scenarios that only check that are tagged @regression.

  Background:
    Given "kim" is an allowlisted user
    And the factory holds item 482 "Retry uploads" in state "InReview" whose open run has PR 57 in "acme/widgets"
    And PR 57's head is commit "c0ffee1"
    And "kim" has approved PR 57
    And every required check on PR 57 has passed
    And PR 57's Definition of Done leaves no line for the person who merges
    And GitHub reports PR 57 as "clean"
    And the repo's config names the merge check "merge-check"
    And the tip of "main" is commit "b4se002"
    And PR 57's head doesn't hold commit "b4se002" of "main"
    And the factory has pushed commit "m3rg002", the merge of "c0ffee1" into "b4se002", to the branch "merge-check/pr-57"

  Rule: A merge check whose log holds a NUL character still sends the item back to Queued at green, with U+FFFD in place of each NUL

    @ac-1
    Scenario: A merge check that failed twice with a NUL in its log sends the item back to Queued at green
      Given the check "merge-check" has failed on commit "m3rg002" with the output "Two steps match[NUL]the Backlog watcher row"
      And its one re-run on GitHub has failed with the output "Two steps match[NUL]the Backlog watcher row"
      When the poller runs once
      Then the factory holds item 482 in state "Queued"
      And the item's run goes next to the green stage
      And the factory hasn't merged PR 57

    @ac-1
    Scenario: Green's finding holds the log with U+FFFD in place of the NUL
      Given the check "merge-check" has failed on commit "m3rg002" with the output "Two steps match[NUL]the Backlog watcher row"
      And its one re-run on GitHub has failed with the output "Two steps match[NUL]the Backlog watcher row"
      When the poller runs once
      Then the factory holds item 482 in state "Queued"
      And Green's finding for item 482 names the check "merge-check" and commit "m3rg002"
      And Green's finding for item 482 holds the output "Two steps match[U+FFFD]the Backlog watcher row"
      And Green's finding for item 482 holds no NUL character

    @ac-1
    Scenario: Every NUL in the log, at its start, side by side and at its very end, becomes U+FFFD
      Given the check "merge-check" has failed on commit "m3rg002" with the output "[NUL]step one failed, step two[NUL][NUL]failed[NUL]"
      And its one re-run on GitHub has failed with the output "[NUL]step one failed, step two[NUL][NUL]failed[NUL]"
      When the poller runs once
      Then the factory holds item 482 in state "Queued"
      And Green's finding for item 482 holds the output "[U+FFFD]step one failed, step two[U+FFFD][U+FFFD]failed[U+FFFD]"
      And Green's finding for item 482 holds no NUL character

    @ac-1
    Scenario: The merge check branch is gone once the item with a NUL in its log is back in Queued
      Given the check "merge-check" has failed on commit "m3rg002" with the output "Two steps match[NUL]the Backlog watcher row"
      And its one re-run on GitHub has failed with the output "Two steps match[NUL]the Backlog watcher row"
      When the poller runs once
      Then the factory holds item 482 in state "Queued"
      And the branch "merge-check/pr-57" no longer exists on GitHub

    @ac-1
    Scenario: A later poll after the send-back makes no new merge of the pair
      Given the check "merge-check" has failed on commit "m3rg002" with the output "Two steps match[NUL]the Backlog watcher row"
      And its one re-run on GitHub has failed with the output "Two steps match[NUL]the Backlog watcher row"
      And the poller has run once
      When the poller runs once
      Then the factory holds item 482 in state "Queued"
      And the factory made no second merge of "c0ffee1" into "b4se002"

  Rule: A send-back that can't be stored on one poll is stored by the next from the same failed check, with no second merge

    @ac-2
    Scenario: A poll that can't store the send-back leaves the item in InReview and keeps the merge check branch
      Given the check "merge-check" has failed on commit "m3rg002" with the output "Two steps match the Backlog watcher row"
      And its one re-run on GitHub has failed with the output "Two steps match the Backlog watcher row"
      And the factory's store refuses the send-back of item 482 once
      When the poller runs once
      Then the factory holds item 482 in state "InReview"
      And the branch "merge-check/pr-57" still exists on GitHub
      And the factory made no second merge of "c0ffee1" into "b4se002"

    @ac-2
    Scenario: The next poll stores the send-back from the same failed check
      Given the check "merge-check" has failed on commit "m3rg002" with the output "Two steps match the Backlog watcher row"
      And its one re-run on GitHub has failed with the output "Two steps match the Backlog watcher row"
      And the factory's store refuses the send-back of item 482 once
      And the poller has run once
      When the poller runs once
      Then the factory holds item 482 in state "Queued"
      And the item's run goes next to the green stage
      And Green's finding for item 482 names the check "merge-check" and commit "m3rg002"
      And Green's finding for item 482 holds the output "Two steps match the Backlog watcher row"

    @ac-2
    Scenario: The factory makes no second merge of the pair for CI to run on while the send-back waits to be stored
      Given the check "merge-check" has failed on commit "m3rg002" with the output "Two steps match the Backlog watcher row"
      And its one re-run on GitHub has failed with the output "Two steps match the Backlog watcher row"
      And the factory's store refuses the send-back of item 482 once
      And the poller has run once
      When the poller runs once
      Then the factory holds item 482 in state "Queued"
      And the factory made no second merge of "c0ffee1" into "b4se002"
      And the factory pushed nothing more to the branch "merge-check/pr-57"
      And the factory didn't ask GitHub to re-run the check "merge-check" on commit "m3rg002" a second time

    @ac-2
    Scenario: Once the next poll stores the send-back, the merge check branch is gone
      Given the check "merge-check" has failed on commit "m3rg002" with the output "Two steps match the Backlog watcher row"
      And its one re-run on GitHub has failed with the output "Two steps match the Backlog watcher row"
      And the factory's store refuses the send-back of item 482 once
      And the poller has run once
      When the poller runs once
      Then the factory holds item 482 in state "Queued"
      And the branch "merge-check/pr-57" no longer exists on GitHub

  Rule: A merge check log with no NUL reaches Green unchanged, and the merge check branch is deleted, as today

    @ac-3 @regression
    Scenario: A log with no NUL reaches Green's finding unchanged
      Given the check "merge-check" has failed on commit "m3rg002" with the output "Two steps match the Backlog watcher row"
      And its one re-run on GitHub has failed with the output "Two steps match the Backlog watcher row"
      When the poller runs once
      Then the factory holds item 482 in state "Queued"
      And Green's finding for item 482 holds the output "Two steps match the Backlog watcher row"

    @ac-3 @regression
    Scenario: A log with accents, symbols and the written text of a NUL escape reaches Green unchanged
      Given the check "merge-check" has failed on commit "m3rg002" with the output "✗ café failed: expected \u0000 or \0 here"
      And its one re-run on GitHub has failed with the output "✗ café failed: expected \u0000 or \0 here"
      When the poller runs once
      Then the factory holds item 482 in state "Queued"
      And Green's finding for item 482 holds the output "✗ café failed: expected \u0000 or \0 here"

    @ac-3 @regression
    Scenario: The merge check branch is gone once the item with no NUL in its log is back in Queued
      Given the check "merge-check" has failed on commit "m3rg002" with the output "Two steps match the Backlog watcher row"
      And its one re-run on GitHub has failed with the output "Two steps match the Backlog watcher row"
      When the poller runs once
      Then the factory holds item 482 in state "Queued"
      And the branch "merge-check/pr-57" no longer exists on GitHub
