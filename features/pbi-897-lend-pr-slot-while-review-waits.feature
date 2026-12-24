@pbi-897 @db
Feature: A PR waiting on a reviewer lends its kept slot to the next item, as it does while CI runs
  Under #711 each item with an open factory PR keeps one WIP slot until its PR closes. Under #735 that slot is lent
  to the next item in claim order while CI on the PR runs, and taken back at the borrower's next stage boundary once
  CI finishes. Today a slot kept for a PR item that is InReview, waiting on a reviewer, isn't lent: it sits empty
  until the review sends the item back, which can take hours.
  With this item, the slot kept for a PR item InReview whose PR waits on a reviewer is lent too. It takes the next
  item in claim order, as a free slot would, even at or over review_capacity. When the review sends the item back to
  a stage that can be claimed, such as address after the reviewer requests changes, and no slot is free, the item in
  the lent slot is told on its lease renewal to end its claim at its next stage boundary, as under a drain (#379).
  Once it does, the PR item is claimed on the next tick, ahead of every other Queued item.
  A slot lent during a review follows the same limits as one lent during CI. At or over review_capacity it never
  takes an item whose next stage is open-pr, and an item working in it hands back its claim rather than open a PR,
  so no new PR opens. It never takes an item marked Start now: the Start now item is claimed over the limit with no
  loan (#712), so a recalled loan never tells a Start now cell to hand back. Lending while CI on a PR runs works as
  it does today.
  These scenarios replace the scenarios of #711 and #735 in which a slot kept for a PR item waiting on a reviewer
  stays empty, so that the item next in claim order stays Queued or no cell starts. Among them are #735's scenario in
  which only the PR waiting on CI lends its slot, and its scenario in which, at capacity with two PRs waiting on
  reviewers, a new item stays Queued.
  A "new" item is one whose run has never started. Every scenario needs Postgres, which each test starts for itself,
  so cells and CI both run them. The board, GitHub, CI, the reviewers and the cells are fakes.

  Background:
    Given the control plane is running with a fake board

  Rule: While a PR waits on a reviewer, the slot kept for its item is lent to the next item in claim order

    @ac-1
    Scenario: With the only slot kept for a PR waiting on a reviewer, the next item in claim order is claimed into it
      Given the factory has current WIP 1 and a review capacity of 3
      And item "P" has an open factory PR and is InReview, waiting on a reviewer
      And items "A" and "B" are new and Queued, in that claim order
      When the scheduler ticks once
      Then item "A" is "InProgress"
      And exactly one cell has started, for item "A"
      And item "B" is "Queued"
      And item "P" is "InReview"

    @ac-1
    Scenario: A PR waiting on a reviewer and a PR waiting on CI both lend their slots
      Given the factory has current WIP 2 and a review capacity of 4
      And item "P1" has an open factory PR whose head is "c0ffee1", and is Queued at pr-review
      And the check "ci" is still running on "c0ffee1"
      And item "P2" has an open factory PR and is InReview, waiting on a reviewer
      And items "A", "B" and "C" are new and Queued, in that claim order
      When the scheduler ticks once
      Then items "A" and "B" are "InProgress"
      And exactly two cells have started, one for each of "A" and "B"
      And item "C" is "Queued"

    @ac-1
    Scenario: The lent slot goes by claim order, so an item part-way through its run comes before a new item behind it
      Given the factory has current WIP 1 and a review capacity of 3
      And item "P" has an open factory PR and is InReview, waiting on a reviewer
      And item "R" is Queued with its run part-way through, resuming from "green"
      And item "N" is new and Queued
      And items "R" and "N" are in that claim order
      When the scheduler ticks once
      Then item "R" is "InProgress"
      And exactly one cell has started, for item "R"
      And item "N" is "Queued"

    @ac-1
    Scenario: A PR item sent back to address takes its own kept slot, while the PR still waiting on a reviewer lends its slot
      Given the factory has current WIP 2 and a review capacity of 4
      And item "P1" has an open factory PR and is InReview, waiting on a reviewer
      And item "P2" has an open factory PR and is Queued to address requested changes
      And item "B" is new and Queued
      When the scheduler ticks once
      Then items "P2" and "B" are "InProgress"
      And exactly two cells have started, one for each of "P2" and "B"
      And item "P1" is "InReview"

    @ac-1
    Scenario: While the PR still waits on a reviewer, the item in the lent slot carries on across ticks
      Given the factory has current WIP 1 and a review capacity of 3
      And item "P" has an open factory PR and is InReview, waiting on a reviewer
      And item "B" is new and Queued
      When the scheduler ticks once
      And the scheduler ticks once
      And the cell started for item "B" renews its lease
      Then item "B" is "InProgress"
      And item "P" is "InReview"
      And that renewal tells the cell to carry on
      And that renewal doesn't tell the cell to end its claim at the next stage boundary

  Rule: When the review sends the PR item back and no slot is free, the item in the lent slot hands back at its next stage boundary and the PR item is claimed

    @ac-2
    Scenario: The reviewer requesting changes takes the lent slot back at the borrower's next stage boundary
      Given the factory has current WIP 1 and a review capacity of 3
      And item "P" has an open factory PR and is InReview, waiting on a reviewer
      And item "B" is Queued with its run part-way through, resuming from "green"
      When the scheduler ticks once
      Then item "B" is "InProgress"
      When the reviewer requests changes on item "P"'s PR
      And the scheduler ticks once
      And the cell started for item "B" renews its lease
      Then that renewal tells the cell to carry on
      And that renewal tells the cell to end its claim at the next stage boundary
      And item "B" is "InProgress"
      And item "P" is "Queued"
      When green passes and the cell started for item "B" ends its claim at the stage boundary
      And the scheduler ticks once
      Then item "P" is "InProgress"
      And item "B" is "Queued"
      And item "B"'s run resumes from "self-review"

    @ac-2
    Scenario: The slot handed back from a review loan goes to the PR item ahead of a higher-priority item first on the board
      Given the factory has current WIP 1 and a review capacity of 3
      And item "P" has an open factory PR, is InReview waiting on a reviewer, and has priority 5
      And item "B" is Queued with its run part-way through, resuming from "green", and next in line
      And item "N" is new and Queued, has priority 1, and is next in line after "B"
      When the scheduler ticks once
      Then item "B" is "InProgress"
      When the reviewer requests changes on item "P"'s PR
      And the scheduler ticks once
      And green passes and the cell started for item "B" ends its claim at the stage boundary
      And the scheduler ticks once
      Then item "P" is "InProgress"
      And items "B" and "N" are "Queued"

    @ac-2
    Scenario: Until the borrower reaches its next stage boundary, the PR item sent back by its review isn't claimed
      Given the factory has current WIP 1 and a review capacity of 3
      And item "P" has an open factory PR and is InReview, waiting on a reviewer
      And item "B" is Queued with its run part-way through, resuming from "green"
      When the scheduler ticks once
      And the reviewer requests changes on item "P"'s PR
      And the scheduler ticks once
      And the scheduler ticks once
      Then item "B" is "InProgress"
      And item "P" is "Queued"
      And exactly one cell has started, for item "B"

  Rule: A slot lent during a review follows the same limits as one lent during CI

    @ac-3
    Scenario: At capacity, the two slots lent by PRs waiting on reviewers take the new item and the Green item, and the open-pr item isn't claimed
      Given the factory has current WIP 2 and a review capacity of 2
      And item "P1" has an open factory PR and is InReview, waiting on a reviewer
      And item "P2" has an open factory PR and is InReview, waiting on a reviewer
      And item "O" is Queued with its run part-way through, resuming from "open-pr"
      And item "N" is new and Queued
      And item "G" is Queued with its run part-way through, resuming from "green"
      And items "O", "N" and "G" are in that claim order
      When the scheduler ticks once
      Then items "N" and "G" are "InProgress"
      And exactly two cells have started, one for each of "N" and "G"
      And item "O" is "Queued"

    @ac-3
    Scenario: At capacity, an open-pr item first in claim order is passed over for the item behind it, and the other lent slot stays empty
      Given the factory has current WIP 2 and a review capacity of 2
      And item "P1" has an open factory PR and is InReview, waiting on a reviewer
      And item "P2" has an open factory PR and is InReview, waiting on a reviewer
      And item "O" is Queued with its run part-way through, resuming from "open-pr"
      And item "G" is Queued with its run part-way through, resuming from "green"
      And items "O" and "G" are in that claim order
      When the scheduler ticks once
      Then item "G" is "InProgress"
      And exactly one cell has started, for item "G"
      And item "O" is "Queued"

    @ac-3
    Scenario: At capacity, an item in a slot lent during a review whose self-review passes hands back its claim and opens no PR
      Given the factory has current WIP 2 and a review capacity of 2
      And item "P1" has an open factory PR and is InReview, waiting on a reviewer
      And item "P2" has an open factory PR and is InReview, waiting on a reviewer
      And item "R" is Queued with its run part-way through, resuming from "self-review"
      When the scheduler ticks once
      Then item "R" is "InProgress"
      When self-review passes in the cell started for item "R"
      Then that cell ends its claim at the stage boundary
      And item "R" is "Queued"
      And item "R"'s run resumes from "open-pr"
      And no PR has opened for item "R"
      And the factory has 2 open factory PRs

    @ac-3
    Scenario: Below capacity, a slot lent during a review passes over a Start now item, so the loan's recall never tells the Start now cell to hand back
      Given the factory has current WIP 1 and a review capacity of 3
      And item "P" has an open factory PR and is InReview, waiting on a reviewer
      And item "S" is Queued and marked Start now
      And item "B" is Queued with its run part-way through, resuming from "green"
      When the scheduler ticks once
      Then items "S" and "B" are "InProgress"
      When the reviewer requests changes on item "P"'s PR
      And the scheduler ticks once
      And the cell started for item "S" renews its lease
      Then that renewal tells the cell to carry on
      And that renewal doesn't tell the cell to end its claim at the next stage boundary
      When the cell started for item "B" renews its lease
      Then that renewal tells the cell to end its claim at the next stage boundary

    @ac-3
    Scenario: At capacity, a slot lent during a review passes over a Start now item, and the PR item takes back the borrower's slot, not the Start now item's
      Given the factory has current WIP 1 and a review capacity of 1
      And item "P" has an open factory PR and is InReview, waiting on a reviewer
      And item "S" is Queued and marked Start now
      And item "G" is Queued with its run part-way through, resuming from "green"
      When the scheduler ticks once
      Then items "S" and "G" are "InProgress"
      When the reviewer requests changes on item "P"'s PR
      And the scheduler ticks once
      And green passes and the cell started for item "G" ends its claim at the stage boundary
      And the scheduler ticks once
      Then items "P" and "S" are "InProgress"
      And item "G" is "Queued"

  Rule: Lending while CI on a PR runs works as it does today

    @ac-4 @regression
    Scenario: With two open factory PRs both waiting on CI, both slots take the next items in claim order
      Given the factory has current WIP 2 and a review capacity of 4
      And item "P1" has an open factory PR whose head is "c0ffee1", and is Queued at pr-review
      And item "P2" has an open factory PR whose head is "c0ffee2", and is Queued at pr-review
      And the check "ci" is still running on "c0ffee1" and on "c0ffee2"
      And items "A", "B" and "C" are new and Queued, in that claim order
      When the scheduler ticks once
      Then items "A" and "B" are "InProgress"
      And exactly two cells have started, one for each of "A" and "B"
      And items "P1", "P2" and "C" are "Queued"

    @ac-4 @regression
    Scenario: CI on the lender's PR finishing takes the lent slot back at the borrower's next stage boundary
      Given the factory has current WIP 1 and a review capacity of 3
      And item "A" has an open factory PR whose head is "c0ffee1", and is Queued at pr-review
      And the check "ci" is still running on "c0ffee1"
      And item "B" is Queued with its run part-way through, resuming from "green"
      When the scheduler ticks once
      Then item "B" is "InProgress"
      When CI on "c0ffee1" finishes with the check "ci" passed
      And the scheduler ticks once
      And the cell started for item "B" renews its lease
      Then that renewal tells the cell to end its claim at the next stage boundary
      When green passes and the cell started for item "B" ends its claim at the stage boundary
      And the scheduler ticks once
      Then item "A" is "InProgress"
      And item "B" is "Queued"

    @ac-4 @regression
    Scenario: At capacity, a slot lent while CI runs still passes over an open-pr item
      Given the factory has current WIP 2 and a review capacity of 2
      And item "P1" has an open factory PR whose head is "c0ffee1", and is Queued at pr-review
      And item "P2" has an open factory PR whose head is "c0ffee2", and is Queued at pr-review
      And the check "ci" is still running on "c0ffee1" and on "c0ffee2"
      And item "O" is Queued with its run part-way through, resuming from "open-pr"
      And item "G" is Queued with its run part-way through, resuming from "green"
      And items "O" and "G" are in that claim order
      When the scheduler ticks once
      Then item "G" is "InProgress"
      And item "O" is "Queued"
