@pbi-1260 @db
Feature: main is green again after 49e3976: the locked-row scenario passes right after a scenario that left no free WIP slot
  On merge commit 49e3976, #1207's scenario "The item's row is locked during the first tick and then let go, and the
  item still gets its pull request" failed in the `tests (1)` machine, so the required `ci` check failed too.
  Specify couldn't read the failed run's log. It replayed that machine's scenarios on 49e3976 and found one cause that
  makes the test fail. #1167's scenario "A decision announcement refused for the rate limit keeps its count of attempts
  and is posted after the reset" runs shortly before it and leaves the current WIP at 0. When both run on one test
  database, with nothing between them that sets the WIP again, no scheduler tick can claim the item, and the test fails
  after 60 seconds with the item still Queued.
  That is the cause #1248 dealt with. Its fix merged in 2dd5cc4, after 49e3976: a hook puts the factory settings back
  as each scenario on the shared test database starts. With it, the same two scenarios pass one after the other.
  So the behaviour both criteria ask for already exists. The scenario below needs no build to pass, and is tagged
  as a regression scenario for that reason. It keeps the locked-row test itself covered, which #1248's scenarios
  don't run.
  "A nested run" and "the practice scenario" mean what #1248's feature says they mean. "The locked-row scenario" is
  #1207's scenario named above.

  Rule: The locked-row scenario passes whatever WIP settings the scenario before it left

    @ac-1 @ac-2 @regression
    Scenario: A scenario leaves no free WIP slot and a review capacity of 0, and the locked-row scenario after it still passes
      Given a practice scenario that leaves the factory with no free WIP slot and a review capacity of 0
      When a nested run with one worker runs the practice scenario and then #1207's locked-row scenario, on one test database
      Then the nested run ran the practice scenario before the locked-row scenario
      And the practice scenario passed
      And the locked-row scenario passed
      And the nested run exits 0
