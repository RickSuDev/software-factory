@pbi-1080 @db
Feature: Start now reaches the items an item depends on, so marking a blocked item Start now starts what blocks it
  Today Start now (PBI 265, PBI 712) puts an item first and claims it over the WIP limit, but an item with an open
  dependency is never claimed. Marking it Start now does nothing until the item it depends on finishes in its own
  place, which may be hours away at its own priority. An owner who marks a blocked item Start now wants it started,
  and the only way to start it is to start what blocks it.
  With this item, an item that an item marked Start now depends on counts as Start now too, while the dependency
  stands. That follows the chain: when that item depends on another, the last open one in the chain is claimed first,
  then the next once it is Done, up to the item the owner marked. The item counts as Start now only while the marked
  item keeps its Start now and still depends on it. Once the Start now is cleared, or the marked item merges, the item
  goes back to its own place. Counting as Start now gets an item past nothing else: a hold or the readiness gate
  still keeps it out, and the marked item waits with it. A hold keeps out only the item it is on. A held item is still
  an open dependency, so an item beyond it in the chain still counts as Start now and is claimed.
  When the owner marks an item Start now that has open dependencies, the dashboard names each one and says whether it
  starts now or what it waits for. Floor's row for an item that counts as Start now because of another names that item.
  The same reach applies to the "bug" label. An item that an unfinished bug item depends on is ordered among the bug
  items, though it carries no "bug" label, and neither Floor nor Run detail shows it as a bug. This replaces the
  PBI 514 scenario "An item that takes its priority from a bug item doesn't come first as a bug item".
  An item "marked Start now" has an active Start now override that an operator set with a reason. An item "in flight"
  is one whose cell holds its claim, so it's "InProgress". Every scenario needs Postgres, which each test starts for
  itself, so cells and CI both run them. The board, GitHub and the cells are fakes. The factory has one free WIP slot
  and a review capacity of 3, and items have priority 3, no labels other than the factory's own, no dependencies and
  no open PR, unless a scenario says otherwise. Items' issues were created in the order the scenario names them, and
  the board holds them in that order.

  Background:
    Given the control plane is running with a fake board
    And an operator "octo" is signed in

  Rule: An item that an item marked Start now depends on is claimed as Start now, ahead of every item that isn't, over the WIP limit if every slot is taken

    @ac-1
    Scenario: The item a Start now item depends on is claimed ahead of a higher-priority item
      Given item "X" is Queued and has priority 1
      And item "A" is Queued and has priority 3
      And item "B" is Queued and has priority 3
      And item "A" depends on item "B" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the scheduler ticks once
      Then item "B" is "InProgress"
      And item "X" is "Queued"
      And item "A" is "Queued"

    @ac-1
    Scenario: The item a Start now item depends on goes ahead of bug items and final-stage items in the Production Line
      Given item "F" has an open PR, is Queued to address requested changes, and has priority 1
      And item "Q" is Queued, has priority 1, and carries the "bug" label
      And item "X" is Queued and has priority 1
      And item "A" is Queued
      And item "B" is Queued and has priority 3
      And item "A" depends on item "B" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "B", "Q", "F", "X" to claim, in that order
      And Floor's "Production Line" doesn't list "A" to claim
      When the scheduler ticks once
      Then item "B" is "InProgress"
      And items "Q", "F" and "X" are "Queued"

    @ac-1
    Scenario: With every slot taken, the item a Start now item depends on is claimed in a cell over the limit
      Given current WIP is 2
      And item "R1" is running in cell "cell-r1" with a live lease, without Start now
      And item "R2" is running in cell "cell-r2" with a live lease, without Start now
      And item "X" is Queued and has priority 1
      And item "A" is Queued
      And item "B" is Queued and has priority 3
      And item "A" depends on item "B" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the scheduler ticks
      Then a cell starts for item "B"
      And items "R1", "R2" and "B" are "InProgress"
      And 3 items are in flight
      And cells "cell-r1" and "cell-r2" are not stopped
      And current WIP is still 2
      And item "X" is "Queued"

    @ac-1
    Scenario: Every item a Start now item depends on is claimed, each in its own cell
      Given current WIP is 1
      And item "X" is Queued and has priority 1
      And item "A" is Queued
      And items "B" and "E" are Queued, with priorities 3 and 5
      And item "A" depends on items "B" and "E" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the scheduler ticks
      Then items "B" and "E" are "InProgress"
      And items "A" and "X" are "Queued"
      And 2 items are in flight

    @ac-1
    Scenario: The item a Start now item depends on is claimed once, however many times the scheduler ticks
      Given current WIP is 1
      And item "R1" is running in cell "cell-r1" with a live lease, without Start now
      And item "A" is Queued
      And item "B" is Queued
      And item "A" depends on item "B" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the scheduler ticks
      And the scheduler ticks again
      Then exactly one cell started for item "B"
      And no cell started for item "A"
      And 2 items are in flight

    @ac-1
    Scenario: The item a Start now item depends on gets no Start now override of its own
      Given item "A" is Queued
      And item "B" is Queued
      And item "A" depends on item "B" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "B" to claim first
      And item "A" has an active "Start now" override
      And item "B" has no "Start now" override

  Rule: Start now follows a chain of dependencies, claiming the last open item first and each next one once the one before is Done

    @ac-2
    Scenario: A chain of three is claimed one at a time, from the far end back to the item marked Start now
      Given item "X" is Queued and has priority 1
      And items "A", "B" and "C" are Queued
      And item "A" depends on item "B" on the board
      And item "B" depends on item "C" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the scheduler ticks once
      Then item "C" is "InProgress"
      And items "A", "B" and "X" are "Queued"
      When item "C" reaches Done
      And the poller reads the board
      And the scheduler ticks once
      Then item "B" is "InProgress"
      And items "A" and "X" are "Queued"
      When item "B" reaches Done
      And the poller reads the board
      And the scheduler ticks once
      Then item "A" is "InProgress"
      And item "X" is "Queued"

    @ac-2
    Scenario: The far end of a chain is claimed as Start now, over the limit when every slot is taken
      Given current WIP is 1
      And item "R1" is running in cell "cell-r1" with a live lease, without Start now
      And items "A", "B" and "C" are Queued
      And item "A" depends on item "B" on the board
      And item "B" depends on item "C" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the scheduler ticks
      Then a cell starts for item "C"
      And no cell started for items "A" or "B"
      And 2 items are in flight

    @ac-2
    Scenario: The middle of a chain waits while the far end runs
      Given item "X" is Queued and has priority 1
      And items "A", "B" and "C" are Queued
      And item "A" depends on item "B" on the board
      And item "B" depends on item "C" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the scheduler ticks
      Then item "C" is "InProgress"
      And item "X" is "Queued"
      When the scheduler ticks again
      And the scheduler ticks again
      Then items "A" and "B" are "Queued"
      And no cell started for items "A" or "B"

  Rule: Once the marked item loses its Start now or merges, the item it depends on goes back to its own place

    @ac-3
    Scenario: Clearing the Start now puts the item it depended on back in its own place
      Given items "X", "A", "B" and "Y" are Queued, with priorities 1, 3, 3 and 5
      And item "A" depends on item "B" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "B", "X", "Y" to claim, in that order
      When item "A"'s Start now override is cleared
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "X", "B", "Y" to claim, in that order
      When the scheduler ticks once
      Then item "X" is "InProgress"
      And item "B" is "Queued"

    @ac-3
    Scenario: Once the marked item merges, the item it depended on goes back to its own place
      Given items "X", "A", "B" and "Y" are Queued, with priorities 1, 3, 3 and 5
      And item "A" depends on item "B" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "B", "X", "Y" to claim, in that order
      When item "A" reaches Done
      And the scheduler ticks once with no free WIP slot
      Then Floor's "Production Line" lists "X", "B", "Y" to claim, in that order

    @ac-3
    Scenario: With every slot taken, the item no longer reached by Start now isn't claimed over the limit
      Given current WIP is 1
      And item "R1" is running in cell "cell-r1" with a live lease, without Start now
      And item "A" is Queued
      And item "B" is Queued
      And item "A" depends on item "B" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "B" to claim first
      When item "A"'s Start now override is cleared
      And the scheduler ticks
      Then item "B" is "Queued"
      And no cell started for item "B"
      And 1 item is in flight

    @ac-3
    Scenario: Once the board drops the dependency, the item goes back to its own place
      Given items "X", "A", "B" and "Y" are Queued, with priorities 1, 3, 3 and 5
      And item "A" depends on item "B" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "B", "X", "Y" to claim, in that order
      When someone removes item "A"'s dependency on item "B" on the board
      And the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "A", "X", "B", "Y" to claim, in that order

  Rule: Counting as Start now gets an item past no hold and no readiness gate, and the marked item waits with it, but a hold keeps out only the item it is on

    @ac-4
    Scenario: A held item that a Start now item depends on isn't claimed until its hold is released, then goes first
      Given item "X" is Queued and has priority 1
      And item "Y" is Queued and has priority 2
      And item "A" is Queued
      And item "B" is Queued and on Hold
      And item "A" depends on item "B" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the scheduler ticks once
      Then item "B" is "Queued" and still on Hold
      And item "A" is "Queued"
      And item "X" is "InProgress"
      And Floor's "Production Line" doesn't list "B" to claim
      When the operator releases the hold on item "B"
      And a WIP slot frees up
      And the scheduler ticks once
      Then item "B" is "InProgress"
      And items "A" and "Y" are "Queued"

    @ac-4
    Scenario: A NotReady item that a Start now item depends on isn't claimed until it passes readiness, then goes first
      Given item "X" is Queued and has priority 1
      And item "Y" is Queued and has priority 2
      And item "A" is Queued
      And item "B" is NotReady
      And item "A" depends on item "B" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the scheduler ticks once
      Then item "B" is "NotReady"
      And item "A" is "Queued"
      And item "X" is "InProgress"
      When the item's author fixes item "B" and the readiness gate passes it
      And a WIP slot frees up
      And the scheduler ticks once
      Then item "B" is "InProgress"
      And items "A" and "Y" are "Queued"

    @ac-4
    Scenario: With every slot taken, a held item that a Start now item depends on isn't claimed over the limit until released
      Given current WIP is 1
      And item "R1" is running in cell "cell-r1" with a live lease, without Start now
      And item "A" is Queued
      And item "B" is Queued and on Hold
      And item "A" depends on item "B" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the scheduler ticks
      Then no cell started for items "A" or "B"
      And 1 item is in flight
      When the operator releases the hold on item "B"
      And the scheduler ticks
      Then a cell starts for item "B"
      And 2 items are in flight

    @ac-4
    Scenario: A hold in the middle of a chain keeps out only the held item, and the far end is still claimed as Start now
      Given item "X" is Queued and has priority 1
      And items "A", "B" and "C" are Queued
      And item "B" is on Hold
      And item "A" depends on item "B" on the board
      And item "B" depends on item "C" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the scheduler ticks once
      Then item "C" is "InProgress"
      And item "B" is "Queued" and still on Hold
      And items "A" and "X" are "Queued"
      When item "C" reaches Done
      And the poller reads the board
      And the operator releases the hold on item "B"
      And the scheduler ticks once
      Then item "B" is "InProgress"
      And items "A" and "X" are "Queued"

  Rule: An item that an unfinished bug item depends on is ordered among the bug items, but isn't shown as a bug

    @ac-5
    Scenario: The item a bug item depends on is claimed ahead of a higher-priority item without the label
      Given item "H" is Queued, has priority 5, and carries the "bug" label
      And item "D" is Queued and has priority 5
      And item "X" is Queued and has priority 1
      And item "H" depends on item "D" on the board
      When the poller reads the board
      And the scheduler ticks once
      Then item "D" is "InProgress"
      And items "H" and "X" are "Queued"

    @ac-5
    Scenario: The item a bug item depends on takes its place among the bug items by priority
      Given item "H" is Queued, has priority 1, and carries the "bug" label
      And item "D" is Queued and has priority 5
      And item "X" is Queued and has priority 2
      And item "Q" is Queued, has priority 3, and carries the "bug" label
      And item "H" depends on item "D" on the board
      When the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "D", "Q", "X" to claim, in that order

    @ac-5
    Scenario: An item a bug item depends on through another item is among the bug items too
      Given item "H" is Queued, has priority 5, and carries the "bug" label
      And items "E" and "D" are Queued, with priority 5
      And item "X" is Queued and has priority 1
      And item "H" depends on item "E" on the board
      And item "E" depends on item "D" on the board
      When the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "D", "X" to claim, in that order

    @ac-5
    Scenario: Neither Floor nor Run detail shows the item a bug item depends on as a bug
      Given item "H" is Queued, has priority 5, and carries the "bug" label
      And item "D" is Queued and has priority 5
      And item "X" is Queued and has priority 1
      And item "H" depends on item "D" on the board
      When the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "D", "X" to claim, in that order
      And Floor doesn't show item "D" as a bug item
      When the operator opens item "D"'s page
      Then the page doesn't show item "D" as a bug item
      And the page doesn't show the "bug" label on item "D"

    @ac-5
    Scenario: Once the bug item is Done, the item it depended on goes back among the items without the label
      Given item "H" is Queued, has priority 5, and carries the "bug" label
      And item "D" is Queued and has priority 5
      And item "X" is Queued and has priority 1
      And item "H" depends on item "D" on the board
      When the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "D", "X" to claim, in that order
      When item "H" reaches Done
      And the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "X", "D" to claim, in that order

  Rule: Marking an item with open dependencies Start now names each one and says whether it starts now or what it waits for

    @ac-6
    Scenario: The dashboard names a Queued dependency and says it starts now
      Given item "A" is Queued
      And item "B" is Queued
      And item "A" depends on item "B" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the operator opens item "A"'s page
      Then the page names item "B" as an open dependency of item "A"
      And the page says item "B" starts now

    @ac-6
    Scenario Outline: The dashboard names a dependency that is <state> and says it waits for <wait>
      Given item "A" is Queued
      And item "B" is <state>
      And item "A" depends on item "B" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the operator opens item "A"'s page
      Then the page names item "B" as an open dependency of item "A"
      And the page says item "B" waits for <wait>
      And the page doesn't say item "B" starts now

      Examples:
        | state                                | wait                        |
        | Queued and on Hold                   | its hold to be released     |
        | NotReady                             | the readiness gate          |
        | Failed                               | a person to re-queue it     |
        | in Needs input with an open question | its question to be answered |

    @ac-6
    Scenario: The dashboard names a dependency that is already InProgress and says it is running now
      Given item "A" is Queued
      And item "B" is running in cell "cell-b" with a live lease, without Start now
      And item "A" depends on item "B" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the operator opens item "A"'s page
      Then the page names item "B" as an open dependency of item "A"
      And the page says item "B" is running now
      And the page doesn't say item "B" starts now

    @ac-6
    Scenario: The dashboard names a dependency that waits on another item, and names that item as starting now
      Given items "A", "B" and "C" are Queued
      And item "A" depends on item "B" on the board
      And item "B" depends on item "C" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the operator opens item "A"'s page
      Then the page names items "B" and "C" as open dependencies of item "A"
      And the page says item "B" waits for item "C"
      And the page says item "C" starts now

    @ac-6
    Scenario: The dashboard names every open dependency, each with what it does next
      Given item "A" is Queued
      And item "B" is Queued
      And item "E" is Queued and on Hold
      And item "F" is NotReady
      And item "A" depends on items "B", "E" and "F" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the operator opens item "A"'s page
      Then the page names items "B", "E" and "F" as open dependencies of item "A"
      And the page says item "B" starts now
      And the page says item "E" waits for its hold to be released
      And the page says item "F" waits for the readiness gate

    @ac-6
    Scenario: The dashboard doesn't name a dependency that is already Done
      Given item "A" is Queued
      And item "B" is Queued
      And item "D" is Done
      And item "A" depends on items "B" and "D" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the operator opens item "A"'s page
      Then the page names item "B" as an open dependency of item "A"
      And the page doesn't name item "D" as an open dependency of item "A"

  Rule: Floor's row for an item that counts as Start now because of another names that item

    @ac-7
    Scenario: Floor's row says the item's Start now comes from the item that depends on it
      Given item "A" is Queued
      And item "B" is Queued
      And item "A" depends on item "B" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" row for item "B" says its Start now comes from item "A"

    @ac-7
    Scenario: Floor's row for the far end of a chain names the item marked Start now
      Given items "A", "B" and "C" are Queued
      And item "A" depends on item "B" on the board
      And item "B" depends on item "C" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" row for item "C" says its Start now comes from item "A"

    @ac-7
    Scenario: Floor's row names every Start now item the item's Start now comes from
      Given items "A1", "A2" and "B" are Queued
      And items "A1" and "A2" each depend on item "B" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A1" with the reason "customer demo on Friday"
      And the operator presses "Start now" on item "A2" with the reason "unblocks the release"
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" row for item "B" says its Start now comes from items "A1" and "A2"

    @ac-7
    Scenario: Once the Start now is cleared, Floor's row stops naming the item
      Given item "A" is Queued
      And item "B" is Queued
      And item "A" depends on item "B" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" row for item "B" says its Start now comes from item "A"
      When item "A"'s Start now override is cleared
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" row for item "B" doesn't mention Start now

  Rule: An item with no open dependency marked Start now is claimed as it is today

    @ac-8 @regression
    Scenario: A Start now item with no dependency is claimed ahead of a higher-priority item
      Given item "X" is Queued and has priority 1
      And item "A" is Queued and has priority 3
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the scheduler ticks once
      Then item "A" is "InProgress"
      And item "X" is "Queued"

    @ac-8 @regression
    Scenario: A Start now item whose only dependency is Done is claimed as it is today
      Given item "X" is Queued and has priority 1
      And item "A" is Queued and has priority 3
      And item "D" is Done
      And item "A" depends on item "D" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the scheduler ticks once
      Then item "A" is "InProgress"
      And item "X" is "Queued"

    @ac-8 @regression
    Scenario: With every slot taken, a Start now item with no dependency is claimed over the limit as it is today
      Given current WIP is 1
      And item "R1" is running in cell "cell-r1" with a live lease, without Start now
      And item "A" is Queued
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the scheduler ticks
      Then a cell starts for item "A"
      And 2 items are in flight
      And current WIP is still 1
