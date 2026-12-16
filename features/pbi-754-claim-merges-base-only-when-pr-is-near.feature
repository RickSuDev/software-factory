@pbi-754
Feature: A claim merges the base only when the item has a PR open, is about to open one, or waited on a red base
  Today every claim starts by merging the item's base into its branch and pushing the result. So each time
  "main" moves, every claimed branch gets a merge commit and CI runs on it again, even on a branch with no PR
  whose stages won't need the base for hours. With this item, a claim at Red, Green or Self-review on an item
  with no PR open leaves the branch as it is: it makes no merge commit and pushes nothing before the stage runs.
  The claim still merges the base, as today, when the item is claimed at Open PR, when the item has a PR open,
  or when the item waited on a red base and is claimed again once the base goes green. In that last case the
  fix reaches the branch. A conflict the merge agent can't resolve still sends the item to Needs input.
  In every scenario the item's base is "main". The branch last merged "main" at commit "b4se001", and "main" has
  since moved on to commit "b4se002". The cell engine runs against a fake control plane, GitHub, agent and repo.
  The claim at Open PR, a claim with a PR open and the claim after a red base all merge today, so the scenarios
  that only check those cases are tagged @regression. The scenarios that set them beside a claim that must not
  merge fail until the change is built.

  Rule: A claim at Red, Green or Self-review on an item with no PR open doesn't merge the base or push

    @ac-1
    Scenario Outline: A claim at <stage> with no PR open leaves the branch as it was before the stage runs
      Given an item with no PR open is claimed at the <stage> stage
      And "main" has moved on to commit "b4se002"
      When the cell runs the claim
      Then when the <stage> stage begins, the item's branch has no new merge commit
      And when the <stage> stage begins, the branch doesn't hold commit "b4se002" of "main"
      And nothing was pushed to the item's branch before the <stage> stage began

      Examples:
        | stage       |
        | red         |
        | green       |
        | self-review |

    @ac-1
    Scenario: A base that would conflict with the branch runs no merge agent when no PR is open
      Given an item with no PR open is claimed at the green stage
      And "main" has moved on to commit "b4se002", which conflicts with the branch in "src/app.ts"
      When the cell runs the claim
      Then no "merge" attempt is recorded for the claim
      And the item is not blocked
      And the green stage runs on the branch as it was before the claim

    @ac-1
    Scenario: An item answered on a question that wasn't about a red base doesn't merge when claimed again with no PR open
      Given an item with no PR open waits in Needs input at the green stage on the question "Which config file wins?"
      And "main" has moved on to commit "b4se002"
      When the owner answers the item's question
      And the cell claims the item again at the green stage
      Then when the green stage begins, the item's branch has no new merge commit
      And nothing was pushed to the item's branch before the green stage began

  Rule: A claim at Open PR merges the base before the PR opens

    @ac-2 @regression
    Scenario: A claim at Open PR makes the branch's head a merge of the base's head
      Given an item with no PR open is claimed at the open-pr stage
      And "main" has moved on to commit "b4se002"
      When the cell runs the claim
      Then when the open-pr stage begins, the item's branch head is a merge commit
      And one of that merge's parents is commit "b4se002" of "main"

    @ac-2 @regression
    Scenario: A claim at Open PR whose base conflicts has the merge agent resolve it before the PR opens
      Given an item with no PR open is claimed at the open-pr stage
      And "main" has moved on to commit "b4se002", which conflicts with the branch in "src/app.ts"
      And the merge agent resolves the conflict in "src/app.ts" and commits the merge
      When the cell runs the claim
      Then the "merge" attempt ends as passed
      And when the open-pr stage begins, one of the branch head's parents is commit "b4se002" of "main"

    @ac-2 @ac-1
    Scenario: Of two items with no PR open, only the one claimed at Open PR merges the moved base
      Given item 482 with no PR open is claimed at the open-pr stage
      And item 483 with no PR open is claimed at the self-review stage
      And "main" has moved on to commit "b4se002"
      When the cells run both claims
      Then when item 482's open-pr stage begins, its branch head is a merge with commit "b4se002" of "main" as a parent
      And when item 483's self-review stage begins, its branch has no new merge commit

  Rule: A claim on an item with a PR open merges the base, as today

    @ac-3 @regression
    Scenario Outline: A claim at <stage> with a PR open merges the moved base before the stage runs
      Given an item with PR 57 open is claimed at the <stage> stage
      And "main" has moved on to commit "b4se002"
      When the cell runs the claim
      Then when the <stage> stage begins, the item's branch head is a merge commit
      And one of that merge's parents is commit "b4se002" of "main"

      Examples:
        | stage     |
        | green     |
        | pr-review |
        | address   |

    @ac-3 @ac-1
    Scenario: At Green, the claim merges the base for an item with a PR open and not for one without
      Given item 482 with PR 57 open is claimed at the green stage
      And item 483 with no PR open is claimed at the green stage
      And "main" has moved on to commit "b4se002"
      When the cells run both claims
      Then when item 482's green stage begins, its branch holds commit "b4se002" of "main"
      And when item 483's green stage begins, its branch doesn't hold commit "b4se002" of "main"

  Rule: An item with no PR open that waited on a red base merges the base when claimed again, so the fix reaches it

    @ac-4 @regression
    Scenario: An item that waited on a red base merges the green base when it's claimed again
      Given an item with no PR open waits in Needs input at the green stage on a question saying the base fails in the cell at commit "b4se001"
      And commit "b4se002" of "main" fixes the test "parses the config"
      And CI passes on commit "b4se002" of "main"
      When the factory re-queues the item after the base passed
      And the cell claims the item again at the green stage
      Then when the green stage begins, the item's branch holds commit "b4se002" of "main"
      And the test "parses the config" passes on the item's branch

    @ac-4 @regression
    Scenario: An item that waited on a red base at Self-review merges the green base when it's claimed again
      Given an item with no PR open waits in Needs input at the self-review stage on a question saying the base fails in the cell at commit "b4se001"
      And CI passes on commit "b4se002" of "main"
      When the factory re-queues the item after the base passed
      And the cell claims the item again at the self-review stage
      Then when the self-review stage begins, the item's branch holds commit "b4se002" of "main"

    @ac-4 @ac-1
    Scenario: Only the item that waited on a red base merges the base when both are claimed again at Green
      Given item 482 with no PR open waits in Needs input at the green stage on a question saying the base fails in the cell at commit "b4se001"
      And item 483 with no PR open waits in Needs input at the green stage on the question "Which config file wins?"
      And CI passes on commit "b4se002" of "main"
      When the factory re-queues item 482 after the base passed
      And the owner answers item 483's question
      And the cells claim both items again at the green stage
      Then when item 482's green stage begins, its branch holds commit "b4se002" of "main"
      And when item 483's green stage begins, its branch doesn't hold commit "b4se002" of "main"

  Rule: A conflict at Open PR that the merge agent can't resolve sends the item to Needs input, as today

    @ac-5 @regression
    Scenario: Conflict markers the agent leaves at Open PR send the item to Needs input with the file's path
      Given an item with no PR open is claimed at the open-pr stage
      And "main" has moved on to commit "b4se002", which conflicts with the branch in "src/app.ts"
      And the merge agent leaves conflict markers in "src/app.ts"
      When the cell runs the claim
      Then the item moves to Needs input with the question "Merging main left conflicts in: src/app.ts"
      And the conflict markers are not committed to the branch
      And no PR is opened for the item

    @ac-5 @regression
    Scenario: A merge the agent abandons at Open PR sends the item to Needs input
      Given an item with no PR open is claimed at the open-pr stage
      And "main" has moved on to commit "b4se002", which conflicts with the branch in "src/app.ts"
      And the merge agent aborts the merge and commits without merging "main"
      When the cell runs the claim
      Then the item moves to Needs input with the question "Merging main left conflicts in: src/app.ts"
      And no PR is opened for the item
