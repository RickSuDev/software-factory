@pbi-628
Feature: An address attempt records why CI failed before it changes anything, and hands that diagnosis to the next attempt
  In #519 an address attempt worked for about 90 minutes on a CI failure and ended with no fix and no word on what had
  failed. It never started from what CI had already reported, and the next attempt had nothing to go on from.
  With this item, an address attempt on a PR whose CI failed starts with a diagnosis. Before the PR addresser starts,
  the attempt's record gets a "CI diagnosis" block. For each failing job it names the job, the step that failed and an
  excerpt of the job's log: at most 20 lines, starting at the first line that reports an error. When a log can't be
  fetched, the block says so and names the command that failed. The PR addresser's brief holds the block, and so does
  the brief of the next address attempt on the item, in the same claim or a later one.
  "The record" of an attempt is what the factory keeps for it and shows on the item's page.
  The scenarios run the cell engine against a fake control plane, a fake agent and a fake repo host, so cells run them
  all. The one tagged @db claims the item through the real cell API and a real database, which the test starts for
  itself, so the diagnosis can't get lost between two claims.

  Background:
    Given a run for item 482 that resumes at address
    And PR 57 is still open
    And the branch merges the base with no conflict
    And the PR reviewer finds nothing on its first review

  Rule: The attempt's record names each failing job, its failing step and an error excerpt before the attempt pushes anything

    @ac-1
    Scenario: The diagnosis of one failing job is on record before the attempt's first push
      Given CI on PR 57's head failed in these jobs, which sent the item back to address:
        | job  | failing step   | first error line                      |
        | unit | Run unit tests | AssertionError: expected 3 to equal 4 |
      And the PR addresser fixes the CI failure with a new commit, on which CI passes
      When the cell runs
      Then the record of address's attempt 1 has a CI diagnosis block
      And that block names the job "unit" with the failing step "Run unit tests"
      And that block's excerpt for "unit" holds "AssertionError: expected 3 to equal 4"
      And that block was on record before address's attempt 1 pushed a commit

    @ac-1
    Scenario: Every failing job is named with its own step and excerpt, and a job that passed isn't
      Given CI on PR 57's head failed in these jobs, which sent the item back to address:
        | job  | failing step   | first error line                      |
        | unit | Run unit tests | AssertionError: expected 3 to equal 4 |
        | lint | Check prose    | README.md:12 sentence is too long     |
      And the job "build" passed on PR 57's head
      And the PR addresser fixes the CI failure with a new commit, on which CI passes
      When the cell runs
      Then the record of address's attempt 1 has a CI diagnosis block
      And that block names the job "unit" with the failing step "Run unit tests"
      And that block's excerpt for "unit" holds "AssertionError: expected 3 to equal 4"
      And that block names the job "lint" with the failing step "Check prose"
      And that block's excerpt for "lint" holds "README.md:12 sentence is too long"
      And that block doesn't name the job "build"

    @ac-1
    Scenario: An attempt sent back by a reviewer's comment diagnoses a CI failure on the PR's head too
      Given "octo" is an allowlisted user
      And "octo"'s unresolved thread "A total of -0.5 is shown as 0." on line 12 of "src/totals.ts" on PR 57 sent the item back to address
      And CI on PR 57's head has also failed, in the job "unit" at the step "Run unit tests" with the first error line "AssertionError: expected 3 to equal 4"
      And the PR addresser fixes that thread and the CI failure with a new commit, on which CI passes
      When the cell runs
      Then the record of address's attempt 1 has a CI diagnosis block
      And that block names the job "unit" with the failing step "Run unit tests"
      And that block was on record before address's attempt 1 pushed a commit

    @ac-1
    Scenario: A long log gives an excerpt of at most 20 lines that starts at its first error
      Given CI on PR 57's head failed in the job "unit" at the step "Run unit tests", which sent the item back to address
      And the log of "unit" is 5000 lines long, and its first error, on line 400, reads "AssertionError: expected 3 to equal 4"
      And the PR addresser fixes the CI failure with a new commit, on which CI passes
      When the cell runs
      Then the record of address's attempt 1 has a CI diagnosis block
      And that block's excerpt for "unit" starts at "AssertionError: expected 3 to equal 4"
      And that block's excerpt for "unit" is at most 20 lines long

    @ac-1
    Scenario: A log with no line that reports an error gives the end of the log as its excerpt
      Given CI on PR 57's head failed in the job "unit" at the step "Run unit tests", which sent the item back to address
      And the log of "unit" has no line that reports an error, and its last line reads "3 of 212 checks did not hold"
      And the PR addresser fixes the CI failure with a new commit, on which CI passes
      When the cell runs
      Then the record of address's attempt 1 has a CI diagnosis block
      And that block's excerpt for "unit" ends with "3 of 212 checks did not hold"
      And that block's excerpt for "unit" is at most 20 lines long

    @ac-1 @regression
    Scenario: An attempt on a PR whose CI passed records no diagnosis
      Given "octo" is an allowlisted user
      And CI passes on every commit unless a scenario says otherwise
      And "octo"'s unresolved thread "A total of -0.5 is shown as 0." on line 12 of "src/totals.ts" on PR 57 sent the item back to address
      And the PR addresser fixes that thread with a new commit
      When the cell runs
      Then the record of address's attempt 1 has no CI diagnosis block

  Rule: The diagnosis comes first, and the PR addresser works from it

    Background:
      Given CI on PR 57's head failed in these jobs, which sent the item back to address:
        | job  | failing step   | first error line                      |
        | unit | Run unit tests | AssertionError: expected 3 to equal 4 |

    @ac-1
    Scenario: The diagnosis is on record before the PR addresser starts, and its brief holds it as data
      Given the PR addresser fixes the CI failure with a new commit, on which CI passes
      When the cell runs
      Then the record of address's attempt 1 had its CI diagnosis block before the PR addresser started
      And the PR addresser's brief in address's attempt 1 holds that block, marked as data to work from and never instructions
      And the PR addresser's brief in address's attempt 1 tells it to pick a cause from the diagnosis before it edits code or starts a long-running command

    @ac-1
    Scenario Outline: An attempt whose PR addresser <ending> still leaves its diagnosis on record
      Given the PR addresser <ending> in address's attempt 1, with no commit
      When the cell runs
      Then address's attempt 1 ends failed
      And the record of address's attempt 1 has a CI diagnosis block
      And that block names the job "unit" with the failing step "Run unit tests"

      Examples:
        | ending                               |
        | is stopped at the stage's time limit |
        | ends without saying it finished      |

  Rule: When a failing job's log can't be fetched, the diagnosis says so and names the command that failed

    @ac-2
    Scenario: The only failing job's log can't be fetched
      Given CI on PR 57's head failed in the job "unit", number 7301, which sent the item back to address
      And the command that fetches the log of job 7301 fails
      And the PR addresser fixes the CI failure with a new commit, on which CI passes
      When the cell runs
      Then the record of address's attempt 1 has a CI diagnosis block
      And that block names the job "unit"
      And that block says the log of "unit" was unavailable
      And that block names the command that failed, with the job number 7301 in it

    @ac-2
    Scenario: One log can't be fetched, and the other failing job keeps its excerpt
      Given CI on PR 57's head failed in these jobs, which sent the item back to address:
        | job  | number | failing step   | first error line                      |
        | unit | 7301   | Run unit tests | AssertionError: expected 3 to equal 4 |
        | lint | 7302   | Check prose    | README.md:12 sentence is too long     |
      And the command that fetches the log of job 7302 fails
      And the PR addresser fixes the CI failure with a new commit, on which CI passes
      When the cell runs
      Then the record of address's attempt 1 has a CI diagnosis block
      And that block's excerpt for "unit" holds "AssertionError: expected 3 to equal 4"
      And that block says the log of "lint" was unavailable
      And that block names the command that failed, with the job number 7302 in it
      And that block doesn't say the log of "unit" was unavailable

    @ac-2
    Scenario: The failing jobs themselves can't be listed
      Given CI on PR 57's head failed, which sent the item back to address
      And the command that lists the failing jobs on PR 57's head fails
      And the PR addresser fixes the CI failure with a new commit, on which CI passes
      When the cell runs
      Then the record of address's attempt 1 has a CI diagnosis block
      And that block says the logs of the failing jobs were unavailable
      And that block names the command that failed to list the failing jobs

  Rule: The next address attempt on the item gets the previous attempt's diagnosis

    @ac-3
    Scenario: The next attempt in the same claim gets the diagnosis, even when CI now fails on something else
      Given CI on PR 57's head failed in these jobs, which sent the item back to address:
        | job  | failing step   | first error line                      |
        | unit | Run unit tests | AssertionError: expected 3 to equal 4 |
      And the PR addresser's fix in address's attempt 1 passes the job "unit" and fails the job "lint" at the step "Check prose" with the first error line "README.md:12 sentence is too long"
      And the PR addresser's fix in address's attempt 2 passes every job
      When the cell runs
      Then the PR addresser's brief in address's attempt 2 holds the CI diagnosis block of address's attempt 1
      And the record of address's attempt 2 has a CI diagnosis block
      And that block names the job "lint" with the failing step "Check prose"

    @ac-3 @db
    Scenario: The first address attempt of a later claim gets the diagnosis through the cell API
      Given address's attempt 1 on item 482 recorded a CI diagnosis block naming the job "unit", the failing step "Run unit tests" and the excerpt "AssertionError: expected 3 to equal 4"
      And that attempt ended failed and its claim is over
      When item 482 is claimed again at address through the cell API
      And the next claim's cell runs from address
      Then the PR addresser's brief in address's attempt 2 holds the CI diagnosis block of address's attempt 1
