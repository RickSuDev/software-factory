@pbi-1258 @db
Feature: An item waiting on CI at Open PR lends its WIP slot once its PR is open, so the slot isn't left empty
  Under #711 each item with an open factory PR keeps one WIP slot until its PR closes. #735 lends that slot to the
  next item in claim order while the item is Queued at pr-review and CI on its PR's head runs, and #921 lends it at
  address and green too. Once the lender can be claimed again and no slot is free, the item in the lent slot is told
  on its lease renewal to end its claim at its next stage boundary, and the lender is claimed on the next tick.
  An item at Open PR whose PR is already open can end its claim while CI on its commit still runs, and go back to
  Queued at Open PR. Today its kept slot isn't lent: the item can't be claimed until CI finishes, so the slot sits
  empty and the item behind it waits.
  With this item, the slot kept for a PR item Queued at Open PR with its PR open, while CI on its commit runs, is lent
  as at pr-review, address and green. It follows the limits #735 sets for a lent slot: at or over review_capacity it
  never takes an item whose next stage is open-pr. When CI on the lender's commit finishes, passed or failed, and no
  slot is free, the loan is recalled, and the lender is claimed once the borrower hands back the slot at its next
  stage boundary. A PR item at Open PR whose CI has already finished takes its kept slot and is claimed, as it is
  today. Those scenarios are tagged @regression.
  A "new" item is one whose run has never started. Every scenario needs Postgres, which each test starts for itself,
  so cells and CI both run them. The board, GitHub, CI and the cells are fakes.

  Background:
    Given the control plane is running with a fake board

  Rule: While CI on its commit runs, a PR item Queued at Open PR lends its kept slot to the next item in claim order

    @ac-1
    Scenario: With the only slot kept for a PR item waiting on CI at Open PR, the item behind it is claimed on a loan from it
      Given the factory has current WIP 1 and a review capacity of 3
      And item "W" has an open factory PR whose head is "c0ffee1", and is Queued at open-pr
      And the check "ci" is still running on "c0ffee1"
      And item "N" is new and Queued
      And items "W" and "N" are in that claim order
      When the scheduler ticks once
      Then item "N" is "InProgress"
      And exactly one cell has started, for item "N"
      And item "N" works in the slot lent by item "W"
      And item "W" is "Queued"

    @ac-1
    Scenario: The slot lent at Open PR goes by claim order
      Given the factory has current WIP 1 and a review capacity of 3
      And item "W" has an open factory PR whose head is "c0ffee1", and is Queued at open-pr
      And the check "ci" is still running on "c0ffee1"
      And item "R" is Queued with its run part-way through, resuming from "green"
      And item "N" is new and Queued
      And items "W", "R" and "N" are in that claim order
      When the scheduler ticks once
      Then item "R" is "InProgress"
      And exactly one cell has started, for item "R"
      And item "R" works in the slot lent by item "W"
      And items "W" and "N" are "Queued"

    @ac-1
    Scenario: While CI on the lender's commit still runs, the item in the slot lent at Open PR carries on across ticks
      Given the factory has current WIP 1 and a review capacity of 3
      And item "W" has an open factory PR whose head is "c0ffee1", and is Queued at open-pr
      And the check "ci" is still running on "c0ffee1"
      And item "N" is new and Queued
      When the scheduler ticks once
      And the scheduler ticks once
      And the cell started for item "N" renews its lease
      Then item "N" is "InProgress"
      And item "W" is "Queued"
      And that renewal tells the cell to carry on
      And that renewal doesn't tell the cell to end its claim at the next stage boundary

    @ac-1
    Scenario: At capacity, the slot lent at Open PR passes over an item resuming at open-pr for the item behind it
      Given the factory has current WIP 1 and a review capacity of 1
      And item "W" has an open factory PR whose head is "c0ffee1", and is Queued at open-pr
      And the check "ci" is still running on "c0ffee1"
      And item "O" is Queued with its run part-way through, resuming from "open-pr"
      And item "G" is Queued with its run part-way through, resuming from "green"
      And items "O" and "G" are in that claim order
      When the scheduler ticks once
      Then item "G" is "InProgress"
      And exactly one cell has started, for item "G"
      And item "O" is "Queued"

    @ac-1
    Scenario: A PR item waiting on CI at Open PR and one waiting on CI at pr-review both lend their slots
      Given the factory has current WIP 2 and a review capacity of 4
      And item "W" has an open factory PR whose head is "c0ffee1", and is Queued at open-pr
      And item "L" has an open factory PR whose head is "c0ffee2", and is Queued at pr-review
      And the check "ci" is still running on "c0ffee1" and on "c0ffee2"
      And items "A", "B" and "C" are new and Queued, in that claim order
      When the scheduler ticks once
      Then items "A" and "B" are "InProgress"
      And exactly two cells have started, one for each of "A" and "B"
      And items "W", "L" and "C" are "Queued"

  Rule: When CI on the lender's commit finishes and no slot is free, the slot goes back to the item at Open PR at the borrower's next stage boundary

    @ac-2
    Scenario Outline: CI <result> on the commit of a lender waiting at Open PR takes the lent slot back at the borrower's next stage boundary
      Given the factory has current WIP 1 and a review capacity of 3
      And item "W" has an open factory PR whose head is "c0ffee1", and is Queued at open-pr
      And the check "ci" is still running on "c0ffee1"
      And item "B" is Queued with its run part-way through, resuming from "green"
      When the scheduler ticks once
      Then item "B" is "InProgress"
      And item "B" works in the slot lent by item "W"
      When CI on "c0ffee1" finishes with the check "ci" <result>
      And the scheduler ticks once
      And the cell started for item "B" renews its lease
      Then that renewal tells the cell to carry on
      And that renewal tells the cell to end its claim at the next stage boundary
      And item "B" is "InProgress"
      And item "W" is "Queued"
      When green passes and the cell started for item "B" ends its claim at the stage boundary
      And the scheduler ticks once
      Then item "W" is "InProgress"
      And item "B" is "Queued"
      And item "B"'s run resumes from "self-review"

      Examples:
        | result |
        | passed |
        | failed |

    @ac-2
    Scenario: Until the borrower reaches its next stage boundary, the lender at Open PR whose CI finished isn't claimed
      Given the factory has current WIP 1 and a review capacity of 3
      And item "W" has an open factory PR whose head is "c0ffee1", and is Queued at open-pr
      And the check "ci" is still running on "c0ffee1"
      And item "B" is Queued with its run part-way through, resuming from "green"
      When the scheduler ticks once
      Then item "B" is "InProgress"
      When CI on "c0ffee1" finishes with the check "ci" passed
      And the scheduler ticks once
      And the scheduler ticks once
      Then item "B" is "InProgress"
      And item "W" is "Queued"
      And exactly one cell has started, for item "B"

    @ac-2
    Scenario: The slot handed back goes to the lender at Open PR ahead of a higher-priority item first on the board
      Given the factory has current WIP 1 and a review capacity of 3
      And item "W" has an open factory PR whose head is "c0ffee1", is Queued at open-pr, and has priority 5
      And the check "ci" is still running on "c0ffee1"
      And item "B" is Queued with its run part-way through, resuming from "green", and next in line
      And item "N" is new and Queued, has priority 1, and is next in line after "B"
      When the scheduler ticks once
      Then item "B" is "InProgress"
      When CI on "c0ffee1" finishes with the check "ci" passed
      And the scheduler ticks once
      And green passes and the cell started for item "B" ends its claim at the stage boundary
      And the scheduler ticks once
      Then item "W" is "InProgress"
      And items "B" and "N" are "Queued"

  Rule: A PR item at Open PR whose CI has finished takes its kept slot ahead of the item behind it

    @ac-3 @regression
    Scenario Outline: With CI <result> on its commit, the item at Open PR is claimed and the item behind it isn't
      Given the factory has current WIP 1 and a review capacity of 3
      And item "W" has an open factory PR whose head is "c0ffee1", and is Queued at open-pr
      And CI on "c0ffee1" has finished with the check "ci" <result>
      And item "N" is new and Queued
      And items "W" and "N" are in that claim order
      When the scheduler ticks once
      Then item "W" is "InProgress"
      And exactly one cell has started, for item "W"
      And item "N" is "Queued"

      Examples:
        | result |
        | passed |
        | failed |

    @ac-3 @regression
    Scenario: The item at Open PR whose CI has passed takes its kept slot even when the item behind it comes first in claim order
      Given the factory has current WIP 1 and a review capacity of 3
      And item "W" has an open factory PR whose head is "c0ffee1", and is Queued at open-pr
      And CI on "c0ffee1" has finished with the check "ci" passed
      And item "R" is Queued with its run part-way through, resuming from "green"
      And items "R" and "W" are in that claim order
      When the scheduler ticks once
      Then item "W" is "InProgress"
      And exactly one cell has started, for item "W"
      And item "R" is "Queued"
