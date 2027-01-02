@pbi-1699
Feature: Self-review leaves its fixes on the item's branch when it stops without an approval, so the next claim goes on from them
  Self-review ends with a question to the owner when its last round brings no approval, or when the reviewer ends a
  round with DEADLOCK. Today it asks without pushing the commits its fix passes made. The cell is then removed and the
  fixes go with it, so the claim after the owner's answer pays to find and fix the same problems again.
  With this item, the factory pushes those commits before it asks. The question says the fixes are on the branch and
  names the last one, or says they aren't on the branch when the push failed.
  What the question says about the open findings is #677's, so no scenario here covers it.
  Unless a scenario says otherwise, it runs the cell engine against a fake control plane, a fake agent and a repo host
  that is a real git remote, and Self-review has 5 rounds. A quoted short hash such as "aaa1111" is a label for a
  commit; the steps map it to the commit's real hash. "Fix commits" are the commits the fix passes made.

  Rule: When the last round ends with no approval, the fixes are on the branch before the factory asks, and the question names the last one

    Background:
      Given a run for item 1699 whose scenarios were signed off
      And the run's branch on the repo host is at "aaa1111"

    @ac-1
    Scenario: Every round's fix is on the branch when the factory asks
      Given the self-reviewer holds a finding open in every round
      And the fix passes of rounds 1 to 5 commit "bbb0001", "bbb0002", "bbb0003", "bbb0004" and "bbb0005"
      When the cell runs self-review
      Then the factory asks one question, which says Self-review didn't approve in 5 rounds
      And when the factory asked, the branch on the repo host already held every fix commit on top of "aaa1111"
      And the question says the fixes are on the item's branch
      And the question names "bbb0005" as the last fix commit

    @ac-1
    Scenario: Only some rounds led to a fix, and the last rounds' findings were rebutted
      Given the self-reviewer holds a finding open in every round
      And the fix passes of rounds 1 and 2 commit "bbb0001" and "bbb0002"
      And the fix passes of rounds 3 to 5 commit nothing and rebut the finding
      When the cell runs self-review
      Then when the factory asked, the branch on the repo host already held every fix commit on top of "aaa1111"
      And the question says the fixes are on the item's branch
      And the question names "bbb0002" as the last fix commit

    @ac-1
    Scenario: The branch gained someone else's commit during the review, and it stays there beside the fixes
      Given the self-reviewer holds a finding open in every round
      And the fix pass of round 1 commits "bbb0001", and the later ones commit nothing
      And while the self-reviewer reviews, another commit "ccc3333" that changes "src/b.ts" lands on the branch on the repo host
      When the cell runs self-review
      Then when the factory asked, the branch on the repo host already held the change of every fix commit
      And the branch on the repo host holds commit "ccc3333"
      And the question says the fixes are on the item's branch

  Rule: When the reviewer ends a round with DEADLOCK, the fixes are on the branch before the factory asks

    Background:
      Given a run for item 1699 whose scenarios were signed off
      And the run's branch on the repo host is at "aaa1111"

    @ac-2
    Scenario: The fixes of the rounds before the deadlock are on the branch when the factory asks
      Given the self-reviewer holds a finding open in rounds 1 and 2 and ends round 3 with DEADLOCK
      And the fix passes of rounds 1 and 2 commit "bbb0001" and "bbb0002"
      When the cell runs self-review
      Then the factory asks one question, which says Self-review deadlocked
      And when the factory asked, the branch on the repo host already held every fix commit on top of "aaa1111"
      And the question says the fixes are on the item's branch
      And the question names "bbb0002" as the last fix commit

  Rule: After the owner answers, the next claim's Self-review reviews the branch with the fixes in it

    Background:
      Given a run for item 1699 whose scenarios were signed off
      And the run's branch on the repo host is at "aaa1111"

    @ac-3
    Scenario Outline: The next claim's reviewer reads the fixed code after Self-review <stopped>
      Given an earlier claim's Self-review made the fix commits "bbb0001" and "bbb0002", then <stopped> and asked its question
      And that claim's cell was removed
      When the owner answers the question, and the next claim runs Self-review in a new cell
      Then the commit the next claim's self-reviewer first reviews holds "bbb0001" and "bbb0002"
      And the files that reviewer reads hold both fixes

      Examples:
        | stopped           |
        | ran out of rounds |
        | deadlocked        |

  Rule: When the fix passes committed nothing, the factory pushes nothing and the question doesn't mention fixes on the branch

    Background:
      Given a run for item 1699 whose scenarios were signed off
      And the run's branch on the repo host is at "aaa1111"

    # Today's factory pushes nothing when Self-review stops, so these two guard what must stay true.
    @ac-4 @regression
    Scenario: Every finding was rebutted and the rounds ran out
      Given the self-reviewer holds a finding open in every round
      And every fix pass commits nothing and rebuts the finding
      When the cell runs self-review
      Then the factory asks one question, which says Self-review didn't approve in 5 rounds
      And self-review made no push to the repo host
      And the question doesn't say that fixes are on the item's branch

    @ac-4 @regression
    Scenario: Every finding was rebutted and the reviewer ended with DEADLOCK
      Given the self-reviewer holds a finding open in rounds 1 and 2 and ends round 3 with DEADLOCK
      And every fix pass commits nothing and rebuts the finding
      When the cell runs self-review
      Then the factory asks one question, which says Self-review deadlocked
      And self-review made no push to the repo host
      And the question doesn't say that fixes are on the item's branch

  Rule: When the push fails, the factory still asks, and the question says the fixes aren't on the branch

    Background:
      Given a run for item 1699 whose scenarios were signed off
      And the run's branch on the repo host is at "aaa1111"

    @ac-5
    Scenario: The repo host declines the push after the last round
      Given the self-reviewer holds a finding open in every round
      And the fix passes of rounds 1 and 2 commit "bbb0001" and "bbb0002"
      And the fix passes of rounds 3 to 5 commit nothing and rebut the finding
      And the repo host declines every push to the branch by a repository rule
      When the cell runs self-review
      Then the factory asks one question, which says Self-review didn't approve in 5 rounds
      And the question says the fixes aren't on the item's branch
      And the question doesn't say that fixes are on the item's branch
      And the run's branch on the repo host hasn't moved from "aaa1111"

    @ac-5
    Scenario: The repo host declines the push after a deadlock
      Given the self-reviewer holds a finding open in rounds 1 and 2 and ends round 3 with DEADLOCK
      And the fix passes of rounds 1 and 2 commit "bbb0001" and "bbb0002"
      And the repo host declines every push to the branch by a repository rule
      When the cell runs self-review
      Then the factory asks one question, which says Self-review deadlocked
      And the question says the fixes aren't on the item's branch
      And the question doesn't say that fixes are on the item's branch
      And the run's branch on the repo host hasn't moved from "aaa1111"

  Rule: Spec §6 says the fixes are pushed before the item goes to Needs input

    Scenario: The self-review row of spec §6's stage table says so
      When a reader reads the self-review row of the stage table in spec §6 of the design spec
      Then the row says the fixes made so far are pushed to the item's branch before the item goes to Needs input

  Rule: The worker says at startup that a Self-review that runs out of rounds leaves its fixes on the branch

    Scenario: One of the worker's start lines says so and ends with this item's number
      When the worker starts
      Then exactly one line it prints as it starts says that a Self-review that runs out of rounds leaves its fixes on the item's branch
      And that line ends with "(#1699)"
