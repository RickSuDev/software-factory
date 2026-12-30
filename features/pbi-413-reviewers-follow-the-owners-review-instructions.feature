@pbi-413
Feature: The factory's reviewers follow the owner's way of reviewing, against a default rubric that covers more kinds of problem
  The factory has two reviewers: "factory-self-reviewer" reviews a branch before its PR opens, and
  "factory-pr-reviewer" reviews the PR after. The owner's own reviewer finds problems these two miss, because it
  checks every claim, traces each problem before it reports it, and says how bad each one is.
  With this item, both reviewers get those instructions. The PR reviewer reviews once each time it is called, and
  the factory decides whether to call it again. The default rubric, which a repo with no `.factory/pr-review.md`
  uses, gains lines for the kinds of problem it leaves out today.
  A "repro" is a command or test that shows a problem happening. These scenarios read the instructions and the
  rubric as a cell loads them.

  Rule: The default rubric has a line of its own for each kind of problem a reviewer looks for

    @ac-1
    Scenario: A repo with no rubric of its own is reviewed against a line for each kind of problem
      Given a repo with no ".factory/pr-review.md"
      When a cell loads that repo's review rubric
      Then the rubric has a separate line for each of these:
        | what the line covers                                 |
        | the change is correct and breaks nothing that worked |
        | security weaknesses                                  |
        | what the linked item asks for                        |
        | the rules the repo states for itself                 |
        | where personal data may go                           |
        | writes that land whole and once                      |
        | errors, timeouts and bounds on retries and loops     |
        | callers of what the change touches                   |
        | queries and hot paths                                |
        | a test of each behaviour the change adds or alters   |

  Rule: The PR reviewer is told to review once per call, and how to check, trace and report what it finds

    @ac-4
    Scenario Outline: The PR reviewer is told to <instruction>
      When a cell loads the instructions of "factory-pr-reviewer"
      Then the instructions tell the reviewer to <instruction>

      Examples:
        | instruction                                                                             |
        | review the head once per call, give its whole answer and then stop                      |
        | read every changed file against every line of the rubric                                |
        | check each claim and each acceptance criterion                                          |
        | report only problems within the item and its change                                     |
        | trace each problem through the code before reporting it, and drop one that doesn't hold |
        | treat an author's reply as a claim to check, never as evidence                          |
        | call something a repro only when it ran it                                              |

    @ac-4
    Scenario: The PR reviewer leaves the next review to the factory
      When a cell loads the instructions of "factory-pr-reviewer"
      Then the instructions tell the reviewer not to wait for a fix, a push or CI
      And the instructions say the factory decides whether to call the reviewer again

  Rule: The self-reviewer is told the same, except for reviewing once per call and for replies

    @ac-4
    Scenario Outline: The self-reviewer is told to <instruction>
      When a cell loads the instructions of "factory-self-reviewer"
      Then the instructions tell the reviewer to <instruction>

      Examples:
        | instruction                                                                             |
        | read every changed file against every line of the rubric                                |
        | check each claim and each acceptance criterion                                          |
        | report only problems within the item and its change                                     |
        | trace each problem through the code before reporting it, and drop one that doesn't hold |
        | call something a repro only when it ran it                                              |

    @ac-4
    Scenario: The self-reviewer gets the new instructions and still reviews the whole diff again each round
      When a cell loads the instructions of "factory-self-reviewer"
      Then the instructions tell the reviewer to check each claim and each acceptance criterion
      And the instructions still tell the reviewer to review the whole branch diff again each round
      And the instructions don't tell the reviewer to review once per call and then stop

  Rule: Both reviewers still only read and report

    @ac-5 @regression
    Scenario Outline: "<reviewer>" keeps its tools and may change nothing
      When a cell loads the instructions of "<reviewer>"
      Then the reviewer's tools are exactly "Read, Grep, Glob, Bash"
      And the instructions tell the reviewer never to commit, push or change a file

      Examples:
        | reviewer              |
        | factory-self-reviewer |
        | factory-pr-reviewer   |

  Rule: The PR review's prompt asks for each finding in one layout, with its severity and its kind

    @ac-6
    Scenario: The prompt asks for a finding's parts in order
      When a cell loads the PR review's prompt
      Then the prompt asks for each finding's text to hold these parts, in this order:
        | part                                                                              |
        | an H3 heading with the severity's icon, the kind and a short title                |
        | what goes wrong, with its evidence as a file and line                             |
        | the heading "### Repro", with the command or test the reviewer ran and its output |
        | the heading "### Suggestion", with the change the reviewer suggests               |

    @ac-6
    Scenario: The prompt says which parts a finding may leave out
      When a cell loads the PR review's prompt
      Then the prompt says to leave out "### Repro" or "### Suggestion" when the reviewer has none

    @ac-6
    Scenario: The prompt keeps a finding of several paragraphs on one JSON line
      When a cell loads the PR review's prompt
      Then the prompt asks for the whole text inside the finding's one JSON line, with "\n" for each line break

    @ac-6
    Scenario: The prompt names the three severities
      When a cell loads the PR review's prompt
      Then the prompt gives exactly these severities to choose from:
        | severity |
        | High     |
        | Medium   |
        | Low      |

    @ac-6
    Scenario: The prompt names the ten kinds
      When a cell loads the PR review's prompt
      Then the prompt gives exactly these kinds to choose from:
        | kind           |
        | Standards      |
        | Spec           |
        | Security       |
        | Privacy        |
        | Data integrity |
        | Reliability    |
        | Correctness    |
        | Compatibility  |
        | Performance    |
        | Test coverage  |
