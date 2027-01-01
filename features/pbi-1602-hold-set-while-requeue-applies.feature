@pbi-1602
Feature: A hold set while the scheduler applies a re-queue isn't lost
  An operator re-queues a Failed item to have the factory carry on with it. Each scheduler tick first reads what
  operators have set, and then applies it. Today, when a tick applies a re-queue, it ends every hold on the item, even
  one an operator set after the tick read the re-queue. That newer hold is lost, and the scheduler claims an item the
  operator asked it to leave alone. An item with an open PR is more exposed, since its re-queue first waits on GitHub's
  answer about that PR. With this item, a re-queue ends only what was set before it, so the operator's latest word stands.
  Every scenario needs Postgres, which each test starts for itself, so cells and CI both run them. The board, GitHub and
  the cells are fakes, and the factory has one free WIP slot unless a scenario says otherwise. No scenario depends on
  timing: a tick that has read what operators set, or that waits on GitHub, stops there until the scenario lets it go on.

  Background:
    Given the control plane is running with a fake board
    And an operator "octo" is signed in

  Rule: A hold set after the tick read a re-queue outlasts that re-queue

    @ac-1
    Scenario: A Failed item held again while the tick applies its re-queue is Queued and on hold, and isn't claimed
      Given item "A" is Failed
      And item "A" is on Hold
      And the operator re-queues item "A" with the reason "the flaky test is mended"
      And a scheduler tick has read the re-queues and not yet applied them
      When the operator presses "Hold" on item "A" with the reason "legal needs another look"
      And that scheduler tick runs to its end
      Then the factory has item "A" on hold
      And item "A" is "Queued"
      When the scheduler ticks once
      Then the factory has item "A" on hold
      And item "A" is "Queued"

    @ac-1
    Scenario: Holding one item again doesn't keep another item's re-queue from ending its hold
      Given item "A" is Failed
      And item "B" is Failed
      And item "A" is on Hold
      And item "B" is on Hold
      And the operator re-queues item "A" with the reason "the flaky test is mended"
      And the operator re-queues item "B" with the reason "the flaky test is mended"
      And a scheduler tick has read the re-queues and not yet applied them
      When the operator presses "Hold" on item "A" with the reason "legal needs another look"
      And that scheduler tick runs to its end
      And the scheduler ticks once
      Then the factory has item "A" on hold
      And item "A" is "Queued"
      And the factory doesn't have item "B" on hold
      And item "B" is "InProgress"

  Rule: A re-queue with no hold after it ends every earlier override of the item

    @ac-2 @regression
    Scenario: A re-queued item with no new hold is Queued and not on hold after the next tick
      Given item "A" is Failed
      And item "A" is on Hold
      When the operator re-queues item "A" with the reason "the flaky test is mended"
      And the scheduler ticks once with no free WIP slot
      Then item "A" is "Queued"
      And the factory doesn't have item "A" on hold
      And no override of item "A" set before that tick is still active

    @ac-2 @regression
    Scenario: A re-queue also ends a hold and a release that no tick had applied yet
      Given item "A" is Failed
      And item "A" is on Hold
      And the operator releases the hold on item "A"
      And the operator pressed "Hold" on item "A" with the reason "legal needs another look"
      When the operator re-queues item "A" with the reason "legal is happy"
      And the scheduler ticks once with no free WIP slot
      Then item "A" is "Queued"
      And the factory doesn't have item "A" on hold
      And no override of item "A" set before that tick is still active

  Rule: A hold set while a re-queue waits on GitHub's answer about the item's open PR stands

    @ac-3
    Scenario: An item held while its re-queue waits on GitHub is on hold, and isn't claimed
      Given item "A" is Failed with an open PR
      And the operator re-queues item "A" with the reason "the flaky test is mended"
      And a scheduler tick is applying the re-queue and waits on GitHub's answer about item "A"'s PR
      When the operator presses "Hold" on item "A" with the reason "legal needs another look"
      And GitHub answers that item "A"'s PR is still open
      And that scheduler tick runs to its end
      And the scheduler ticks once
      Then the factory has item "A" on hold
      And item "A" is "Queued"

    @ac-3
    Scenario: The hold stands when GitHub's answer is an error and the next tick applies the re-queue
      Given item "A" is Failed with an open PR
      And the operator re-queues item "A" with the reason "the flaky test is mended"
      And a scheduler tick is applying the re-queue and waits on GitHub's answer about item "A"'s PR
      When the operator presses "Hold" on item "A" with the reason "legal needs another look"
      And GitHub answers the question about item "A"'s PR with an error
      And that scheduler tick runs to its end
      And the scheduler ticks once
      Then the factory has item "A" on hold
      And item "A" is "Queued"
