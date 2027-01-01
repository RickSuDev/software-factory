@pbi-1642
Feature: A hold set on a Failed item while the scheduler's tick runs isn't lost
  An operator can put a Failed item on hold, so that the factory leaves it alone. Each scheduler tick first reads what
  operators have set, then applies it, and then ends whatever is still set on finished items, Failed ones included.
  Today that last step also ends a hold an operator set after the tick read. No tick ever applied that hold, so it is
  lost. With this item, a tick ends only what it has read, so the next tick applies the newer hold and then ends it.
  Every scenario needs Postgres, which each test starts for itself, so cells and CI both run them. The board, GitHub and
  the cells are fakes, and the factory has one free WIP slot. No scenario depends on timing: a tick that has read the
  holds and releases stops there until the scenario lets it go on.

  Background:
    Given the control plane is running with a fake board
    And an operator "octo" is signed in

  Rule: A hold set on a Failed item after the tick read what operators set is applied by the next tick

    @ac-1
    Scenario: A Failed item held while a tick runs is on hold after the next tick
      Given item "A" is Failed
      And a scheduler tick has read the holds and releases and not yet applied them
      When the operator presses "Hold" on item "A" with the reason "legal needs another look"
      And that scheduler tick runs to its end
      And the scheduler ticks once
      Then the factory has item "A" on hold
      And item "A" is "Failed"

    @ac-1
    Scenario: A hold the tick has read and one set after it, on two Failed items, both stand
      Given item "A" is Failed
      And item "B" is Failed
      And the operator pressed "Hold" on item "B" with the reason "waiting for the new contract"
      And a scheduler tick has read the holds and releases and not yet applied them
      When the operator presses "Hold" on item "A" with the reason "legal needs another look"
      And that scheduler tick runs to its end
      And the scheduler ticks once
      Then the factory has item "A" on hold
      And the factory has item "B" on hold

  Rule: A hold set on a Failed item before a tick is applied and ended by that tick

    @ac-2 @regression
    Scenario: A Failed item held before a tick is on hold after it, with nothing left active
      Given item "A" is Failed
      When the operator presses "Hold" on item "A" with the reason "legal needs another look"
      And the scheduler ticks once
      Then the factory has item "A" on hold
      And no override of item "A" is still active
      And item "A" is "Failed"

  Rule: A hold set while a tick runs doesn't stay active once later ticks have applied it

    @ac-3
    Scenario: Two ticks after the one it was set in, the hold is no longer active and the item is still on hold
      Given item "A" is Failed
      And a scheduler tick has read the holds and releases and not yet applied them
      When the operator presses "Hold" on item "A" with the reason "legal needs another look"
      And that scheduler tick runs to its end
      And the scheduler ticks once
      And the scheduler ticks once
      Then no override of item "A" is still active
      And the factory has item "A" on hold
      And item "A" is "Failed"
