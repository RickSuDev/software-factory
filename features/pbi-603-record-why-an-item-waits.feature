@pbi-603
Feature: The factory records why an item waits for its next stage, and Run detail shows each wait
  Before this item, an item can sit for hours between two stages and nothing on record says why. With this item, when
  an item is ready for its next stage and the scheduler ticks without claiming it, the item's record keeps the reason:
  the WIP limit, a usage pause, a drain, a restart, a hold, a blocker, or other items that come first in the claim
  order. A reason is recorded when it starts and when it changes, not on every tick. Run detail shows how long the item
  waited before each stage, and each reason that held it with its time.
  When the scheduler claims an item, and in what order, stay as they are.

  A wait starts at the first tick that leaves the ready item unclaimed. A reason lasts until the tick that finds another
  one, or until the item is claimed or stops being ready. An item is ready for its next stage when it's Queued, or when
  a person has approved its scenarios or answered its question. One still waiting on a person isn't.

  Every scenario needs Postgres, which each test starts for itself, so cells and CI both run them. The board, GitHub,
  the cells and the clock are fakes, and every time is on the same day in the viewer's time zone. The WIP limit is 1
  and the review capacity is 3. No item has a PR, a hold, a blocker or an earlier wait unless a scenario gives it one.
  The scheduler ticks only when a scenario says so.

  Background:
    Given the control plane is running with a fake board
    And an operator "octo" is signed in

  Rule: An item that is ready while the WIP limit is full waits on the WIP limit

    @ac-1
    Scenario: A tick with every WIP slot taken records that the ready item waits on the WIP limit
      Given another item's cell holds the only WIP slot
      And item "A" is ready for "self-review" from 10:00
      When the scheduler's clock reads 10:00 and it ticks
      Then item "A"'s record says it waits on "the WIP limit" before "self-review" since 10:00

    @ac-1
    Scenario: An item that has never run waits on the WIP limit before its first stage
      Given another item's cell holds the only WIP slot
      And item "A" is Queued from 10:00 and has run no stage
      When the scheduler's clock reads 10:00 and it ticks
      Then item "A"'s record says it waits on "the WIP limit" before its first stage since 10:00

    @ac-1
    Scenario Outline: An item whose <person's part> waits on the WIP limit, and one still waiting on a person records no wait
      Given another item's cell holds the only WIP slot
      And item "A" is ready for "<stage>" from 10:00 because its <person's part>
      And item "B" still waits for a person to answer its question
      When the scheduler's clock reads 10:00 and it ticks
      Then item "A"'s record says it waits on "the WIP limit" before "<stage>" since 10:00
      And item "B"'s record holds no wait

      Examples:
        | person's part           | stage |
        | scenarios were approved | red   |
        | question was answered   | green |

  Rule: An item that is ready while a usage pause is active waits on the usage pause

    @ac-2
    Scenario Outline: A tick during a usage pause records it as the reason, though a WIP slot is free
      Given the only WIP slot is free
      And item "A" is ready for "open-pr" from 10:00
      And <pause> until 12:00
      When the scheduler's clock reads 10:00 and it ticks
      Then item "A"'s record says it waits on "a usage pause" before "open-pr" since 10:00

      Examples:
        | pause                                                    |
        | the factory has paused on its usage reserve              |
        | another item's run waits for the usage limit to be reset |

  # The issue's other reasons. They come under no criterion of their own, so they carry the nearest one's tag.
  Rule: Whatever else keeps a ready item from being claimed is recorded as its reason too

    @ac-1
    Scenario Outline: A tick during <reason> records it as the reason, though a WIP slot is free
      Given the only WIP slot is free
      And item "A" is ready for "green" from 10:00
      And an operator has started <reason> that is still under way
      When the scheduler's clock reads 10:00 and it ticks
      Then item "A"'s record says it waits on "<reason>" before "green" since 10:00

      Examples:
        | reason    |
        | a drain   |
        | a restart |

    @ac-1
    Scenario Outline: An item that <obstacle> waits on <reason>, whether or not a WIP slot is free
      Given <slot>
      And item "A" is ready for "green" from 10:00
      And item "A" <obstacle>
      When the scheduler's clock reads 10:00 and it ticks
      Then item "A"'s record says it waits on "<reason>" before "green" since 10:00

      Examples:
        | obstacle                              | reason    | slot                                        |
        | is on hold                            | a hold    | the only WIP slot is free                   |
        | is on hold                            | a hold    | another item's cell holds the only WIP slot |
        | depends on an item that is unfinished | a blocker | the only WIP slot is free                   |
        | depends on an item that is unfinished | a blocker | another item's cell holds the only WIP slot |

    @ac-1
    Scenario: An item that misses the free slot to one ahead of it waits on the items that come first
      Given the only WIP slot is free
      And item "A" is ready for "green" from 10:00
      And item "B" is ready for "green" from 10:00 and comes before item "A" in the claim order
      When the scheduler's clock reads 10:00 and it ticks
      Then the scheduler has claimed item "B" and not item "A"
      And item "A"'s record says it waits on "items ahead in the claim order" before "green" since 10:00
      And item "B"'s record holds no wait

  Rule: A reason is recorded when it starts and when it changes, not on every tick

    @ac-3
    Scenario: Ten ticks on the WIP limit are one wait
      Given another item's cell holds the only WIP slot
      And item "A" is ready for "self-review" from 10:00
      When the scheduler ticks 10 times, 15 seconds apart, the first at 10:00
      Then reading item "A"'s Run detail gives exactly these waits:
        | before      | reason        | from  | to         |
        | self-review | the WIP limit | 10:00 | still held |

    @ac-3
    Scenario: A scheduler restarted during a wait carries the same wait on
      Given another item's cell holds the only WIP slot
      And item "A" is ready for "self-review" from 10:00
      When the scheduler's clock reads 10:00 and it ticks
      And a newly started scheduler's clock reads 10:20 and it ticks
      Then reading item "A"'s Run detail gives exactly these waits:
        | before      | reason        | from  | to         |
        | self-review | the WIP limit | 10:00 | still held |

    @ac-3
    Scenario: A reason that changes ends there and the new one starts, and one that comes back is listed again
      Given another item's cell holds the only WIP slot
      And item "A" is ready for "self-review" from 10:00
      When the scheduler's clock reads 10:00 and it ticks
      And item "A" is put on hold
      And the scheduler's clock reads 10:30 and it ticks
      And item "A"'s hold is lifted
      And the scheduler's clock reads 11:15 and it ticks
      Then reading item "A"'s Run detail gives exactly these waits:
        | before      | reason        | from  | to         |
        | self-review | the WIP limit | 10:00 | 10:30      |
        | self-review | a hold        | 10:30 | 11:15      |
        | self-review | the WIP limit | 11:15 | still held |

  Rule: Run detail shows how long the item waited before each stage, and each reason with its time

    @ac-4
    Scenario: An item that waited on the WIP limit and then started its next stage shows how long it waited and why
      Given another item's cell holds the only WIP slot
      And item "A" is ready for "self-review" from 10:00
      When the scheduler's clock reads 10:00 and it ticks
      And the other item's cell gives up its WIP slot
      And the scheduler's clock reads 14:22 and it ticks
      Then the scheduler has claimed item "A"
      When the operator views item "A"'s Run detail at 15:00
      Then its waits before "self-review" total "4h 22m"
      And its waits before "self-review" list "the WIP limit" from 10:00 to 14:22, lasting "4h 22m"

    @ac-4
    Scenario: A wait with two reasons shows its total and the time each reason took
      Given another item's cell holds the only WIP slot
      And item "A" is ready for "open-pr" from 10:00
      When the scheduler's clock reads 10:00 and it ticks
      And item "A" is put on hold
      And the scheduler's clock reads 11:00 and it ticks
      And item "A"'s hold is lifted
      And the other item's cell gives up its WIP slot
      And the scheduler's clock reads 13:30 and it ticks
      Then the scheduler has claimed item "A"
      When the operator views item "A"'s Run detail at 15:00
      Then its waits before "open-pr" total "3h 30m"
      And its waits before "open-pr" list "the WIP limit" from 10:00 to 11:00, lasting "1h 0m"
      And its waits before "open-pr" list "a hold" from 11:00 to 13:30, lasting "2h 30m"

    @ac-4
    Scenario: Waits before two stages are shown apart, each with its own total
      Given item "A" waited on "the WIP limit" before "self-review" from 08:00 to 09:30, and was then claimed
      And item "A" waited on "a usage pause" before "open-pr" from 10:00 to 12:15, and was then claimed
      When the operator views item "A"'s Run detail at 15:00
      Then its waits before "self-review" total "1h 30m"
      And its waits before "self-review" list "the WIP limit" from 08:00 to 09:30, lasting "1h 30m"
      And its waits before "open-pr" total "2h 15m"
      And its waits before "open-pr" list "a usage pause" from 10:00 to 12:15, lasting "2h 15m"

    @ac-4
    Scenario: An item that still waits shows its wait up to now
      Given another item's cell holds the only WIP slot
      And item "A" is ready for "self-review" from 10:00
      When the scheduler's clock reads 10:00 and it ticks
      And the operator views item "A"'s Run detail at 11:05
      Then its waits before "self-review" total "1h 5m so far"
      And its waits before "self-review" list "the WIP limit" from 10:00 with no end, lasting "1h 5m so far"

    @ac-4
    Scenario: A wait ends when the item is withdrawn, so it stops growing
      Given another item's cell holds the only WIP slot
      And item "A" is ready for "self-review" from 10:00
      When the scheduler's clock reads 10:00 and it ticks
      And item "A"'s issue is closed on the board and the factory withdraws the item at 10:45
      And the scheduler's clock reads 10:45 and it ticks
      And the operator views item "A"'s Run detail at 15:00
      Then its waits before "self-review" total "0h 45m"
      And its waits before "self-review" list "the WIP limit" from 10:00 to 10:45, lasting "0h 45m"

    @ac-4
    Scenario: An item with no recorded wait says so
      Given the only WIP slot is free
      And item "A" is ready for "self-review" from 10:00
      When the scheduler's clock reads 10:00 and it ticks
      Then the scheduler has claimed item "A"
      When the operator views item "A"'s Run detail at 11:00
      Then Run detail says "No wait between stages is recorded."
