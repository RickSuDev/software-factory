@pbi-825
Feature: Every unit test in the repo runs in Green's gate, and the test run fails when one is left out or skipped
  Green's gate runs the repo's `npm test`. Today a unit test can drop out of that run without anyone noticing:
  a test file that `npm test`'s file selection doesn't match never runs, and a test that needs Postgres is
  skipped, not failed, when Postgres can't be started. The PBI 582 claimTx unit test, which checks that each
  claim runs in the claim transaction the worker gives it, is one such test, so a change that breaks it can
  still pass Green's gate.
  With this item, `npm test` fails and names any unit test file in the repo that its file selection leaves
  out. Under CI, a unit test that needs Postgres fails, naming itself and saying Postgres was unavailable,
  instead of being skipped. Two scheduler behaviours get unit tests that `npm test` runs: a tick with nothing
  to claim opens no claim transaction, and a bug item whose cell failed to start is claimed at most once in a
  tick.
  "A unit test file" is a `*.test.ts` file anywhere in the repo outside `node_modules`. "The claimTx unit test"
  is the PBI 582 test that checks each claim runs in the transaction claimTx gives. The scenarios run
  `npm test` in a copy of the repo, adding, moving or breaking files in that copy as each scenario says.

  Rule: npm test fails and names any unit test file its file selection leaves out

    @ac-1
    Scenario: A unit test file in a folder npm test doesn't look in fails the run and is named
      Given a copy of the repo at this item's head
      And a passing unit test file "scripts/tools/version.test.ts" is added to the copy
      When npm test runs in the copy
      Then the run fails
      And the run's output names "scripts/tools/version.test.ts" as a unit test file npm test left out

    @ac-1
    Scenario: A unit test file at the repo's root is caught too
      Given a copy of the repo at this item's head
      And a passing unit test file "root-check.test.ts" is added to the copy
      When npm test runs in the copy
      Then the run fails
      And the run's output names "root-check.test.ts" as a unit test file npm test left out

    @ac-1
    Scenario: Every left-out unit test file is named, not just the first
      Given a copy of the repo at this item's head
      And a passing unit test file "scripts/a.test.ts" is added to the copy
      And a passing unit test file "cell/b.test.ts" is added to the copy
      When npm test runs in the copy
      Then the run fails
      And the run's output names "scripts/a.test.ts" as a unit test file npm test left out
      And the run's output names "cell/b.test.ts" as a unit test file npm test left out

    @ac-1
    Scenario: Unit test files inside installed packages are not counted as left out
      Given a copy of the repo at this item's head
      And a unit test file "node_modules/some-package/index.test.ts" is present in the copy
      When npm test runs in the copy
      Then the run's output says every unit test file in the repo was selected
      And the run's output doesn't name "node_modules/some-package/index.test.ts"

  Rule: At this item's head, npm test runs every unit test file in the repo

    @ac-2
    Scenario: npm test runs every unit test file in the repo
      Given a copy of the repo at this item's head
      When npm test runs in the copy
      Then the run's output says every unit test file in the repo was selected
      And every unit test file in the repo ran in the run

    @ac-2
    Scenario: The claimTx unit test runs and passes, not skipped
      Given a copy of the repo at this item's head
      And CI is true
      When npm test runs in the copy
      Then the claimTx unit test ran in the run
      And the claimTx unit test passed
      And the run reports no unit test as skipped

  Rule: Under CI, a unit test that needs Postgres fails when Postgres can't be started, instead of being skipped

    @ac-3
    Scenario: A Postgres test under CI fails naming itself when Postgres can't be started
      Given a copy of the repo at this item's head
      And CI is true
      And Postgres cannot be started
      When npm test runs in the copy
      Then the run fails
      And the claimTx unit test failed with a message that names it and says Postgres was unavailable
      And the run reports the claimTx unit test as failed, not skipped

    @ac-3
    Scenario: Asking to skip Postgres tests under CI doesn't skip them
      Given a copy of the repo at this item's head
      And CI is true
      And the run is told to skip the tests that need Postgres
      And Postgres cannot be started
      When npm test runs in the copy
      Then the run fails
      And the claimTx unit test failed with a message that names it and says Postgres was unavailable
      And the run reports no unit test as skipped

    @ac-3
    Scenario: Every Postgres test that can't run under CI is named, not just the first
      Given a copy of the repo at this item's head
      And CI is true
      And Postgres cannot be started
      When npm test runs in the copy
      Then the run fails
      And each unit test that needs Postgres failed with a message that names it and says Postgres was unavailable

  Rule: A scheduler tick with nothing to claim opens no claim transaction

    @ac-4
    Scenario: A tick with no queued items opens no claim transaction
      Given a factory with no queued items
      When one scheduler tick runs
      Then the tick claimed no item
      And the tick opened no claim transaction

    @ac-4
    Scenario: A tick whose queued items are all held or blocked opens no claim transaction
      Given item "A" is queued and held
      And item "B" is queued with an open dependency
      When one scheduler tick runs
      Then the tick claimed no item
      And the tick opened no claim transaction

    @ac-4
    Scenario: A tick with every WIP slot full opens no claim transaction
      Given a factory with WIP 1
      And item "A" is in progress
      And item "B" is queued
      When one scheduler tick runs
      Then the tick claimed no item
      And the tick opened no claim transaction

    @ac-4
    Scenario: npm test runs a unit test that checks a tick with nothing to claim opens no claim transaction
      Given a copy of the repo at this item's head
      When npm test runs in the copy
      Then the run includes a passing unit test that checks a tick with nothing to claim opens no claim transaction

  Rule: A bug item whose cell failed to start is claimed at most once in a tick

    @ac-5
    Scenario: A bug item whose cell failed to start is claimed at most once in one tick
      Given a factory with WIP 2
      And bug item "B" is queued
      And the cell for item "B" will fail to start
      When one scheduler tick runs
      Then item "B" was claimed at most once in the tick

    @ac-5
    Scenario: A failed bug item is not claimed again in the same tick even when other slots are free
      Given a factory with WIP 3
      And bug item "B" is queued
      And item "C" is queued
      And the cell for item "B" will fail to start
      When one scheduler tick runs
      Then item "B" was claimed at most once in the tick
      And item "C" was claimed once in the tick

    @ac-5
    Scenario: npm test runs a unit test that checks a bug item whose cell failed to start is claimed at most once in a tick
      Given a copy of the repo at this item's head
      When npm test runs in the copy
      Then the run includes a passing unit test that checks a bug item whose cell failed to start is claimed at most once in a tick

  Rule: Green's gate fails when a change breaks the claimTx unit test

    @ac-6
    Scenario: A change that breaks the claimTx unit test fails Green's gate
      Given a copy of the repo at this item's head
      And a change to the copy makes a claim run outside the transaction claimTx gives
      When Green's gate runs npm test on that change
      Then the gate fails
      And the gate's report names the claimTx unit test as failed

    @ac-6
    Scenario: A change that breaks the claimTx unit test fails Green's gate under CI when Postgres can't be started
      Given a copy of the repo at this item's head
      And CI is true
      And Postgres cannot be started
      And a change to the copy makes a claim run outside the transaction claimTx gives
      When Green's gate runs npm test on that change
      Then the gate fails
      And the gate's report names the claimTx unit test as failed
