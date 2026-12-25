@pbi-1075
Feature: Open PR writes the PR body again when it fails a Definition of Done line, and Green never judges such a line
  A team's Definition of Done can hold lines about the PR body, such as this repo's line asking for a "Live
  evidence" section. Open PR checks those lines against the body its agent wrote, before the PR opens (#960).
  Today, when such a line fails, the item goes back to Green like any other failed line. Green can't fix a PR body:
  it changes the branch, which the body line doesn't judge, and its own Definition of Done check can then judge the
  earlier body again. So an item whose code and tests are finished can fail on the wording of its PR body.
  With this item, a failed line about the PR body stays at Open PR. Open PR's agent gets the line's finding and
  writes the body again, on the same commit, so CI doesn't run again. When Open PR's retry is spent and the body
  still fails, the item goes to Needs input with the finding, not to Failed. Green never judges a line about the
  PR body. A line about the branch that fails still sends the item to Green, as today.
  A line "about the PR body" is one that judges the body the PR opens with, such as the "Live evidence" line below.
  A line "about the branch" judges the change itself, such as the line about the spec below. Open PR has one retry,
  as the default SOP gives it. Every scenario runs the cell engine against a fake control plane, a fake agent, a
  fake repo, a fake repo host and a fake CI, so it needs no model and no network.

  Background:
    Given a run for item 1075 that has passed Green and Self-review at commit "c0ffee1"
    And the repo's Definition of Done has these lines:
      | line                                                                                     | about       |
      | Typecheck, unit tests and scenarios pass                                                 | the branch  |
      | The spec describes any behaviour this change adds or alters                              | the branch  |
      | The PR body's "Live evidence" section names one check that proves the change             | the PR body |
    And CI passed on commit "c0ffee1"
    And Open PR has 1 retry

  Rule: A failed line about the PR body, with every other line passing, sends the finding to Open PR's agent and not to Green

    @ac-1
    Scenario: Open PR's agent gets the body's finding and writes the body again
      Given the run resumes at the open-pr stage
      And Open PR's agent first writes a PR body with no "Live evidence" section
      And every Definition of Done line other than the "Live evidence" line passes
      When the cell runs
      Then Open PR's agent is asked to write the PR body a second time
      And that second brief names the "Live evidence" line
      And that second brief says the body has no "Live evidence" section

    @ac-1
    Scenario: Green doesn't run after the body fails its line
      Given the run resumes at the open-pr stage
      And Open PR's agent first writes a PR body with no "Live evidence" section
      And every Definition of Done line other than the "Live evidence" line passes
      When the cell runs
      Then the item isn't sent back to Green
      And no Green attempt is started for item 1075

    @ac-1
    Scenario: The body's failure doesn't charge Green or record a failure that names Green
      Given the run resumes at the open-pr stage
      And Open PR's agent first writes a PR body with no "Live evidence" section
      And every Definition of Done line other than the "Live evidence" line passes
      When the cell runs
      Then the run holds no Green findings about the "Live evidence" line

    @ac-1
    Scenario: The second brief doesn't ask the agent to change the branch
      Given the run resumes at the open-pr stage
      And Open PR's agent first writes a PR body with no "Live evidence" section
      And every Definition of Done line other than the "Live evidence" line passes
      When the cell runs
      Then Open PR's agent's second brief names no finding about a line about the branch

  Rule: A rewritten body that passes opens the PR at the same commit, with no new CI run

    @ac-2
    Scenario: The PR opens with the rewritten body
      Given the run resumes at the open-pr stage
      And Open PR's agent first writes a PR body with no "Live evidence" section
      And Open PR's agent then writes a PR body whose "Live evidence" section names the worker log line "dod body rewritten"
      And every Definition of Done line other than the "Live evidence" line passes
      And the "Live evidence" line passes on the rewritten body
      When the cell runs
      Then a PR is opened for item 1075
      And the PR's body has a "Live evidence" section naming the worker log line "dod body rewritten"

    @ac-2
    Scenario: The PR opens at the commit Open PR started with
      Given the run resumes at the open-pr stage
      And Open PR's agent first writes a PR body with no "Live evidence" section
      And Open PR's agent then writes a PR body whose "Live evidence" section names the worker log line "dod body rewritten"
      And every Definition of Done line other than the "Live evidence" line passes
      And the "Live evidence" line passes on the rewritten body
      When the cell runs
      Then the PR for item 1075 opens at commit "c0ffee1"
      And the branch's head on the repo host is "c0ffee1"

    @ac-2
    Scenario: Rewriting the body starts no new CI run
      Given the run resumes at the open-pr stage
      And Open PR's agent first writes a PR body with no "Live evidence" section
      And Open PR's agent then writes a PR body whose "Live evidence" section names the worker log line "dod body rewritten"
      And every Definition of Done line other than the "Live evidence" line passes
      And the "Live evidence" line passes on the rewritten body
      When the cell runs
      Then CI has run only once on item 1075's branch, on commit "c0ffee1"
      And the cell pushed no commit other than "c0ffee1"

    @ac-2
    Scenario: The PR doesn't open with the body that failed
      Given the run resumes at the open-pr stage
      And Open PR's agent first writes a PR body with no "Live evidence" section
      And Open PR's agent then writes a PR body whose "Live evidence" section names the worker log line "dod body rewritten"
      And every Definition of Done line other than the "Live evidence" line passes
      And the "Live evidence" line passes on the rewritten body
      When the cell runs
      Then the PR for item 1075 was never opened or updated with a body that lacks a "Live evidence" section

  Rule: A rewritten body that still fails, once Open PR's retry is spent, sends the item to Needs input, not to Failed

    @ac-3
    Scenario: The item goes to Needs input with the body's finding
      Given the run resumes at the open-pr stage
      And Open PR's agent writes a PR body with no "Live evidence" section each time it's asked
      And every Definition of Done line other than the "Live evidence" line passes
      When the cell runs
      Then item 1075 is in state "Needs input" at the open-pr stage
      And the question asked of the Product Owner names the "Live evidence" line
      And the question says the body has no "Live evidence" section

    @ac-3
    Scenario: The item isn't Failed
      Given the run resumes at the open-pr stage
      And Open PR's agent writes a PR body with no "Live evidence" section each time it's asked
      And every Definition of Done line other than the "Live evidence" line passes
      When the cell runs
      Then item 1075 isn't in state "Failed"
      And no Green attempt is started for item 1075

    @ac-3
    Scenario: The agent writes the body no more often than Open PR's retry allows
      Given the run resumes at the open-pr stage
      And Open PR's agent writes a PR body with no "Live evidence" section each time it's asked
      And every Definition of Done line other than the "Live evidence" line passes
      When the cell runs
      Then Open PR's agent was asked to write the PR body 2 times
      And no PR is opened for item 1075

  Rule: Green never judges a line about the PR body

    @ac-4
    Scenario: Green's Definition of Done check holds no verdict for a line about the PR body after an earlier body failed it
      Given an earlier Open PR attempt wrote a PR body with no "Live evidence" section, which failed the "Live evidence" line
      And the run went back to Green with a finding about the line about the spec
      And the run resumes at the green stage
      And Green's agent fixes the spec at commit "fe11a00"
      And CI passed on commit "fe11a00"
      And every Definition of Done line about the branch passes at commit "fe11a00"
      When the cell runs
      Then Green's Definition of Done check stores no verdict for the "Live evidence" line
      And the Definition of Done judge isn't asked about the "Live evidence" line at the green stage
      And the Definition of Done judge at the green stage isn't shown the earlier PR body

    @ac-4
    Scenario: Green passes when every line about the branch passes, though an earlier body failed its line
      Given an earlier Open PR attempt wrote a PR body with no "Live evidence" section, which failed the "Live evidence" line
      And the run went back to Green with a finding about the line about the spec
      And the run resumes at the green stage
      And Green's agent fixes the spec at commit "fe11a00"
      And CI passed on commit "fe11a00"
      And every Definition of Done line about the branch passes at commit "fe11a00"
      When the cell runs
      Then the green attempt is recorded as passed
      And Green's findings don't name the "Live evidence" line

    @ac-4
    Scenario: Green whose PR is already open doesn't judge the open PR's body
      Given item 1075's PR is open with a body that has no "Live evidence" section
      And CI reported the check "ci" failed on commit "c0ffee1", which sent the item back to Green
      And the run resumes at the green stage
      And Green's agent fixes the failing test at commit "fe11a00"
      And CI passed on commit "fe11a00"
      And every Definition of Done line about the branch passes at commit "fe11a00"
      When the cell runs
      Then Green's Definition of Done check stores no verdict for the "Live evidence" line
      And the green attempt is recorded as passed

    @ac-4
    Scenario: Green still judges a line about the branch
      Given an earlier Open PR attempt wrote a PR body with no "Live evidence" section, which failed the "Live evidence" line
      And the run went back to Green with a finding about the line about the spec
      And the run resumes at the green stage
      And Green's agent makes commit "fe11a00" that leaves the spec as it was
      And CI passed on commit "fe11a00"
      And the line about the spec fails at commit "fe11a00"
      When the cell runs
      Then Green's Definition of Done check stores a failed verdict for the line about the spec
      And Green's Definition of Done check stores no verdict for the "Live evidence" line

  Rule: A failed line about the branch beside a failed line about the PR body sends the item to Green, and Open PR keeps the body's finding

    @ac-5
    Scenario: The item goes to Green with the branch's finding only
      Given the run resumes at the open-pr stage
      And Open PR's agent writes a PR body with no "Live evidence" section
      And the line about the spec fails at commit "c0ffee1"
      And every other Definition of Done line passes
      When the cell runs
      Then the item is sent back to Green
      And Green's next brief names the line about the spec
      And Green's next brief doesn't name the "Live evidence" line

    @ac-5
    Scenario: Open PR's next brief holds the body's finding
      Given the run resumes at the open-pr stage
      And Open PR's agent writes a PR body with no "Live evidence" section
      And the line about the spec fails at commit "c0ffee1"
      And every other Definition of Done line passes
      And the cell runs
      And Green passes again at commit "fe11a00" and Self-review approves it
      When the run reaches the open-pr stage again
      Then Open PR's agent's next brief names the "Live evidence" line
      And that brief says the earlier body had no "Live evidence" section

    @ac-5
    Scenario: The body's failure isn't charged as a Green failure
      Given the run resumes at the open-pr stage
      And Open PR's agent writes a PR body with no "Live evidence" section
      And the line about the spec fails at commit "c0ffee1"
      And every other Definition of Done line passes
      When the cell runs
      Then the run holds no Green findings about the "Live evidence" line
