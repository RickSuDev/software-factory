@pbi-755 @db
Feature: The item page has a priority picker that sets the board's Priority field, so the owner reprioritises without leaving the dashboard
  Every item has a priority from 1 to 5, where 1 is the highest, read from the board's Priority field on each poll.
  Today the owner changes it on the board, and the factory only learns of it at the next poll.
  With this item, the owner finds a priority picker on an item's page. It shows the item's own priority and lists the
  options the board's Priority field has. Picking one sets the field on the board, and the factory uses the new
  priority at once: Floor shows it, and the claim order follows it, before the next board poll. The item's activity
  records who changed the priority, from what and to what. When the board doesn't take the change, the page says the
  priority didn't change, and nothing else changes either. Only the owner gets the picker. An operator or a viewer
  sees the item's page without it.
  The claim order itself stays as it is: a bug item still comes before every item without the "bug" label, and items
  with the same priority go oldest issue first.
  The board, GitHub and the cells are fakes, and every scenario needs Postgres, which each test starts for itself, so
  cells and CI both run them. The board's Priority field has the options 1, 2, 3, 4 and 5, and items carry no "bug"
  label and have no dependencies and no open PR, unless a scenario says otherwise. Items' issues were created in the
  order the scenario names them, and the factory has one free WIP slot.

  Background:
    Given the control plane is running with a fake board
    And "olive", the owner, is signed in

  Rule: The owner's item page has a priority picker that shows the item's own priority and lists the board's Priority options

    @ac-1
    Scenario: The picker shows the item's priority and lists the board's options
      Given item "A" is Queued and has priority 3
      And the poller has read the board
      When "olive" opens item "A"'s page
      Then the page's priority picker shows 3
      And the priority picker lists the options 1, 2, 3, 4 and 5, in that order

    @ac-1
    Scenario: The picker lists only the options the board's Priority field has
      Given the board's Priority field has only the options 1, 2 and 3
      And item "A" is Queued and has priority 3
      And the poller has read the board
      When "olive" opens item "A"'s page
      Then the page's priority picker shows 3
      And the priority picker lists the options 1, 2 and 3, in that order

    @ac-1
    Scenario: The picker shows the item's own priority when it is claimed at a higher one from an item that depends on it
      Given item "A" is Queued and has priority 3
      And item "B" is Queued and has priority 1
      And item "B" depends on item "A" on the board
      And the poller has read the board
      When "olive" opens item "A"'s page
      Then the page shows priority 1, from item "B"
      And the page's priority picker shows 3

  Rule: Picking a priority sets the item's Priority field on the board and records the change in the item's activity

    @ac-2
    Scenario Outline: Picking <new> for a priority-3 item sets the board's field and records who changed it
      Given item "A" is Queued and has priority 3
      And the poller has read the board
      When "olive" picks <new> in the priority picker on item "A"'s page
      Then item "A"'s Priority field on the board reads <new>
      And the page's priority picker shows <new>
      And item "A"'s activity records one priority change, from 3 to <new> by "olive"

      Examples:
        | new |
        | 1   |
        | 5   |

    @ac-2
    Scenario: Only the picked item's Priority field changes on the board
      Given item "A" is Queued and has priority 3
      And item "B" is Queued and has priority 3
      And the poller has read the board
      When "olive" picks 1 in the priority picker on item "A"'s page
      Then item "A"'s Priority field on the board reads 1
      And item "B"'s Priority field on the board reads 3

    @ac-2
    Scenario: Each change is recorded with the priority it replaced
      Given item "A" is Queued and has priority 3
      And the poller has read the board
      When "olive" picks 1 in the priority picker on item "A"'s page
      And "olive" picks 2 in the priority picker on item "A"'s page
      Then item "A"'s Priority field on the board reads 2
      And item "A"'s activity records these priority changes, oldest first:
        | from | to | by    |
        | 3    | 1  | olive |
        | 1    | 2  | olive |

    @ac-2
    Scenario: The next board poll keeps the picked priority and records no second change
      Given item "A" is Queued and has priority 3
      And the poller has read the board
      When "olive" picks 1 in the priority picker on item "A"'s page
      And the poller reads the board
      And "olive" opens item "A"'s page
      Then the page's priority picker shows 1
      And item "A"'s activity records one priority change, from 3 to 1 by "olive"

  Rule: Floor and the claim order use the picked priority before the next board poll

    @ac-3
    Scenario: An item raised to priority 1 moves ahead of the items it now outranks
      Given item "X" is Queued and has priority 2
      And item "Y" is Queued and has priority 3
      And item "A" is Queued and has priority 3
      And the poller has read the board
      When "olive" picks 1 in the priority picker on item "A"'s page
      And "olive" opens Floor before the poller reads the board again
      Then Floor shows item "A"'s priority as 1
      And Floor's "Production Line" lists "A", "X", "Y" to claim, in that order

    @ac-3
    Scenario: An item raised to priority 1 goes behind bug items and behind an older priority-1 item
      Given item "Q" is Queued, has priority 5, and carries the "bug" label
      And item "O" is Queued and has priority 1
      And item "X" is Queued and has priority 2
      And item "A" is Queued and has priority 3
      And the poller has read the board
      When "olive" picks 1 in the priority picker on item "A"'s page
      And "olive" opens Floor before the poller reads the board again
      Then Floor shows item "A"'s priority as 1
      And Floor's "Production Line" lists "Q", "O", "A", "X" to claim, in that order

    @ac-3
    Scenario: An item lowered to priority 5 moves behind the items that now outrank it
      Given item "A" is Queued and has priority 3
      And item "X" is Queued and has priority 3
      And item "Y" is Queued and has priority 4
      And the poller has read the board
      When "olive" picks 5 in the priority picker on item "A"'s page
      And "olive" opens Floor before the poller reads the board again
      Then Floor shows item "A"'s priority as 5
      And Floor's "Production Line" lists "X", "Y", "A" to claim, in that order

    @ac-3
    Scenario: The next free slot claims the item raised to priority 1, with no board poll in between
      Given item "X" is Queued and has priority 2
      And item "A" is Queued and has priority 3
      And the poller has read the board
      When "olive" picks 1 in the priority picker on item "A"'s page
      And the scheduler ticks once
      Then item "A" is "InProgress"
      And item "X" is "Queued"

  Rule: When the board doesn't take the change, the page says so and the item keeps its old priority

    @ac-4
    Scenario Outline: The board <failure>, so the page says the priority didn't change
      Given item "X" is Queued and has priority 2
      And item "A" is Queued and has priority 3
      And the poller has read the board
      And the board <failure> when the factory sets a Priority field
      When "olive" picks 1 in the priority picker on item "A"'s page
      Then the page says the priority didn't change
      And the page's priority picker shows 3
      And item "A"'s Priority field on the board reads 3
      And item "A"'s activity records no priority change
      When "olive" opens Floor before the poller reads the board again
      Then Floor shows item "A"'s priority as 3
      And Floor's "Production Line" lists "X", "A" to claim, in that order

      Examples:
        | failure            |
        | refuses the change |
        | can't be reached   |

    @ac-4
    Scenario: After a failed change, the owner picks again and it goes through
      Given item "A" is Queued and has priority 3
      And the poller has read the board
      And the board refuses the change the first time the factory sets a Priority field, and takes it after that
      When "olive" picks 1 in the priority picker on item "A"'s page
      Then the page says the priority didn't change
      When "olive" picks 1 in the priority picker on item "A"'s page
      Then the page no longer says the priority didn't change
      And item "A"'s Priority field on the board reads 1
      And item "A"'s activity records one priority change, from 3 to 1 by "olive"

  Rule: Only the owner gets the priority picker

    @ac-5
    Scenario Outline: <person> opens an item's page and sees no priority picker, where the owner sees one
      Given item "A" is Queued and has priority 3
      And the poller has read the board
      And "pat", <person>, is signed in
      When "olive" opens item "A"'s page
      Then the page's priority picker shows 3
      When "pat" opens item "A"'s page
      Then the page shows item "A" with priority 3
      And the page has no priority picker

      Examples:
        | person      |
        | a viewer    |
        | an operator |

    @ac-5
    Scenario Outline: <person> who sends a priority change without the picker is refused, and nothing changes
      Given item "A" is Queued and has priority 3
      And the poller has read the board
      And "pat", <person>, is signed in
      When "pat" sends the dashboard a change of item "A"'s priority to 1
      Then the dashboard refuses the change, saying only the owner can change an item's priority
      And item "A"'s Priority field on the board reads 3
      And item "A"'s activity records no priority change

      Examples:
        | person      |
        | a viewer    |
        | an operator |
