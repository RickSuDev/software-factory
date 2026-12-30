@pbi-1340 @db
Feature: The scheduler passes over an item whose PR has already merged at every stage, so a merge by hand doesn't cost failed attempts
  A person may merge an item's PR while the item waits to be claimed. Since #596 the scheduler passes over such an item
  when its next stage is address or pr-review. At any other stage it still claims the item: a cell starts and records
  attempts for work that is already on main. An item can wait with a PR at Open PR, for example after CI on the PR's
  head ran past its claim, or at Green, which Open PR and PR review can send it back to.
  With this item, the scheduler checks the PR of every item it could claim, whatever stage the item resumes at. If the
  PR has merged, no cell starts, no attempt is recorded, the item keeps no WIP slot, and the scheduler logs why it
  passed the item over. An item whose run records no PR, or whose PR can't be read, is claimed as before.
  In every scenario the review capacity is high enough that it holds no claim back, CI on every PR's head has finished,
  and main is green, so an item is passed over only because of its PR's state. A PR that a person merged is merged on
  GitHub only: the factory hasn't recorded the merge yet. The board, GitHub, CI and the cells are fakes.

  Background:
    Given the control plane is running with a fake board

  Rule: An item Queued at Open PR whose PR has merged is not claimed, keeps no WIP slot, and is named in the log

    @ac-1
    Scenario: An item at Open PR whose PR merged starts no cell and records no attempt
      Given the factory has current WIP 2 and a review capacity of 4
      And item "M" has PR 57 open and is Queued at open-pr
      And a person has since merged PR 57
      When the scheduler ticks once
      Then no cell has started for item "M"
      And item "M" is not "InProgress"
      And no attempt is recorded for item "M" since it was Queued at open-pr

    @ac-1
    Scenario: The scheduler logs one line that says which item it passed over, for which PR, and that the PR merged
      Given the factory has current WIP 2 and a review capacity of 4
      And item "M" has PR 57 open and is Queued at open-pr
      And a person has since merged PR 57
      When the scheduler ticks once
      Then the scheduler has logged exactly one line that names item "M", and it names PR 57 and says the PR merged

    @ac-1
    Scenario: The item whose PR merged keeps no WIP slot, so every slot goes to other items
      Given the factory has current WIP 2 and a review capacity of 4
      And item "M" has PR 57 open and is Queued at open-pr
      And a person has since merged PR 57
      And item "A" is new and Queued
      And item "B" is new and Queued
      And items "M", "A" and "B" are in that claim order
      When the scheduler ticks once
      Then item "A" is "InProgress"
      And item "B" is "InProgress"
      And no cell has started for item "M"

    @ac-1
    Scenario: Of two items at Open PR, only the one whose PR is still open is claimed
      Given the factory has current WIP 2 and a review capacity of 4
      And item "M" has PR 57 open and is Queued at open-pr
      And a person has since merged PR 57
      And item "O" has PR 59 open and is Queued at open-pr
      And PR 59 is still open
      And items "M" and "O" are in that claim order
      When the scheduler ticks once
      Then item "O" is "InProgress"
      And exactly one cell has started, for item "O"
      And no attempt is recorded for item "M" since it was Queued at open-pr

    @ac-1
    Scenario: An item at Open PR whose PR merged isn't claimed on a later tick either
      Given the factory has current WIP 2 and a review capacity of 4
      And item "M" has PR 57 open and is Queued at open-pr
      And a person has since merged PR 57
      When the scheduler ticks three times
      Then no cell has started for item "M"
      And no attempt is recorded for item "M" since it was Queued at open-pr

  Rule: An item Queued at Green, or at another stage before Open PR, whose PR has merged is not claimed

    @ac-2
    Scenario Outline: An item at <stage> whose PR merged starts no cell and records no attempt
      Given the factory has current WIP 2 and a review capacity of 4
      And item "M" has PR 57 open and is Queued at <stage>
      And a person has since merged PR 57
      When the scheduler ticks once
      Then no cell has started for item "M"
      And item "M" is not "InProgress"
      And no attempt is recorded for item "M" since it was Queued at <stage>

      Examples:
        | stage       |
        | green       |
        | red         |
        | self-review |

  Rule: The only free WIP slot goes to the next ready item, not to the item at Open PR whose PR has merged

    @ac-3
    Scenario: With one WIP slot free, the item behind the one whose PR merged is claimed
      Given the factory has current WIP 1 and a review capacity of 4
      And item "M" has PR 57 open and is Queued at open-pr
      And a person has since merged PR 57
      And item "A" is new and Queued
      And items "M" and "A" are in that claim order
      When the scheduler ticks once
      Then item "A" is "InProgress"
      And exactly one cell has started, for item "A"

    @ac-3
    Scenario: With one WIP slot free, two items whose PRs merged are both passed over for the item behind them
      Given the factory has current WIP 1 and a review capacity of 4
      And item "M" has PR 57 open and is Queued at open-pr
      And a person has since merged PR 57
      And item "N" has PR 58 open and is Queued at open-pr
      And a person has since merged PR 58
      And item "A" is new and Queued
      And items "M", "N" and "A" are in that claim order
      When the scheduler ticks once
      Then item "A" is "InProgress"
      And exactly one cell has started, for item "A"

  Rule: An item in Needs input at Open PR whose question was answered and whose PR has merged is not claimed

    @ac-4
    Scenario: An answered item at Open PR whose PR merged starts no cell
      Given the factory has current WIP 2 and a review capacity of 4
      And item "Q" has PR 61 open and is in NeedsInput at open-pr with its question answered
      And a person has since merged PR 61
      When the scheduler ticks once
      Then no cell has started for item "Q"
      And item "Q" is not "InProgress"

    @ac-4
    Scenario: Of two answered items at Open PR, only the one whose PR is still open is claimed
      Given the factory has current WIP 2 and a review capacity of 4
      And item "Q" has PR 61 open and is in NeedsInput at open-pr with its question answered
      And a person has since merged PR 61
      And item "O" has PR 59 open and is in NeedsInput at open-pr with its question answered
      And PR 59 is still open
      When the scheduler ticks once
      Then item "O" is "InProgress"
      And exactly one cell has started, for item "O"

  Rule: An item Queued at Open PR whose run records no PR is claimed as before

    @ac-5 @regression
    Scenario: An item that reaches Open PR with no PR yet is claimed into a free slot and runs Open PR
      Given the factory has current WIP 2 and a review capacity of 4
      And item "P" is Queued at open-pr and its run records no PR
      When the scheduler ticks once
      Then item "P" is "InProgress"
      And exactly one cell has started, for item "P"
      And the cell for item "P" runs the stage "open-pr"

    @ac-5 @ac-1
    Scenario: An item with no PR is claimed on the same tick that passes over one whose PR merged
      Given the factory has current WIP 2 and a review capacity of 4
      And item "M" has PR 57 open and is Queued at open-pr
      And a person has since merged PR 57
      And item "P" is Queued at open-pr and its run records no PR
      When the scheduler ticks once
      Then item "P" is "InProgress"
      And exactly one cell has started, for item "P"

  Rule: An item Queued at Open PR whose PR can't be read is claimed as before

    @ac-6 @regression
    Scenario: An item at Open PR whose PR state can't be read is claimed into a free slot and runs Open PR
      Given the factory has current WIP 2 and a review capacity of 4
      And item "U" has PR 60 open and is Queued at open-pr
      And GitHub fails every read of PR 60's state
      When the scheduler ticks once
      Then item "U" is "InProgress"
      And exactly one cell has started, for item "U"
      And the cell for item "U" runs the stage "open-pr"

    @ac-6 @ac-1
    Scenario: A failed read of one item's PR doesn't stop the scheduler passing over another whose PR merged
      Given the factory has current WIP 2 and a review capacity of 4
      And item "U" has PR 60 open and is Queued at open-pr
      And GitHub fails every read of PR 60's state
      And item "M" has PR 57 open and is Queued at open-pr
      And a person has since merged PR 57
      And items "U" and "M" are in that claim order
      When the scheduler ticks once
      Then item "U" is "InProgress"
      And exactly one cell has started, for item "U"
      And no attempt is recorded for item "M" since it was Queued at open-pr

  Rule: The worker's start lines say that the scheduler passes over an item whose PR has merged at every stage

    @ac-7
    Scenario: One start line says that an item whose PR has merged is passed over at every stage
      When the worker prints its start lines
      Then exactly one start line says the scheduler passes over an item whose PR has merged at every stage
