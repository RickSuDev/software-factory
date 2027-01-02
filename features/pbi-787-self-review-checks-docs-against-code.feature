@pbi-787
Feature: Self-review checks that the docs a change touches or names match what its code does
  Self-review is the cheapest place to catch a spec or plan that no longer describes the code, since its fix loop is
  still open. Today its brief asks about the code, not about whether the docs describe it, so a mismatch gets through
  to the Definition of Done check or the PR review, and the item goes back for a docs commit.
  With this item, the self-review brief asks for a finding on every place where the code and the docs differ. It lists
  the doc files the branch's diff edits, and the spec sections and plan tasks the item names.
  "The docs to compare" are the spec sections, plan tasks and other docs that the change touches or that the item
  names. A "doc file" is a Markdown file, or an HTML file under "docs", since this repo's spec is HTML. "The issue's
  block" is the part of the brief that holds the issue's text as data. The reviewer is a model, so the scenarios use a
  fake one and read the brief the factory gives it.

  Background:
    Given item 482 is an ordinary item titled "Totals include VAT" with the acceptance criterion "Given a net total of 10, when it is shown, then it includes VAT."
    And CI passes on every commit unless a scenario says otherwise
    And the cell for item 482 runs from self-review

  Rule: The brief asks for a finding on every difference between the code and the docs

    @ac-1
    Scenario Outline: The brief asks for the comparison when <case>
      Given <case>
      When the cell builds the self-review brief
      Then the self-review brief tells the reviewer to compare what the code does with what the docs to compare say
      And the self-review brief says the docs to compare are the spec sections, plan tasks and other docs that the change touches or the item names
      And the self-review brief tells the reviewer to report a finding for every place where the code and those docs differ

      Examples:
        | case                                                |
        | the branch's diff edits code and a doc file         |
        | the branch's diff edits code and no doc file        |
        | the item's issue names no spec section or plan task |
        | the text of the item's issue can't be read          |

    @ac-1
    Scenario Outline: A <thing> the code reads and the docs don't list is a finding
      When the cell builds the self-review brief
      Then the self-review brief says a <thing> the code reads and the docs to compare don't list is a finding

      Examples:
        | thing      |
        | file       |
        | input      |
        | config key |
        | source     |

    @ac-1
    Scenario: A behaviour the docs describe and the code doesn't have is a finding
      When the cell builds the self-review brief
      Then the self-review brief says a behaviour the docs to compare describe and the code doesn't have is a finding

    @ac-1
    Scenario: A doc the item names is compared even when the diff leaves it alone
      When the cell builds the self-review brief
      Then the self-review brief says to compare a doc the item names whether or not the diff edits it

  Rule: The brief lists every doc file the branch's diff edits

    @ac-2
    Scenario Outline: A diff that <change> lists that file
      Given the branch's diff <change>
      When the cell builds the self-review brief
      Then the self-review brief lists "<path>" as a doc file the diff edits

      Examples:
        | change                                     | path                |
        | changes the doc file "README.md"           | README.md           |
        | adds the doc file "docs/guides/vat.md"     | docs/guides/vat.md  |
        | changes the doc file "docs/specs/app.html" | docs/specs/app.html |
        | changes the doc file "docs/café menu.md"   | docs/café menu.md   |

    @ac-2
    Scenario: Every doc file is listed, and a code file is not
      Given the branch's diff changes these files:
        | README.md          |
        | docs/plans/app.md  |
        | docs/runbooks/a.md |
        | src/totals.ts      |
      When the cell builds the self-review brief
      Then the doc files the self-review brief lists as edited by the diff are exactly:
        | README.md          |
        | docs/plans/app.md  |
        | docs/runbooks/a.md |

    @ac-2
    Scenario: A doc that only the base changed since the branch began is not listed
      Given the branch's diff changes the doc file "docs/plans/app.md"
      And the base has since changed the doc file "README.md", which the branch doesn't hold
      When the cell builds the self-review brief
      Then the doc files the self-review brief lists as edited by the diff are exactly:
        | docs/plans/app.md |

    @ac-2
    Scenario: The next round also lists a doc that the fix pass edited
      Given the branch's diff changes the doc file "docs/plans/app.md"
      And the self-reviewer's first round reports that "docs/specs/app.html" doesn't describe what the code does
      And the fix pass commits a change to the doc file "docs/specs/app.html"
      And the self-reviewer approves in its second round
      When the cell runs self-review to its end
      Then the doc files the self-reviewer's second brief lists as edited by the diff are exactly:
        | docs/plans/app.md   |
        | docs/specs/app.html |

  Rule: The brief names the spec sections and plan tasks the item names

    @ac-3
    Scenario: The spec section and the plan task are named as docs to compare
      Given the cell API gives this text for item 482's issue:
        """
        ## Implements

        Spec §6 and plan Task 18.
        """
      When the cell builds the self-review brief
      Then the self-review brief names spec "§6" among the docs to compare, outside the issue's block
      And the self-review brief names plan "Task 18" among the docs to compare, outside the issue's block

    @ac-3
    Scenario: Every spec section and plan task is named when the item names several
      Given the cell API gives this text for item 482's issue:
        """
        This implements spec §7 and §11, with plan Task 9.

        ## What to change

        Update plan Task 16 in the same PR.
        """
      When the cell builds the self-review brief
      Then the self-review brief names spec "§7" among the docs to compare, outside the issue's block
      And the self-review brief names spec "§11" among the docs to compare, outside the issue's block
      And the self-review brief names plan "Task 9" among the docs to compare, outside the issue's block
      And the self-review brief names plan "Task 16" among the docs to compare, outside the issue's block

  Rule: A mismatch between docs and code takes the same route as any other finding

    @ac-4 @regression
    Scenario: The fix pass gets the mismatch, and the item goes on once the reviewer approves
      Given the self-reviewer's first round reports that "docs/specs/app.html" doesn't describe what the code does
      And the fix pass commits a change to the doc file "docs/specs/app.html"
      And the self-reviewer approves in its second round
      When the cell runs self-review to its end
      Then the fix pass's brief holds the finding on "docs/specs/app.html"
      And the self-reviewer was asked for 2 rounds
      And the self-review attempt passed
      And the item's next stage is open-pr

    @ac-4 @regression
    Scenario Outline: A mismatch and a finding on the code move the item the same way when <ending>
      Given one run whose self-reviewer first reports that "docs/specs/app.html" doesn't describe what the code does
      And another run whose self-reviewer first reports a bug in "src/totals.ts"
      And in both runs <ending>
      When the cell runs self-review to its end in each run
      Then both runs went through the same stages and item states, in the same order
      And both runs ended with <outcome>

      Examples:
        | ending                                                              | outcome                        |
        | the fix pass fixes the finding and the reviewer then approves       | the self-review attempt passed |
        | the fix pass rebuts the finding and the reviewer ends in a deadlock | a question for the owner       |

  Rule: The #741 case stays covered

    @ac-5
    Scenario: Code that reads two rule files while the spec and plan name one
      Given a branch rebuilt from #741, whose code reads commit-message rules from both "CLAUDE.md" and "AGENTS.md"
      And its diff edits these docs, which name only "CLAUDE.md" as the source of those rules:
        | docs/superpowers/specs/2026-11-05-software-factory-design.html |
        | docs/superpowers/plans/2026-11-05-phase-0-walking-skeleton.md  |
      When the cell builds the self-review brief
      Then the self-review brief tells the reviewer to report a finding for every place where the code and those docs differ
      And the self-review brief says a file the code reads and the docs to compare don't list is a finding
      And the self-review brief lists "docs/superpowers/specs/2026-11-05-software-factory-design.html" as a doc file the diff edits
      And the self-review brief lists "docs/superpowers/plans/2026-11-05-phase-0-walking-skeleton.md" as a doc file the diff edits
