@pbi-1548
Feature: The on-hold and start-now labels on GitHub show and set an item's hold and its Start now
  Today an operator holds an item, or marks it Start now, only in the web app, and the item's issue on GitHub shows
  neither. With this item, the issue carries the label "on-hold" while the item is on hold and "start-now" while it
  has Start now. It works both ways:
  - An operator or an owner who adds or removes a label on GitHub sets or ends the control at the next board poll.
  - A control that changes in the factory changes the label, by the end of the scheduler's next tick.
  A label changed by anyone else changes nothing, and the factory puts it back as it was.
  Every scenario needs Postgres, which each test starts for itself, so cells and CI both run them. The board, GitHub
  and the cells are fakes. The fake GitHub records who changed each label, and counts the factory's requests. The
  factory has one free WIP slot unless a scenario says otherwise. No issue carries either label unless a scenario says
  so. "octo" is an operator, "olga" an owner and "vera" a viewer, and "sam" isn't on the factory's user list.

  Background:
    Given the control plane is running with a fake board
    And an operator "octo" is signed in

  Rule: An operator holds an item by adding the on-hold label to its issue, and releases it by removing the label

    @ac-1
    Scenario: An item given the on-hold label is on hold after the next poll, and the scheduler passes it over
      Given items "A" and "B" are Queued, in that board order
      When "octo" adds the "on-hold" label to item "A"'s issue on GitHub
      And the board is polled
      Then the factory has item "A" on hold
      And the factory doesn't have item "B" on hold
      When the scheduler ticks once
      Then item "A" is "Queued"
      And item "B" is "InProgress"

    @ac-1
    Scenario: Removing the on-hold label releases the hold, and the item can be claimed again
      Given item "A" is Queued
      When "octo" adds the "on-hold" label to item "A"'s issue on GitHub
      And the board is polled
      Then the factory has item "A" on hold
      When "octo" removes the "on-hold" label from item "A"'s issue on GitHub
      And the board is polled
      Then the factory doesn't have item "A" on hold
      When the scheduler ticks once
      Then item "A" is "InProgress"

    @ac-1
    Scenario: A hold set in the web app is released by removing its label on GitHub
      Given item "A" is Queued
      When the operator presses "Hold" on item "A" with the reason "waiting on a design review"
      And the scheduler ticks once with no free WIP slot
      Then item "A"'s issue carries the "on-hold" label
      When "octo" removes the "on-hold" label from item "A"'s issue on GitHub
      And the board is polled
      Then the factory doesn't have item "A" on hold

    @ac-1
    Scenario: An owner can hold an item by its label too
      Given item "A" is Queued
      When "olga" adds the "on-hold" label to item "A"'s issue on GitHub
      And the board is polled
      Then the factory has item "A" on hold

    @ac-1
    Scenario: An item given both labels is on hold, so its Start now doesn't get it claimed
      Given items "A" and "B" are Queued, in that board order
      When "octo" adds the "start-now" label to item "A"'s issue on GitHub
      And "octo" adds the "on-hold" label to item "A"'s issue on GitHub
      And the board is polled
      Then the factory has item "A" on hold
      And item "A" has an active "Start now" override
      When the scheduler ticks once
      Then item "A" is "Queued"
      And item "B" is "InProgress"

  Rule: An operator gives an item Start now by adding the start-now label to its issue, and clears it by removing the label

    @ac-2
    Scenario: An item given the start-now label has Start now after the next poll, and is claimed first
      Given items "B" and "A" are Queued, in that board order
      When "octo" adds the "start-now" label to item "A"'s issue on GitHub
      And the board is polled
      Then item "A" has an active "Start now" override
      When the scheduler ticks once
      Then item "A" is "InProgress"
      And item "B" is "Queued"

    @ac-2
    Scenario: Removing the start-now label clears Start now, and the item goes back to its place
      Given items "B" and "A" are Queued, in that board order
      When "octo" adds the "start-now" label to item "A"'s issue on GitHub
      And the board is polled
      Then item "A" has an active "Start now" override
      When "octo" removes the "start-now" label from item "A"'s issue on GitHub
      And the board is polled
      Then item "A" has no active "Start now" override
      When the scheduler ticks once
      Then item "B" is "InProgress"
      And item "A" is "Queued"

    @ac-2
    Scenario: Start now set in the web app is cleared by removing its label on GitHub
      Given item "A" is Queued
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the scheduler ticks once with no free WIP slot
      Then item "A"'s issue carries the "start-now" label
      When "octo" removes the "start-now" label from item "A"'s issue on GitHub
      And the board is polled
      Then item "A" has no active "Start now" override

  Rule: Hold and Start now used in the web app put their labels on the issue

    @ac-3
    Scenario Outline: <control> in the web app puts the "<label>" label on the item's issue, and only there
      Given items "A" and "B" are Queued, in that board order
      When the operator presses "<control>" on item "A" with the reason "customer demo on Friday"
      And the scheduler ticks once with no free WIP slot
      Then item "A"'s issue carries the "<label>" label
      And item "A"'s issue doesn't carry the "<other>" label
      And item "B"'s issue doesn't carry the "<label>" label

      Examples:
        | control   | label     | other     |
        | Hold      | on-hold   | start-now |
        | Start now | start-now | on-hold   |

  Rule: When a hold ends in the factory, the factory takes the on-hold label off

    @ac-4
    Scenario: Release the hold takes the label off, and the next poll doesn't hold the item again
      Given item "A" is Queued
      And item "A" is on hold with the "on-hold" label on its issue
      When the operator releases the hold on item "A"
      And the scheduler ticks once with no free WIP slot
      Then item "A"'s issue doesn't carry the "on-hold" label
      When the board is polled
      Then the factory doesn't have item "A" on hold

    @ac-4
    Scenario: Re-queue takes the label off a Failed item that was on hold
      Given item "A" is Failed
      And item "A" is on hold with the "on-hold" label on its issue
      When the operator re-queues item "A" with the reason "try again"
      And the scheduler ticks once with no free WIP slot
      Then item "A"'s issue doesn't carry the "on-hold" label
      And item "A" is "Queued"
      When the board is polled
      Then the factory doesn't have item "A" on hold

  Rule: When Start now ends because the item is finished or Failed, the factory takes the start-now label off

    @ac-5
    Scenario Outline: An item that reaches <state> loses its start-now label
      Given item "A" is Queued
      And item "A" has Start now with the "start-now" label on its issue
      When item "A" reaches <state>
      And the scheduler ticks once
      Then item "A" has no active "Start now" override
      And item "A"'s issue doesn't carry the "start-now" label

      Examples:
        | state     |
        | Done      |
        | Abandoned |
        | Split     |
        | Failed    |

  Rule: An item already on hold before the labels existed gets the on-hold label, unless it's finished

    @ac-6
    Scenario Outline: A <state> item held before the labels existed gets the label on the next tick
      Given item "A" is <state>
      And item "A" was put on hold before the labels existed
      When the scheduler ticks once
      Then item "A"'s issue carries the "on-hold" label
      And the factory has item "A" on hold

      Examples:
        | state    |
        | Queued   |
        | NotReady |
        | Failed   |

    @ac-6
    Scenario Outline: A held item that is <state> gets no label
      Given items "A" and "B" are Queued, in that board order
      And item "A" was put on hold before the labels existed
      And item "B" was put on hold before the labels existed
      When item "A" reaches <state>
      And the scheduler ticks once
      Then item "B"'s issue carries the "on-hold" label
      And item "A"'s issue doesn't carry the "on-hold" label

      Examples:
        | state     |
        | Done      |
        | Abandoned |
        | Split     |

    @ac-6
    Scenario: A poll that comes before that tick doesn't take the missing label for a release
      Given item "A" is Queued
      And item "A" was put on hold before the labels existed
      When the board is polled
      Then the factory has item "A" on hold
      When the scheduler ticks once
      Then item "A"'s issue carries the "on-hold" label
      And the factory has item "A" on hold

  Rule: A label changed by a person who is neither an operator nor an owner changes nothing, and the factory puts it back

    @ac-7
    Scenario Outline: The on-hold label "<login>" adds is taken off, and the item isn't on hold
      Given item "A" is Queued
      When "<login>" adds the "on-hold" label to item "A"'s issue on GitHub
      And the board is polled
      Then the factory doesn't have item "A" on hold
      When the scheduler ticks once with no free WIP slot
      Then item "A"'s issue doesn't carry the "on-hold" label
      And the factory doesn't have item "A" on hold

      Examples:
        | login |
        | vera  |
        | sam   |

    @ac-7
    Scenario Outline: The on-hold label "<login>" removes is put back, and the item stays on hold
      Given item "A" is Queued
      And item "A" is on hold with the "on-hold" label on its issue
      When "<login>" removes the "on-hold" label from item "A"'s issue on GitHub
      And the board is polled
      Then the factory has item "A" on hold
      When the scheduler ticks once with no free WIP slot
      Then item "A"'s issue carries the "on-hold" label
      And the factory has item "A" on hold

      Examples:
        | login |
        | vera  |
        | sam   |

    @ac-7
    Scenario Outline: The start-now label "<login>" adds is taken off, and the item gets no Start now
      Given item "A" is Queued
      When "<login>" adds the "start-now" label to item "A"'s issue on GitHub
      And the board is polled
      Then item "A" has no active "Start now" override
      When the scheduler ticks once with no free WIP slot
      Then item "A"'s issue doesn't carry the "start-now" label
      And item "A" has no active "Start now" override

      Examples:
        | login |
        | vera  |
        | sam   |

    @ac-7
    Scenario Outline: The start-now label "<login>" removes is put back, and the item keeps its Start now
      Given item "A" is Queued
      And item "A" has Start now with the "start-now" label on its issue
      When "<login>" removes the "start-now" label from item "A"'s issue on GitHub
      And the board is polled
      Then item "A" has an active "Start now" override
      When the scheduler ticks once with no free WIP slot
      Then item "A"'s issue carries the "start-now" label
      And item "A" has an active "Start now" override

      Examples:
        | login |
        | vera  |
        | sam   |

  Rule: The start-now label comes off an item that Start now doesn't fit

    @ac-8
    Scenario Outline: The start-now label an operator adds to a <state> item is taken off, and the item gets no Start now
      Given item "A" is <state>
      When "octo" adds the "start-now" label to item "A"'s issue on GitHub
      And the board is polled
      Then item "A" has no active "Start now" override
      When the scheduler ticks once with no free WIP slot
      Then item "A"'s issue doesn't carry the "start-now" label
      And item "A" has no active "Start now" override

      Examples:
        | state                                      |
        | InProgress                                 |
        | InReview                                   |
        | in NeedsInput with its question unanswered |
        | Failed                                     |

    @ac-8
    Scenario: An item that had Start now when it was claimed keeps it and its label while it's InProgress
      Given item "A" is Queued
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the scheduler ticks once
      And the board is polled
      And the scheduler ticks once
      Then item "A" is "InProgress"
      And item "A" has an active "Start now" override
      And item "A"'s issue carries the "start-now" label

  Rule: A poll that read the labels before the factory changed them doesn't undo the change

    @ac-9
    Scenario: A poll that read the issue before the on-hold label went on doesn't release the hold
      Given item "A" is Queued
      And a board poll has read the labels and not yet acted on them
      When the operator presses "Hold" on item "A" with the reason "waiting on a design review"
      And the scheduler ticks once with no free WIP slot
      And that board poll runs to its end
      Then the factory has item "A" on hold
      When the scheduler ticks once with no free WIP slot
      Then item "A"'s issue carries the "on-hold" label
      And the factory has item "A" on hold

    @ac-9
    Scenario: A poll that read the issue before the on-hold label came off doesn't hold the item again
      Given item "A" is Queued
      And item "A" is on hold with the "on-hold" label on its issue
      And a board poll has read the labels and not yet acted on them
      When the operator releases the hold on item "A"
      And the scheduler ticks once with no free WIP slot
      And that board poll runs to its end
      Then the factory doesn't have item "A" on hold
      When the scheduler ticks once with no free WIP slot
      Then item "A"'s issue doesn't carry the "on-hold" label
      And the factory doesn't have item "A" on hold

    @ac-9
    Scenario: A poll that read the issue before the start-now label went on doesn't clear Start now
      Given item "A" is Queued
      And a board poll has read the labels and not yet acted on them
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the scheduler ticks once with no free WIP slot
      And that board poll runs to its end
      Then item "A" has an active "Start now" override
      When the scheduler ticks once with no free WIP slot
      Then item "A"'s issue carries the "start-now" label
      And item "A" has an active "Start now" override

    @ac-9
    Scenario: A poll that read the issue before the start-now label came off doesn't give Start now back
      Given item "A" is Queued
      And item "A" has Start now with the "start-now" label on its issue
      And a board poll has read the labels and not yet acted on them
      When item "A" reaches Failed
      And the scheduler ticks once with no free WIP slot
      And that board poll runs to its end
      Then item "A" has no active "Start now" override
      When the scheduler ticks once with no free WIP slot
      Then item "A"'s issue doesn't carry the "start-now" label
      And item "A" has no active "Start now" override

  Rule: A poll that leaves an item out changes neither its hold nor its Start now

    Background:
      Given items "A" and "B" are Queued, in that board order
      And the board holds 28 more items, so a read that leaves out one item isn't refused as short

    @ac-10
    Scenario: Labels added to an item the poll leaves out set nothing, while another item's do
      When "octo" adds the "on-hold" label to item "A"'s issue on GitHub
      And "octo" adds the "start-now" label to item "A"'s issue on GitHub
      And "octo" adds the "on-hold" label to item "B"'s issue on GitHub
      And "octo" adds the "start-now" label to item "B"'s issue on GitHub
      And the board is polled with item "A" left out of the read
      Then the factory has item "B" on hold
      And item "B" has an active "Start now" override
      And the factory doesn't have item "A" on hold
      And item "A" has no active "Start now" override

    @ac-10
    Scenario: An item the poll leaves out keeps its hold and its Start now, while another item's end with their labels
      Given item "A" is on hold with the "on-hold" label on its issue
      And item "A" has Start now with the "start-now" label on its issue
      And item "B" is on hold with the "on-hold" label on its issue
      And item "B" has Start now with the "start-now" label on its issue
      When "octo" removes the "on-hold" label from item "B"'s issue on GitHub
      And "octo" removes the "start-now" label from item "B"'s issue on GitHub
      And the board is polled with item "A" left out of the read
      Then the factory doesn't have item "B" on hold
      And item "B" has no active "Start now" override
      And the factory has item "A" on hold
      And item "A" has an active "Start now" override

  Rule: A label write GitHub refuses holds nothing else up, and the next tick tries it again

    @ac-11
    Scenario: A hold applies though GitHub refuses its label, and the next tick puts the label on
      Given items "A" and "B" are Queued, in that board order
      And GitHub refuses every label write
      When the operator presses "Hold" on item "A" with the reason "waiting on a design review"
      And the scheduler ticks once
      Then the factory has item "A" on hold
      And item "A" is "Queued"
      And item "B" is "InProgress"
      And item "A"'s issue doesn't carry the "on-hold" label
      When the board is polled
      Then the factory has item "A" on hold
      When GitHub accepts label writes again
      And the scheduler ticks once
      Then item "A"'s issue carries the "on-hold" label

    @ac-11
    Scenario: Start now applies though GitHub refuses its label, and the next tick puts the label on
      Given items "B" and "A" are Queued, in that board order
      And GitHub refuses every label write
      When the operator presses "Start now" on item "A" with the reason "customer demo on Friday"
      And the scheduler ticks once
      Then item "A" is "InProgress"
      And item "B" is "Queued"
      And item "A"'s issue doesn't carry the "start-now" label
      When GitHub accepts label writes again
      And the scheduler ticks once
      Then item "A"'s issue carries the "start-now" label
      And item "A" has an active "Start now" override

    @ac-11
    Scenario: A released hold stays released though GitHub refuses to take its label off, and the next tick takes it off
      Given item "A" is Queued
      And item "A" is on hold with the "on-hold" label on its issue
      And GitHub refuses every label write
      When the operator releases the hold on item "A"
      And the scheduler ticks once with no free WIP slot
      And the board is polled
      Then the factory doesn't have item "A" on hold
      And item "A"'s issue carries the "on-hold" label
      When GitHub accepts label writes again
      And the scheduler ticks once with no free WIP slot
      Then item "A"'s issue doesn't carry the "on-hold" label
      And the factory doesn't have item "A" on hold

    @ac-11
    Scenario: A refused write on one item's issue doesn't keep another item's label from going on
      Given items "A" and "B" are Queued, in that board order
      And GitHub refuses every label write on item "A"'s issue
      When the operator presses "Hold" on item "A" with the reason "waiting on a design review"
      And the operator presses "Hold" on item "B" with the reason "waiting on a design review"
      And the scheduler ticks once
      Then item "B"'s issue carries the "on-hold" label
      And item "A"'s issue doesn't carry the "on-hold" label
      And the factory has item "A" on hold

  Rule: An item whose labels already match costs no label or event request

    @ac-12
    Scenario: Once an operator's labels have been taken in, later polls and ticks send nothing for the item
      Given item "A" is Queued
      When "octo" adds the "on-hold" label to item "A"'s issue on GitHub
      And "octo" adds the "start-now" label to item "A"'s issue on GitHub
      And the board is polled
      And the scheduler ticks once
      Then the factory has item "A" on hold
      And item "A" has an active "Start now" override
      When the factory's GitHub requests are counted from here
      And the board is polled
      And the scheduler ticks once
      Then the factory sent GitHub no label or event request for item "A"

    @ac-12
    Scenario: Once the factory has put a label on, later polls and ticks send nothing for the item
      Given item "A" is Queued
      When the operator presses "Hold" on item "A" with the reason "waiting on a design review"
      And the scheduler ticks once
      Then item "A"'s issue carries the "on-hold" label
      When the factory's GitHub requests are counted from here
      And the board is polled
      And the scheduler ticks once
      Then the factory sent GitHub no label or event request for item "A"

    @ac-12
    Scenario: An item with neither label, no hold and no Start now costs nothing while another item's label goes on
      Given items "A" and "B" are Queued, in that board order
      When the factory's GitHub requests are counted from here
      And the operator presses "Hold" on item "A" with the reason "waiting on a design review"
      And the board is polled
      And the scheduler ticks once with no free WIP slot
      Then item "A"'s issue carries the "on-hold" label
      And the factory sent GitHub no label or event request for item "B"

  Rule: The spec's §8 names the two labels and says an operator can set each control by its label

    @ac-13
    Scenario Outline: The spec's §8 entry for <control> names its label
      When a person reads the entry for "<control>" in the spec's §8
      Then that entry names the "<label>" label
      And that entry says an operator can set "<control>" by its label on GitHub

      Examples:
        | control   | label     |
        | Hold      | on-hold   |
        | Start now | start-now |
