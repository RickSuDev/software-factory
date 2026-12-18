@pbi-921 @db
Feature: A PR item waiting on CI at Green or address, or on a person, keeps its WIP slot empty when it's the only PR work
  Under #711 each item with an open factory PR keeps one WIP slot until its PR closes. #735 lends that slot to the
  next item in claim order while the item is Queued at pr-review and CI on its PR's head runs, and #897 lends it
  while the item is InReview, waiting on a reviewer. Once the lender can be claimed again and no slot is free, the
  item in the lent slot is told on its lease renewal to end its claim at its next stage boundary, and the lender is
  claimed on the next tick.
  #899 ranks a PR item Queued at address or green while CI on its PR's head runs with the PR items waiting on CI,
  but its slot is kept, not lent. A PR item in NeedsInput with a question nobody has answered keeps its slot too,
  and so does one in FeatureChangeRequest, waiting on the Product Owner. None of them can be claimed while it waits,
  so when it's the only PR work, its slot sits empty and the item next in claim order waits.
  With this item, the slot kept for a PR item Queued at green or at address whose claim ended while CI on its PR's
  head still runs is lent, as at pr-review. So is the slot kept for a PR item waiting on a person: in NeedsInput
  with an unanswered question, or in FeatureChangeRequest. A lent slot takes the next item in claim order and
  follows the limits #735 and #897 set for one: at or over review_capacity it never takes an item whose next stage
  is open-pr. When CI on the lender's commit finishes, its question is answered, or the Product Owner approves or
  turns down its feature change request, and no slot is free, the loan is recalled as under #735, and the lender is
  claimed once the borrower hands back the slot. A PR item that can be claimed still takes a kept slot ahead of the
  waiting ones, as #899 has it.
  These scenarios replace those of #711, #735, #897 and #899 in which the slot kept for a PR item waiting on CI at
  address or green, in NeedsInput with an unanswered question, or in FeatureChangeRequest, stays empty so that the
  item next in claim order stays Queued.
  A "new" item is one whose run has never started. Every scenario needs Postgres, which each test starts for itself,
  so cells and CI both run them. The board, GitHub, CI, the people and the cells are fakes.

  Background:
    Given the control plane is running with a fake board

  Rule: While CI on its commit runs, a PR item Queued at green lends its kept slot to the next item in claim order

    @ac-1
    Scenario: With the only slot kept for a PR item waiting on CI at green, the item without a PR is claimed on a loan from it
      Given the factory has current WIP 1 and a review capacity of 3
      And item "W" has an open factory PR whose head is "c0ffee1", and is Queued at green
      And the check "ci" is still running on "c0ffee1"
      And item "N" is new and Queued
      When the scheduler ticks once
      Then item "N" is "InProgress"
      And exactly one cell has started, for item "N"
      And item "N" works in the slot lent by item "W"
      And item "W" is "Queued"

    @ac-1
    Scenario: The slot lent by a PR item waiting on CI at green goes by claim order
      Given the factory has current WIP 1 and a review capacity of 3
      And item "W" has an open factory PR whose head is "c0ffee1", and is Queued at green
      And the check "ci" is still running on "c0ffee1"
      And item "R" is Queued with its run part-way through, resuming from "green"
      And item "N" is new and Queued
      And items "R" and "N" are in that claim order
      When the scheduler ticks once
      Then item "R" is "InProgress"
      And exactly one cell has started, for item "R"
      And item "N" is "Queued"

    @ac-1
    Scenario: While CI on the lender's commit still runs, the item in the slot lent at green carries on across ticks
      Given the factory has current WIP 1 and a review capacity of 3
      And item "W" has an open factory PR whose head is "c0ffee1", and is Queued at green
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
    Scenario: At capacity, the slot lent at green passes over an open-pr item for the item behind it
      Given the factory has current WIP 1 and a review capacity of 1
      And item "W" has an open factory PR whose head is "c0ffee1", and is Queued at green
      And the check "ci" is still running on "c0ffee1"
      And item "O" is Queued with its run part-way through, resuming from "open-pr"
      And item "G" is Queued with its run part-way through, resuming from "green"
      And items "O" and "G" are in that claim order
      When the scheduler ticks once
      Then item "G" is "InProgress"
      And exactly one cell has started, for item "G"
      And item "O" is "Queued"

  Rule: While CI on its commit runs, a PR item Queued at address lends its kept slot to the next item in claim order

    @ac-2
    Scenario: With the only slot kept for a PR item waiting on CI at address, the item without a PR is claimed on a loan from it
      Given the factory has current WIP 1 and a review capacity of 3
      And item "W" has an open factory PR whose head is "c0ffee1", and is Queued at address
      And the check "ci" is still running on "c0ffee1"
      And item "N" is new and Queued
      When the scheduler ticks once
      Then item "N" is "InProgress"
      And exactly one cell has started, for item "N"
      And item "N" works in the slot lent by item "W"
      And item "W" is "Queued"

    @ac-2
    Scenario: At capacity, the slot lent at address passes over an open-pr item for the item behind it
      Given the factory has current WIP 1 and a review capacity of 1
      And item "W" has an open factory PR whose head is "c0ffee1", and is Queued at address
      And the check "ci" is still running on "c0ffee1"
      And item "O" is Queued with its run part-way through, resuming from "open-pr"
      And item "G" is Queued with its run part-way through, resuming from "green"
      And items "O" and "G" are in that claim order
      When the scheduler ticks once
      Then item "G" is "InProgress"
      And exactly one cell has started, for item "G"
      And item "O" is "Queued"

  Rule: When CI on the lender's commit finishes and no slot is free, the loan is recalled and the lender is claimed once the borrower hands back the slot

    @ac-3
    Scenario Outline: CI <result> on the commit of a lender waiting at <stage> takes the lent slot back at the borrower's next stage boundary
      Given the factory has current WIP 1 and a review capacity of 3
      And item "W" has an open factory PR whose head is "c0ffee1", and is Queued at <stage>
      And the check "ci" is still running on "c0ffee1"
      And item "B" is Queued with its run part-way through, resuming from "green"
      When the scheduler ticks once
      Then item "B" is "InProgress"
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
        | stage   | result |
        | green   | passed |
        | green   | failed |
        | address | passed |
        | address | failed |

    @ac-3
    Scenario: Until the borrower reaches its next stage boundary, the lender whose CI finished isn't claimed
      Given the factory has current WIP 1 and a review capacity of 3
      And item "W" has an open factory PR whose head is "c0ffee1", and is Queued at green
      And the check "ci" is still running on "c0ffee1"
      And item "B" is Queued with its run part-way through, resuming from "green"
      When the scheduler ticks once
      And CI on "c0ffee1" finishes with the check "ci" passed
      And the scheduler ticks once
      And the scheduler ticks once
      Then item "B" is "InProgress"
      And item "W" is "Queued"
      And exactly one cell has started, for item "B"

    @ac-3
    Scenario: The slot handed back goes to the lender ahead of a higher-priority item first on the board
      Given the factory has current WIP 1 and a review capacity of 3
      And item "W" has an open factory PR whose head is "c0ffee1", is Queued at green, and has priority 5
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

  Rule: A PR item in NeedsInput with an unanswered question lends its kept slot to the next item in claim order

    @ac-4
    Scenario: With the only slot kept for a PR item waiting on an unanswered question, the item without a PR is claimed
      Given the factory has current WIP 1 and a review capacity of 3
      And item "Q" has an open factory PR and is in NeedsInput with its question unanswered
      And item "N" is new and Queued
      When the scheduler ticks once
      Then item "N" is "InProgress"
      And exactly one cell has started, for item "N"
      And item "N" works in the slot lent by item "Q"
      And item "Q" is in NeedsInput with its question unanswered

    @ac-4
    Scenario: A PR item waiting on an unanswered question and one waiting on CI at green both lend their slots
      Given the factory has current WIP 2 and a review capacity of 4
      And item "Q" has an open factory PR and is in NeedsInput with its question unanswered
      And item "W" has an open factory PR whose head is "c0ffee1", and is Queued at green
      And the check "ci" is still running on "c0ffee1"
      And items "A", "B" and "C" are new and Queued, in that claim order
      When the scheduler ticks once
      Then items "A" and "B" are "InProgress"
      And exactly two cells have started, one for each of "A" and "B"
      And item "C" is "Queued"

    @ac-4
    Scenario: Once the question is answered and no slot is free, the lent slot is taken back at the borrower's next stage boundary
      Given the factory has current WIP 1 and a review capacity of 3
      And item "Q" has an open factory PR and is in NeedsInput with its question unanswered
      And item "B" is Queued with its run part-way through, resuming from "green"
      When the scheduler ticks once
      Then item "B" is "InProgress"
      When "pia" answers item "Q"'s question with "Keep the header row"
      And the scheduler ticks once
      And the cell started for item "B" renews its lease
      Then that renewal tells the cell to end its claim at the next stage boundary
      When green passes and the cell started for item "B" ends its claim at the stage boundary
      And the scheduler ticks once
      Then item "Q" is "InProgress"
      And item "B" is "Queued"

  Rule: A PR item in FeatureChangeRequest lends its kept slot to the next item in claim order until the Product Owner decides

    @ac-4
    Scenario: With the only slot kept for a PR item waiting on its feature change request, the item without a PR is claimed
      Given the factory has current WIP 1 and a review capacity of 3
      And item "F" has an open factory PR and is in FeatureChangeRequest, waiting on the Product Owner's decision
      And item "N" is new and Queued
      When the scheduler ticks once
      Then item "N" is "InProgress"
      And exactly one cell has started, for item "N"
      And item "N" works in the slot lent by item "F"
      And item "F" is still in FeatureChangeRequest

    @ac-4
    Scenario: While the Product Owner hasn't decided, the item in the slot lent by a PR item in FeatureChangeRequest carries on across ticks
      Given the factory has current WIP 1 and a review capacity of 3
      And item "F" has an open factory PR and is in FeatureChangeRequest, waiting on the Product Owner's decision
      And item "N" is new and Queued
      When the scheduler ticks once
      And the scheduler ticks once
      And the cell started for item "N" renews its lease
      Then item "N" is "InProgress"
      And item "F" is still in FeatureChangeRequest
      And that renewal tells the cell to carry on
      And that renewal doesn't tell the cell to end its claim at the next stage boundary

    @ac-4
    Scenario Outline: Once the Product Owner <decision> the feature change request and no slot is free, the lent slot is taken back at the borrower's next stage boundary
      Given the factory has current WIP 1 and a review capacity of 3
      And item "F" has an open factory PR and is in FeatureChangeRequest, waiting on the Product Owner's decision
      And item "B" is Queued with its run part-way through, resuming from "green"
      When the scheduler ticks once
      Then item "B" is "InProgress"
      When "pia", the Product Owner, <decision> item "F"'s feature change request
      And the scheduler ticks once
      And the cell started for item "B" renews its lease
      Then that renewal tells the cell to carry on
      And that renewal tells the cell to end its claim at the next stage boundary
      And item "B" is "InProgress"
      And item "F" is "Queued"
      When green passes and the cell started for item "B" ends its claim at the stage boundary
      And the scheduler ticks once
      Then item "F" is "InProgress"
      And item "B" is "Queued"
      And item "B"'s run resumes from "self-review"

      Examples:
        | decision   |
        | approves   |
        | turns down |

  Rule: When ready PR work and waiting PR work share the slots, the ready item takes a kept slot and the waiting one's slot is lent, so no slot stays empty

    @ac-5
    Scenario Outline: With WIP 2, a ready PR item <order> one waiting on CI at green in claim order, both slots are filled
      Given the factory has current WIP 2 and a review capacity of 4
      And item "R" has an open factory PR and is Queued to address requested changes
      And item "W" has an open factory PR whose head is "c0ffee1", and is Queued at green
      And the check "ci" is still running on "c0ffee1"
      And item "N" is new and Queued
      And items <claim order> are in that claim order
      When the scheduler ticks once
      Then items "R" and "N" are "InProgress"
      And exactly two cells have started, one for each of "R" and "N"
      And item "N" works in the slot lent by item "W"
      And item "W" is "Queued"

      Examples:
        | order  | claim order         |
        | before | "R", "W" and "N"    |
        | after  | "W", "R" and "N"    |

    @ac-5
    Scenario: With WIP 2, a PR item whose CI has passed and one waiting on CI at green both have a slot, and the waiting one's is lent
      Given the factory has current WIP 2 and a review capacity of 4
      And item "D" has an open factory PR whose head is "c0ffee1", and is Queued at address
      And CI has passed on "c0ffee1"
      And item "W" has an open factory PR whose head is "c0ffee2", and is Queued at green
      And the check "ci" is still running on "c0ffee2"
      And item "N" is new and Queued
      And items "W", "D" and "N" are in that claim order
      When the scheduler ticks once
      Then items "D" and "N" are "InProgress"
      And exactly two cells have started, one for each of "D" and "N"
      And item "W" is "Queued"
