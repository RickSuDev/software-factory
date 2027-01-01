@pbi-893 @db
Feature: An item is claimed on the next tick once its CI wait ends, and the factory says why when it isn't
  A stage that pushes a commit ends its claim while CI on the commit still runs. That is the `ci_pending` move back to
  Queued. The scheduler passes the item over until CI finishes, or until the repo's pending-CI limit has passed since
  the stage began waiting: `ci_pending_minutes` in ".factory/config.yml", or 60 minutes without that key. The item's CI
  wait has then ended, and it should be claimed on the next tick. Yet items have sat Queued for hours or days after
  that, such as #735 for 6.7 hours at address, and no record says what held them back.
  With this item, a tick that doesn't claim an item whose CI wait has ended logs one `ci_wait_overdue` system event for
  that wait. It names the item, the commit, when the wait ended and each reason the item wasn't claimed. Floor's
  "Production Line" shows the item as overdue for its CI re-check until it's claimed, with how long it has been overdue
  and what held it back at the latest tick.
  A wait that CI ended, ended when the last check on the commit finished. Any other ended when the limit passed. A wait
  ends once: CI finishing after the limit doesn't change when it ended.
  The claims themselves already come on the next tick when nothing else holds the item back, so those scenarios are
  regression scenarios: they keep the promise from being broken unseen.
  The board, GitHub, CI, the cells and the clock are fakes, and every time is on that clock. Every scenario needs
  Postgres, which each test starts for itself, so cells and CI both run them.

  Background:
    Given the control plane is running with a fake board
    And the repo's ".factory/config.yml" has no `ci_pending_minutes` key
    And the factory has current WIP 1 and a review capacity of 4
    And the clock reads "2026-12-06 09:00" UTC

  Rule: With nothing else holding it back, an item whose address claim ended on running CI is claimed at address on the next tick after CI finishes

    @ac-1 @regression
    Scenario Outline: CI finishing with the check <result> gets the item claimed at address on the next tick
      Given item "A"'s address stage began waiting on CI for the commit "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And the check "ci" is still running on "c0ffee1"
      When the clock reads "2026-12-06 09:39" UTC
      And the scheduler ticks once
      Then item "A" is "Queued"
      And no cell has started for item "A"
      When CI on "c0ffee1" finishes at "2026-12-06 09:40" UTC with the check "ci" <result>
      And the clock reads "2026-12-06 09:41" UTC
      And the scheduler ticks once
      Then item "A" is "InProgress"
      And exactly one cell has started, for item "A"
      And that cell resumes item "A" at address

      Examples:
        | result |
        | passed |
        | failed |

  Rule: With nothing else holding it back, the item is claimed on the next tick once it has waited 60 minutes on CI that still runs

    @ac-2 @regression
    Scenario: The item is passed over at 59 minutes and claimed at 60 while CI still runs
      Given item "A"'s address stage began waiting on CI for the commit "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And the check "ci" is still running on "c0ffee1"
      When the clock reads "2026-12-06 09:59" UTC
      And the scheduler ticks once
      Then item "A" is "Queued"
      And no cell has started for item "A"
      When the clock reads "2026-12-06 10:00" UTC
      And the scheduler ticks once
      Then item "A" is "InProgress"
      And exactly one cell has started, for item "A"
      And that cell resumes item "A" at address

  Rule: A tick that doesn't claim an item whose CI wait has ended logs one ci_wait_overdue event, which says what held the item back

    @ac-3
    Scenario Outline: CI finishing with the check <result> while the factory is paused logs the overdue wait
      Given item "A"'s address stage began waiting on CI for the commit "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And the check "ci" is still running on "c0ffee1"
      And the factory is paused
      When CI on "c0ffee1" finishes at "2026-12-06 09:40" UTC with the check "ci" <result>
      And the clock reads "2026-12-06 09:41" UTC
      And the scheduler ticks once
      Then item "A" is "Queued"
      And the event log holds exactly one "ci_wait_overdue" event for item "A", logged by the system
      And that event names the commit "c0ffee1"
      And that event says the wait ended at "2026-12-06 09:40" UTC
      And that event gives as its only reason that the factory is paused

      Examples:
        | result |
        | passed |
        | failed |

    @ac-3
    Scenario: No event is logged at 59 minutes, and one is logged at 60 while CI still runs
      Given item "A"'s address stage began waiting on CI for the commit "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And the check "ci" is still running on "c0ffee1"
      And the factory is paused
      When the clock reads "2026-12-06 09:59" UTC
      And the scheduler ticks once
      Then the event log holds no "ci_wait_overdue" event for item "A"
      When the clock reads "2026-12-06 10:00" UTC
      And the scheduler ticks once
      Then the event log holds exactly one "ci_wait_overdue" event for item "A", logged by the system
      And that event names the commit "c0ffee1"
      And that event says the wait ended at "2026-12-06 10:00" UTC
      And that event gives as its only reason that the factory is paused

    @ac-3
    Scenario: In a repo whose pending-CI limit is 90 minutes, the wait ends at 90 minutes
      Given the repo's ".factory/config.yml" sets `ci_pending_minutes` to 90
      And item "A"'s address stage began waiting on CI for the commit "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And the check "ci" is still running on "c0ffee1"
      And the factory is paused
      When the clock reads "2026-12-06 10:29" UTC
      And the scheduler ticks once
      Then the event log holds no "ci_wait_overdue" event for item "A"
      When the clock reads "2026-12-06 10:30" UTC
      And the scheduler ticks once
      Then the event log holds exactly one "ci_wait_overdue" event for item "A", logged by the system
      And that event says the wait ended at "2026-12-06 10:30" UTC

    @ac-3
    Scenario: With several checks on the commit, the wait ends when the last one finishes
      Given item "A"'s address stage began waiting on CI for the commit "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And the checks "lint" and "ci" are still running on "c0ffee1"
      And the factory is paused
      When the check "lint" passes on "c0ffee1" at "2026-12-06 09:10" UTC
      And the clock reads "2026-12-06 09:20" UTC
      And the scheduler ticks once
      Then the event log holds no "ci_wait_overdue" event for item "A"
      When the check "ci" passes on "c0ffee1" at "2026-12-06 09:40" UTC
      And the clock reads "2026-12-06 09:45" UTC
      And the scheduler ticks once
      Then the event log holds exactly one "ci_wait_overdue" event for item "A", logged by the system
      And that event says the wait ended at "2026-12-06 09:40" UTC

    @ac-3
    Scenario: A wait that a cell's fast clock starts in the future counts from the control plane's own clock
      Given item "A" is InProgress at address in a cell whose clock runs 30 minutes ahead of the control plane's
      And the check "ci" is still running on "c0ffee1"
      And the cell ends item "A"'s claim through ci_pending, waiting on CI for the commit "c0ffee1" since "2026-12-06 09:30" UTC by its own clock
      And the factory is paused
      When the clock reads "2026-12-06 10:00" UTC
      And the scheduler ticks once
      Then the event log holds exactly one "ci_wait_overdue" event for item "A", logged by the system
      And that event says the wait ended at "2026-12-06 10:00" UTC

    @ac-3
    Scenario Outline: The event names what held the item back when <cause>
      Given item "A"'s address stage began waiting on CI for the commit "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And the check "ci" is still running on "c0ffee1"
      And <cause>
      When the clock reads "2026-12-06 10:00" UTC
      And the scheduler ticks once
      Then item "A" is "Queued"
      And the event log holds exactly one "ci_wait_overdue" event for item "A", logged by the system
      And that event gives as a reason that <reason>

      Examples:
        | cause                                                                      | reason                                                |
        | item "A" is on Hold                                                        | the item is on Hold                                   |
        | the factory is draining                                                    | the factory is draining                               |
        | the factory is preparing to restart                                        | the factory is preparing to restart                   |
        | the kill switch is on                                                      | the kill switch is on                                 |
        | usage is paused until "2026-12-06 12:00" UTC                               | usage is paused                                       |
        | another item's run waits for its usage reset at "2026-12-06 12:00" UTC     | a run waits for its usage reset                       |
        | GitHub's rate limit holds the factory back until "2026-12-06 10:30" UTC    | GitHub's rate limit holds the factory back            |
        | main is red and the break's bug item is already running                    | main is red                                           |
        | item "A" depends on item "E", which is still open                          | the item waits on item "E"                            |
        | item "A"'s PR has merged and the poller hasn't moved the item on yet       | the item's PR has merged                              |

    @ac-3
    Scenario: An item held back by two things at once has both as reasons
      Given item "A"'s address stage began waiting on CI for the commit "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And the check "ci" is still running on "c0ffee1"
      And item "A" is on Hold
      And the factory is paused
      When the clock reads "2026-12-06 10:00" UTC
      And the scheduler ticks once
      Then the event log holds exactly one "ci_wait_overdue" event for item "A", logged by the system
      And that event gives exactly 2 reasons
      And that event gives as a reason that the item is on Hold
      And that event gives as a reason that the factory is paused

    @ac-3
    Scenario: When two waits end and one slot is free, only the item left behind is logged, naming the item ahead of it
      Given item "D"'s address stage began waiting on CI for the commit "c0ffee2" at "2026-12-06 09:00" UTC and ended its claim
      And item "A"'s address stage began waiting on CI for the commit "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And items "D" and "A" are in that claim order
      When CI on "c0ffee1" finishes at "2026-12-06 09:40" UTC with the check "ci" passed
      And CI on "c0ffee2" finishes at "2026-12-06 09:40" UTC with the check "ci" passed
      And the clock reads "2026-12-06 09:41" UTC
      And the scheduler ticks once
      Then item "D" is "InProgress"
      And item "A" is "Queued"
      And the event log holds exactly one "ci_wait_overdue" event for item "A", logged by the system
      And that event gives as a reason that item "D" is ahead of it in the claim order
      And the event log holds no "ci_wait_overdue" event for item "D"

    @ac-3
    Scenario Outline: An item whose wait ended at <stage> is logged too
      Given item "A"'s <stage> stage began waiting on CI for the commit "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And the check "ci" is still running on "c0ffee1"
      And the factory is paused
      When CI on "c0ffee1" finishes at "2026-12-06 09:40" UTC with the check "ci" passed
      And the clock reads "2026-12-06 09:41" UTC
      And the scheduler ticks once
      Then the event log holds exactly one "ci_wait_overdue" event for item "A", logged by the system
      And that event names the commit "c0ffee1"
      And that event says the wait ended at "2026-12-06 09:40" UTC

      Examples:
        | stage     |
        | green     |
        | open-pr   |
        | pr-review |

    @ac-3
    Scenario: An item with no PR, which keeps no slot, has the item in the only WIP slot as a reason
      Given item "G" has no PR, and its green stage began waiting on CI for the commit "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And item "B" is running at green in cell "cell-b" with a live lease
      When CI on "c0ffee1" finishes at "2026-12-06 09:40" UTC with the check "ci" passed
      And the clock reads "2026-12-06 09:41" UTC
      And the scheduler ticks once
      Then item "G" is "Queued"
      And the event log holds exactly one "ci_wait_overdue" event for item "G", logged by the system
      And that event gives as a reason that every WIP slot is taken, naming item "B"

    @ac-3
    Scenario: An item with no PR has review capacity as a reason when the open factory PRs fill it
      Given the factory has current WIP 2 and a review capacity of 1
      And item "G" has no PR, and its green stage began waiting on CI for the commit "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And item "P" has an open factory PR and is running at address in cell "cell-p" with a live lease
      When CI on "c0ffee1" finishes at "2026-12-06 09:40" UTC with the check "ci" passed
      And the clock reads "2026-12-06 09:41" UTC
      And the scheduler ticks once
      Then item "G" is "Queued"
      And the event log holds exactly one "ci_wait_overdue" event for item "G", logged by the system
      And that event gives as a reason that the open factory PRs are at review capacity

  Rule: When another item holds the item's kept slot, the event names that other item

    @ac-4
    Scenario: The kept slot was lent while CI ran, so the event names the borrower when CI finishes
      Given item "A"'s address stage began waiting on CI for the commit "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And the check "ci" is still running on "c0ffee1"
      And item "B" is new and Queued
      When the scheduler ticks once
      Then item "B" is "InProgress"
      When item "B"'s cell keeps working and renewing its lease
      And CI on "c0ffee1" finishes at "2026-12-06 09:40" UTC with the check "ci" passed
      And the clock reads "2026-12-06 09:41" UTC
      And the scheduler ticks once
      Then item "A" is "Queued"
      And the event log holds exactly one "ci_wait_overdue" event for item "A", logged by the system
      And that event gives as a reason that its kept slot is lent to item "B"

    @ac-4
    Scenario: The event names the borrower when the wait ends at 60 minutes too
      Given item "A"'s address stage began waiting on CI for the commit "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And the check "ci" is still running on "c0ffee1"
      And item "B" is new and Queued
      When the scheduler ticks once
      Then item "B" is "InProgress"
      When item "B"'s cell keeps working and renewing its lease
      And the clock reads "2026-12-06 10:00" UTC
      And the scheduler ticks once
      Then item "A" is "Queued"
      And the event log holds exactly one "ci_wait_overdue" event for item "A", logged by the system
      And that event gives as a reason that its kept slot is lent to item "B"

    @ac-4
    Scenario: With two items running, only the one in the lent slot is named as holding it
      Given the factory has current WIP 2 and a review capacity of 4
      And item "C" has an open factory PR and is running at address in cell "cell-c" with a live lease
      And item "A"'s address stage began waiting on CI for the commit "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And the check "ci" is still running on "c0ffee1"
      And item "B" is new and Queued
      When the scheduler ticks once
      Then item "B" is "InProgress"
      When item "B"'s cell keeps working and renewing its lease
      And CI on "c0ffee1" finishes at "2026-12-06 09:40" UTC with the check "ci" passed
      And the clock reads "2026-12-06 09:41" UTC
      And the scheduler ticks once
      Then the event log holds exactly one "ci_wait_overdue" event for item "A", logged by the system
      And that event gives as a reason that its kept slot is lent to item "B"
      And none of that event's reasons names item "C"

    @ac-4
    Scenario: A Start now item that fills the only WIP slot with no loan is named as having taken the kept slot
      Given item "A"'s address stage began waiting on CI for the commit "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And the check "ci" is still running on "c0ffee1"
      And item "S" is marked Start now and is running in a cell, in the only WIP slot, with no loan
      When CI on "c0ffee1" finishes at "2026-12-06 09:40" UTC with the check "ci" passed
      And the clock reads "2026-12-06 09:41" UTC
      And the scheduler ticks once
      Then item "A" is "Queued"
      And the event log holds exactly one "ci_wait_overdue" event for item "A", logged by the system
      And that event gives as a reason that its kept slot is taken by item "S"

  Rule: One wait logs one event, however many ticks pass the item over

    @ac-5
    Scenario: Later ticks that still don't claim the item log no second event, even after the worker restarts
      Given item "A"'s address stage began waiting on CI for the commit "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And the check "ci" is still running on "c0ffee1"
      And the factory is paused
      When the clock reads "2026-12-06 10:00" UTC
      And the scheduler ticks once
      And the clock reads "2026-12-06 10:01" UTC
      And the scheduler ticks once
      And the worker restarts
      And the clock reads "2026-12-06 13:00" UTC
      And the scheduler ticks once
      Then item "A" is "Queued"
      And the event log holds exactly one "ci_wait_overdue" event for item "A", logged by the system
      And that event says the wait ended at "2026-12-06 10:00" UTC

    @ac-5
    Scenario: CI finishing after the 60 minutes logs no second event for the wait
      Given item "A"'s address stage began waiting on CI for the commit "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And the check "ci" is still running on "c0ffee1"
      And the factory is paused
      When the clock reads "2026-12-06 10:00" UTC
      And the scheduler ticks once
      And CI on "c0ffee1" finishes at "2026-12-06 10:20" UTC with the check "ci" passed
      And the clock reads "2026-12-06 10:21" UTC
      And the scheduler ticks once
      Then the event log holds exactly one "ci_wait_overdue" event for item "A", logged by the system
      And that event says the wait ended at "2026-12-06 10:00" UTC

    @ac-5
    Scenario: A change in what holds the item back logs no second event for the wait
      Given item "A"'s address stage began waiting on CI for the commit "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And the check "ci" is still running on "c0ffee1"
      And the factory is paused
      When the clock reads "2026-12-06 10:00" UTC
      And the scheduler ticks once
      And item "A" is put on Hold and the factory is resumed
      And the clock reads "2026-12-06 10:05" UTC
      And the scheduler ticks once
      Then item "A" is "Queued"
      And the event log holds exactly one "ci_wait_overdue" event for item "A", logged by the system
      And that event gives as its only reason that the factory is paused

    @ac-5
    Scenario: A new wait on a later commit gets an event of its own
      Given item "A"'s address stage began waiting on CI for the commit "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And the check "ci" is still running on "c0ffee1"
      And the factory is paused
      When the clock reads "2026-12-06 10:00" UTC
      And the scheduler ticks once
      And the factory is resumed
      And the scheduler ticks once
      Then item "A" is "InProgress"
      When item "A"'s claim ends through ci_pending again, waiting on CI for the commit "c0ffee2" since "2026-12-06 10:10" UTC
      And the check "ci" is still running on "c0ffee2"
      And the factory is paused
      And the clock reads "2026-12-06 11:10" UTC
      And the scheduler ticks once
      Then the event log holds exactly 2 "ci_wait_overdue" events for item "A"
      And the first of them names the commit "c0ffee1" and says the wait ended at "2026-12-06 10:00" UTC
      And the second of them names the commit "c0ffee2" and says the wait ended at "2026-12-06 11:10" UTC

  Rule: Floor's Production Line shows an item a tick didn't claim after its CI wait ended as overdue for its CI re-check, for how long and why

    @ac-6
    Scenario: After CI finished with the kept slot lent out, Floor shows the item as overdue and names the borrower
      Given item "A"'s address stage began waiting on CI for the commit "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And the check "ci" is still running on "c0ffee1"
      And item "B" is new and Queued
      When the scheduler ticks once
      And item "B"'s cell keeps working and renewing its lease
      And CI on "c0ffee1" finishes at "2026-12-06 09:40" UTC with the check "ci" passed
      And the clock reads "2026-12-06 12:40" UTC
      And the scheduler ticks once
      And Floor is read
      Then item "A"'s row in "Production Line" shows it as overdue for its CI re-check
      And item "A"'s row in "Production Line" says it has been overdue for 3 hours
      And item "A"'s row in "Production Line" gives as a reason that its kept slot is lent to item "B"
      And item "A"'s row in "Production Line" doesn't show it as waiting on CI

    @ac-6
    Scenario: After 60 minutes with CI still running, Floor shows the item as overdue with every reason, and not as waiting on CI
      Given item "A"'s address stage began waiting on CI for the commit "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And the check "ci" is still running on "c0ffee1"
      And item "A" is on Hold
      And the factory is paused
      When the clock reads "2026-12-06 10:00" UTC
      And the scheduler ticks once
      And the clock reads "2026-12-06 10:20" UTC
      And Floor is read
      Then item "A"'s row in "Production Line" shows it as overdue for its CI re-check
      And item "A"'s row in "Production Line" says it has been overdue for 20 minutes
      And item "A"'s row in "Production Line" gives as a reason that the item is on Hold
      And item "A"'s row in "Production Line" gives as a reason that the factory is paused
      And item "A"'s row in "Production Line" doesn't show it as waiting on CI

    @ac-6
    Scenario: Floor gives the reasons of the latest tick, so a cause that has gone isn't shown
      Given item "A"'s address stage began waiting on CI for the commit "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And the check "ci" is still running on "c0ffee1"
      And the factory is paused
      When the clock reads "2026-12-06 10:00" UTC
      And the scheduler ticks once
      And item "A" is put on Hold and the factory is resumed
      And the clock reads "2026-12-06 10:20" UTC
      And the scheduler ticks once
      And Floor is read
      Then item "A"'s row in "Production Line" says it has been overdue for 20 minutes
      And item "A"'s row in "Production Line" gives as a reason that the item is on Hold
      And item "A"'s row in "Production Line" doesn't give as a reason that the factory is paused

    @ac-6
    Scenario: An item whose CI wait hasn't ended still shows as waiting on CI beside one that is overdue
      Given item "A"'s address stage began waiting on CI for the commit "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And item "W"'s address stage began waiting on CI for the commit "c0ffee2" at "2026-12-06 09:30" UTC and ended its claim
      And the check "ci" is still running on "c0ffee1" and on "c0ffee2"
      And the factory is paused
      When the clock reads "2026-12-06 10:00" UTC
      And the scheduler ticks once
      And Floor is read
      Then item "A"'s row in "Production Line" shows it as overdue for its CI re-check
      And item "W"'s row in "Production Line" shows it as waiting on CI
      And item "W"'s row in "Production Line" doesn't show it as overdue for its CI re-check

  Rule: Once the scheduler claims the item, Floor no longer shows it as overdue

    @ac-7
    Scenario: The item stops showing as overdue when it takes its slot back
      Given item "A"'s address stage began waiting on CI for the commit "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And the check "ci" is still running on "c0ffee1"
      And item "B" is new and Queued
      When the scheduler ticks once
      And item "B"'s cell keeps working and renewing its lease
      And CI on "c0ffee1" finishes at "2026-12-06 09:40" UTC with the check "ci" passed
      And the clock reads "2026-12-06 09:41" UTC
      And the scheduler ticks once
      And Floor is read
      Then item "A"'s row in "Production Line" shows it as overdue for its CI re-check
      When item "B" finishes and frees its WIP slot
      And the scheduler ticks once
      And Floor is read
      Then item "A" is "InProgress"
      And item "A"'s row in "Production Line" doesn't show it as overdue for its CI re-check

    @ac-7
    Scenario: A claim that ends on running CI again shows as waiting on CI, not as overdue from the wait before
      Given item "A"'s address stage began waiting on CI for the commit "c0ffee1" at "2026-12-06 09:00" UTC and ended its claim
      And the check "ci" is still running on "c0ffee1"
      And the factory is paused
      When the clock reads "2026-12-06 10:00" UTC
      And the scheduler ticks once
      And Floor is read
      Then item "A"'s row in "Production Line" shows it as overdue for its CI re-check
      When the factory is resumed
      And the scheduler ticks once
      Then item "A" is "InProgress"
      When item "A"'s claim ends through ci_pending again, waiting on CI for the commit "c0ffee2" since "2026-12-06 10:10" UTC
      And the check "ci" is still running on "c0ffee2"
      And the clock reads "2026-12-06 10:15" UTC
      And the scheduler ticks once
      And Floor is read
      Then item "A"'s row in "Production Line" shows it as waiting on CI
      And item "A"'s row in "Production Line" doesn't show it as overdue for its CI re-check
