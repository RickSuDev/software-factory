@pbi-1102
Feature: The agent that goes on after an answered question gets the question and the owner's answer in its brief
  When a stage asks the owner a question, the item waits in Needs input until the owner answers. The claim after
  the answer carries the answer as the item's newest decision. But only Specify, after an unlock or a /changes,
  puts it in its agent's brief. Green and the addresser go on with a brief that holds neither the question nor
  the answer. So the answer changes nothing, and the agent often asks the same thing again.
  With this item, the first agent that runs after an answer gets the question and the answer in its brief. That
  holds even when a claim in between runs no agent: one that only waits on CI, or one whose CI run a push
  cancelled so that Green starts afresh. An answer counts as used once an attempt whose agent was briefed with it
  ends passed or failed, and no later attempt gets it. When two answers in one run are both unused, the agent
  gets only the newer one. An attempt whose brief carried an answer says so in its message, with the time the
  owner answered.
  In every scenario the item is 1102, "pia" is the owner, and an answer is given at the time the scenario names.
  The scenarios run the cell engine against a fake control plane, a fake agent, a fake repo host and a fake
  clock, so cells run them all.

  Background:
    Given a run for item 1102 whose scenarios were signed off
    And CI passes on every commit unless a scenario says otherwise

  Rule: The next claim that runs Green's agent briefs it with the question Green asked and the owner's answer

    @ac-1
    Scenario: Green's next agent gets the question and the answer
      Given Green, run for item 1102, asked the question "Should the export keep the header row?"
      And "pia" answers item 1102's question with "Keep the header row" at "2026-12-20 10:00 UTC"
      When the next claim's cell runs Green's agent
      Then Green's brief holds the question "Should the export keep the header row?"
      And Green's brief holds the answer "Keep the header row"

    @ac-1
    Scenario: A multi-line answer reaches Green's brief word for word
      Given Green, run for item 1102, asked the question "Which separator should the export use?"
      And "pia" answers item 1102's question at "2026-12-20 10:00 UTC" with:
        """
        Use a semicolon.
        Quote any field that holds one.
        """
      When the next claim's cell runs Green's agent
      Then Green's brief holds the question "Which separator should the export use?"
      And Green's brief holds the answer "Use a semicolon." followed by "Quote any field that holds one."

    @ac-1
    Scenario: The answer reaches the agent even when the attempt fails
      Given Green, run for item 1102, asked the question "Should the export keep the header row?"
      And "pia" answers item 1102's question with "Keep the header row" at "2026-12-20 10:00 UTC"
      When the next claim's cell runs Green's agent, whose attempt fails
      Then Green's brief holds the answer "Keep the header row"

  Rule: A claim that runs no agent leaves the answer for the first claim after it that does

    @ac-2
    Scenario: A claim that only waits on CI passes the answer on to the next claim that runs an agent
      Given Green, run for item 1102, pushed the commit "c0ffee1" and ended its claim while CI on it was still running
      And Green, run for item 1102, asked the question "Should the export keep the header row?"
      And "pia" answers item 1102's question with "Keep the header row" at "2026-12-20 10:00 UTC"
      And the next claim's cell only waited on CI on "c0ffee1", ran no agent and ended its claim while CI was still running
      And CI on "c0ffee1" has since reported the check "ci" failed, failing the test "totals include VAT"
      When the claim after that runs Green's agent
      Then Green's brief holds the question "Should the export keep the header row?"
      And Green's brief holds the answer "Keep the header row"

    @ac-2
    Scenario: Several claims that only wait on CI still pass the answer on
      Given Green, run for item 1102, pushed the commit "c0ffee1" and ended its claim while CI on it was still running
      And Green, run for item 1102, asked the question "Should the export keep the header row?"
      And "pia" answers item 1102's question with "Keep the header row" at "2026-12-20 10:00 UTC"
      And the next 2 claims each only waited on CI on "c0ffee1", ran no agent and ended while CI was still running
      And CI on "c0ffee1" has since reported the check "ci" failed, failing the test "totals include VAT"
      When the claim after that runs Green's agent
      Then Green's brief holds the answer "Keep the header row"

  Rule: When a push cancels CI on the commit the item waited on, Green starts afresh with the answer in its brief

    @ac-3
    Scenario: Green, starting afresh after a push cancelled the CI it waited on, still gets the question and the answer
      Given Green, run for item 1102, pushed the commit "c0ffee1" and ended its claim while CI on it was still running
      And Green, run for item 1102, asked the question "Should the export keep the header row?"
      And "pia" answers item 1102's question with "Keep the header row" at "2026-12-20 10:00 UTC"
      And a person pushes the commit "c0ffee2" to the item's branch, which cancels CI on "c0ffee1"
      And the next claim ended its wait on "c0ffee1" and put item 1102 back in the queue at Green, running no agent
      When the claim after that runs Green's agent afresh from "c0ffee2"
      Then Green's brief holds the question "Should the export keep the header row?"
      And Green's brief holds the answer "Keep the header row"

  Rule: An answer is used once an attempt briefed with it ends passed or failed, and no later attempt gets it

    @ac-4
    Scenario: After a passed attempt used the answer, a later attempt's brief doesn't hold it
      Given Green, run for item 1102, asked the question "Should the export keep the header row?"
      And "pia" answers item 1102's question with "Keep the header row" at "2026-12-20 10:00 UTC"
      And the next claim's cell ran Green's agent, whose attempt passed
      When a later attempt of item 1102 starts at Address after a trusted person's review comment
      Then the passed Green attempt's brief held the answer "Keep the header row"
      And the addresser's brief doesn't hold the answer "Keep the header row"
      And the addresser's brief doesn't hold the question "Should the export keep the header row?"

    @ac-4
    Scenario: After a failed attempt used the answer, Green's retry doesn't get it again
      Given Green, run for item 1102, asked the question "Should the export keep the header row?"
      And "pia" answers item 1102's question with "Keep the header row" at "2026-12-20 10:00 UTC"
      And the next claim's cell ran Green's agent, whose attempt failed
      When Green's retry starts
      Then the failed Green attempt's brief held the answer "Keep the header row"
      And the retry's brief doesn't hold the answer "Keep the header row"

    @ac-4
    Scenario: An attempt stopped before it passed or failed leaves the answer for the next attempt
      Given Green, run for item 1102, asked the question "Should the export keep the header row?"
      And "pia" answers item 1102's question with "Keep the header row" at "2026-12-20 10:00 UTC"
      And the next claim's cell ran Green's agent, and the factory stopped the attempt before it passed or failed
      When the claim after that runs Green's agent
      Then Green's brief holds the answer "Keep the header row"

  Rule: Of two unused answers in one run, the agent gets only the newer

    @ac-5
    Scenario: Two answers before any agent ran: the agent gets the newer one and not the older
      Given Green, run for item 1102, asked the question "Should the export keep the header row?"
      And "pia" answers item 1102's question with "Keep the header row" at "2026-12-20 10:00 UTC"
      And the next claim ran no agent and asked the question "Which separator should the export use?"
      And "pia" answers item 1102's question with "Use a semicolon" at "2026-12-21 09:00 UTC"
      When the next claim's cell runs Green's agent
      Then Green's brief holds the question "Which separator should the export use?"
      And Green's brief holds the answer "Use a semicolon"
      And Green's brief doesn't hold the answer "Keep the header row"
      And Green's brief doesn't hold the question "Should the export keep the header row?"

    @ac-5
    Scenario: After the older answer was used, the newer one still reaches the next agent
      Given Green, run for item 1102, asked the question "Should the export keep the header row?"
      And "pia" answers item 1102's question with "Keep the header row" at "2026-12-20 10:00 UTC"
      And the next claim's cell ran Green's agent, whose attempt failed after it asked the question "Which separator should the export use?"
      And "pia" answers item 1102's question with "Use a semicolon" at "2026-12-21 09:00 UTC"
      When the next claim's cell runs Green's agent
      Then Green's brief holds the answer "Use a semicolon"
      And Green's brief doesn't hold the answer "Keep the header row"

  Rule: The next claim that runs the addresser briefs it with the question asked at Address and the owner's answer

    @ac-6
    Scenario: The addresser's next brief holds the question and the answer
      Given a run for item 1102 whose PR is in review
      And a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And the addresser, run for item 1102, asked the question "May the fix change the tax table's format?"
      And "pia" answers item 1102's question with "Yes, change the format" at "2026-12-20 10:00 UTC"
      When the next claim's cell runs the addresser
      Then the addresser's brief holds the question "May the fix change the tax table's format?"
      And the addresser's brief holds the answer "Yes, change the format"
      And the addresser's brief holds the thread "Why not use the tax table?"

  Rule: An attempt whose brief carried an answer says so in its message, with the time of the answer

    @ac-7
    Scenario: Green's attempt message says its brief carried the owner's answer and when it was given
      Given Green, run for item 1102, asked the question "Should the export keep the header row?"
      And "pia" answers item 1102's question with "Keep the header row" at "2026-12-20 10:00 UTC"
      When the next claim's cell runs Green's agent, whose attempt passes
      Then the Green attempt's message says its brief carried the owner's answer
      And the Green attempt's message gives the answer's time "2026-12-20 10:00 UTC"

    @ac-7
    Scenario: A failed attempt's message also says its brief carried the answer, and the retry's message doesn't
      Given Green, run for item 1102, asked the question "Should the export keep the header row?"
      And "pia" answers item 1102's question with "Keep the header row" at "2026-12-20 10:00 UTC"
      And the next claim's cell ran Green's agent, whose attempt failed
      When Green's retry runs and its attempt passes
      Then the failed Green attempt's message says its brief carried the owner's answer
      And the failed Green attempt's message gives the answer's time "2026-12-20 10:00 UTC"
      And the retry's message doesn't say its brief carried an answer

    @ac-7
    Scenario: The addresser's attempt message says its brief carried the answer and when it was given
      Given a run for item 1102 whose PR is in review
      And a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And the addresser, run for item 1102, asked the question "May the fix change the tax table's format?"
      And "pia" answers item 1102's question with "Yes, change the format" at "2026-12-20 10:00 UTC"
      When the next claim's cell runs the addresser
      Then the address attempt's message says its brief carried the owner's answer
      And the address attempt's message gives the answer's time "2026-12-20 10:00 UTC"
