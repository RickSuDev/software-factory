@pbi-546
Feature: #376's first-keeps-working fault goes through the lease check holds() makes, and a fault holds() doesn't see fails loudly
  #376 proves that the standby takeover scenario of #157, "the takeover scenario" here, can fail. One way it does so is
  a fault, "first keeps working": the first worker goes on working after it has lost the worker lock.
  Before each tick a worker asks `holds()` whether it still holds the worker lock, and `holds()` asks Postgres, whose
  list of locks is `pg_locks`. When #435 gave `holds()` that check, the fault no longer reached it, and nothing said so.
  This item ties the two together: each run under the fault asks `holds()` whether the first worker still holds the
  lock, and fails with a message of its own when `holds()` didn't see the fault. A quick test, "the guard test", checks
  the same in `npm test`, so a change to `holds()` that loses the fault fails CI without a takeover run.
  Every run of the takeover scenario is meant to fail under the fault. So a run that fails because the fault wasn't seen
  must not count as one of those: #376's own step, the one that runs the takeover scenario, fails too.
  "`holds()` is changed to read a source the fault doesn't touch" is done by the test for the runs it starts, and
  changes nothing in this checkout.
  The fault's code began in #376's step file. Since #661 it has a file of its own beside the steps, which set it.
  The 30 seconds are the workers' own time, on the clock the test controls (#396).
  Scenarios tagged @db need Postgres, which each test starts for itself, so cells and CI both run them.

  Rule: Under the fault, holds() says the first worker still holds the lock, through the check production makes

    @ac-1 @db @regression
    Scenario: holds() says the first worker still holds the lock after Postgres has ended its lock session
      Given the first worker holds the worker lock
      And the first-keeps-working fault is set for the first worker
      When Postgres ends the first worker's lock session and frees the lock
      And `holds()` is called for the first worker
      Then `holds()` answers that the first worker still holds the worker lock
      And `holds()` got that answer by asking for the first worker's lock session in `pg_locks`

    @ac-1 @db @regression
    Scenario: Without the fault, holds() says the first worker no longer holds the lock
      Given the first worker holds the worker lock
      And no fault is set for the first worker
      When Postgres ends the first worker's lock session and frees the lock
      And `holds()` is called for the first worker
      Then `holds()` answers that the first worker no longer holds the worker lock

    @ac-1 @ac-4 @db
    Scenario: A takeover run under the fault reports that holds() saw it, and fails only because the standby never took over
      Given the first worker keeps working after it loses its lock connection
      When the owner runs `npm run bdd:repeat -- --times 1 --name "When the working worker loses its lock connection, the standby takes over within 30 seconds"`
      Then the report of the run says `holds()` still reported the first worker as holding the worker lock after the lock loss
      And the script names run 1 as failed
      And each run failed because the second worker launched no cell for item "H" within 30 seconds on its clock

  Rule: A fault that holds() doesn't see fails #376's step with a message that says so

    @ac-2 @db
    Scenario: #376's step fails when holds() reads a source the fault doesn't touch
      Given the first worker keeps working after it loses its lock connection
      And `holds()` is changed to read a source the fault doesn't touch
      When #376's step runs the takeover scenario once under the fault
      Then #376's step fails
      And its message says the fault injection was not observed by `holds()`

    @ac-2 @db
    Scenario: The takeover run itself stops at the unseen fault and doesn't go on to check the takeover
      Given the first worker keeps working after it loses its lock connection
      And `holds()` is changed to read a source the fault doesn't touch
      When #376's step runs the takeover scenario once under the fault
      Then the takeover run failed with a message saying the fault injection was not observed by `holds()`
      And the takeover run stopped before it checked whether the second worker launches a cell for item "H"

  Rule: A guard test in CI fails as soon as holds() stops seeing the fault, without a takeover run

    @ac-3 @db
    Scenario: The guard test fails when holds() reads a source the fault doesn't touch
      Given `holds()` is changed to read a source the fault doesn't touch
      When the guard test runs by itself
      Then the guard test fails
      And its message says the fault injection was not observed by `holds()`
      And no scenario of the BDD suite ran

    @ac-4 @db
    Scenario: The guard test passes with holds() as it is
      Given `holds()` is as it is in this checkout
      When the guard test runs by itself
      Then the guard test ran and passed
      And no scenario of the BDD suite ran

    @ac-3 @ac-4
    Scenario: CI runs the guard test with the unit tests
      When the owner lists the test files CI's `npm test` step runs
      Then the guard test's file is among them

  Rule: The fault and holds() each name the other as the place that must change with it

    @ac-5
    Scenario: The comment at the fault names holds()
      When a reviewer reads the comments at the first-keeps-working fault's code
      Then one of them names `holds()` and the file it is in
      And it says that a change to one must be made with a change to the other

    @ac-5
    Scenario: The comment at holds() names the fault
      When a reviewer reads the comments at `holds()`
      Then one of them names the first-keeps-working fault and the file it is in
      And it says that a change to one must be made with a change to the other
