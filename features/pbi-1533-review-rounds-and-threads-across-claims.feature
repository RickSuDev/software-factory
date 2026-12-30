@pbi-1533
Feature: A claim's PR review follows on from earlier claims' reviews, whichever first line they open with
  The factory reads its last round from the first line of its own reviews on the PR. This item changes that line, and a
  PR may already hold reviews with the old one, "The factory's PR review, round 2, at <commit>: ...". Rounds carry on
  from both. A thread an earlier claim opened is listed in the next review like any other the reviewer still holds.
  Every scenario runs the engine against a fake control plane, a fake agent and a fake repo host. A "claim" is one
  cell's run of the item. A "round" is one review by the PR reviewer.

  Background:
    Given a run for item 482 whose scenarios were signed off and whose PR is open
    And the repo's trusted bot is "factory[bot]"
    And CI passes on every commit unless a scenario says otherwise

  Rule: A new review's round is one more than the highest round of the factory's earlier reviews

    @ac-9
    Scenario Outline: Earlier reviews that open with <first lines>
      Given earlier claims posted the factory's PR reviews on the PR, in this order:
        | round | first line |
        | 1     | <first>    |
        | 2     | <second>   |
        | 3     | <third>    |
      And the PR reviewer finds nothing on its first review
      When the cell runs from the PR review
      Then the first review's body in this claim opens with "Approved" and says "round 4"

      Examples:
        | first lines               | first | second | third |
        | the old first line        | old   | old    | old   |
        | the new first line        | new   | new    | new   |
        | the old, then the new one | old   | new    | new   |

    @ac-9
    Scenario Outline: The highest round counts, not the last one posted, with the <line> first line
      Given earlier claims posted the factory's PR reviews on the PR, in this order:
        | round | first line |
        | 10    | <line>     |
        | 9     | <line>     |
      And the PR reviewer finds nothing on its first review
      When the cell runs from the PR review
      Then the first review's body in this claim opens with "Approved" and says "round 11"

      Examples:
        | line |
        | old  |
        | new  |

    @ac-9
    Scenario: A person's review that copies the new first line doesn't move the round on
      Given earlier claims posted the factory's PR reviews on the PR, in this order:
        | round | first line |
        | 1     | new        |
      And a trusted person posted a review on the PR that opens with the new first line for round 7
      And the PR reviewer finds nothing on its first review
      When the cell runs from the PR review
      Then the first review's body in this claim opens with "Approved" and says "round 2"

  Rule: A thread an earlier claim opened is listed after the new findings, linked to its comment

    @ac-3
    Scenario: An earlier claim's thread is listed after this claim's new finding
      Given an earlier claim's PR review left an open thread in the layout, titled "The total leaves out the VAT", on line 12 of "src/totals.ts"
      And the PR reviewer holds that thread on its first review, and reports a finding in the layout, titled "No test covers a total of zero", on line 20 of "src/totals.test.ts"
      And the PR addresser fixes both with a new commit
      And the PR reviewer finds both fixed on its second review, with no new finding
      When the cell runs from the PR review
      Then the first review's body in this claim lists "No test covers a total of zero" and then "The total leaves out the VAT"
      And "The total leaves out the VAT" in that body links to the comment the earlier claim's review opened
