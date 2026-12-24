@pbi-812
Feature: Three workers started together leave exactly one working, every time, so a slow CI runner doesn't fail an unrelated change
  #157's scenario "Three workers started together leave exactly one working", at `features/pbi-157-worker-lock.feature`,
  starts three workers at once on one database with item "A" queued, lets them run for longer than one scheduler tick,
  and then checks that exactly one cell started for item "A". On a slow CI runner the worker that took the worker lock
  can still be waiting on Postgres when that check looks, so the check finds no cell and fails. CI turns red, and the
  change that merged last fails with it, though it had nothing to do with the worker lock.
  With this item the check waits for the winner's cell, up to a limit, so a slow database no longer fails it. It still
  fails when it should: when no worker starts a cell, when more than one does, and when its limit passes. Each failure
  says enough to tell what went wrong.
  "The check" means the scenario's check that exactly one cell started for item "A".
  "The winner" means whichever of the three workers took the worker lock.
  "Postgres answering the winner's queries late" is a fault the test sets: every answer Postgres sends the winner comes
  1 second late, as on a slow, loaded CI runner. The other workers' answers come on time.
  "Its limit" means how long the check waits for a cell before it gives up.
  Scenarios tagged @db need Postgres, which each test starts for itself, so cells and CI both run them.

  Rule: With Postgres answering the winner late, the check still finds exactly one cell for item "A"

    @ac-1 @db
    Scenario: Three workers started together on a slow database leave exactly one cell for item "A"
      Given a fresh factory database with WIP 2 and a review capacity of 3
      And item "A" is queued
      And Postgres answers the winner's queries late
      When three workers start at the same time
      And all three have run for longer than one scheduler tick
      Then the check finds exactly one cell for item "A"
      And exactly one of the three workers launched a cell or polled the board

    @ac-1 @db
    Scenario: The one cell for item "A" is launched by the worker that holds the worker lock
      Given a fresh factory database with WIP 2 and a review capacity of 3
      And item "A" is queued
      And Postgres answers the winner's queries late
      When three workers start at the same time
      And all three have run for longer than one scheduler tick
      Then the check finds exactly one cell for item "A"
      And the worker that launched it is the one holding the worker lock
      And the other two workers launched no cell

    @ac-1 @db
    Scenario: No second cell for item "A" starts after the check has found the first
      Given a fresh factory database with WIP 2 and a review capacity of 3
      And item "A" is queued
      And Postgres answers the winner's queries late
      When three workers start at the same time
      And all three have run for longer than one scheduler tick
      Then the check finds exactly one cell for item "A"
      When all three run for another scheduler tick
      Then still exactly one cell has started for item "A"

    @ac-1 @db
    Scenario: The check finds exactly one cell on each of 3 runs back to back on a slow database
      Given Postgres answers the winner's queries late, in every run
      When the owner runs bdd:repeat 3 times on "Three workers started together leave exactly one working"
      Then the script exits with code 0
      And the script reports that 3 of 3 runs passed

  Rule: When none of the three workers starts a cell, the check fails and says which worker held the lock and whether it had ticked

    @ac-2 @db
    Scenario: The winner ticked but started no cell, so the check fails naming it and saying it ticked
      Given a fresh factory database with WIP 2 and a review capacity of 3
      And item "A" is queued
      And every worker's scheduler is kept from claiming item "A"
      When three workers start at the same time
      And all three have run for longer than one scheduler tick
      And the check that exactly one cell started for item "A" is made
      Then that check fails
      And its message names the worker that held the worker lock
      And its message says that worker had ticked
      And its message names neither of the other two workers as holding the worker lock

    @ac-2 @db
    Scenario: The winner never ticked, so the check fails naming it and saying it hadn't ticked
      Given a fresh factory database with WIP 2 and a review capacity of 3
      And item "A" is queued
      And the winner's first scheduler tick is held back
      When three workers start at the same time
      And all three have run for longer than one scheduler tick
      And the check that exactly one cell started for item "A" is made
      Then that check fails
      And its message names the worker that held the worker lock
      And its message says that worker had not ticked

    @ac-2 @db
    Scenario: No worker took the lock, so the check fails saying none of the three held it
      Given a fresh factory database with WIP 2 and a review capacity of 3
      And item "A" is queued
      And the worker lock is held in Postgres by another session before the workers start
      When three workers start at the same time
      And all three have run for longer than one scheduler tick
      And the check that exactly one cell started for item "A" is made
      Then that check fails
      And its message says none of the three workers held the worker lock

  Rule: When two workers each start a cell for item "A", the check fails and names both

    @ac-3 @db
    Scenario: Two workers each start a cell for item "A", so the check fails naming both
      Given a fresh factory database with WIP 2 and a review capacity of 3
      And item "A" is queued
      And two of the three workers each launch a cell for item "A"
      When three workers start at the same time
      And all three have run for longer than one scheduler tick
      And the check that exactly one cell started for item "A" is made
      Then that check fails
      And its message names both workers that launched a cell for item "A"
      And its message doesn't name the third worker as launching a cell

    @ac-3 @db
    Scenario: A second worker's cell for item "A" starts a scheduler tick after the first, and the check still fails naming both
      Given a fresh factory database with WIP 2 and a review capacity of 3
      And item "A" is queued
      And two of the three workers each launch a cell for item "A", the second one a scheduler tick after the first
      When three workers start at the same time
      And all three have run for longer than one scheduler tick
      And the check that exactly one cell started for item "A" is made
      Then that check fails
      And its message names both workers that launched a cell for item "A"

  Rule: When the cell for item "A" never starts, the check fails once its limit passes and doesn't hang

    @ac-4 @db
    Scenario: The check gives up at its limit with its own failure, not the step's timeout
      Given a fresh factory database with WIP 2 and a review capacity of 3
      And item "A" is queued
      And every worker's scheduler is kept from claiming item "A"
      When three workers start at the same time
      And all three have run for longer than one scheduler tick
      And the check that exactly one cell started for item "A" is made
      Then that check fails within 5 seconds after its limit passes
      And it fails with its own message, not with the step's timeout
      And its message says no cell for item "A" had started when its limit passed
      And its message says how long it waited
