@pbi-1686
Feature: Self-review's fix pass leaves the full suite to CI, so a small fix doesn't hold the stage for an hour
  When the self-reviewer reports a finding, self-review's fix pass is the agent that fixes it. The self-reviewer's
  brief says to run no full suite, but the fix pass's brief says nothing about it. So the fix pass can run every
  scenario in the cell, and the stage waits for that run, though CI runs the same suite on the pushed commit.
  With this item, the fix pass's brief tells its agent to run no full suite, because CI runs it on the commit
  Self-review pushes. The agent may still run single scenarios and single test files to check its fix. The
  instruction is the same wherever Green's gate passed.
  The scenarios run the cell engine against a fake control plane, a fake agent and a fake repo host, and read the
  brief the fake agent was given. "The instruction on the full suite" is everything that brief says, outside the
  reviewer's own words, about the full suite, single scenarios and single test files.

  Background:
    Given a run for item 482 whose scenarios were signed off
    And the repo's "bdd.run" is "npm run bdd -- --tags \"not @local\""
    And the repo's "commands.test" is "npm test"
    And the repo's "commands.lint" is "npm run lint"

  Rule: The fix pass's brief tells the agent to run no full suite, and says CI runs it on the pushed commit

    @ac-1
    Scenario: A finding's fix pass is told to leave the full suite to CI
      Given the self-reviewer reports a finding in its first round
      When the cell builds the fix pass's brief
      Then the fix pass's brief tells the agent not to run the full suite
      And the fix pass's brief says CI runs the full suite on the commit Self-review pushes

    @ac-1
    Scenario: The fix pass of a second round is told the same
      Given the self-reviewer reports a finding in its first round and another in its second
      When the cell builds the brief of each round's fix pass
      Then each fix pass's brief tells the agent not to run the full suite
      And each fix pass's brief says CI runs the full suite on the commit Self-review pushes

    @ac-1
    Scenario: A finding that asks for a full run doesn't replace the instruction
      Given the self-reviewer reports the finding "Run the full suite in the cell before you commit." in its first round
      When the cell builds the fix pass's brief
      Then the fix pass's brief tells the agent, outside the reviewer's words, not to run the full suite
      And the fix pass's brief says, outside the reviewer's words, that CI runs the full suite on the commit Self-review pushes

  Rule: The fix pass's brief gives the command that runs single scenarios, and allows single test files

    @ac-2
    Scenario: The brief gives the repo's bdd.run with a further filter for the item's tag
      Given the self-reviewer reports a finding in its first round
      When the cell builds the fix pass's brief
      Then the fix pass's brief gives a command for single scenarios that starts with 'npm run bdd -- --tags "not @local"'
      And that command adds a "--tags" filter that names "@pbi-482"

    @ac-2
    Scenario: A repo with another runner gets its own command
      Given the repo's "bdd.run" is "npx cucumber-js --profile ci"
      And the self-reviewer reports a finding in its first round
      When the cell builds the fix pass's brief
      Then the fix pass's brief gives a command for single scenarios that starts with 'npx cucumber-js --profile ci'
      And that command adds a "--tags" filter that names "@pbi-482"

    @ac-2
    Scenario: The brief allows single test files
      Given the self-reviewer reports a finding in its first round
      When the cell builds the fix pass's brief
      Then the fix pass's brief says the agent may run single test files

  Rule: The instruction is the same wherever Green's gate passed

    @ac-3
    Scenario: A gate that passed in the cell and one that passed on CI give the same instruction
      Given one run in which Green's gate passed in the cell
      And another run in which Green's gate passed on CI
      And the self-reviewer reports the same finding in the first round of both runs
      When the cell builds the fix pass's brief in each run
      Then both fix pass briefs tell the agent not to run the full suite
      And both fix pass briefs hold the same instruction on the full suite, word for word

    @ac-3
    Scenario: A claim that follows a hand-back gives the same instruction as the claim Green's gate passed in
      Given one run in which Green's gate passed in the cell
      And another run handed back after Green's gate passed and claimed again from self-review
      And the self-reviewer reports the same finding in the first round of both runs
      When the cell builds the fix pass's brief in each run
      Then both fix pass briefs tell the agent not to run the full suite
      And both fix pass briefs hold the same instruction on the full suite, word for word
