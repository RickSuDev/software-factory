@pbi-1577
Feature: A passed Definition of Done line is judged again only on what changed since it passed
  A judged line is a Definition of Done line with no command, no CI check and no section of the PR body: the cell asks
  an agent, the judge, whether the branch meets it. Today the judge reads the whole branch again at every check in a
  run, though an earlier check already passed most of that work.
  With this item, the cell puts the changes to judge in the judge's prompt. A line with no earlier pass to rest on gets
  the whole branch diff. A line whose newest verdict in the run is a pass gets only what the item changed since the
  commit it passed at, and when the item changed nothing since, it passes with no ask at all. A line that fails on the
  new changes alone is asked about a second time, as today, now with the whole branch diff.
  "The whole branch diff" is everything the item's branch changed since it left the base. It never holds a change that
  came only from the base. "The base" is the branch the item's PR merges into.
  These scenarios run the cell engine on a scratch repo, with a fake control plane, a fake judge and a fake repo host.
  The judge passes every line a scenario doesn't say otherwise about. Each commit's change is a line of text of its
  own, so a scenario can tell which changes a prompt holds. "The prompt for line 3" is the first one in the check under
  test that asks about line 3, and "the second prompt for line 3" is the next one in that check.

  Background:
    Given a scratch repo whose Definition of Done has these numbered lines:
      | line | text                                               |
      | 1    | Tests pass. `run: npm test`                        |
      | 2    | CI passes. `ci: ci`                                |
      | 3    | The spec describes any behaviour this change adds. |
      | 4    | The diff holds no real credential.                 |
    And the item's commit "first" adds the text "retry after five seconds" to "src/retry.txt"

  Rule: A line with no earlier verdict in the run is judged on the whole branch diff

    @ac-1
    Scenario: The first check in a run gives the judge every change the item made
      Given the item's commit "second" adds the text "give up after three tries" to "src/limit.txt"
      And no Definition of Done line has a verdict in the run yet
      When the cell's next Definition of Done check runs at "second"
      Then the prompt for line 3 holds the change "retry after five seconds"
      And the prompt for line 3 holds the change "give up after three tries"
      And the prompt for line 4 holds the change "retry after five seconds"
      And the prompt for line 4 holds the change "give up after three tries"

    @ac-1
    Scenario: The whole branch diff leaves out what a merge of the base brought in
      Given the base gains the text "a change from another item" in "src/other.txt"
      And the base is merged cleanly into the item's branch as commit "merged"
      And no Definition of Done line has a verdict in the run yet
      When the cell's next Definition of Done check runs at "merged"
      Then the prompt for line 3 holds the change "retry after five seconds"
      And the prompt for line 3 doesn't hold the change "a change from another item"

  Rule: A line whose newest verdict is a pass is judged only on what the item changed since that commit

    @ac-2
    Scenario Outline: A later commit is judged on its own changes at <stage>
      Given lines 3 and 4 passed at commit "first" earlier in the run
      And the item's commit "second" adds the text "give up after three tries" to "src/limit.txt"
      When the cell's next Definition of Done check runs at "second" in <stage>
      Then the prompt for line 3 holds the change "give up after three tries"
      And the prompt for line 3 names commit "first" and says the work up to it already passed
      And the prompt for line 3 doesn't hold the change "retry after five seconds"
      And line 3 is recorded as passed at commit "second"

      Examples:
        | stage     |
        | Green     |
        | Open PR   |
        | PR review |
        | Address   |

    @ac-2
    Scenario: The newest pass counts, not the first one
      Given line 3 passed at commit "first" earlier in the run
      And the item's commit "second" adds the text "give up after three tries" to "src/limit.txt"
      And line 3 passed at commit "second" earlier in the run
      And the item's commit "third" adds the text "log each retry" to "src/log.txt"
      When the cell's next Definition of Done check runs at "third"
      Then the prompt for line 3 holds the change "log each retry"
      And the prompt for line 3 names commit "second" and says the work up to it already passed
      And the prompt for line 3 doesn't hold the change "retry after five seconds"
      And the prompt for line 3 doesn't hold the change "give up after three tries"

    @ac-2
    Scenario: A pass after an earlier fail counts
      Given line 3 failed at commit "first" earlier in the run
      And the item's commit "second" adds the text "give up after three tries" to "src/limit.txt"
      And line 3 passed at commit "second" earlier in the run
      And the item's commit "third" adds the text "log each retry" to "src/log.txt"
      When the cell's next Definition of Done check runs at "third"
      Then the prompt for line 3 holds the change "log each retry"
      And the prompt for line 3 doesn't hold the change "give up after three tries"

    @ac-2
    Scenario: A check in between that recorded only the CI line doesn't hide the pass
      Given lines 3 and 4 passed at commit "first" earlier in the run
      And the item's commit "second" adds the text "give up after three tries" to "src/limit.txt"
      And a check at commit "second" then recorded a verdict on line 2 alone
      And the item's commit "third" adds the text "log each retry" to "src/log.txt"
      When the cell's next Definition of Done check runs at "third"
      Then the prompt for line 3 holds the change "give up after three tries"
      And the prompt for line 3 holds the change "log each retry"
      And the prompt for line 3 names commit "first" and says the work up to it already passed
      And the prompt for line 3 doesn't hold the change "retry after five seconds"

    @ac-2 @ac-6
    Scenario: Lines with different newest verdicts each get their own changes in the same check
      Given line 3 failed at commit "first" earlier in the run
      And line 4 passed at commit "first" earlier in the run
      And the item's commit "second" adds the text "give up after three tries" to "src/limit.txt"
      When the cell's next Definition of Done check runs at "second"
      Then the prompt for line 3 holds the change "retry after five seconds"
      And the prompt for line 3 holds the change "give up after three tries"
      And the prompt for line 4 holds the change "give up after three tries"
      And the prompt for line 4 doesn't hold the change "retry after five seconds"

  Rule: A line passes on its earlier verdict, with no ask, when the item changed nothing since

    @ac-3
    Scenario: A clean merge of the base asks the judge nothing
      Given lines 3 and 4 passed at commit "first" earlier in the run
      And the base gains the text "a change from another item" in "src/other.txt"
      And the base is merged cleanly into the item's branch as commit "merged"
      When the cell's next Definition of Done check runs at "merged"
      Then the judge gets no prompt for line 3 or line 4 in that check
      And line 3 is recorded as passed at commit "merged" with a reason that names commit "first"
      And line 4 is recorded as passed at commit "merged" with a reason that names commit "first"

    @ac-3
    Scenario: A clean merge that touches a file the item changed asks the judge nothing either
      Given "src/shared.txt", with 20 lines, was on the base before the item's branch left it
      And the item's commit "second" changes line 2 of "src/shared.txt" to "the item's wording"
      And lines 3 and 4 passed at commit "second" earlier in the run
      And the base changes line 18 of "src/shared.txt" to "another item's wording"
      And the base is merged cleanly into the item's branch as commit "merged"
      When the cell's next Definition of Done check runs at "merged"
      Then the judge gets no prompt for line 3 or line 4 in that check
      And line 3 is recorded as passed at commit "merged" with a reason that names commit "second"

    @ac-3
    Scenario: The PR's checklist ticks the line at the merged head
      Given lines 3 and 4 passed at commit "first" earlier in the run
      And the base gains the text "a change from another item" in "src/other.txt"
      And the base is merged cleanly into the item's branch as commit "merged"
      When Open PR checks the Definition of Done at "merged" and opens the PR
      Then the judge gets no prompt for line 3 or line 4 in that check
      And the PR's checklist says it was checked at commit "merged"
      And the PR's checklist has lines 3 and 4 ticked

    Scenario: A check again at the commit the line passed at asks the judge nothing
      Given lines 3 and 4 passed at commit "first" earlier in the run
      And line 1 failed at commit "first" in that same check
      When the cell's next Definition of Done check runs at "first"
      Then the judge gets no prompt for line 3 or line 4 in that check
      And line 3 is recorded as passed at commit "first" with a reason that names commit "first"

  Rule: After a merge of the base, the judge gets the item's own changes and none that came only from the base

    @ac-4
    Scenario: A conflict resolution that rewrites the item's work is judged
      Given lines 3 and 4 passed at commit "first" earlier in the run
      And the base gains the text "a change from another item" in "src/other.txt"
      And the base gains the text "never retry" in "src/retry.txt", which conflicts with commit "first"
      And the base is merged into the item's branch as commit "merged", with the conflict settled as "retry once after nine seconds"
      When the cell's next Definition of Done check runs at "merged"
      Then the prompt for line 3 holds the change "retry once after nine seconds"
      And the prompt for line 3 names commit "first" and says the work up to it already passed
      And the prompt for line 3 doesn't hold the change "a change from another item"

    @ac-4
    Scenario: A commit beside a clean merge is judged without the merge's changes
      Given lines 3 and 4 passed at commit "first" earlier in the run
      And the base gains the text "a change from another item" in "src/other.txt"
      And the base is merged cleanly into the item's branch as commit "merged"
      And the item's commit "second" adds the text "give up after three tries" to "src/limit.txt"
      When the cell's next Definition of Done check runs at "second"
      Then the prompt for line 3 holds the change "give up after three tries"
      And the prompt for line 3 doesn't hold the change "a change from another item"
      And the prompt for line 3 doesn't hold the change "retry after five seconds"

  Rule: A line that fails on the new changes is asked about once more with the whole branch diff, and that answer decides

    @ac-5
    Scenario Outline: The second answer, on the whole branch diff, decides the line as <second answer>
      Given lines 3 and 4 passed at commit "first" earlier in the run
      And the item's commit "second" adds the text "give up after three tries" to "src/limit.txt"
      And the judge answers the prompt for line 3 "failed" and the second prompt for line 3 "<second answer>"
      When the cell's next Definition of Done check runs at "second"
      Then the prompt for line 3 doesn't hold the change "retry after five seconds"
      And the second prompt for line 3 holds the change "retry after five seconds"
      And the second prompt for line 3 holds the change "give up after three tries"
      And the second prompt for line 3 doesn't ask about line 4
      And line 3 is recorded as <second answer> at commit "second"

      Examples:
        | second answer |
        | passed        |
        | failed        |

  Rule: A line is judged on the whole branch diff when its earlier pass can't be rested on

    @ac-6
    Scenario Outline: A newest verdict of <verdict> after a pass brings back the whole branch diff
      Given line 3 passed at commit "first" earlier in the run
      And the item's commit "second" adds the text "give up after three tries" to "src/limit.txt"
      And line 3 was then recorded as <verdict> at commit "second"
      And the item's commit "third" adds the text "log each retry" to "src/log.txt"
      When the cell's next Definition of Done check runs at "third"
      Then the prompt for line 3 holds the change "retry after five seconds"
      And the prompt for line 3 holds the change "give up after three tries"
      And the prompt for line 3 holds the change "log each retry"

      Examples:
        | verdict                     |
        | failed                      |
        | left for a person to decide |

    @ac-6
    Scenario: A line whose text changed since it passed is judged on the whole branch diff
      Given line 3 passed at commit "first" earlier in the run
      And line 3's text is now "The spec and the plan describe any behaviour this change adds."
      And the item's commit "second" adds the text "give up after three tries" to "src/limit.txt"
      When the cell's next Definition of Done check runs at "second"
      Then the prompt for line 3 holds the change "retry after five seconds"
      And the prompt for line 3 holds the change "give up after three tries"

    @ac-6
    Scenario Outline: A pass at a commit that <state> is judged on the whole branch diff
      Given line 3 passed earlier in the run at a commit that <state>
      And the item's commit "second" adds the text "give up after three tries" to "src/limit.txt"
      When the cell's next Definition of Done check runs at "second"
      Then the prompt for line 3 holds the change "retry after five seconds"
      And the prompt for line 3 holds the change "give up after three tries"

      Examples:
        | state                                    |
        | the branch's history no longer holds     |
        | the cell's copy of the repo doesn't have |

  Rule: A credential added after the credential line passed is still caught

    @ac-7
    Scenario: A later commit's credential reaches the judge, and two failed answers fail the check
      Given lines 3 and 4 passed at commit "first" earlier in the run
      And the item's commit "second" adds the text "token = made-up-token-for-this-scenario" to "src/settings.txt"
      And the judge answers the prompt for line 4 "failed" and the second prompt for line 4 "failed"
      When the cell's next Definition of Done check runs at "second"
      Then the prompt for line 4 holds the change "token = made-up-token-for-this-scenario"
      And the second prompt for line 4 holds the change "token = made-up-token-for-this-scenario"
      And line 4 is recorded as failed at commit "second"
      And that Definition of Done check fails on line 4

  Rule: Lines with a command, a CI check or a section of the PR body are checked by their own rule, whatever passed before

    @ac-8 @regression
    Scenario: A line with a command runs its command at the new head
      Given line 1 passed at commit "first" earlier in the run
      And the item's commit "second" adds the text "give up after three tries" to "src/limit.txt"
      And line 1's command fails at commit "second"
      When the cell's next Definition of Done check runs at "second"
      Then line 1 is recorded as failed at commit "second"
      And the judge gets no prompt for line 1 in that check

    @ac-8 @regression
    Scenario: A line with a CI check takes what CI reports on the new head
      Given line 2 passed at commit "first" earlier in the run
      And the item's commit "second" adds the text "give up after three tries" to "src/limit.txt"
      And the item's PR is open, and CI's check "ci" failed on commit "second"
      When the cell's next Definition of Done check runs at "second"
      Then line 2 is recorded as failed at commit "second"
      And the judge gets no prompt for line 2 in that check

    @ac-8 @regression
    Scenario: A line whose CI check has nothing to report yet is judged again, though the judge passed it before
      Given the item has no PR yet, so CI has reported nothing on its commits
      And the judge passed line 2 at commit "first" earlier in the run
      And the base gains the text "a change from another item" in "src/other.txt"
      And the base is merged cleanly into the item's branch as commit "merged"
      And the judge answers the prompt for line 2 "failed" and the second prompt for line 2 "failed"
      When the cell's next Definition of Done check runs at "merged" in Green
      Then line 2 is recorded as failed at commit "merged"

    @ac-8 @regression
    Scenario: A line about the PR body is judged on the body again, though the item changed nothing since
      Given the scratch repo's Definition of Done also has line 5, 'The PR body's "Rollback" section says how to undo the change.'
      And line 5 passed at commit "first" earlier in the run
      And the base gains the text "a change from another item" in "src/other.txt"
      And the base is merged cleanly into the item's branch as commit "merged"
      And the PR body's "Rollback" section now says "To be written."
      And the judge answers the prompt for line 5 "failed" and the second prompt for line 5 "failed"
      When the cell's next Definition of Done check runs at "merged" in Open PR
      Then the prompt for line 5 holds the PR body's text "To be written."
      And line 5 is recorded as failed at commit "merged"

  Rule: Spec §6 says what a passed line is judged on

    Scenario: The "Who judges" paragraph of spec §6 says so
      When a reader reads the "Who judges" paragraph in spec §6 of the design spec
      Then the paragraph says a judged line whose newest verdict in the run is a pass is judged only on what the item's branch changed since
      And the paragraph says the line passes with no judge call when the item changed nothing since
      And the paragraph says the second ask about a line that fails on those changes gets the whole branch diff
      And the paragraph says when the judge reads the whole branch diff from the start

  Rule: The worker says at startup what a passed Definition of Done line is judged on

    Scenario: One of the worker's start lines says so and ends with this item's number
      When the worker starts
      Then exactly one line it prints as it starts says that a passed Definition of Done line is judged again only on what changed since
      And that line ends with "(#1577)"
