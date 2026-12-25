@pbi-1243 @db
Feature: The setup cache's restart test waits until the fill is recorded, so a slow database write can't fail CI
  The test "a worker that restarts still gives cells the filled cache on the host" checks that a worker which
  restarts keeps the package cache its first run filled. A first worker fills the cache and records the fill in
  the database. A second worker then starts, as the worker does after a restart, while main has moved on with no
  lockfile change. The test checks that the second worker gives cells the cache the first one filled, and doesn't
  fill it again.

  The first worker records its fill a moment after the fill ends, without the poll waiting for it. Today the test
  gives that record a single turn of the event loop before it starts the second worker. On a busy test machine the
  database write takes longer than that, so the second worker finds no record, the test fails and main turns red
  though nothing is wrong.

  With this item, the test waits until the first worker's fill is recorded before it starts the second worker. The
  test still fails when the second worker fills the cache again. When the fill is never recorded, the test fails
  once its wait runs out, and says it was waiting for the fill to be recorded.

  "The restart test" is that test, run as the suite runs it, against the test database. "Slowed down" means the
  scenario delays the first worker's record of its fill on its way to the database, and changes nothing else.

  Rule: A record of the fill that reaches the database late doesn't fail the restart test

    @ac-1
    Scenario: The record of the fill reaches the database only after a thousand turns of the event loop
      Given the first worker's record of its fill is slowed down by 1000 turns of the event loop
      When the restart test runs
      Then the restart test passes

    @ac-1
    Scenario: The record of the fill reaches the database only after two seconds
      Given the first worker's record of its fill is slowed down by 2 seconds
      When the restart test runs
      Then the restart test passes
      And the second worker started only once the first worker's fill was recorded

  Rule: The restart test still catches a restarted worker that fills the cache again

    @ac-2
    Scenario: A second worker that ignores the recorded cache fails the restart test, though the record came late
      Given the first worker's record of its fill is slowed down by 1000 turns of the event loop
      And the second worker ignores the recorded cache and fills it again
      When the restart test runs
      Then the restart test fails
      And its failure message says the restarted worker filled the cache again

  Rule: When the fill is never recorded, the restart test fails and says what it was waiting for

    @ac-3
    Scenario: The first worker never records its fill
      Given the first worker never records its fill
      When the restart test runs
      And the restart test's wait runs out
      Then the restart test fails
      And its failure message says it was waiting for the fill to be recorded
      And the second worker never started
