@pbi-1562
Feature: A hold set while the scheduler applies a release isn't lost
  Each scheduler tick first reads the holds and releases operators have set, and then applies them. Today, when a tick
  applies a release, it ends every hold on the item, even one an operator set after the tick read the release. That
  newer hold is lost, and the scheduler claims an item the operator asked it to leave alone. With this item, a release
  ends only the holds set before it, so the operator's latest word stands.
  Every scenario needs Postgres, which each test starts for itself, so cells and CI both run them. The board, GitHub and
  the cells are fakes, and the factory has one free WIP slot. No scenario depends on timing: a tick that has read the
  holds and releases stops there until the scenario lets it go on.

  Background:
    Given the control plane is running with a fake board
    And an operator "octo" is signed in

  Rule: A hold set after the tick read a release outlasts that release

    @ac-1
    Scenario: An item held again while the tick applies its release stays on hold and isn't claimed
      Given item "A" is Queued
      And item "A" is on Hold
      And the operator releases the hold on item "A"
      And a scheduler tick has read the holds and releases and not yet applied them
      When the operator presses "Hold" on item "A" with the reason "legal needs another look"
      And that scheduler tick runs to its end
      Then the factory has item "A" on hold
      And item "A" is "Queued"
      When the scheduler ticks once
      Then the factory has item "A" on hold
      And item "A" is "Queued"

    @ac-1
    Scenario: An item held again with the on-hold label while the tick applies its release stays on hold and isn't claimed
      Given item "A" is Queued
      And item "A" is on hold with the "on-hold" label on its issue
      And "octo" removes the "on-hold" label from item "A"'s issue on GitHub
      And the board is polled
      And a scheduler tick has read the holds and releases and not yet applied them
      When "octo" adds the "on-hold" label to item "A"'s issue on GitHub
      And the board is polled
      And that scheduler tick runs to its end
      Then the factory has item "A" on hold
      And item "A" is "Queued"
      When the scheduler ticks once
      Then the factory has item "A" on hold
      And item "A" is "Queued"
      And item "A"'s issue carries the "on-hold" label

    @ac-1
    Scenario: Holding one item again doesn't keep another item's release from applying
      Given items "A" and "B" are Queued, in that board order
      And item "A" is on Hold
      And item "B" is on Hold
      And the operator releases the hold on item "A"
      And the operator releases the hold on item "B"
      And a scheduler tick has read the holds and releases and not yet applied them
      When the operator presses "Hold" on item "A" with the reason "legal needs another look"
      And that scheduler tick runs to its end
      And the scheduler ticks once
      Then the factory has item "A" on hold
      And item "A" is "Queued"
      And the factory doesn't have item "B" on hold
      And item "B" is "InProgress"

  Rule: A release with no hold after it ends every earlier hold on the item

    @ac-2 @regression
    Scenario: A released item isn't on hold after the next tick, and is claimed
      Given item "A" is Queued
      And item "A" is on Hold
      When the operator releases the hold on item "A"
      And the scheduler ticks once
      Then the factory doesn't have item "A" on hold
      And item "A" has no active "Hold" override
      And item "A" is "InProgress"

    @ac-2 @regression
    Scenario: One release ends every hold set before it
      Given item "A" is Queued
      And item "A" is on Hold
      And the operator pressed "Hold" on item "A" with the reason "legal needs another look"
      When the operator releases the hold on item "A"
      And the scheduler ticks once
      Then the factory doesn't have item "A" on hold
      And item "A" has no active "Hold" override
      And item "A" is "InProgress"

  Rule: The last of several holds and releases set between two ticks stands

    @ac-3 @regression
    Scenario: An item held, released and held again before the next tick is on hold after two ticks
      Given item "A" is Queued
      When the operator presses "Hold" on item "A" with the reason "legal said wait"
      And the operator releases the hold on item "A"
      And the operator presses "Hold" on item "A" with the reason "legal needs another look"
      And the scheduler ticks once
      And the scheduler ticks once
      Then the factory has item "A" on hold
      And item "A" is "Queued"
