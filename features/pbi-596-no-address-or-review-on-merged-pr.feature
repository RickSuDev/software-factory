@pbi-596 @db
Feature: The scheduler never starts address or PR review on an item whose PR has already merged
  When a reviewer asks for changes on an InReview item's PR, the poller sends the item back to address, and it waits
  Queued until the scheduler claims it. An item can also wait Queued at pr-review, for example after address ended
  its claim while CI on its fix ran. If a person merges the PR while the item waits, today the scheduler still claims
  it. A cell starts and an attempt is recorded for address or PR review on work that is already on main.
  With this item, before it claims an item whose next stage is address or pr-review, the scheduler reads the item's
  PR. If the PR has merged, it starts no cell for the item and records no attempt. If the PR was closed without a
  merge, it starts no cell either. The poller then moves the merged item to Accepted, as it does for a merged PR
  today. An item whose PR is still open is claimed as today. If the scheduler can't read the PR's state, it claims
  the item as today and doesn't hold it back.
  In every scenario the review capacity is high enough that it holds no claim back, and CI on every PR's head has
  finished, so no item is passed over to wait on CI. Every scenario needs Postgres, which each test starts for
  itself, so cells and CI both run them. The board, GitHub, CI and the cells are fakes.

  Background:
    Given the control plane is running with a fake board

  Rule: An item sent back to address whose PR has since merged is not claimed, and no attempt is recorded for it

    @ac-1
    Scenario: An item a review sent back to address, whose PR then merged, starts no cell
      Given the factory has current WIP 2 and a review capacity of 4
      And item "M" was InReview with PR 57 open when a trusted review asked for changes, so it is Queued at address
      And a person has since merged PR 57
      When the scheduler ticks once
      Then no cell has started for item "M"
      And item "M" is not "InProgress"
      And no attempt is recorded for item "M" since it went back to address

    @ac-1
    Scenario: An item at address whose PR merged is passed over, and the next item in claim order is claimed
      Given the factory has current WIP 2 and a review capacity of 4
      And item "M" was InReview with PR 57 open when a trusted review asked for changes, so it is Queued at address
      And a person has since merged PR 57
      And item "A" is new and Queued
      And items "M" and "A" are in that claim order
      When the scheduler ticks once
      Then item "A" is "InProgress"
      And exactly one cell has started, for item "A"
      And no attempt is recorded for item "M" since it went back to address

    @ac-1
    Scenario: An item at address whose PR merged is not claimed on a later tick either
      Given the factory has current WIP 2 and a review capacity of 4
      And item "M" was InReview with PR 57 open when a trusted review asked for changes, so it is Queued at address
      And a person has since merged PR 57
      When the scheduler ticks three times
      Then no cell has started for item "M"
      And no attempt is recorded for item "M" since it went back to address

  Rule: An item waiting for PR review whose PR has merged is not claimed, and no attempt is recorded for it

    @ac-2
    Scenario: An item Queued at pr-review whose PR merged starts no cell
      Given the factory has current WIP 2 and a review capacity of 4
      And item "M" has PR 57 open and is Queued at pr-review
      And CI has passed on the head of PR 57
      And a person has since merged PR 57
      When the scheduler ticks once
      Then no cell has started for item "M"
      And item "M" is not "InProgress"
      And no attempt is recorded for item "M" since it was Queued at pr-review

    @ac-2
    Scenario: An item at pr-review whose PR merged is passed over, and the next item in claim order is claimed
      Given the factory has current WIP 2 and a review capacity of 4
      And item "M" has PR 57 open and is Queued at pr-review
      And CI has passed on the head of PR 57
      And a person has since merged PR 57
      And item "A" is new and Queued
      And items "M" and "A" are in that claim order
      When the scheduler ticks once
      Then item "A" is "InProgress"
      And exactly one cell has started, for item "A"
      And no attempt is recorded for item "M" since it was Queued at pr-review

  Rule: An item at address whose PR was closed without a merge is not claimed

    @ac-3
    Scenario: An item sent back to address whose PR was then closed unmerged starts no cell
      Given the factory has current WIP 2 and a review capacity of 4
      And item "C" was InReview with PR 58 open when a trusted review asked for changes, so it is Queued at address
      And a person has since closed PR 58 without merging it
      When the scheduler ticks once
      Then no cell has started for item "C"
      And item "C" is not "InProgress"

    @ac-3
    Scenario: An item at address whose PR was closed unmerged is passed over, and the next item in claim order is claimed
      Given the factory has current WIP 2 and a review capacity of 4
      And item "C" was InReview with PR 58 open when a trusted review asked for changes, so it is Queued at address
      And a person has since closed PR 58 without merging it
      And item "A" is new and Queued
      And items "C" and "A" are in that claim order
      When the scheduler ticks once
      Then item "A" is "InProgress"
      And exactly one cell has started, for item "A"

  Rule: An item the scheduler passed over because its PR merged moves to Accepted when the poller next reads the board

    @ac-4
    Scenario: An item at address whose PR merged reaches Accepted without a cell ever starting for it
      Given the factory has current WIP 2 and a review capacity of 4
      And item "M" was InReview with PR 57 open when a trusted review asked for changes, so it is Queued at address
      And a person has since merged PR 57 as commit "m3rge01"
      And the scheduler has ticked once
      When the poller runs once
      Then the factory holds item "M" in state "Accepted"
      And item "M"'s run records commit "m3rge01" as its merge
      And no cell has ever started for item "M" since it went back to address

    @ac-4
    Scenario: An item at pr-review whose PR merged reaches Accepted without a cell ever starting for it
      Given the factory has current WIP 2 and a review capacity of 4
      And item "M" has PR 57 open and is Queued at pr-review
      And CI has passed on the head of PR 57
      And a person has since merged PR 57 as commit "m3rge01"
      And the scheduler has ticked once
      When the poller runs once
      Then the factory holds item "M" in state "Accepted"
      And no cell has ever started for item "M" since it was Queued at pr-review

  Rule: An item at address whose PR is still open is claimed, as today

    @ac-5 @regression
    Scenario: An item sent back to address with its PR still open is claimed into a free slot
      Given the factory has current WIP 2 and a review capacity of 4
      And item "O" was InReview with PR 59 open when a trusted review asked for changes, so it is Queued at address
      And PR 59 is still open
      When the scheduler ticks once
      Then item "O" is "InProgress"
      And exactly one cell has started, for item "O"
      And the cell for item "O" runs the stage "address"

    @ac-5 @ac-1
    Scenario: Of two items sent back to address, only the one whose PR is still open is claimed
      Given the factory has current WIP 2 and a review capacity of 4
      And item "M" was InReview with PR 57 open when a trusted review asked for changes, so it is Queued at address
      And a person has since merged PR 57
      And item "O" was InReview with PR 59 open when a trusted review asked for changes, so it is Queued at address
      And PR 59 is still open
      And items "M" and "O" are in that claim order
      When the scheduler ticks once
      Then item "O" is "InProgress"
      And exactly one cell has started, for item "O"
      And no attempt is recorded for item "M" since it went back to address

  Rule: When the scheduler can't read a PR's state, it claims the item, as today

    @ac-6 @regression
    Scenario: An item at address whose PR state can't be read is claimed into a free slot
      Given the factory has current WIP 2 and a review capacity of 4
      And item "U" was InReview with PR 60 open when a trusted review asked for changes, so it is Queued at address
      And GitHub fails every read of PR 60's state
      When the scheduler ticks once
      Then item "U" is "InProgress"
      And exactly one cell has started, for item "U"
      And the cell for item "U" runs the stage "address"

    @ac-6 @regression
    Scenario: An item at pr-review whose PR state can't be read is claimed into a free slot
      Given the factory has current WIP 2 and a review capacity of 4
      And item "U" has PR 60 open and is Queued at pr-review
      And CI has passed on the head of PR 60
      And GitHub fails every read of PR 60's state
      When the scheduler ticks once
      Then item "U" is "InProgress"
      And exactly one cell has started, for item "U"

    @ac-6 @ac-1
    Scenario: A failed read on one item's PR doesn't stop the scheduler passing over another whose PR merged
      Given the factory has current WIP 2 and a review capacity of 4
      And item "M" was InReview with PR 57 open when a trusted review asked for changes, so it is Queued at address
      And a person has since merged PR 57
      And item "U" was InReview with PR 60 open when a trusted review asked for changes, so it is Queued at address
      And GitHub fails every read of PR 60's state
      And items "U" and "M" are in that claim order
      When the scheduler ticks once
      Then item "U" is "InProgress"
      And exactly one cell has started, for item "U"
      And no attempt is recorded for item "M" since it went back to address
