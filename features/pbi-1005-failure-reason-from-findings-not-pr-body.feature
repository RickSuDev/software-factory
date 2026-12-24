@pbi-1005
Feature: A failed attempt that hands findings to its retry records those findings as its failure reason, not the last thing its agent said
  Every failed stage attempt records why it failed (#756). The reason is meant to say what went wrong, so the
  Product Owner, an operator and the Retro can read it without opening a transcript. Today an open-pr attempt
  that drafts the PR body and then finds CI failed on its head records the PR body as its failure reason, because
  the PR body is the last thing its agent said. The CI failure it actually hit, the check and its URL, is handed
  to Green but never reaches the reason. The same happens when open-pr fails on a Definition of Done line at its
  head, and when the PR review or address sends a CI failure back to Green: the reason is the agent's last
  message, not what failed.
  With this item, a failed attempt that carries findings to its retry, at any stage, records a failure reason
  built from those findings. An attempt with nothing more specific to say keeps its message as its reason, as
  today.
  Every scenario runs the cell engine against a fake control plane, a fake agent, a fake repo and a fake repo
  host, so it needs no model and no network.

  Rule: An open-pr attempt that fails because CI failed on its head records the failed check as its reason, not the PR body

    Background:
      Given a run for item 1005 that has passed Green and Self-review
      And the run resumes at the open-pr stage
      And the agent drafts the PR body:
        """
        ## Problem

        Invoices round their totals the wrong way.

        ## Change

        Totals now round half away from zero.
        """

    @ac-1
    Scenario: The reason names the failed check and its URL
      Given CI reports the check "unit-tests" failed on open-pr's head at "https://github.com/acme/widgets/actions/runs/8811"
      When the cell runs
      Then the open-pr attempt 1 is recorded as failed
      And the failure reason of open-pr attempt 1 contains "unit-tests"
      And the failure reason of open-pr attempt 1 contains "https://github.com/acme/widgets/actions/runs/8811"

    @ac-1
    Scenario: The reason holds no part of the PR body
      Given CI reports the check "unit-tests" failed on open-pr's head at "https://github.com/acme/widgets/actions/runs/8811"
      When the cell runs
      Then the open-pr attempt 1 is recorded as failed
      And the failure reason of open-pr attempt 1 does not contain "## Problem"
      And the failure reason of open-pr attempt 1 does not contain "Invoices round their totals the wrong way."
      And the failure reason of open-pr attempt 1 does not contain "Totals now round half away from zero."

    @ac-1
    Scenario: Every failed check is named with its own URL
      Given CI reports these checks failed on open-pr's head:
        | check      | url                                               |
        | unit-tests | https://github.com/acme/widgets/actions/runs/8811 |
        | lint       | https://github.com/acme/widgets/actions/runs/8812 |
      When the cell runs
      Then the open-pr attempt 1 is recorded as failed
      And the failure reason of open-pr attempt 1 contains "unit-tests"
      And the failure reason of open-pr attempt 1 contains "https://github.com/acme/widgets/actions/runs/8811"
      And the failure reason of open-pr attempt 1 contains "lint"
      And the failure reason of open-pr attempt 1 contains "https://github.com/acme/widgets/actions/runs/8812"
      And the failure reason of open-pr attempt 1 does not contain "## Problem"

    @ac-1
    Scenario: A long PR body still leaves no part of itself in the reason
      Given the agent drafts a PR body of 5000 characters that starts "## Problem"
      And CI reports the check "unit-tests" failed on open-pr's head at "https://github.com/acme/widgets/actions/runs/8811"
      When the cell runs
      Then the open-pr attempt 1 is recorded as failed
      And the failure reason of open-pr attempt 1 contains "https://github.com/acme/widgets/actions/runs/8811"
      And the failure reason of open-pr attempt 1 does not contain "## Problem"

  Rule: An open-pr attempt that fails on a Definition of Done line at its head records that line as its reason

    Background:
      Given a run for item 1005 that has passed Green and Self-review
      And the run resumes at the open-pr stage
      And the agent drafts the PR body:
        """
        ## Problem

        Invoices round their totals the wrong way.
        """

    @ac-2
    Scenario: A line that no longer holds at open-pr's head is named in the reason
      Given the repo's Definition of Done has the line "The changelog names the change"
      And that line held at Green's head but does not hold at open-pr's head
      When the cell runs
      Then the open-pr attempt 1 is recorded as failed
      And the failure reason of open-pr attempt 1 contains "The changelog names the change"
      And the failure reason of open-pr attempt 1 does not contain "## Problem"

    @ac-2
    Scenario: A line judged by a CI check that failed at open-pr's head is named in the reason, with the check
      Given the repo's Definition of Done has the line "CI passes" judged by the CI check "unit-tests"
      And CI reports the check "unit-tests" failed on open-pr's head at "https://github.com/acme/widgets/actions/runs/8811"
      When the cell runs
      Then the open-pr attempt 1 is recorded as failed
      And the failure reason of open-pr attempt 1 contains "CI passes"
      And the failure reason of open-pr attempt 1 contains "https://github.com/acme/widgets/actions/runs/8811"
      And the failure reason of open-pr attempt 1 does not contain "## Problem"

  Rule: At any stage, a failed attempt that carries findings to its retry records a reason built from those findings, not from its message

    @ac-3
    Scenario: A PR review whose addresser's fix fails CI records the failed check, not the reviewer's message
      Given a run for item 1005 whose PR is open
      And the run resumes at the pr-review stage
      And the PR reviewer finds "Totals skip the tax line" on line 12 of "src/totals.ts" and ends with the message "One finding: the tax line is skipped"
      And the PR addresser fixes the finding with a new commit
      And CI reports the check "unit-tests" failed on the addresser's fix at "https://github.com/acme/widgets/actions/runs/8821"
      When the cell runs
      Then the pr-review attempt 1 is recorded as failed
      And the failure reason of pr-review attempt 1 contains "unit-tests"
      And the failure reason of pr-review attempt 1 contains "https://github.com/acme/widgets/actions/runs/8821"
      And the failure reason of pr-review attempt 1 does not contain "One finding: the tax line is skipped"

    @ac-3
    Scenario: An address attempt that sends a CI failure back to Green records the failed check, not the addresser's message
      Given a run for item 1005 whose PR is in review
      And a trusted person's thread "Round half away from zero, please" on line 4 of "src/round.ts" sent the item back to address
      And the run resumes at the address stage
      And the PR addresser answers the thread with a reply and no new commit, and ends with the message "Kept the rounding mode and said why"
      And CI reports the check "unit-tests" failed on the head address pushes at "https://github.com/acme/widgets/actions/runs/8831"
      When the cell runs
      Then the address attempt 1 is recorded as failed
      And the failure reason of address attempt 1 contains "unit-tests"
      And the failure reason of address attempt 1 contains "https://github.com/acme/widgets/actions/runs/8831"
      And the failure reason of address attempt 1 does not contain "Kept the rounding mode and said why"

    @ac-3 @regression
    Scenario: An address attempt whose commit fails CI records the failed check, not the addresser's message
      Given a run for item 1005 whose PR is in review
      And a trusted person's thread "Round half away from zero, please" on line 4 of "src/round.ts" sent the item back to address
      And the run resumes at the address stage
      And the PR addresser fixes the thread with a new commit and ends with the message "Changed the rounding mode as asked"
      And CI reports the check "unit-tests" failed on the addresser's commit at "https://github.com/acme/widgets/actions/runs/8831"
      When the cell runs
      Then the address attempt 1 is recorded as failed
      And the failure reason of address attempt 1 contains "unit-tests"
      And the failure reason of address attempt 1 contains "https://github.com/acme/widgets/actions/runs/8831"
      And the failure reason of address attempt 1 does not contain "Changed the rounding mode as asked"

    @ac-3
    Scenario: The findings handed to the retry and the failure reason name the same failed check
      Given a run for item 1005 that has passed Green and Self-review
      And the run resumes at the open-pr stage
      And the agent drafts a PR body that starts "## Problem"
      And CI reports the check "unit-tests" failed on open-pr's head at "https://github.com/acme/widgets/actions/runs/8811"
      And CI passes after Green's fix
      When the cell runs
      Then Green's brief names the check "unit-tests" and "https://github.com/acme/widgets/actions/runs/8811"
      And the failure reason of open-pr attempt 1 contains "unit-tests"
      And the failure reason of open-pr attempt 1 contains "https://github.com/acme/widgets/actions/runs/8811"

  Rule: A failed attempt with nothing more specific to say keeps its message as its reason

    @ac-4 @regression
    Scenario: An Understand attempt that leaves a criterion uncovered records its message as its reason
      Given a run for item 1005 whose item has 2 acceptance criteria
      And the run resumes at the understand stage
      And the agent's Understand attempt succeeds with the message "The item asks for @ac-1 only"
      And no time limit, error, exit code, failed last message or findings is known for that attempt
      When the cell runs
      Then the understand attempt 1 is recorded as failed
      And the failure reason of understand attempt 1 is "The item asks for @ac-1 only"

    @ac-4 @regression
    Scenario: An open-pr attempt that finds the PR already merged records that message as its reason
      Given a run for item 1005 whose PR is open
      And a person has merged the run's PR
      And the run resumes at the open-pr stage
      When the cell runs
      Then the open-pr attempt 1 is recorded as failed
      And the failure reason of open-pr attempt 1 contains "has already merged"
