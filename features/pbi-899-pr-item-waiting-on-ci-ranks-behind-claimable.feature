@pbi-899 @db
Feature: A PR item waiting on CI at address or Green takes the kept slot ahead of one that can be claimed, so the slot stays empty
  Under #711 each item with an open factory PR keeps one WIP slot. When those items outnumber the free slots, the ones
  with work to do now go first, then the ones waiting only on CI, then the ones waiting on a person. #735 lends the
  slot of a PR item Queued at pr-review while CI on its PR's head runs.
  Today a PR item Queued at address or at green while CI on its PR's head still runs counts as one with work to do
  now. So when it comes first in claim order, it takes a free slot ahead of a PR item whose CI has finished. The tick
  can't claim it until its CI finishes, so that slot stays empty, and the PR item that could have been claimed waits.
  With this item, a PR item waiting on CI at address or green ranks with the PR items waiting only on CI, in claim
  order among them: after the ones with work to do now and before the ones waiting on a person. A PR item whose CI
  has finished, passed or failed, takes the slot and is claimed, whatever the two items' claim order.
  Lending at pr-review works as #735 has it. These scenarios don't say whether a slot kept for a PR item waiting on
  CI at address or green is lent.
  A "new" item is one whose run has never started. Every scenario needs Postgres, which each test starts for itself,
  so cells and CI both run them. The board, GitHub, CI and the cells are fakes.

  Background:
    Given the control plane is running with a fake board

  Rule: When PR items keeping slots outnumber the free slots, a PR item whose CI has finished takes a slot ahead of one still waiting on CI at address or green

    @ac-1
    Scenario Outline: A PR item waiting on CI at <stage>, first in claim order, doesn't take the only free slot from one whose CI has passed
      Given the factory has current WIP 1 and a review capacity of 4
      And item "W" has an open factory PR whose head is "c0ffee1", and is Queued at <stage>
      And the check "ci" is still running on "c0ffee1"
      And item "D" has an open factory PR whose head is "c0ffee2", and is Queued at address
      And CI has passed on "c0ffee2"
      And items "W" and "D" are in that claim order
      When the scheduler ticks once
      Then item "D" is "InProgress"
      And exactly one cell has started, for item "D"
      And item "W" is "Queued"

      Examples:
        | stage   |
        | address |
        | green   |

    @ac-1
    Scenario: A PR item whose CI failed has finished waiting too, so it takes the slot ahead of one still waiting on CI at green
      Given the factory has current WIP 1 and a review capacity of 4
      And item "W" has an open factory PR whose head is "c0ffee1", and is Queued at green
      And the check "ci" is still running on "c0ffee1"
      And item "D" has an open factory PR whose head is "c0ffee2", and is Queued at address
      And CI on "c0ffee2" has finished with the check "ci" failed
      And items "W" and "D" are in that claim order
      When the scheduler ticks once
      Then item "D" is "InProgress"
      And exactly one cell has started, for item "D"
      And item "W" is "Queued"

    @ac-1
    Scenario: A PR item with requested changes to address takes the only free slot ahead of one waiting on CI at address
      Given the factory has current WIP 1 and a review capacity of 4
      And item "W" has an open factory PR whose head is "c0ffee1", and is Queued at address
      And the check "ci" is still running on "c0ffee1"
      And item "D" has an open factory PR and is Queued to address requested changes
      And items "W" and "D" are in that claim order
      When the scheduler ticks once
      Then item "D" is "InProgress"
      And exactly one cell has started, for item "D"
      And item "W" is "Queued"

    @ac-1
    Scenario: The PR items that can be claimed take both free slots, before and after the one waiting on CI in claim order
      Given the factory has current WIP 2 and a review capacity of 4
      And item "D1" has an open factory PR whose head is "c0ffee1", and is Queued at address
      And CI has passed on "c0ffee1"
      And item "W" has an open factory PR whose head is "c0ffee2", and is Queued at green
      And the check "ci" is still running on "c0ffee2"
      And item "D2" has an open factory PR whose head is "c0ffee3", and is Queued at address
      And CI has passed on "c0ffee3"
      And items "D1", "W" and "D2" are in that claim order
      When the scheduler ticks once
      Then items "D1" and "D2" are "InProgress"
      And exactly two cells have started, one for each of "D1" and "D2"
      And item "W" is "Queued"

    @ac-1
    Scenario: Two PR items waiting on CI, at address and at green, both come after the one whose CI has finished
      Given the factory has current WIP 1 and a review capacity of 4
      And item "WA" has an open factory PR whose head is "c0ffee1", and is Queued at address
      And item "WG" has an open factory PR whose head is "c0ffee2", and is Queued at green
      And the check "ci" is still running on "c0ffee1" and on "c0ffee2"
      And item "D" has an open factory PR whose head is "c0ffee3", and is Queued at address
      And CI has passed on "c0ffee3"
      And items "WA", "WG" and "D" are in that claim order
      When the scheduler ticks once
      Then item "D" is "InProgress"
      And exactly one cell has started, for item "D"
      And items "WA" and "WG" are "Queued"

  Rule: A PR item waiting on CI at address or green ranks with the PR items waiting only on CI, after those with work to do now and before those waiting on a person

    @ac-2
    Scenario: A PR item waiting on CI at address ranks with one waiting on CI at pr-review, so the one first in claim order takes the only free slot
      Given the factory has current WIP 1 and a review capacity of 4
      And item "L" has an open factory PR whose head is "c0ffee1", and is Queued at pr-review
      And item "W" has an open factory PR whose head is "c0ffee2", and is Queued at address
      And the check "ci" is still running on "c0ffee1" and on "c0ffee2"
      And item "N" is new and Queued
      And items "L", "W" and "N" are in that claim order
      When the scheduler ticks once
      Then item "N" is "InProgress"
      And exactly one cell has started, for item "N"
      And items "L" and "W" are "Queued"

    @ac-2
    Scenario: With all three groups in line, work to do now goes first, then the PR items waiting on CI, and the PR waiting on a reviewer gets no slot
      Given the factory has current WIP 2 and a review capacity of 5
      And item "P" has an open factory PR and is InReview, waiting on a reviewer
      And item "L" has an open factory PR whose head is "c0ffee1", and is Queued at pr-review
      And item "G" has an open factory PR whose head is "c0ffee2", and is Queued at green
      And the check "ci" is still running on "c0ffee1" and on "c0ffee2"
      And item "R" has an open factory PR and is Queued to address requested changes
      And item "N" is new and Queued
      And items "P", "L", "G", "R" and "N" are in that claim order
      When the scheduler ticks once
      Then items "R" and "N" are "InProgress"
      And exactly two cells have started, one for each of "R" and "N"
      And items "L" and "G" are "Queued"
      And item "P" is "InReview"

  Rule: Lending at pr-review works as it does today

    @ac-3 @regression
    Scenario: With two open factory PRs both waiting on CI at pr-review, both slots take the next items in claim order
      Given the factory has current WIP 2 and a review capacity of 4
      And item "P1" has an open factory PR whose head is "c0ffee1", and is Queued at pr-review
      And item "P2" has an open factory PR whose head is "c0ffee2", and is Queued at pr-review
      And the check "ci" is still running on "c0ffee1" and on "c0ffee2"
      And items "A", "B" and "C" are new and Queued, in that claim order
      When the scheduler ticks once
      Then items "A" and "B" are "InProgress"
      And exactly two cells have started, one for each of "A" and "B"
      And items "P1", "P2" and "C" are "Queued"

    @ac-3 @regression
    Scenario: A PR item waiting on CI at pr-review still lends its slot beside one waiting on CI at address
      Given the factory has current WIP 2 and a review capacity of 4
      And item "W" has an open factory PR whose head is "c0ffee1", and is Queued at address
      And item "L" has an open factory PR whose head is "c0ffee2", and is Queued at pr-review
      And the check "ci" is still running on "c0ffee1" and on "c0ffee2"
      And items "N" and "M" are new and Queued, in that claim order
      When the scheduler ticks once
      Then item "N" is "InProgress"
      And exactly one cell has started, for item "N"
      And items "W", "L" and "M" are "Queued"

    @ac-3 @regression
    Scenario: A slot kept for a PR waiting on a reviewer still isn't lent
      Given the factory has current WIP 1 and a review capacity of 4
      And item "P" has an open factory PR and is InReview, waiting on a reviewer
      And item "N" is new and Queued
      When the scheduler ticks once
      Then item "N" is "Queued"
      And no cell has started

    @ac-3 @regression
    Scenario: When CI on the lender's PR finishes and no slot is free, the lent slot is taken back at the borrower's next stage boundary
      Given the factory has current WIP 1 and a review capacity of 3
      And item "A" has an open factory PR whose head is "c0ffee1", and is Queued at pr-review
      And the check "ci" is still running on "c0ffee1"
      And item "B" is Queued with its run part-way through, resuming from "green"
      When the scheduler ticks once
      Then item "B" is "InProgress"
      When CI on "c0ffee1" finishes with the check "ci" passed
      And the scheduler ticks once
      And the cell started for item "B" renews its lease
      Then that renewal tells the cell to carry on
      And that renewal tells the cell to end its claim at the next stage boundary
      When green passes and the cell started for item "B" ends its claim at the stage boundary
      And the scheduler ticks once
      Then item "A" is "InProgress"
      And item "B" is "Queued"
