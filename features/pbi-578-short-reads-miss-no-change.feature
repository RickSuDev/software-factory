@pbi-578
Feature: An item labelled on a page that short board reads missed goes into the factory once the board reads in full again
  Each poll reads the whole board once. It lists the opted-in items changed since its cursor, then saves the newest
  change the read saw as the next cursor (#470). A read that holds fewer than 90% of the items the last read held is
  short: the poll ends with an error and withdraws nothing. The poll still keeps that read's count (#520).
  This is how an item gets lost today. A 250-item board reads in full. Then two reads in a row hold only the first
  page. The first is short and fails. The second holds as many items as the first, so it doesn't count as short. It
  lists page 1's changes and moves the cursor to page 1's newest change. Meanwhile an issue on page 3 was labelled
  "factory" before that change. When the board reads in full again, the issue's change is older than the cursor, so
  no poll ever lists it, and it never goes into the factory. An item withdrawn by #168 whose label came back on a
  later page is lost the same way and stays Abandoned.
  With this item, a change on a page that short reads missed goes into the factory once the board reads in full again.
  A board that really shrank, and a read within 10% of the last read's count, still list from the cursor, as today.
  Spec §4's Backlog watcher row says how the poller lists items after a short read.
  These scenarios run the factory's own GitHub board adapter against a stand-in for GitHub that the test controls.
  The stand-in serves the board 100 items a page, and can be told to answer a read with the first page alone. Every
  poll scenario needs Postgres, which each test starts for itself, so cells and CI both run them. The repo and the
  readiness judge are fakes. "The spec" is docs/superpowers/specs/2026-11-05-software-factory-design.html.

  Rule: An issue labelled on a page that short reads missed goes into the factory once the board reads in full again

    Background:
      Given the board "acme" project 7 holds 250 items, so GitHub serves it in 3 pages, each labelled "factory" except issue "245" on page 3
      And the last poll's board read held all 250 items
      And the readiness judge is unavailable

    @ac-1
    Scenario: An issue on page 3 labelled before page 1's newest change, while two reads held only the first page, goes into the factory as a new item
      Given a person labels issue "245" on page 3 "factory"
      And after that a person edits issue "7" on page 1
      And GitHub answers each of the next 2 board reads with the board's first page alone, as though it had no more
      When the poller runs 2 times
      And the poller runs once more, reading every page of the board
      Then the last poll ended without an error
      And the factory holds item "245" in state "Eligible"

    @ac-1
    Scenario: An issue labelled between the two first-page-only reads, before page 1's newest change, goes into the factory as a new item
      Given GitHub answers each of the next 2 board reads with the board's first page alone, as though it had no more
      When the poller runs once
      And a person labels issue "245" on page 3 "factory"
      And after that a person edits issue "7" on page 1
      And the poller runs once more
      And the poller runs once more, reading every page of the board
      Then the last poll ended without an error
      And the factory holds item "245" in state "Eligible"

    @ac-1
    Scenario: An issue labelled while three reads in a row held only the first page goes into the factory as a new item
      Given a person labels issue "245" on page 3 "factory"
      And after that a person edits issue "7" on page 1
      And GitHub answers each of the next 3 board reads with the board's first page alone, as though it had no more
      When the poller runs 3 times
      And the poller runs once more, reading every page of the board
      Then the factory holds item "245" in state "Eligible"

    @ac-1
    Scenario: The poll after the full read that took the issue in lists from its cursor again
      Given a person labels issue "245" on page 3 "factory"
      And after that a person edits issue "7" on page 1
      And GitHub answers each of the next 2 board reads with the board's first page alone, as though it had no more
      When the poller runs 2 times
      And the poller runs once more, reading every page of the board
      And a person edits issue "8" on page 1
      And the poller runs once more, reading every page of the board
      Then the factory holds item "245" in state "Eligible"
      And the last poll listed issue "8"
      And the last poll listed no item last changed before the newest change the poll ahead of it saw

  Rule: An item withdrawn from Eligible whose label came back on a page that short reads missed returns to Eligible once the board reads in full again

    Background:
      Given the board "acme" project 7 holds 250 items, each labelled "factory", so GitHub serves it in 3 pages
      And the last poll's board read held all 250 items
      And the readiness judge is unavailable

    @ac-2
    Scenario Outline: An item withdrawn from <state> on page 3, its label back before page 1's newest change, returns to Eligible
      Given the factory held item "245" on page 3 in state "<state>" and withdrew it to "Abandoned" when its label was removed
      And a person adds the "factory" label back to issue "245" on page 3
      And after that a person edits issue "7" on page 1
      And GitHub answers each of the next 2 board reads with the board's first page alone, as though it had no more
      When the poller runs 2 times
      And the poller runs once more, reading every page of the board
      Then the last poll ended without an error
      And the factory holds item "245" in state "Eligible"

      Examples:
        | state    |
        | Eligible |
        | NotReady |

  Rule: A board that really shrank lists only the items changed since each poll's cursor, as today, and never the whole board again

    Background:
      Given the board "acme" project 7 holds 250 items, each labelled "factory", so GitHub serves it in 3 pages
      And the last poll's board read held all 250 items

    @ac-3 @regression
    Scenario: A board that shrank from 250 items to 200 and stays at 200 lists only each poll's changes
      Given a person takes 50 items on page 3 off the board, so it holds 200
      And the poller has run once since
      When a person edits issue "7" and the poller runs once
      And a person edits issue "8" and the poller runs once
      And a person edits issue "9" and the poller runs once
      Then the first of those 3 polls listed issue "7"
      And the second listed issue "8"
      And the third listed issue "9"
      And none of those 3 polls listed an item last changed before the newest change the poll ahead of it saw
      And none of those 3 polls listed every item on the board

    @ac-3 @regression
    Scenario: A board that shrank to 200 with nothing changed afterwards lists no unchanged item
      Given a person takes 50 items on page 3 off the board, so it holds 200
      And the poller has run once since
      When the poller runs 3 times
      Then none of those 3 polls listed an item last changed before the newest change the poll ahead of it saw
      And none of those 3 polls listed every item on the board

  Rule: A read whose count is within 10% of the last read's lists from its cursor, as today

    Background:
      Given the board "acme" project 7 holds 250 items, each labelled "factory", so GitHub serves it in 3 pages
      And the last poll's board read held all 250 items

    @ac-4 @regression
    Scenario Outline: A read of <count> items after one of 250 lists from its cursor
      Given <change>, so the board holds <count> items
      And a person edits issue "7"
      When the poller runs once
      Then the poll ended without an error
      And the poll listed issue "7"
      And the poll listed no item last changed before the newest change the poll ahead of it saw
      And the poll didn't list every item on the board

      Examples:
        | count | change                                                         |
        | 230   | a person takes 20 items on page 3 off the board                |
        | 225   | a person takes 25 items on page 3 off the board                |
        | 270   | a person adds 20 new issues labelled "factory" to the board    |
        | 275   | a person adds 25 new issues labelled "factory" to the board    |

  Rule: Spec §4's Backlog watcher row says how the poller lists items after a short read

    @ac-5
    Scenario: The row says an item changed on a page that short reads missed is listed once the board reads in full again
      When the owner reads the Backlog watcher row of the spec's §4
      Then the row says an item changed on a page that short reads left out is listed once the board reads in full again, even when its change is older than the cursor

    @ac-5
    Scenario: The row says a board that really shrank, or a read within 10% of the last, still lists from the cursor
      When the owner reads the Backlog watcher row of the spec's §4
      Then the row says a board that really shrank lists only the items changed since each poll's cursor, and never the whole board again
      And the row says a read within 10% of the last read's count lists from its cursor

    @ac-5
    Scenario: The row cites this item for its rule on listing after a short read
      When the owner reads the Backlog watcher row of the spec's §4
      Then the row cites item 578 for its rule on listing after a short read, the way it cites item 520 for short reads
