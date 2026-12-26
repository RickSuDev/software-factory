@pbi-775
Feature: #582's lock-takeover scenarios pass every time in CI, so a merge whose code is green isn't read as red
  #582's takeover scenarios fail now and then on CI though the code they check is right. When one does, the merge that
  set it off is read as red. They are the four scenarios under #582's rule "The new holder's first tick claims every
  item that was Queued before the takeover", in `features/pbi-582-lost-lock-claims-nothing.feature`:
  - "The new holder's first tick claims an item the old holder was partway through claiming";
  - "The new holder's first tick claims an item the old holder's tick had passed its lock check for";
  - "The new holder's first tick claims both queued items, up to WIP, when the old holder was partway through claiming
    one";
  - "The new holder's first tick claims the old holder's item even while the old holder's claim connection stays
    open".
  A worker's claim skips an item whose row another session has locked, so a session that holds a queued item's row
  lock at the moment the new holder's first tick claims makes that tick pass the item by. Run after run on a quiet
  machine, the flake doesn't come, so these scenarios bring that moment on by a fault the test sets.
  "Another session holds the item's row lock for a moment just as the second worker takes the worker lock" is that
  fault. A session of the test's own, apart from both workers, takes the item's row lock just before the second worker
  takes the worker lock. It lets the lock go once the second worker's first tick has tried to claim the item or is
  waiting for the item's row lock, and it never holds the lock longer than 1 second on the real clock. "Through the second worker's first tick"
  means the session holds the row lock until that tick has ended, however long it takes.
  "The first worker claims after it has lost the worker lock" is a second fault the test sets: the first worker's
  claim goes ahead as it did before #582, without checking that its worker still holds the worker lock. The takeover
  scenarios fail under that fault today, and they must still fail under it once this item is built.
  Each fault holds in every run, so one run of a #582 scenario proves each case, and every scenario here runs it once.
  None runs a scenario many times, since that would only add CI time. The PR records, by hand, 20 runs in a row of the
  takeover scenarios. "The owner runs bdd:repeat 1 time" runs the named #582 scenario once with `npm run bdd:repeat`
  (#376). These scenarios aren't tagged @local, so CI runs them too, beside the rest of the suite.
  "The failure message" is what a failed run of the #582 scenario reports as the reason it failed.
  Scenarios tagged @db need Postgres, which each test starts for itself, so cells and CI both run them.

  Rule: A takeover scenario passes, and the new holder's first tick launches the item's cell, though another session held the item's row lock for a moment

    @ac-1 @db
    Scenario Outline: "<scenario>" passes when another session holds item "<item>"'s row lock for a moment as the second worker takes the lock
      Given another session holds item "<item>"'s row lock for a moment just as the second worker takes the worker lock, in every run
      When the owner runs bdd:repeat 1 time on "<scenario>"
      Then the script exits with code 0
      And the script reports that 1 of 1 runs passed
      And in run 1 the second worker's first tick launched a cell for item "<item>"
      And in run 1 another session held item "<item>"'s row lock when the second worker took the worker lock

      Examples:
        | scenario                                                                                                         | item |
        | The new holder's first tick claims an item the old holder was partway through claiming                           | H    |
        | The new holder's first tick claims an item the old holder's tick had passed its lock check for                   | A    |
        | The new holder's first tick claims the old holder's item even while the old holder's claim connection stays open | H    |

    @ac-1 @db
    Scenario: The new holder's first tick launches cells for both queued items when another session briefly holds each one's row lock
      Given another session holds item "H"'s row lock for a moment just as the second worker takes the worker lock, in every run
      And another session holds item "J"'s row lock for a moment just as the second worker takes the worker lock, in every run
      When the owner runs bdd:repeat 1 time on "The new holder's first tick claims both queued items, up to WIP, when the old holder was partway through claiming one"
      Then the script exits with code 0
      And the script reports that 1 of 1 runs passed
      And in run 1 the second worker's first tick launched cells for items "H" and "J"

    @ac-1 @db
    Scenario: The new holder starts exactly one cell for the item when another session briefly holds its row lock
      Given another session holds item "A"'s row lock for a moment just as the second worker takes the worker lock, in every run
      When the owner runs bdd:repeat 1 time on "The new holder's first tick claims an item the old holder's tick had passed its lock check for"
      Then the script exits with code 0
      And in run 1 exactly one cell started for item "A"
      And in run 1 the first worker launched no cell for item "A"

  Rule: When the new holder's first tick launches no cell for the item, the failure message names the item's state, its lease and each session that held its row lock

    @ac-2 @db
    Scenario: A session that holds the item's row lock through the first tick is named in the failure message, with the item's state and lease
      Given another session named "row-lock-holder" holds item "H"'s row lock through the second worker's first tick, in every run
      When the owner runs bdd:repeat 1 time on "The new holder's first tick claims an item the old holder was partway through claiming"
      Then the script exits with a non-zero code
      And the script names run 1 as failed
      And run 1's failure message says the second worker's first tick launched no cell for item "H"
      And run 1's failure message names item "H"'s state, "Queued"
      And run 1's failure message names item "H"'s lease generation and lease expiry, as the database held them when the run failed
      And run 1's failure message names the session "row-lock-holder" as one that held item "H"'s row lock

    @ac-2 @db
    Scenario: Each of two sessions that held the item's row lock in turn is named in the failure message
      Given another session named "row-lock-holder-1" holds item "A"'s row lock from just before the second worker takes the worker lock, in every run
      And another session named "row-lock-holder-2" takes item "A"'s row lock as "row-lock-holder-1" lets it go and holds it through the second worker's first tick, in every run
      When the owner runs bdd:repeat 1 time on "The new holder's first tick claims an item the old holder's tick had passed its lock check for"
      Then the script exits with a non-zero code
      And run 1's failure message names item "A"'s state, "Queued"
      And run 1's failure message names item "A"'s lease generation and lease expiry, as the database held them when the run failed
      And run 1's failure message names the session "row-lock-holder-1" as one that held item "A"'s row lock
      And run 1's failure message names the session "row-lock-holder-2" as one that held item "A"'s row lock

    @ac-2 @db
    Scenario: When no session held the item's row lock, the failure message says so, with the item's state and lease
      Given item "H" is put on hold just before the second worker takes the worker lock, in every run
      When the owner runs bdd:repeat 1 time on "The new holder's first tick claims an item the old holder was partway through claiming"
      Then the script exits with a non-zero code
      And run 1's failure message says the second worker's first tick launched no cell for item "H"
      And run 1's failure message names item "H"'s state, "Queued"
      And run 1's failure message names item "H"'s lease generation and lease expiry, as the database held them when the run failed
      And run 1's failure message says no session held item "H"'s row lock

    @ac-2 @db
    Scenario: The failure message for one of two queued items names the state, lease and row lock holders of the item it missed
      Given another session named "row-lock-holder" holds item "J"'s row lock through the second worker's first tick, in every run
      When the owner runs bdd:repeat 1 time on "The new holder's first tick claims both queued items, up to WIP, when the old holder was partway through claiming one"
      Then the script exits with a non-zero code
      And run 1's failure message says the second worker's first tick launched no cell for item "J"
      And run 1's failure message names item "J"'s state, "Queued"
      And run 1's failure message names item "J"'s lease generation and lease expiry, as the database held them when the run failed
      And run 1's failure message names the session "row-lock-holder" as one that held item "J"'s row lock

  Rule: The takeover scenarios still fail when the first worker claims after it has lost the worker lock

    # Passes at Red: the criterion asks that the takeover scenarios keep failing under the fault, as they do today.
    # All four fail under it today: the first worker's claim commits, so either the item is no longer Queued or its row
    # is still locked when the second worker's first tick claims, and that tick launches no cell for it.
    @ac-3 @db @regression
    Scenario Outline: "<scenario>" fails when the first worker claims after it has lost the worker lock
      Given the first worker claims after it has lost the worker lock, in every run
      When the owner runs bdd:repeat 1 time on "<scenario>"
      Then the script exits with a non-zero code
      And the script names run 1 as failed
      And run 1 failed at one of the scenario's Then steps

      Examples:
        | scenario                                                                                                              |
        | The new holder's first tick claims an item the old holder was partway through claiming                                |
        | The new holder's first tick claims an item the old holder's tick had passed its lock check for                        |
        | The new holder's first tick claims both queued items, up to WIP, when the old holder was partway through claiming one |
        | The new holder's first tick claims the old holder's item even while the old holder's claim connection stays open      |

    # Passes at Red: the criterion asks that the takeover scenarios keep failing under the fault, as they do today.
    @ac-3 @db @regression
    Scenario: A takeover scenario still fails when the first worker claims after losing the lock and another session briefly holds the item's row lock
      Given the first worker claims after it has lost the worker lock, in every run
      And another session holds item "A"'s row lock for a moment just as the second worker takes the worker lock, in every run
      When the owner runs bdd:repeat 1 time on "The new holder's first tick claims an item the old holder's tick had passed its lock check for"
      Then the script exits with a non-zero code
      And the script names run 1 as failed
      And run 1 failed at one of the scenario's Then steps
