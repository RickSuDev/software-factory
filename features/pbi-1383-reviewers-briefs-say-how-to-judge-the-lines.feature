@pbi-1383
Feature: Both reviewers' briefs say how to judge the rubric's lines, and the addresser fixes a problem everywhere it stands
  The factory's two reviewers judge a change against the lines of the repo's pr-review.md, but nothing tells them how
  to look. Past reviews raised one case of a problem and left the rest for the next round, dismissed a gap that broke
  a criterion, and passed waits and retries that went wrong while nothing changed.
  With this item, both reviewers' briefs hold the same section, "How to judge the lines". It changes no rule: the
  reviewers still judge the lines of pr-review.md, and the section says how. The PR addresser is told to fix the same
  problem wherever the PR's diff has it, and to check the waits and retries its own fix adds.
  The "self-reviewer" reviews a branch before its PR opens, and the "PR reviewer" reviews the PR after. A "round" is one
  review. "The section" is "How to judge the lines", as a brief holds it.
  The reviewers and the addresser are models, so the scenarios use fake ones and read the brief the factory gives each.
  They hold a brief to what it tells its reader, not to exact wording.

  Rule: Every brief of both reviewers holds the section, with the same words

    Background:
      Given a run for item 482 whose scenarios were signed off
      And CI passes on every commit unless a scenario says otherwise

    @ac-1
    Scenario: The self-reviewer and the PR reviewer get the same section
      Given the PR reviewer finds nothing on its first review
      When the cell runs
      Then the self-reviewer's brief holds the section "How to judge the lines" once
      And the PR reviewer's brief holds the section "How to judge the lines" once
      And the section has the same words in both briefs

    @ac-1
    Scenario: The self-reviewer still has the section in its second round
      Given the self-reviewer holds one finding open in its first round and approves in its second
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then each of the self-reviewer's 2 briefs holds the section "How to judge the lines", with the same words

    @ac-1
    Scenario: The PR reviewer still has the section in its second round
      Given the PR reviewer reports a finding "This misses the VAT." on line 12 of "src/totals.ts" on its first review
      And the PR addresser fixes it with a new commit
      And the PR reviewer finds that thread fixed on its second review, with no new finding
      When the cell runs
      Then each of the PR reviewer's 2 briefs holds the section "How to judge the lines", with the same words

  Rule: The section covers each way of looking that past reviews missed

    Background:
      Given a run for item 482 whose scenarios were signed off
      And CI passes on every commit unless a scenario says otherwise
      And the PR reviewer finds nothing on its first review

    @ac-2
    Scenario: The section says how to find every case, and when a line applies
      When the cell runs
      Then the section in the self-reviewer's brief tells the reviewer each of these:
        | point                  | what it says                                                           |
        | Every case at once     | look through the rest of the diff for the same problem as each finding |
        | Every case at once     | raise each case of a problem in the same round                         |
        | Whether a line applies | decide whether a line applies from what the change does                |
        | Whether a line applies | when the thing a line asks for is missing, that is the finding         |
        | Whether a line applies | a missing thing is never a sign that the line doesn't apply            |

    @ac-2
    Scenario: The section says how to judge what the change reads and hands on
      When the cell runs
      Then the section in the self-reviewer's brief tells the reviewer each of these:
        | point                    | what it says                                                                                           |
        | Real sizes               | judge output, logs and anything gathered per item at the size a real run gives                         |
        | Real sizes               | count the combined size too                                                                            |
        | Real sizes               | judge the size against the limit of what receives it                                                   |
        | Where new input goes     | follow each input the change starts to read                                                            |
        | Where new input goes     | check that credentials are removed before an input reaches a model prompt or text posted in public     |
        | What exists when it runs | check that what the code reads is still there when it runs, such as after the merge deletes the branch |
        | Hidden failures          | a failure reported as empty or none is a finding                                                       |

    @ac-2
    Scenario: The section says to check claims and tools, and to leave the checkout alone
      When the cell runs
      Then the section in the self-reviewer's brief tells the reviewer each of these:
        | point                       | what it says                                                                        |
        | Claims and tools            | check a claim about how a tool behaves against the code or the tool's documentation |
        | Claims and tools            | check that each agent told to call a tool has that tool                             |
        | Leave the checkout as it is | never change, check out, stash, reset or delete files in the checkout               |
        | Leave the checkout as it is | compare with another commit in a worktree added outside the checkout                |
        | Leave the checkout as it is | remove that worktree before answering                                               |

    @ac-2
    Scenario: The section says how to treat a gap the reviewer notices but would dismiss
      When the cell runs
      Then the section in the self-reviewer's brief tells the reviewer each of these:
        | point           | what it says                                                                                                    |
        | Gaps you notice | check a gap against each acceptance criterion in the signed-off feature files before dismissing it              |
        | Gaps you notice | check it on paths the scenarios may not cover, such as a resumed claim or a process that ends during setup      |
        | Gaps you notice | a gap that makes a criterion untrue is a finding, even when every scenario passes                               |
        | Gaps you notice | for a dismissed gap, name the criterion it was checked against and why that still holds, or say it touches none |

    @ac-2
    Scenario: The section says how to follow waits, retries and optional parts
      When the cell runs
      Then the section in the self-reviewer's brief tells the reviewer each of these:
        | point             | what it says                                                                                               |
        | Waits and retries | follow each state the outside service can show while the change waits                                      |
        | Waits and retries | those states include not listed yet, refused, still running, and already done by a person or another route |
        | Waits and retries | work out what the code does on each pass while nothing changes                                             |
        | Waits and retries | a refused request sent again on every pass is a finding                                                    |
        | Waits and retries | the same log read again on every pass is a finding                                                         |
        | Optional parts    | work out what happens when an optional method, parameter or fallback the change adds is left out           |
        | Optional parts    | behaviour the item requires that is then skipped without an error is a finding                             |
        | Optional parts    | that stays a finding when the optional part keeps existing tests or fakes working                          |

  Rule: A repo's own pr-review.md keeps its lines, and the section comes with them

    Background:
      Given a run for item 482 whose scenarios were signed off
      And CI passes on every commit unless a scenario says otherwise
      And the PR reviewer finds nothing on its first review

    @ac-3
    Scenario: Both briefs hold the repo's own lines and the section
      Given the repo's pr-review.md holds these criteria:
        | criterion                                         |
        | The change breaks no behaviour that worked before |
        | Each new behaviour has a test                     |
      And the repo's pr-review.md also holds the paragraph "Read the docs folder first."
      When the cell runs
      Then the self-reviewer's brief and the PR reviewer's brief each hold every line of the repo's pr-review.md
      And the self-reviewer's brief and the PR reviewer's brief each hold the section "How to judge the lines", with the same words

    @ac-3
    Scenario: The section adds no line that needs a verdict of its own
      Given the repo's pr-review.md holds these criteria:
        | criterion                                         |
        | The change breaks no behaviour that worked before |
        | Each new behaviour has a test                     |
      When the cell runs
      Then the PR reviewer's brief holds the section "How to judge the lines" once
      And the PR reviewer's brief asks for a verdict, passed or failed, on each of the repo's 2 criteria
      And the PR reviewer's brief asks for no verdict on any point of the section
      And the self-reviewer's brief numbers the repo's 2 criteria and no point of the section

  Rule: At address, the addresser fixes the same problem everywhere in the diff and checks its own waits and retries

    Background:
      Given a run for item 482 that resumes at address
      And PR 57 is still open
      And the branch merges the base with no conflict
      And "octo" is an allowlisted user
      And CI passes on every commit unless a scenario says otherwise
      And the PR reviewer finds nothing on its first review

    @ac-4
    Scenario: A trusted person's finding comes with the instruction to fix the same problem elsewhere
      Given "octo"'s unresolved thread "This step is empty." on line 12 of "src/totals.ts" on PR 57 sent the item back to address
      And the PR addresser fixes that thread with a new commit
      When the cell runs
      Then the PR addresser's first brief holds "This step is empty." among its review comments
      And the PR addresser's first brief tells it to fix the same problem elsewhere in the PR's diff, in the same commit
      And the PR addresser's first brief tells it to name in its reply each place it fixed

    @ac-4
    Scenario: A trusted person's finding comes with the instruction to check each wait or retry the fix adds
      Given "octo"'s unresolved thread "A refused re-run is never asked for again." on line 12 of "src/rerun.ts" on PR 57 sent the item back to address
      And the PR addresser fixes that thread with a new commit
      When the cell runs
      Then the PR addresser's first brief tells it to follow each state the outside service can show while its fix waits
      And the PR addresser's first brief tells it to work out, before it commits, what a retry or wait its fix adds does on each pass while nothing changes
      And the PR addresser's first brief tells it to test two passes with nothing changed between them

  Rule: At PR review, every round's addresser gets the same instructions

    Background:
      Given a run for item 482 whose scenarios were signed off and whose PR is open
      And the repo's trusted bot is "factory[bot]"
      And CI passes on every commit unless a scenario says otherwise

    @ac-4
    Scenario: The PR reviewer's finding comes with the same instructions
      Given the PR reviewer reports a finding "This step is empty." on line 12 of "src/totals.ts" on its first review
      And the PR addresser fixes it with a new commit
      And the PR reviewer finds that thread fixed on its second review, with no new finding
      When the cell runs from the PR review
      Then the PR addresser's first brief holds "This step is empty." among its review comments
      And the PR addresser's first brief tells it to fix the same problem elsewhere in the PR's diff, in the same commit
      And the PR addresser's first brief tells it to name in its reply each place it fixed
      And the PR addresser's first brief tells it to follow each state the outside service can show while its fix waits
      And the PR addresser's first brief tells it to work out, before it commits, what a retry or wait its fix adds does on each pass while nothing changes
      And the PR addresser's first brief tells it to test two passes with nothing changed between them

    @ac-4
    Scenario: A later round's finding comes with the same instructions
      Given the PR reviewer reports a finding "This step is empty." on line 12 of "src/totals.ts" on its first review
      And the PR addresser fixes it with a new commit
      And the PR reviewer reports a finding "A refused re-run is asked for on every pass." on line 30 of "src/rerun.ts" on its second review, and finds the first one fixed
      And the PR addresser then fixes it with a new commit
      And the PR reviewer finds that thread fixed on its third review, with no new finding
      When the cell runs from the PR review
      Then the PR addresser's second brief holds "A refused re-run is asked for on every pass." among its review comments
      And the PR addresser's second brief tells it to fix the same problem elsewhere in the PR's diff, in the same commit
      And the PR addresser's second brief tells it to name in its reply each place it fixed
      And the PR addresser's second brief tells it to follow each state the outside service can show while its fix waits
      And the PR addresser's second brief tells it to work out, before it commits, what a retry or wait its fix adds does on each pass while nothing changes
      And the PR addresser's second brief tells it to test two passes with nothing changed between them

  Rule: The design spec and the worker's start lines say that both briefs hold the section

    @ac-1
    Scenario: The spec's "One rubric" passage names the section
      When a person reads the design spec's "One rubric" passage
      Then the passage says that the self-reviewer's brief and the PR reviewer's brief both hold the section "How to judge the lines"

    @ac-1
    Scenario: The worker says as it starts that both briefs hold the section
      When the worker prints its start lines
      Then exactly one start line says that both reviewers' briefs hold the section "How to judge the lines"
