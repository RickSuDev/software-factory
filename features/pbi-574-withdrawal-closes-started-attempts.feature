@pbi-574
Feature: Withdrawing an InProgress item closes its started stage attempts
  When a person closes an InProgress item's issue, the poller withdraws the item to Abandoned. Its cell's
  attempt, such as a pr-review attempt that was running, is left "started". If the item is later re-queued
  and claimed again, Run detail shows that old attempt as still started, next to the attempts of the new claim.
  With this item, withdrawing an InProgress item to Abandoned closes every attempt of its run that is still
  started. Each one gets the status stopped, ends at the moment of the withdrawal, and carries a message
  saying the item was withdrawn while the attempt ran. Like any stopped attempt, it uses up none of the
  stage's retries. An item whose lease ran out still has its attempts closed with the message saying the
  cell's lease ran out, as #239 made it.
  Every scenario needs Postgres, which each test starts for itself, so cells and CI both run them.
  The board and the repo host are fakes.

  Rule: Withdrawing an InProgress item closes its started attempts as stopped, saying the item was withdrawn

    @ac-1 @db
    Scenario: A started pr-review attempt is stopped when the item's issue closes
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has pr-review attempt 1 started and not yet reported
      When a person closes the item on the board
      And the poller runs once
      Then the factory holds the item in state "Abandoned"
      And pr-review's attempt 1 is recorded as stopped
      And pr-review's attempt 1 ended at the moment of the withdrawal
      And pr-review's attempt 1 has a message saying the item was withdrawn while the attempt ran

    @ac-1 @db
    Scenario: The withdrawal's message is not the lease message
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has pr-review attempt 1 started and not yet reported
      When a person closes the item on the board
      And the poller runs once
      Then pr-review's attempt 1 has a message saying the item was withdrawn while the attempt ran
      And pr-review's attempt 1 has no message saying the cell's lease ran out

    @ac-1 @db
    Scenario: Every started attempt of the run is stopped, not only the newest
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has address attempt 1 started and never reported, by a cell that died
      And the item's run has pr-review attempt 1 started and not yet reported
      When a person closes the item on the board
      And the poller runs once
      Then address's attempt 1 is recorded as stopped, ended at the moment of the withdrawal, with a message saying the item was withdrawn while the attempt ran
      And pr-review's attempt 1 is recorded as stopped, ended at the moment of the withdrawal, with a message saying the item was withdrawn while the attempt ran

    @ac-1 @db
    Scenario: Attempts that already ended keep the status, end time and message they had
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has green attempt 1 that passed at "2026-12-10T09:10:00Z" with the message "All scenarios pass"
      And the item's run has pr-review attempt 1 that failed at "2026-12-10T09:40:00Z" with the message "2 findings"
      And the item's run has pr-review attempt 2 started and not yet reported
      When a person closes the item on the board
      And the poller runs once
      Then pr-review's attempt 2 is recorded as stopped, with a message saying the item was withdrawn while the attempt ran
      And green's attempt 1 is still recorded as passed, ended at "2026-12-10T09:10:00Z", with the message "All scenarios pass"
      And pr-review's attempt 1 is still recorded as failed, ended at "2026-12-10T09:40:00Z", with the message "2 findings"

    @ac-1 @db
    Scenario: An InProgress item whose issue stays open keeps its attempt started
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has pr-review attempt 1 started and not yet reported
      And another item in state "InProgress", whose run has pr-review attempt 1 started and not yet reported
      When a person closes the other item on the board
      And the poller runs once
      Then the other item's pr-review attempt 1 is recorded as stopped, with a message saying the item was withdrawn while the attempt ran
      And the factory holds the item in state "InProgress"
      And the item's pr-review attempt 1 is still recorded as started, with no end time and no message

  Rule: A withdrawn item claimed again leaves no attempt from before the withdrawal started

    @ac-2 @db
    Scenario: After re-queue and a new claim, only the new claim's attempts can be started
      Given the factory held an item in state "InProgress" with pr-review attempt 1 started, and withdrew it to "Abandoned" when its issue closed
      When a person reopens the item on the board
      And the item is re-queued
      And the scheduler ticks and a cell claims the item
      Then the item is in state "InProgress"
      And no attempt of the item that started before the withdrawal is recorded as started
      And pr-review's attempt 1 is recorded as stopped, with a message saying the item was withdrawn while the attempt ran

    @ac-2 @db
    Scenario: The new claim's cell starts its own attempt beside the stopped one
      Given the factory held an item in state "InProgress" with pr-review attempt 1 started, and withdrew it to "Abandoned" when its issue closed
      When a person reopens the item on the board
      And the item is re-queued
      And the scheduler ticks and a cell claims the item, and starts a pr-review attempt
      Then exactly one pr-review attempt of the item is recorded as started
      And that started attempt began after the withdrawal

  Rule: An attempt a withdrawal stopped uses up none of the stage's retries

    @ac-3 @db
    Scenario: The stage claimed again after a withdrawal still has every one of its retries
      Given pr-review allows 1 retry
      And the factory held an item in state "InProgress" with pr-review attempt 1 started, and withdrew it to "Abandoned" when its issue closed
      When the item is reopened, re-queued and claimed again at pr-review, and every pr-review attempt fails
      Then the cell makes 2 pr-review attempts after attempt 1 before it reports pr-review's retries used up
      And pr-review's attempt 1 is still recorded as stopped, with a message saying the item was withdrawn while the attempt ran

    @ac-3 @db
    Scenario: A stage with no retries to spare can still pass after a withdrawal
      Given pr-review allows 0 retries
      And the factory held an item in state "InProgress" with pr-review attempt 1 started, and withdrew it to "Abandoned" when its issue closed
      When the item is reopened, re-queued and claimed again at pr-review, and its pr-review attempt passes
      Then the item's run moves on past pr-review
      And pr-review's attempt 1 is recorded as stopped, with a message saying the item was withdrawn while the attempt ran, and pr-review's attempt 2 as passed
      And the item wasn't failed for using up pr-review's retries

  Rule: An item whose lease ran out still has its attempts closed with the lease message

    @ac-4 @db @regression
    Scenario: An expired lease still closes the started attempt with the message saying the cell's lease ran out
      Given a fresh factory database with an item in state "InProgress", leased by "cell-a" until "2026-12-16T10:05:00Z"
      And the item's run has pr-review attempt 1 started at "2026-12-16T10:01:00Z" and never reported
      When leases expire at "2026-12-16T10:05:01Z"
      Then the stored item's state is "Queued"
      And pr-review's attempt 1 is recorded as stopped, ended at "2026-12-16T10:05:01Z", with a message saying the cell's lease ran out

    @ac-4 @db @regression
    Scenario: An expired lease's attempt doesn't say the item was withdrawn
      Given a fresh factory database with an item in state "InProgress", leased by "cell-a" until "2026-12-16T10:05:00Z"
      And the item's run has pr-review attempt 1 started at "2026-12-16T10:01:00Z" and never reported
      When leases expire at "2026-12-16T10:05:01Z"
      Then pr-review's attempt 1 has no message saying the item was withdrawn while the attempt ran
