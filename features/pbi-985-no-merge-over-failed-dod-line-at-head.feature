@pbi-985 @db
Feature: The factory merges a PR only when no Definition of Done line the cell judged has failed at the head it merges
  The cell checks the Definition of Done at a commit and records a verdict for each line: passed, failed, or left
  for the person who merges. When a line fails and the stage has used its attempts, the item stops in Needs input
  on a question about that line, with its PR still open. Today the poller merges a Needs input item's PR once GitHub
  reads it clean, an allowlisted user has approved it and every line left for the person who merges is ticked. It
  never looks at the cell's verdicts, so it can merge a PR at a head where a Definition of Done line failed.
  With this item, the poller doesn't merge a PR while the cell's last verdicts at the PR's head fail a line. The
  item stays in Needs input with its question open. When a later attempt pushes a new head and every line passes
  there, the poller merges the PR at that head. An In review item whose last verdicts at its head all passed
  merges as today. While the poller passes a PR over for a failed line, the item's row under Waiting on you on
  Floor names the failed line and the head.
  GitHub, the board and the clock are fakes. Every scenario needs Postgres, which each test starts for itself, so
  cells and CI both run them. "The operator opens Floor" means today's Floor.

  Background:
    Given "octo" and "kim" are allowlisted users
    And an operator "octo" is signed in
    And the repo's Definition of Done has these lines:
      | line | text                                               |
      | 1    | Tests pass. `run: npm test`                        |
      | 3    | The spec describes any behaviour this change adds. |
    And the factory holds item 482 "Retry uploads" in state "NeedsInput" whose open run has PR 57 in "acme/widgets"
    And PR 57's head is commit "c0ffee1"
    And the cell checked the Definition of Done at commit "c0ffee1" with these verdicts:
      | line | status | reason                             |
      | 1    | passed | npm test exited 0                  |
      | 3    | failed | the spec doesn't mention the retry |
    And item 482 waits on an open question "Green failed: Definition of Done line 3 failed"
    And "octo" has approved PR 57
    And every required check on PR 57 has passed
    And PR 57's Definition of Done leaves no line for the person who merges
    And GitHub reports PR 57 as "clean"

  Rule: A Definition of Done line that failed at the PR's head stops the merge, and the item stays in Needs input

    @ac-1
    Scenario: A Needs input item whose PR is clean and approved isn't merged while a line failed at its head
      When the poller runs once
      Then the factory hasn't merged PR 57
      And the factory holds item 482 in state "NeedsInput"
      And the question "Green failed: Definition of Done line 3 failed" is still open

    @ac-1
    Scenario: Polling again doesn't merge the PR or ask GitHub to merge it
      When the poller runs twice
      Then the factory never asked GitHub to merge PR 57
      And the factory holds item 482 in state "NeedsInput"
      And the question "Green failed: Definition of Done line 3 failed" carries no note about a merge

    @ac-1
    Scenario: The last verdicts at the head decide, so a line that passed and then failed at the same head stops the merge
      Given the cell had earlier checked the Definition of Done at commit "c0ffee1" with every line passed
      And the cell's later check at commit "c0ffee1" failed line 3 with the reason "the spec doesn't mention the retry"
      When the poller runs once
      Then the factory hasn't merged PR 57
      And the factory holds item 482 in state "NeedsInput"

    @ac-1
    Scenario: An approval from a second allowlisted user doesn't merge over the failed line
      Given "kim" has approved PR 57
      When the poller runs once
      Then the factory hasn't merged PR 57
      And the factory holds item 482 in state "NeedsInput"

  Rule: A later attempt that pushes a new head where every line passes lets the poller merge the PR at that head

    @ac-2
    Scenario: After a new head passes every line, the poller merges the PR at that head
      When the poller runs once
      Then the factory hasn't merged PR 57
      When a later attempt pushes commit "c0ffee2" as PR 57's head
      And the cell checks the Definition of Done at commit "c0ffee2" with every line passed
      And GitHub reports PR 57 as "clean"
      And GitHub would merge PR 57 as commit "abc123"
      And the poller runs once
      Then the factory has merged PR 57 with a squash merge
      And the factory asked GitHub to merge PR 57 at head "c0ffee2"
      And the factory holds item 482 in state "Accepted"
      And the item's run records the merge commit "abc123"

    @ac-2
    Scenario: A new head where the same line fails again still isn't merged
      When the poller runs once
      Then the factory hasn't merged PR 57
      When a later attempt pushes commit "c0ffee2" as PR 57's head
      And the cell checks the Definition of Done at commit "c0ffee2", failing line 3 with the reason "section 11 still describes one ask"
      And GitHub reports PR 57 as "clean"
      And the poller runs once
      Then the factory hasn't merged PR 57
      And the factory holds item 482 in state "NeedsInput"

    @ac-2
    Scenario: A new head where a different line fails isn't merged either
      When the poller runs once
      Then the factory hasn't merged PR 57
      When a later attempt pushes commit "c0ffee2" as PR 57's head
      And the cell checks the Definition of Done at commit "c0ffee2", passing line 3 and failing line 1 with the reason "exit 1"
      And GitHub reports PR 57 as "clean"
      And the poller runs once
      Then the factory hasn't merged PR 57
      And the factory holds item 482 in state "NeedsInput"

    @ac-2
    Scenario: The merge at the new head closes the question with a note naming the merge
      When the poller runs once
      Then the question "Green failed: Definition of Done line 3 failed" is still open
      When a later attempt pushes commit "c0ffee2" as PR 57's head
      And the cell checks the Definition of Done at commit "c0ffee2" with every line passed
      And GitHub reports PR 57 as "clean"
      And GitHub would merge PR 57 as commit "abc123"
      And the poller runs once
      Then the question "Green failed: Definition of Done line 3 failed" is closed without an answer
      And the question "Green failed: Definition of Done line 3 failed" carries a note that the factory merged PR 57 as commit "abc123"

  Rule: An In review item whose last verdicts at its head all passed merges as it does today

    @ac-3 @regression
    Scenario: An In review item whose last verdicts at its head all passed is merged when clean and approved
      Given the factory holds item 483 "Export CSV" in state "InReview" whose open run has PR 58 in "acme/widgets"
      And PR 58's head is commit "beef001"
      And the cell checked the Definition of Done at commit "beef001" with every line passed
      And "octo" has approved PR 58
      And every required check on PR 58 has passed
      And PR 58's Definition of Done leaves no line for the person who merges
      And GitHub reports PR 58 as "clean"
      And GitHub would merge PR 58 as commit "def456"
      When the poller runs once
      Then the factory has merged PR 58 with a squash merge
      And the factory holds item 483 in state "Accepted"
      And the item's history for item 483 shows exactly one move to "Accepted", by the "merged" event

    @ac-3 @regression
    Scenario: A line that failed at an older head doesn't stop an In review item whose last verdicts at its head all passed
      Given the factory holds item 483 "Export CSV" in state "InReview" whose open run has PR 58 in "acme/widgets"
      And the cell checked the Definition of Done at commit "beef000", failing line 3 with the reason "the spec doesn't mention the export"
      And PR 58's head is commit "beef001"
      And the cell checked the Definition of Done at commit "beef001" with every line passed
      And "octo" has approved PR 58
      And every required check on PR 58 has passed
      And PR 58's Definition of Done leaves no line for the person who merges
      And GitHub reports PR 58 as "clean"
      And GitHub would merge PR 58 as commit "def456"
      When the poller runs once
      Then the factory has merged PR 58 with a squash merge
      And the factory holds item 483 in state "Accepted"

    @ac-3 @ac-1
    Scenario: Of two clean, approved PRs, only the one with no failed line at its head is merged
      Given the factory holds item 483 "Export CSV" in state "InReview" whose open run has PR 58 in "acme/widgets"
      And PR 58's head is commit "beef001"
      And the cell checked the Definition of Done at commit "beef001" with every line passed
      And "octo" has approved PR 58
      And every required check on PR 58 has passed
      And PR 58's Definition of Done leaves no line for the person who merges
      And GitHub reports PR 58 as "clean"
      And GitHub would merge PR 58 as commit "def456"
      When the poller runs once
      Then the factory has merged PR 58 with a squash merge
      And the factory holds item 483 in state "Accepted"
      And the factory hasn't merged PR 57
      And the factory holds item 482 in state "NeedsInput"

  Rule: While the poller passes a PR over for a failed line, the item's Waiting on you row names the line and the head

    @ac-4
    Scenario: The Waiting on you row names the failed line and the head the poller passed over
      When the poller runs once
      And the operator opens Floor
      Then "Waiting on you" lists item 482 "Retry uploads"
      And item 482's row in "Waiting on you" says the factory won't merge PR 57 while a Definition of Done line fails at its head
      And item 482's row in "Waiting on you" names Definition of Done line 3 "The spec describes any behaviour this change adds."
      And item 482's row in "Waiting on you" names the head "c0ffee1"

    @ac-4
    Scenario: The row still shows the question the item waits on
      When the poller runs once
      And the operator opens Floor
      Then item 482's row in "Waiting on you" names the head "c0ffee1"
      And item 482's row in "Waiting on you" shows the question "Green failed: Definition of Done line 3 failed"

    @ac-4
    Scenario: After a new head fails the line again, the row names the new head and not the old one
      When the poller runs once
      And a later attempt pushes commit "c0ffee2" as PR 57's head
      And the cell checks the Definition of Done at commit "c0ffee2", failing line 3 with the reason "section 11 still describes one ask"
      And GitHub reports PR 57 as "clean"
      And the poller runs once
      And the operator opens Floor
      Then item 482's row in "Waiting on you" names the head "c0ffee2"
      And item 482's row in "Waiting on you" doesn't name the head "c0ffee1"

    @ac-4
    Scenario: Once the PR merges at a passing head, the item leaves Waiting on you
      When the poller runs once
      And the operator opens Floor
      Then item 482's row in "Waiting on you" names the head "c0ffee1"
      When a later attempt pushes commit "c0ffee2" as PR 57's head
      And the cell checks the Definition of Done at commit "c0ffee2" with every line passed
      And GitHub reports PR 57 as "clean"
      And GitHub would merge PR 57 as commit "abc123"
      And the poller runs once
      And the operator opens Floor
      Then "Waiting on you" doesn't list item 482
