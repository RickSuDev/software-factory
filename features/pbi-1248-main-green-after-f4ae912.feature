@pbi-1248 @db
Feature: main is green again after f4ae912: each scenario on the shared test database starts from a new database's factory settings
  Commit f4ae912 merged #1240, for #1207. On that merge commit the walking-skeleton scenario "One item goes from
  Eligible to Done through sign-off, requested changes and a merge" failed in the `tests (5)` machine, so the
  required `ci` check failed too.
  The scenarios on one CI machine run one after another on one shared test database. The factory settings live in
  one row of that database: the WIP limits and the current WIP, the WIP mode, the review capacity, the usage pause
  and the effort. Nothing puts that row back between scenarios. In the failed run, #157's scenario "The process
  exits with a failure code so the platform restarts it" ran first on that machine. It starts from "a fresh factory
  database with one board", which leaves the current WIP at 0. The walking skeleton ran next. Its set-up clears the
  items, repos and overrides an earlier scenario left and lifts a usage pause, but leaves the WIP settings as they
  were. So no scheduler tick could claim its item, and since #1207 the step that takes the item further keeps ticking
  for 60 seconds, then fails with the item still Queued. #453's set-up also lifts only the usage pause, so the same
  trap waits for any scenario on that database.
  With this item, one hook in the shared support code, which every run loads, puts the factory settings back to what
  a new factory database holds as each scenario on the shared test database starts. A scenario's own Background and
  Givens then set whatever settings it needs on top of that.
  "A nested run" starts cucumber-js inside a scenario through the suite's shared helper (#681), with one worker, so
  its scenarios run one after another, in the order given, on one test database. It loads features/support and only
  the step files that define the steps of the scenarios it runs.
  "A practice scenario" is one the test writes for itself in a scratch copy of the repo, with practice step files
  beside the suite's own. Practice step files change only the settings the scenario says, and reset nothing.
  "A new factory database's settings" are the factory settings a test database holds just after every migration has
  run on it, and nothing else.
  Before the build nothing puts the settings back. The walking skeleton then fails in the nested run with its item
  still Queued, and the second practice scenario records the settings the first one left, so every scenario here
  fails on a Then.

  Rule: The walking skeleton reaches Done right after a scenario that left no free WIP slot and a review capacity of 0

    @ac-1 @ac-2
    Scenario: A scenario leaves no free WIP slot and a review capacity of 0, and the walking skeleton after it still passes
      Given a practice scenario that leaves the factory with no free WIP slot and a review capacity of 0
      When a nested run with one worker runs, in this order on one test database:
        | scenario                                                                            | from                                     |
        | the practice scenario                                                               | its practice feature                     |
        | One item goes from Eligible to Done through sign-off, requested changes and a merge | features/pbi-21-walking-skeleton.feature |
      Then the nested run ran the practice scenario before the walking-skeleton scenario
      And the practice scenario passed
      And the walking-skeleton scenario "One item goes from Eligible to Done through sign-off, requested changes and a merge" passed
      And the nested run exits 0
      And the nested run loaded no step file under features/steps that neither scenario uses

  Rule: Each scenario on the shared test database starts from a new factory database's settings, whatever the scenario before it changed

    @ac-1 @ac-2
    Scenario Outline: A scenario that changed <setting> leaves the next scenario starting from a new database's settings
      Given a practice scenario that sets <setting> to <value>
      And a second practice scenario that changes no setting and records the factory settings as it starts
      When a nested run with one worker runs the first practice scenario and then the second on one test database
      Then both practice scenarios passed
      And the second practice scenario started with a new factory database's settings

      Examples:
        | setting             | value                             |
        | the current WIP     | 0                                 |
        | the WIP limits      | a minimum of 0 and a maximum of 0 |
        | the WIP mode        | adaptive                          |
        | the review capacity | 0                                 |
        | the usage pause     | paused until tomorrow             |
        | the effort          | high                              |

    @ac-1 @ac-2
    Scenario: A scenario that changed every factory setting leaves the next scenario starting from a new database's settings
      Given a practice scenario that sets the current WIP to 0, the WIP limits to 0, the WIP mode to adaptive, the review capacity to 0, the usage pause to tomorrow and the effort to high
      And a second practice scenario that changes no setting and records the factory settings as it starts
      When a nested run with one worker runs the first practice scenario and then the second on one test database
      Then both practice scenarios passed
      And the second practice scenario started with a new factory database's settings

    @ac-1 @ac-2
    Scenario: A scenario that failed after it changed the settings still leaves the next scenario starting from a new database's settings
      Given a practice scenario that sets the current WIP to 0 and the review capacity to 0, then fails on its last step
      And a second practice scenario that changes no setting and records the factory settings as it starts
      When a nested run with one worker runs the first practice scenario and then the second on one test database
      Then the first practice scenario failed
      And the second practice scenario passed
      And the second practice scenario started with a new factory database's settings

    @ac-1 @ac-2
    Scenario: The next scenario's own Background settings hold on top of a new database's settings
      Given a practice scenario that sets the current WIP to 0 and the review capacity to 0
      And a second practice scenario whose Background sets the current WIP to 2, and which records the factory settings at its last step
      When a nested run with one worker runs the first practice scenario and then the second on one test database
      Then both practice scenarios passed
      And at its last step the second practice scenario had a current WIP of 2
      And at its last step every other factory setting of the second practice scenario was a new factory database's
