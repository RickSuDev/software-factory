@pbi-1733
Feature: The factory reads the data-collection label on every poll, and Floor and Run detail mark the items that carry it
  Before this item, an item that collects data looks like any other item in the factory, though its GitHub issue
  carries the "data-collection" label. With this item, every poll reads whether each item's issue carries that label,
  in any letter case, as it reads the "bug" label, and keeps the answer with the item. Floor's "Production Line" and
  Run detail mark an item that carries the label. Only the item's own label counts: an item that a data collection
  item depends on, or that depends on one, isn't marked.
  Where the label puts an item in the claim order is left to #1734, so no scenario here says anything about the order.

  Every scenario needs Postgres, which each test starts for itself, so cells and CI both run them. The board, GitHub
  and the cells are fakes. An item has no dependencies and no labels other than the factory's own unless a scenario
  gives it some.

  Background:
    Given the control plane is running with a fake board
    And an operator "octo" is signed in

  Rule: A poll that finds the data-collection label on an issue, in any letter case, makes its item a data collection item

    @ac-1
    Scenario Outline: An item whose issue carries the label as <label> is held as a data collection item
      Given item "A" is Queued and carries the "<label>" label on the board
      When the poller reads the board
      Then the factory holds item "A" as a data collection item

      Examples:
        | label           |
        | data-collection |
        | Data-Collection |
        | DATA-COLLECTION |

    @ac-1
    Scenario Outline: An item whose issue carries only the <other> label isn't held as a data collection item
      Given item "A" is Queued and carries the "data-collection" label on the board
      And item "B" is Queued and carries the "<other>" label on the board
      When the poller reads the board
      Then the factory holds item "A" as a data collection item
      And the factory doesn't hold item "B" as a data collection item

      Examples:
        | other                |
        | bug                  |
        | enhancement          |
        | data                 |
        | data-collection-done |

    @ac-1
    Scenario: An issue that already carries the label when the factory first sees it comes in as a data collection item
      Given the board holds an issue "A" that the factory has never seen, carrying the "data-collection" label
      When the poller reads the board
      Then the factory holds item "A" as a data collection item

    @ac-1
    Scenario Outline: The label added to an item that is <stage> is picked up on the next poll
      Given item "A" is <stage>
      And the poller has read the board
      When someone adds the "data-collection" label to item "A" on the board
      And the poller reads the board
      Then the factory holds item "A" as a data collection item

      Examples:
        | stage                                    |
        | Queued                                   |
        | InProgress in Green, with no PR yet      |
        | in NeedsInput with its question answered |
        | InReview with an open PR                 |

    @ac-1
    Scenario: An item whose issue carries both labels is held as a data collection item and as a bug item
      Given item "A" is Queued and carries the "data-collection" label on the board
      And someone adds the "bug" label to item "A" on the board
      When the poller reads the board
      Then the factory holds item "A" as a data collection item
      And the factory holds item "A" as a bug item

  Rule: A poll that finds the data-collection label gone makes the item an ordinary item again

    @ac-1
    Scenario Outline: The label <label> removed from one item is dropped on the next poll, and another item keeps its own
      Given item "A" is Queued and carries the "<label>" label on the board
      And item "B" is Queued and carries the "data-collection" label on the board
      When the poller reads the board
      Then the factory holds item "A" as a data collection item
      When someone removes the "<label>" label from item "A" on the board
      And the poller reads the board
      Then the factory doesn't hold item "A" as a data collection item
      And the factory holds item "B" as a data collection item

      Examples:
        | label           |
        | data-collection |
        | Data-Collection |

    @ac-1
    Scenario: An item that loses the data-collection label but keeps the bug label is still a bug item
      Given item "A" is Queued and carries the "data-collection" label on the board
      And someone adds the "bug" label to item "A" on the board
      When the poller reads the board
      Then the factory holds item "A" as a data collection item
      When someone removes the "data-collection" label from item "A" on the board
      And the poller reads the board
      Then the factory doesn't hold item "A" as a data collection item
      And the factory holds item "A" as a bug item

    @ac-1
    Scenario: A label that is removed and later put back makes the item a data collection item again
      Given item "A" is Queued and carries the "data-collection" label on the board
      When the poller reads the board
      Then the factory holds item "A" as a data collection item
      When someone removes the "data-collection" label from item "A" on the board
      And the poller reads the board
      Then the factory doesn't hold item "A" as a data collection item
      When someone adds the "data-collection" label to item "A" on the board
      And the poller reads the board
      Then the factory holds item "A" as a data collection item

  Rule: Floor's "Production Line" marks an item that carries the label, and no other item

    @ac-2
    Scenario Outline: Production Line marks a data collection item that is <stage>, and not an item without the label
      Given item "A" is <stage>
      And item "B" is Queued
      And someone adds the "data-collection" label to item "A" on the board
      When the poller reads the board
      And the operator opens Floor
      Then Floor's "Production Line" lists item "A" with the data collection mark
      And Floor's "Production Line" lists item "B" without the data collection mark

      Examples:
        | stage                                    |
        | Queued                                   |
        | InProgress in Green, with no PR yet      |
        | in NeedsInput with its question answered |

    @ac-2
    Scenario: Production Line tells a data collection item, a bug item and an item with both labels apart
      Given item "A" is Queued and carries the "data-collection" label on the board
      And item "B" is Queued and carries the "bug" label on the board
      And item "C" is Queued and carries the "data-collection" label on the board
      And someone adds the "bug" label to item "C" on the board
      When the poller reads the board
      And the operator opens Floor
      Then Floor's "Production Line" lists item "A" with the data collection mark
      And Floor doesn't mark item "A" as a bug item
      And Floor's "Production Line" lists item "B" without the data collection mark
      And Floor marks item "B" as a bug item
      And Floor's "Production Line" lists item "C" with the data collection mark
      And Floor marks item "C" as a bug item

  Rule: Run detail marks an item that carries the label, and no other item

    @ac-2
    Scenario Outline: Run detail marks a data collection item that is <stage>, and not an item without the label
      Given item "A" is <stage>
      And item "B" is Queued
      And someone adds the "data-collection" label to item "A" on the board
      When the poller reads the board
      And the operator opens item "A"'s Run detail
      Then Run detail marks item "A" as a data collection item
      When the operator opens item "B"'s Run detail
      Then Run detail doesn't mark item "B" as a data collection item

      Examples:
        | stage                                    |
        | Queued                                   |
        | InProgress in Green, with no PR yet      |
        | in NeedsInput with its question answered |
        | InReview with an open PR                 |

    @ac-2
    Scenario: Run detail marks an item with both labels as a data collection item and as a bug item
      Given item "A" is Queued and carries the "data-collection" label on the board
      And someone adds the "bug" label to item "A" on the board
      When the poller reads the board
      And the operator opens item "A"'s Run detail
      Then Run detail marks item "A" as a data collection item
      And Run detail marks item "A" as a bug item

  Rule: The mark follows the item's own label and nothing else

    @ac-2
    Scenario: Neither page marks the items on either side of a data collection item's dependencies
      Given item "A" is Queued and carries the "data-collection" label on the board
      And item "D" is Queued
      And item "E" is Queued
      And item "A" depends on item "D" on the board
      And item "E" depends on item "A" on the board
      When the poller reads the board
      And the operator opens Floor
      Then Floor's "Production Line" lists item "A" with the data collection mark
      And Floor's "Production Line" lists item "D" without the data collection mark
      And Floor's "Production Line" lists item "E" without the data collection mark
      When the operator opens item "D"'s Run detail
      Then Run detail doesn't mark item "D" as a data collection item
      When the operator opens item "E"'s Run detail
      Then Run detail doesn't mark item "E" as a data collection item

    @ac-2
    Scenario: Once the label is removed, both pages stop marking the item
      Given item "A" is Queued and carries the "data-collection" label on the board
      And item "B" is Queued and carries the "data-collection" label on the board
      When the poller reads the board
      And the operator opens Floor
      Then Floor's "Production Line" lists item "A" with the data collection mark
      When someone removes the "data-collection" label from item "A" on the board
      And the poller reads the board
      And the operator opens Floor
      Then Floor's "Production Line" lists item "A" without the data collection mark
      And Floor's "Production Line" lists item "B" with the data collection mark
      When the operator opens item "A"'s Run detail
      Then Run detail doesn't mark item "A" as a data collection item
