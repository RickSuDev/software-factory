@pbi-1073 @db
Feature: The factory checks the merged result before it merges a PR that is behind its base
  Today the poller merges a PR once GitHub reads it clean, an allowlisted user has approved it and every other merge
  condition holds. It doesn't look at whether the PR's head holds the base's tip. So two PRs that each passed CI
  alone can both merge and leave the base red together, as #578 and #579 did on "main".
  With this item, a repo's config can name a merge check: a quick command the factory runs on the PR's head merged
  with the base's current tip. A PR whose head already holds the base's tip merges as today. A PR behind its base
  waits while the factory runs the merge check on the merged result, and the factory leaves the PR's branch as it is.
  When the merge check passes for the PR's head and the base's current tip, the poller merges the PR, with no full CI
  run on the branch first. A pass for an older pair doesn't count. A merge check that fails, and fails again on its one
  re-run, sends the item back to Queued, and its next claim merges the base and gives Green the failure as a finding.
  A repo whose config names no merge check merges a PR behind its base as today.
  In every scenario the repo is "acme/widgets" and the PR's base is "main". "kim" is an allowlisted user. GitHub, the
  merge check's runner, the board and the clock are fakes. Every scenario needs Postgres, which each test starts for
  itself, so cells and CI both run them. Merging a PR whose head holds the base's tip and merging a PR in a repo with
  no merge check both work today, so the scenarios that only check those are tagged @regression.

  Background:
    Given "kim" is an allowlisted user
    And the factory holds item 482 "Retry uploads" in state "InReview" whose open run has PR 57 in "acme/widgets"
    And PR 57's head is commit "c0ffee1"
    And "kim" has approved PR 57
    And every required check on PR 57 has passed
    And PR 57's Definition of Done leaves no line for the person who merges
    And GitHub reports PR 57 as "clean"
    And GitHub would merge PR 57 as commit "abc123"

  Rule: A PR whose head holds the base's tip merges as today, with no merge check

    @ac-1 @regression
    Scenario: A PR whose head holds the tip of main merges on the poll that reads it
      Given the repo's config names the merge check "npm run merge-check"
      And the tip of "main" is commit "b4se002"
      And PR 57's head holds commit "b4se002" of "main"
      When the poller runs once
      Then the factory has merged PR 57 with a squash merge
      And the factory holds item 482 in state "Accepted"
      And the item's run records the merge commit "abc123"

    @ac-1 @regression
    Scenario: A PR whose head holds the tip of main starts no merge check
      Given the repo's config names the merge check "npm run merge-check"
      And the tip of "main" is commit "b4se002"
      And PR 57's head holds commit "b4se002" of "main"
      When the poller runs once
      Then the factory has merged PR 57 with a squash merge
      And the factory started no merge check for PR 57

    @ac-1 @ac-2
    Scenario: Of two ready PRs, the one that holds the tip of main merges and the one behind it waits
      Given the repo's config names the merge check "npm run merge-check"
      And the factory holds item 483 "Resize avatars" in state "InReview" whose open run has PR 58 in "acme/widgets"
      And PR 58's head is commit "deadbe1"
      And "kim" has approved PR 58
      And every required check on PR 58 has passed
      And PR 58's Definition of Done leaves no line for the person who merges
      And GitHub reports PR 58 as "clean"
      And the tip of "main" is commit "b4se002"
      And PR 57's head holds commit "b4se002" of "main"
      And PR 58's head doesn't hold commit "b4se002" of "main"
      When the poller runs once
      Then the factory has merged PR 57 with a squash merge
      And the factory hasn't merged PR 58
      And the factory holds item 483 in state "InReview"
      And the factory started a merge check of PR 58's head "deadbe1" merged with commit "b4se002" of "main"

  Rule: A PR behind its base waits while a merge check runs on the merged result, and its branch is left as it is

    @ac-2
    Scenario: A ready PR behind main isn't merged, and a merge check starts on the merged result
      Given the repo's config names the merge check "npm run merge-check"
      And the tip of "main" is commit "b4se002"
      And PR 57's head doesn't hold commit "b4se002" of "main"
      When the poller runs once
      Then the factory hasn't merged PR 57
      And the factory holds item 482 in state "InReview"
      And the factory started a merge check of PR 57's head "c0ffee1" merged with commit "b4se002" of "main"
      And the merge check runs the command "npm run merge-check"

    @ac-2
    Scenario: The factory leaves the branch of a PR behind main as it is
      Given the repo's config names the merge check "npm run merge-check"
      And the tip of "main" is commit "b4se002"
      And PR 57's head doesn't hold commit "b4se002" of "main"
      When the poller runs once
      Then PR 57's head is still commit "c0ffee1"
      And the factory never asked GitHub to update PR 57's branch
      And nothing was pushed to PR 57's branch

    @ac-2
    Scenario: A poll while the merge check still runs neither merges the PR nor starts a second check
      Given the repo's config names the merge check "npm run merge-check"
      And the tip of "main" is commit "b4se002"
      And PR 57's head doesn't hold commit "b4se002" of "main"
      And the poller has run once
      And the merge check of "c0ffee1" with "b4se002" is still running
      When the poller runs once
      Then the factory hasn't merged PR 57
      And the factory started one merge check for PR 57 in all

  Rule: A merge check that passed for the PR's head and the base's current tip lets the poller merge the PR without another full CI run

    @ac-3
    Scenario: After the merge check passes, the poller merges the PR at the head it checked
      Given the repo's config names the merge check "npm run merge-check"
      And the tip of "main" is commit "b4se002"
      And PR 57's head doesn't hold commit "b4se002" of "main"
      And the merge check of PR 57's head "c0ffee1" with commit "b4se002" of "main" has passed
      When the poller runs once
      Then the factory has merged PR 57 with a squash merge
      And the factory asked GitHub to merge PR 57 at head "c0ffee1"
      And the factory holds item 482 in state "Accepted"
      And the item's run records the merge commit "abc123"

    @ac-3
    Scenario: The merge after a passed merge check runs no full CI on the branch first
      Given the repo's config names the merge check "npm run merge-check"
      And the tip of "main" is commit "b4se002"
      And PR 57's head doesn't hold commit "b4se002" of "main"
      And the merge check of PR 57's head "c0ffee1" with commit "b4se002" of "main" has passed
      When the poller runs once
      Then the factory has merged PR 57 with a squash merge
      And the factory started no CI run on PR 57's branch
      And the factory never asked GitHub to update PR 57's branch

    @ac-3
    Scenario: A merge check that passed for an older head of the PR doesn't merge its new head
      Given the repo's config names the merge check "npm run merge-check"
      And the tip of "main" is commit "b4se002"
      And the merge check of PR 57's head "c0ffee1" with commit "b4se002" of "main" has passed
      And a later attempt pushes commit "c0ffee2" as PR 57's head
      And PR 57's head doesn't hold commit "b4se002" of "main"
      When the poller runs once
      Then the factory hasn't merged PR 57
      And the factory started a merge check of PR 57's head "c0ffee2" merged with commit "b4se002" of "main"

  Rule: When the base moves after a merge check passed, the old result doesn't count and the new pair is checked

    @ac-4
    Scenario: The base moved after the merge check passed, so the PR isn't merged and the new pair is checked
      Given the repo's config names the merge check "npm run merge-check"
      And the tip of "main" is commit "b4se002"
      And PR 57's head doesn't hold commit "b4se002" of "main"
      And the merge check of PR 57's head "c0ffee1" with commit "b4se002" of "main" has passed
      And "main" has since moved on to commit "b4se003"
      When the poller runs once
      Then the factory hasn't merged PR 57
      And the factory holds item 482 in state "InReview"
      And the factory started a merge check of PR 57's head "c0ffee1" merged with commit "b4se003" of "main"

    @ac-4
    Scenario: Once the merge check passes on the new pair, the poller merges the PR
      Given the repo's config names the merge check "npm run merge-check"
      And the merge check of PR 57's head "c0ffee1" with commit "b4se002" of "main" has passed
      And "main" has since moved on to commit "b4se003"
      And PR 57's head doesn't hold commit "b4se003" of "main"
      And the poller has run once
      When the merge check of PR 57's head "c0ffee1" with commit "b4se003" of "main" passes
      And the poller runs once
      Then the factory has merged PR 57 with a squash merge
      And the factory holds item 482 in state "Accepted"

  Rule: A merge check that fails twice sends the item back to Queued, and its next claim merges the base and gives Green the failure

    @ac-5
    Scenario: A first failure re-runs the merge check once and doesn't merge the PR
      Given the repo's config names the merge check "npm run merge-check"
      And the tip of "main" is commit "b4se002"
      And PR 57's head doesn't hold commit "b4se002" of "main"
      And the merge check of PR 57's head "c0ffee1" with commit "b4se002" of "main" has failed once
      When the poller runs once
      Then the factory hasn't merged PR 57
      And the factory holds item 482 in state "InReview"
      And the factory re-ran the merge check of "c0ffee1" with "b4se002" once

    @ac-5
    Scenario: A merge check that fails again on its re-run sends the item back to Queued
      Given the repo's config names the merge check "npm run merge-check"
      And the tip of "main" is commit "b4se002"
      And PR 57's head doesn't hold commit "b4se002" of "main"
      And the merge check of PR 57's head "c0ffee1" with commit "b4se002" of "main" has failed with the output "Two steps match the Backlog watcher row"
      And its one re-run has failed with the output "Two steps match the Backlog watcher row"
      When the poller runs once
      Then the factory hasn't merged PR 57
      And the factory holds item 482 in state "Queued"
      And the factory didn't re-run the merge check of "c0ffee1" with "b4se002" a second time

    @ac-5
    Scenario: The claim after a twice-failed merge check merges the base and gives Green the failure as a finding
      Given the repo's config names the merge check "npm run merge-check"
      And the tip of "main" is commit "b4se002"
      And PR 57's head doesn't hold commit "b4se002" of "main"
      And the merge check of PR 57's head "c0ffee1" with commit "b4se002" of "main" has failed with the output "Two steps match the Backlog watcher row"
      And its one re-run has failed with the output "Two steps match the Backlog watcher row"
      And the poller has run once
      When the cell claims item 482
      Then when the green stage begins, the item's branch holds commit "b4se002" of "main"
      And Green's brief has a finding that names the merge check "npm run merge-check"
      And that finding holds the output "Two steps match the Backlog watcher row"
      And that finding names commit "c0ffee1" and commit "b4se002" of "main"

    @ac-5
    Scenario: A merge check that fails once and passes on its re-run lets the poller merge the PR
      Given the repo's config names the merge check "npm run merge-check"
      And the tip of "main" is commit "b4se002"
      And PR 57's head doesn't hold commit "b4se002" of "main"
      And the merge check of PR 57's head "c0ffee1" with commit "b4se002" of "main" has failed once
      And its one re-run has passed
      When the poller runs once
      Then the factory has merged PR 57 with a squash merge
      And the factory holds item 482 in state "Accepted"

  Rule: A repo whose config names no merge check merges a PR behind its base as today

    @ac-7 @regression
    Scenario: With no merge check in the config, a ready PR behind main merges on the poll that reads it
      Given the repo's config names no merge check
      And the tip of "main" is commit "b4se002"
      And PR 57's head doesn't hold commit "b4se002" of "main"
      When the poller runs once
      Then the factory has merged PR 57 with a squash merge
      And the factory holds item 482 in state "Accepted"
      And the item's run records the merge commit "abc123"

    @ac-7 @regression
    Scenario: With no merge check in the config, no merge check starts and the branch is left as it is
      Given the repo's config names no merge check
      And the tip of "main" is commit "b4se002"
      And PR 57's head doesn't hold commit "b4se002" of "main"
      When the poller runs once
      Then the factory started no merge check for PR 57
      And the factory never asked GitHub to update PR 57's branch
