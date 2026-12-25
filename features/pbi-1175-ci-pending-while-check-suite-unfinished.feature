@pbi-1175
Feature: Green waits for CI's test machines to appear, so it doesn't run the whole suite in the cell while CI runs it too
  GitHub Actions doesn't list every job of a workflow as soon as the workflow starts. A workflow whose first job
  checks what changed, or lints, lists only that job's check run until the job ends, and then lists the test jobs.
  In that gap every check run GitHub lists on the commit has passed, while the check suite that holds them, the
  workflow itself, hasn't completed.
  Today the factory reads CI only from the check runs, so in that gap it reads CI as passed. The scheduler claims an
  item waiting on that CI, and Green's gate, finding no run of the check its Definition of Done names, runs the
  repo's `bdd.run` and `commands.test` in the cell. That takes about 23 minutes in this repo, holds a WIP slot all
  that time, and CI runs the same suite a minute later on the same commit.
  With this item, a commit with a check suite that hasn't completed and holds at least one check run reads as
  pending, even when every listed check run has passed. The scheduler doesn't claim an item waiting on it, and
  Green ends its attempt to wait for CI, as it does while a check run is still going. A suite that hasn't completed
  but holds no check run at all, such as one an installed app opens on every push and never runs, doesn't hold CI
  back: with every check run passed, CI reads as passed, as it does today. A failed check run reads as failure
  whatever the suites say, as today. When every suite has completed and none ran the check the Definition of Done
  names, Green's gate runs in the cell, as today.
  The scenarios tagged @regression describe what the factory does today, and must keep doing under the new rule;
  they pass before the build. An attempt "charged" is one that counts against its stage's retries. Scenarios that
  read CI run the factory's own GitHub adapter against a stand-in for GitHub that the test controls, so it lists
  exactly the check runs and check suites a scenario gives. Scenarios tagged @db need Postgres, which each test
  starts for itself; in those the board and the cells are fakes. Green's scenarios run the cell engine against a
  fake control plane, a fake agent, the stand-in for GitHub and a fake clock. The repo's commands leave a mark in
  the checkout when they run, so a scenario can tell which commands the cell ran. Cells and CI run them all.

  Background:
    Given the factory reads GitHub as the installation "acme-install" for the repo "acme/widgets"

  Rule: A commit with an unfinished check suite that holds a check run reads as pending, even when every listed check run has passed

    @ac-1
    Scenario: The workflow's first job has passed and its test jobs aren't listed yet, so CI reads as pending
      Given GitHub lists these check runs on "c0ffee1":
        | check | result | suite |
        | lint  | passed | CI    |
      And GitHub lists these check suites on "c0ffee1":
        | suite | state       |
        | CI    | in progress |
      When the factory reads CI on "c0ffee1"
      Then CI on "c0ffee1" reads as pending
      And CI on "c0ffee1" doesn't read as passed

    @ac-1
    Scenario: Skipped and neutral check runs in an unfinished suite don't make it read as passed
      Given GitHub lists these check runs on "c0ffee1":
        | check   | result  | suite |
        | changes | passed  | CI    |
        | docs    | skipped | CI    |
        | notice  | neutral | CI    |
      And GitHub lists these check suites on "c0ffee1":
        | suite | state       |
        | CI    | in progress |
      When the factory reads CI on "c0ffee1"
      Then CI on "c0ffee1" reads as pending

    @ac-1
    Scenario: One finished suite and one unfinished suite, each holding a passed check run, read as pending
      Given GitHub lists these check runs on "c0ffee1":
        | check | result | suite   |
        | lint  | passed | Lint    |
        | build | passed | Preview |
      And GitHub lists these check suites on "c0ffee1":
        | suite   | state       |
        | Lint    | completed   |
        | Preview | in progress |
      When the factory reads CI on "c0ffee1"
      Then CI on "c0ffee1" reads as pending

    @ac-1
    Scenario: A suite that is queued again, holding a check run that passed before, reads as pending
      Given GitHub lists these check runs on "c0ffee1":
        | check | result | suite |
        | lint  | passed | CI    |
      And GitHub lists these check suites on "c0ffee1":
        | suite | state  |
        | CI    | queued |
      When the factory reads CI on "c0ffee1"
      Then CI on "c0ffee1" reads as pending

    @ac-1
    Scenario: A PR whose head is in that state reads CI on its head as pending
      Given the PR 77 in "acme/widgets" has the head "c0ffee1"
      And GitHub lists these check runs on "c0ffee1":
        | check | result | suite |
        | lint  | passed | CI    |
      And GitHub lists these check suites on "c0ffee1":
        | suite | state       |
        | CI    | in progress |
      When the factory reads CI on the head of PR 77
      Then CI on the head of PR 77 reads as pending

  Rule: The scheduler doesn't claim an item waiting on CI for such a commit

    Background:
      Given the control plane is running with a fake board
      And the factory has 2 WIP slots

    @ac-2 @db
    Scenario: An item at Green whose pushed commit is in that state isn't claimed, even first in line
      Given item "A" is Queued at green with priority 1, waiting on CI for its pushed commit "c0ffee1", with no PR open
      And GitHub lists these check runs on "c0ffee1":
        | check | result | suite |
        | lint  | passed | CI    |
      And GitHub lists these check suites on "c0ffee1":
        | suite | state       |
        | CI    | in progress |
      And item "B" is Queued, has priority 5, and is last on the board
      When the scheduler ticks once
      Then item "A" is "Queued"
      And no cell has started for item "A"
      And item "B" is "InProgress"

    @ac-2 @db
    Scenario: The item is claimed once the suite has completed with every check run passed
      Given item "A" is Queued at green with priority 1, waiting on CI for its pushed commit "c0ffee1", with no PR open
      And GitHub lists these check runs on "c0ffee1":
        | check | result | suite |
        | lint  | passed | CI    |
      And GitHub lists these check suites on "c0ffee1":
        | suite | state       |
        | CI    | in progress |
      And no other item is Queued
      When the scheduler ticks once
      Then item "A" is "Queued"
      And no cell has started for item "A"
      When GitHub now lists these check runs on "c0ffee1":
        | check | result | suite |
        | lint  | passed | CI    |
        | ci    | passed | CI    |
      And GitHub now lists these check suites on "c0ffee1":
        | suite | state     |
        | CI    | completed |
      And the scheduler ticks once
      Then item "A" is "InProgress"

    @ac-2 @db
    Scenario: A PR item waiting on CI at address whose PR head is in that state isn't claimed
      Given item "A" has an open factory PR whose head is "c0ffee1", and is Queued at address, waiting on CI on its head
      And GitHub lists these check runs on "c0ffee1":
        | check | result | suite |
        | lint  | passed | CI    |
      And GitHub lists these check suites on "c0ffee1":
        | suite | state       |
        | CI    | in progress |
      And no other item is Queued
      When the scheduler ticks once
      Then item "A" is "Queued"
      And no cell has started for item "A"

  Rule: Green reading CI on its commit in that state ends its attempt to wait for CI, and runs no gate command in the cell

    Background:
      Given a run for item 482 whose scenarios were signed off
      And the repo's "bdd.run" is "npm run bdd -- --tags \"not @local\""
      And the repo's "commands.test" is "npm test"
      And the repo's "commands.lint" is "npm run lint"
      And the repo's Definition of Done line 1 is "Tests pass. `run: npm test` `ci: ci`"
      And Green's implementation is at commit "c0ffee1"
      And when Green's gate reads CI on "c0ffee1", GitHub lists these check runs on it:
        | check | result | suite |
        | lint  | passed | CI    |
      And when Green's gate reads CI on "c0ffee1", GitHub lists these check suites on it:
        | suite | state       |
        | CI    | in progress |

    @ac-3
    Scenario: Green's gate runs neither the scenarios nor the tests in the cell
      When the cell runs
      Then Green's gate pushed "c0ffee1" to the item's branch
      And the cell didn't run "npm run bdd -- --tags \"not @local\""
      And the cell didn't run "npm test"
      And the green attempt's message doesn't say Green's gate ran in the cell

    @ac-3
    Scenario: Green ends its claim to wait for CI, and the item goes back to Queued at Green
      When the cell runs
      Then the cell ended its claim while CI on "c0ffee1" was still running
      And the item's event log holds a "ci_pending" transition for "c0ffee1"
      And the item moves to Queued
      And the item's run resumes from "green"
      And the item never moved to InReview

    @ac-3
    Scenario: The Green attempt that ended to wait for CI isn't charged and asks nothing
      When the cell runs
      Then the green attempt doesn't count against the stage's retries
      And the green attempt doesn't end as failed
      And the owner is asked no question
      And the item doesn't move to Failed
      And the item doesn't move to NeedsInput

    @ac-3
    Scenario: A Green resumed after an earlier CI wait also waits, and runs no gate command in the cell
      Given Green pushed "c0ffee1" and ended its claim while CI on it was still running
      When the next claim's cell runs from green
      Then the next claim ended while CI on "c0ffee1" was still running
      And in the next claim Green's agent ran 0 times
      And in the next claim the cell didn't run "npm run bdd -- --tags \"not @local\""
      And in the next claim the cell didn't run "npm test"
      And the item moves to Queued
      And the item's run resumes from "green"

  Rule: An unfinished check suite that holds no check run doesn't hold CI back, so passed check runs read as success

    @ac-4 @regression
    Scenario: A suite an installed app opened and never ran doesn't stop CI reading as passed
      Given GitHub lists these check runs on "c0ffee1":
        | check | result | suite |
        | lint  | passed | CI    |
        | ci    | passed | CI    |
      And GitHub lists these check suites on "c0ffee1":
        | suite          | state     |
        | CI             | completed |
        | Some other app | queued    |
      When the factory reads CI on "c0ffee1"
      Then CI on "c0ffee1" reads as passed

    @ac-4 @regression
    Scenario: Several empty unfinished suites, queued or in progress, still let passed check runs read as passed
      Given GitHub lists these check runs on "c0ffee1":
        | check | result  | suite |
        | ci    | passed  | CI    |
        | docs  | skipped | CI    |
      And GitHub lists these check suites on "c0ffee1":
        | suite        | state       |
        | CI           | completed   |
        | Dependabot   | queued      |
        | Code scanner | in progress |
      When the factory reads CI on "c0ffee1"
      Then CI on "c0ffee1" reads as passed

  Rule: A failed check run reads as failure even while a suite hasn't completed, as today

    @ac-5 @regression
    Scenario: A failed check run in a suite that is still running reads as failure
      Given GitHub lists these check runs on "c0ffee1":
        | check | result  | suite |
        | lint  | passed  | CI    |
        | ci    | failed  | CI    |
        | e2e   | running | CI    |
      And GitHub lists these check suites on "c0ffee1":
        | suite | state       |
        | CI    | in progress |
      When the factory reads CI on "c0ffee1"
      Then CI on "c0ffee1" reads as failed

    @ac-5 @regression
    Scenario: A failed check run in a finished suite reads as failure while another suite holding a passed run is unfinished
      Given GitHub lists these check runs on "c0ffee1":
        | check | result | suite   |
        | ci    | failed | CI      |
        | build | passed | Preview |
      And GitHub lists these check suites on "c0ffee1":
        | suite   | state       |
        | CI      | completed   |
        | Preview | in progress |
      When the factory reads CI on "c0ffee1"
      Then CI on "c0ffee1" reads as failed

  Rule: When every suite has completed without a run of the check the Definition of Done names, Green's gate runs in the cell, as today

    @ac-6 @regression
    Scenario: Green's gate runs its commands in the cell when no run of the named check is listed
      Given a run for item 482 whose scenarios were signed off
      And the repo's "bdd.run" is "npm run bdd -- --tags \"not @local\""
      And the repo's "commands.test" is "npm test"
      And the repo's "commands.lint" is "npm run lint"
      And the repo's Definition of Done line 1 is "Tests pass. `run: npm test` `ci: ci`"
      And Green's implementation is at commit "c0ffee1"
      And when Green's gate reads CI on "c0ffee1", GitHub lists these check runs on it:
        | check | result | suite |
        | lint  | passed | Lint  |
      And when Green's gate reads CI on "c0ffee1", GitHub lists these check suites on it:
        | suite | state     |
        | Lint  | completed |
      And the self-reviewer approves in its first round without a new commit
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the cell ran "npm run bdd -- --tags \"not @local\"" once at "c0ffee1"
      And the cell ran "npm test" once at "c0ffee1"
      And the item never moved to Queued after Green began
      And the item moves to InReview
