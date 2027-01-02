@pbi-1734
Feature: The factory claims data collection items after the bug items and before every other item
  Before this item, an item whose GitHub issue carries the "data-collection" label waits in the ordinary queue by its
  priority, so the data it collects comes late. With this item, a standing break's bug item and Start now still come
  first, then the bug items, then the data collection items, then every other item. Within each of the three, the order
  stays as it was: the final-stage group, then priority from 1 to 5, then answered items, then the item whose issue was
  created first, with Move up and Move down applied. An item that carries both labels counts as a bug item.
  An item that an unfinished data collection item depends on, directly or down a chain of open dependencies, is ordered
  among the data collection items too, unless it already comes earlier. That changes its place only: neither Floor nor
  Run detail marks it, since the mark #1733 added follows an item's own label.
  Where the two pages mark a data collection item, they also say that it comes right after the bugs. An item that
  carries both labels keeps the bug item's words instead. The #1733 scenarios still hold, so the words on an item
  without the "bug" label never use the word "bug" on its own, which would read as the bug mark.

  Every scenario needs Postgres, which each test starts for itself, so cells and CI both run them. The board, GitHub
  and the cells are fakes. The factory has one free WIP slot and a review capacity of 3 unless a scenario says
  otherwise. As today, an item with an open factory PR keeps a WIP slot of its own (PBI 711), so it can run beside an
  item that comes before it in the claim order. An issue is closed on the board once its item is Done. An item has no
  dependencies and no labels other than the factory's own unless a scenario gives it some. An item that carries neither the "bug"
  nor the "data-collection" label is an ordinary item. Unless a scenario says otherwise, items' issues were created in
  the order the scenario names the items, and the board holds them in that order.

  Background:
    Given the control plane is running with a fake board
    And an operator "octo" is signed in

  Rule: A bug item is claimed first, a data collection item second and an ordinary item last, whatever their priorities or group

    @ac-1
    Scenario Outline: A priority-<data p> data collection item is claimed after the bug item and before a priority-<other p> ordinary item
      Given item "X" is Queued and has priority <other p>
      And item "D" is Queued, has priority <data p>, and carries the "data-collection" label
      And item "B" is Queued, has priority 5, and carries the "bug" label
      When the poller reads the board
      And the scheduler ticks once
      Then item "B" is "InProgress"
      And items "D" and "X" are "Queued"
      When a WIP slot frees up
      And the scheduler ticks once
      Then item "D" is "InProgress"
      And item "X" is "Queued"
      When a WIP slot frees up
      And the scheduler ticks once
      Then item "X" is "InProgress"

      Examples:
        | data p | other p |
        | 5      | 1       |
        | 2      | 1       |
        | 3      | 3       |

    @ac-1
    Scenario: A data collection item comes before a final-stage ordinary item of a higher priority, which takes only the slot its PR keeps
      Given the factory has 2 WIP slots
      And item "X" is Queued and has priority 1
      And item "F" has an open PR, is Queued to address requested changes, and has priority 1
      And item "D" is Queued, has priority 5, and carries the "data-collection" label
      And item "B" is Queued, has priority 5, and carries the "bug" label
      When the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "B", "D", "F", "X" to claim, in that order
      When the scheduler ticks once
      Then items "B" and "F" are "InProgress"
      And items "D" and "X" are "Queued"
      When a WIP slot frees up
      And the scheduler ticks once
      Then item "D" is "InProgress"
      And item "X" is "Queued"

    @ac-1
    Scenario: A priority-5 bug item comes before a final-stage data collection item of priority 1
      Given item "X" is Queued and has priority 1
      And item "F" has an open PR, is Queued to address requested changes, and has priority 1
      And item "D" has an open PR, is Queued to address requested changes, and has priority 1
      And item "B" is Queued, has priority 5, and carries the "bug" label
      And someone adds the "data-collection" label to item "D" on the board
      When the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "B", "D", "F", "X" to claim, in that order

    @ac-1
    Scenario: Only the "data-collection" label puts an item after the bugs, not another label
      Given item "E" is Queued, has priority 1, and carries the "enhancement" label
      And item "D" is Queued, has priority 5, and carries the "data-collection" label
      When the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "D", "E" to claim, in that order

    @ac-1
    Scenario: Once the "data-collection" label is removed, the item goes back among the ordinary items
      Given item "X" is Queued and has priority 1
      And item "D" is Queued, has priority 5, and carries the "data-collection" label
      When the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "D", "X" to claim, in that order
      When someone removes the "data-collection" label from item "D" on the board
      And the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "X", "D" to claim, in that order

  Rule: A standing break's bug item and Start now items still come before the bug items and the data collection items

    @ac-1
    Scenario: The bug item of a red main comes first, then Start now, then the bug, data collection and ordinary items
      Given item "R" is the Queued bug item the factory filed because commit "m3rg001" broke "main"
      And item "X" is Queued and has priority 1
      And item "S" is Queued and has priority 5
      And item "D" is Queued, has priority 1, and carries the "data-collection" label
      And item "B" is Queued, has priority 5, and carries the "bug" label
      And the poller has read the board
      When the operator presses "Start now" on item "S" with the reason "customer demo on Friday"
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "R", "S", "B", "D", "X" to claim, in that order

  Rule: Among the data collection items, the final-stage group comes first, then the higher priority, then the older issue

    @ac-2
    Scenario: A final-stage data collection item is claimed before one of a higher priority that isn't final-stage
      Given item "X" is Queued and has priority 1
      And item "D" is Queued, has priority 1, and carries the "data-collection" label
      And item "F" has an open PR, is Queued to address requested changes, and has priority 5
      And someone adds the "data-collection" label to item "F" on the board
      When the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "F", "D", "X" to claim, in that order
      When the scheduler ticks once
      Then item "F" is "InProgress"
      And items "D" and "X" are "Queued"

    @ac-2
    Scenario: Outside the final-stage group, the data collection item of the higher priority is claimed first, though its issue is newer
      Given item "X" is Queued and has priority 1
      And item "D4" is Queued, has priority 4, and carries the "data-collection" label
      And item "D2" is Queued, has priority 2, and carries the "data-collection" label
      When the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "D2", "D4", "X" to claim, in that order
      When the scheduler ticks once
      Then item "D2" is "InProgress"
      And items "D4" and "X" are "Queued"

    @ac-2
    Scenario: Of two data collection items of one priority, the older issue is claimed first, though the board holds it lower
      Given item "X" is Queued and has priority 3
      And item "D1" is Queued, has priority 3, and carries the "data-collection" label
      And item "D2" is Queued, has priority 3, and carries the "data-collection" label
      And the issues of items "X", "D2" and "D1" were created in that order
      And the board orders the items "X", "D1", "D2"
      When the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "D2", "D1", "X" to claim, in that order
      When the scheduler ticks once
      Then item "D2" is "InProgress"
      And items "D1" and "X" are "Queued"

    @ac-2
    Scenario: An answered data collection item comes before a Queued one of its priority whose issue is older
      Given item "X" is Queued and has priority 1
      And item "D" is Queued, has priority 3, and carries the "data-collection" label
      And item "N" is in NeedsInput with its question answered and has priority 3
      And someone adds the "data-collection" label to item "N" on the board
      When the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "N", "D", "X" to claim, in that order

  Rule: Move up and Move down move an item only among the items of its own kind, bug, data collection or ordinary

    @ac-2
    Scenario: Move up takes a data collection item past the data collection item before it
      Given item "D1" is Queued, has priority 3, and carries the "data-collection" label
      And item "X" is Queued and has priority 3
      And item "D2" is Queued, has priority 3, and carries the "data-collection" label
      And the issues of items "D1", "X" and "D2" were created in that order
      And the poller has read the board
      When the operator presses "Move up" on item "D2" with the reason "smaller, so it goes first"
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "D2", "D1", "X" to claim, in that order

    @ac-1
    Scenario: Move up on the first ordinary item doesn't take it past a data collection item
      Given item "D" is Queued, has priority 3, and carries the "data-collection" label
      And items "X" and "Y" are Queued, with priority 3
      And the issues of items "D", "X" and "Y" were created in that order
      And the poller has read the board
      When the operator presses "Move up" on item "X" with the reason "smaller, so it goes first"
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "D", "X", "Y" to claim, in that order

  Rule: An item that carries both labels is claimed among the bug items

    @ac-3
    Scenario: An item with both labels takes its place among the bug items by priority, ahead of every data collection item
      Given item "X" is Queued and has priority 1
      And item "D" is Queued, has priority 1, and carries the "data-collection" label
      And item "B4" is Queued, has priority 4, and carries the "bug" label
      And item "C" is Queued, has priority 3, and carries the "bug" label
      And item "B2" is Queued, has priority 2, and carries the "bug" label
      And someone adds the "data-collection" label to item "C" on the board
      When the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "B2", "C", "B4", "D", "X" to claim, in that order

    @ac-3
    Scenario: An item with both labels that loses the "bug" label is claimed among the data collection items
      Given item "X" is Queued and has priority 1
      And item "B" is Queued, has priority 5, and carries the "bug" label
      And item "C" is Queued, has priority 4, and carries the "data-collection" label
      And someone adds the "bug" label to item "C" on the board
      When the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "C", "B", "X" to claim, in that order
      When someone removes the "bug" label from item "C" on the board
      And the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "B", "C", "X" to claim, in that order

  Rule: An item that an unfinished data collection item depends on is ordered among the data collection items, unless it already comes earlier

    @ac-4
    Scenario: The item a data collection item depends on is claimed ahead of a higher-priority ordinary item
      Given item "X" is Queued and has priority 1
      And item "H" is Queued, has priority 5, and carries the "data-collection" label
      And item "D" is Queued and has priority 5
      And item "H" depends on item "D" on the board
      When the poller reads the board
      And the scheduler ticks once
      Then item "D" is "InProgress"
      And items "H" and "X" are "Queued"

    @ac-4
    Scenario: The item a data collection item depends on comes after the bug items and takes its place among the data collection items by priority
      Given item "X" is Queued and has priority 1
      And item "Q" is Queued, has priority 3, and carries the "data-collection" label
      And item "H" is Queued, has priority 2, and carries the "data-collection" label
      And item "D" is Queued and has priority 5
      And item "B" is Queued, has priority 5, and carries the "bug" label
      And item "H" depends on item "D" on the board
      When the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "B", "D", "Q", "X" to claim, in that order

    @ac-4
    Scenario: The far end of a chain of open dependencies is ordered among the data collection items
      Given item "X" is Queued and has priority 1
      And item "H" is Queued, has priority 5, and carries the "data-collection" label
      And items "E" and "D" are Queued, with priority 5
      And item "H" depends on item "E" on the board
      And item "E" depends on item "D" on the board
      When the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "D", "X" to claim, in that order
      When item "D" reaches Done
      And the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "E", "X" to claim, in that order

    @ac-4
    Scenario: A bug item that a data collection item depends on keeps its place among the bug items
      Given item "X" is Queued and has priority 1
      And item "Q" is Queued, has priority 1, and carries the "data-collection" label
      And item "H" is Queued, has priority 5, and carries the "data-collection" label
      And item "B" is Queued, has priority 5, and carries the "bug" label
      And item "H" depends on item "B" on the board
      When the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "B", "Q", "X" to claim, in that order

    @ac-4
    Scenario: An item that both a bug item and a data collection item depend on stays among the bug items
      Given item "X" is Queued and has priority 1
      And item "Q" is Queued, has priority 1, and carries the "data-collection" label
      And item "H" is Queued, has priority 5, and carries the "data-collection" label
      And item "K" is Queued, has priority 5, and carries the "bug" label
      And item "D" is Queued and has priority 5
      And item "H" depends on item "D" on the board
      And item "K" depends on item "D" on the board
      When the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "D", "Q", "X" to claim, in that order

    @ac-4
    Scenario: An item marked Start now that a data collection item depends on still comes before the bug items
      Given item "X" is Queued and has priority 1
      And item "Q" is Queued, has priority 1, and carries the "data-collection" label
      And item "B" is Queued, has priority 1, and carries the "bug" label
      And item "H" is Queued, has priority 5, and carries the "data-collection" label
      And item "D" is Queued and has priority 5
      And item "H" depends on item "D" on the board
      And the poller has read the board
      When the operator presses "Start now" on item "D" with the reason "customer demo on Friday"
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "D", "B", "Q", "X" to claim, in that order

    @ac-4
    Scenario: A Failed data collection item is unfinished, so the item it depends on keeps its place
      Given item "X" is Queued and has priority 1
      And item "H" is Queued, has priority 5, and carries the "data-collection" label
      And item "D" is Queued and has priority 5
      And item "H" depends on item "D" on the board
      And the poller has read the board
      When item "H" reaches Failed
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "D", "X" to claim, in that order

    @ac-4
    Scenario: Once the data collection item is Done, the item it depended on goes back among the ordinary items
      Given item "X" is Queued and has priority 1
      And item "H" is Queued, has priority 5, and carries the "data-collection" label
      And item "D" is Queued and has priority 5
      And item "H" depends on item "D" on the board
      When the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "D", "X" to claim, in that order
      When item "H" reaches Done
      And the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "X", "D" to claim, in that order

    @ac-4
    Scenario: Once the item that depends on it loses the "data-collection" label, the item goes back among the ordinary items
      Given item "X" is Queued and has priority 1
      And item "H" is Queued, has priority 5, and carries the "data-collection" label
      And item "D" is Queued and has priority 5
      And item "H" depends on item "D" on the board
      When the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "D", "X" to claim, in that order
      When someone removes the "data-collection" label from item "H" on the board
      And the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "X", "D" to claim, in that order

    @ac-4
    Scenario: Neither Floor nor Run detail marks the item a data collection item depends on
      Given item "X" is Queued and has priority 1
      And item "H" is Queued, has priority 5, and carries the "data-collection" label
      And item "D" is Queued and has priority 5
      And item "H" depends on item "D" on the board
      When the poller reads the board
      And the operator opens Floor before the scheduler ticks
      Then Floor's "Production Line" lists "D", "X" to claim, in that order
      When the operator opens Floor
      Then Floor's "Production Line" lists item "H" with the data collection mark
      And Floor's "Production Line" lists item "D" without the data collection mark
      And Floor doesn't say item "D" comes right after the bugs
      When the operator opens item "D"'s Run detail
      Then Run detail doesn't mark item "D" as a data collection item
      And Run detail doesn't say item "D" comes right after the bugs

  Rule: Where Floor and Run detail mark a data collection item, they say that it comes right after the bugs

    @ac-1
    Scenario: Floor says a data collection item that can be claimed comes right after the bugs, and says so of no other item
      Given item "X" is Queued and has priority 1
      And item "D" is Queued, has priority 5, and carries the "data-collection" label
      And item "B" is Queued, has priority 5, and carries the "bug" label
      When the poller reads the board
      And the operator opens Floor
      Then Floor says item "D" comes right after the bugs
      And Floor's "Production Line" lists item "D" with the data collection mark
      And Floor doesn't mark item "D" as a bug item
      And Floor marks item "B" as coming first as a bug item
      And Floor doesn't say item "B" comes right after the bugs
      And Floor doesn't say item "X" comes right after the bugs

    @ac-1
    Scenario: Floor leaves the words off a data collection item that is already running, as it does for a bug item
      Given item "D" is Queued, has priority 5, and carries the "data-collection" label
      And item "A" is InProgress in Green, with no PR yet
      And someone adds the "data-collection" label to item "A" on the board
      When the poller reads the board
      And the operator opens Floor
      Then Floor says item "D" comes right after the bugs
      And Floor's "Production Line" lists item "A" with the data collection mark
      And Floor doesn't say item "A" comes right after the bugs

    @ac-1
    Scenario Outline: Run detail says a data collection item that is <stage> comes right after the bugs
      Given item "D" is <stage>
      And item "X" is Queued
      And someone adds the "data-collection" label to item "D" on the board
      When the poller reads the board
      And the operator opens item "D"'s Run detail
      Then Run detail says item "D" comes right after the bugs
      And Run detail doesn't mark item "D" as a bug item
      When the operator opens item "X"'s Run detail
      Then Run detail doesn't say item "X" comes right after the bugs

      Examples:
        | stage                               |
        | Queued                              |
        | InProgress in Green, with no PR yet |
        | InReview with an open PR            |

    @ac-3
    Scenario: Both pages give an item with both labels the bug item's words, not the data collection item's
      Given item "D" is Queued, has priority 5, and carries the "data-collection" label
      And item "C" is Queued, has priority 5, and carries the "bug" label
      And someone adds the "data-collection" label to item "C" on the board
      When the poller reads the board
      And the operator opens Floor
      Then Floor says item "D" comes right after the bugs
      And Floor's "Production Line" lists item "C" with the data collection mark
      And Floor marks item "C" as coming first as a bug item
      And Floor doesn't say item "C" comes right after the bugs
      When the operator opens item "C"'s Run detail
      Then Run detail marks item "C" as a data collection item
      And Run detail marks item "C" as a bug item
      And Run detail doesn't say item "C" comes right after the bugs
