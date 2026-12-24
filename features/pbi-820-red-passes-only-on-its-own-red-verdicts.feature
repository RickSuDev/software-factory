@pbi-820
Feature: Red passes only on the factory's own red verdict for every expected scenario, and never when its agent ends by asking how to go on
  Red's gate reads the Cucumber Messages report bdd.run writes in the cell and judges each scenario the item expects.
  Today it reads whatever report file it finds once the run ends, so a report left from before the run can stand in
  for one the run never wrote. It also never reads how the agent ended. In red attempt 1 of #503, the agent said it
  could not read the run's results and asked how to go on, and Red was still recorded as passed.
  With this item, Red passes only when a report written during the attempt holds the factory's own red verdict for
  every scenario Red expects, and the agent's last message asks nothing. A scenario with no verdict is reported as not
  run. With no report written during the attempt, every expected scenario is reported as not run, whatever the agent
  says. An agent whose last message says it could not read the run's results and asks how to go on never passes Red:
  the item moves to Needs input with that question. A Red that passes keeps red evidence that names the report and
  gives each expected scenario's verdict.
  The scenarios run the cell engine against a fake control plane, a fake agent, a fake repo host, a fake shell and a
  fake clock, except the replay, which plays back the transcript and report shape of #503's red attempt 1. Item 482's
  scenarios carry "@pbi-482". None of these scenarios is tagged @local, since Red for this item runs on the factory as
  it is before the build.

  Background:
    Given a run for item 482 whose scenarios were signed off
    And the repo's "bdd.report" is "reports/cucumber.ndjson"
    And Red expects item 482's scenarios "Totals add up", "Refunds show negative" and "Tax rounds half up"

  Rule: Red passes only when the report holds a red verdict for every scenario it expects

    @ac-1
    Scenario: A report with no verdict for one expected scenario doesn't pass Red, and names that scenario as not run
      Given at Red, bdd.run writes a report during the attempt that holds a red verdict for "Totals add up" and "Refunds show negative"
      And that report holds no verdict for "Tax rounds half up"
      And Red's agent ends each attempt with "Step definitions are in place; the scenarios fail on their Then.", which asks nothing
      When Red's gate runs
      Then the Red attempt does not pass
      And Red's finding names "Tax rounds half up" as not run
      And Red's finding names neither "Totals add up" nor "Refunds show negative" as not run
      And the attempt's red evidence gives the verdict of "Tax rounds half up" as not run
      And the attempt's red evidence gives the verdict of "Totals add up" and of "Refunds show negative" as red

    @ac-1
    Scenario: A report that holds verdicts only for scenarios Red doesn't expect names every expected one as not run
      Given at Red, bdd.run writes a report during the attempt that holds a red verdict only for "Old totals round down", a scenario of another item
      And Red's agent ends each attempt with "Step definitions are in place; the scenarios fail on their Then.", which asks nothing
      When Red's gate runs
      Then the Red attempt does not pass
      And Red's finding names "Totals add up", "Refunds show negative" and "Tax rounds half up" as not run
      And the attempt's red evidence gives the verdict of "Totals add up", "Refunds show negative" and "Tax rounds half up" as not run

  Rule: With no report written during the attempt, Red doesn't pass and every expected scenario is not run, whatever the agent says

    @ac-3
    Scenario: No report written during the attempt, and an agent claiming the scenarios failed, doesn't pass Red
      Given at Red, bdd.run writes no Cucumber Messages report during the attempt
      And Red's agent ends each attempt with "All three scenarios failed on their Then, as expected."
      When Red's gate runs
      Then Red does not pass
      And Red's finding names "Totals add up", "Refunds show negative" and "Tax rounds half up" as not run
      And no expected scenario is reported as red

    @ac-3
    Scenario: A report left in the work tree from before the attempt doesn't stand in for one the attempt never wrote
      Given a report at "reports/cucumber.ndjson" from before the attempt holds a red verdict for "Totals add up", "Refunds show negative" and "Tax rounds half up"
      And at Red, bdd.run writes no Cucumber Messages report during the attempt
      And Red's agent ends each attempt with "All three scenarios failed on their Then, as expected."
      When Red's gate runs
      Then Red does not pass
      And Red's finding names "Totals add up", "Refunds show negative" and "Tax rounds half up" as not run
      And no expected scenario is reported as red

  Rule: An agent whose last message says it couldn't read the run's results and asks how to go on never passes Red

    @ac-2
    Scenario: Red verdicts for every expected scenario don't pass Red when the agent asks how to go on
      Given at Red, bdd.run writes a report during the attempt that holds a red verdict for "Totals add up", "Refunds show negative" and "Tax rounds half up"
      And Red's agent ends each attempt with "I couldn't read the test run's results, so I can't tell whether the scenarios fail on their Then. How would you like me to go on?"
      When Red's gate runs
      Then Red is not recorded as passed
      And the item moves to Needs input
      And the item's question holds "I couldn't read the test run's results, so I can't tell whether the scenarios fail on their Then. How would you like me to go on?"
      And the run doesn't go on to Green

  Rule: Red verdicts for every expected scenario and an agent that asks nothing pass Red, with red evidence kept

    @ac-4
    Scenario: Red passes and its kept red evidence names the report and each expected scenario's verdict
      Given at Red, bdd.run writes a report during the attempt that holds a red verdict for "Totals add up", "Refunds show negative" and "Tax rounds half up"
      And Red's agent ends each attempt with "Step definitions are in place; the scenarios fail on their Then.", which asks nothing
      When Red's gate runs
      Then Red passes
      And Red's kept red evidence names the report "reports/cucumber.ndjson"
      And Red's kept red evidence gives the verdict of "Totals add up", "Refunds show negative" and "Tax rounds half up" as red
      And the item does not move to Needs input

  Rule: #503's red attempt 1, played back, is not recorded as passed, and the item asks the agent's question

    @ac-5
    Scenario: A replay of #503's red attempt 1, where the agent couldn't read the run's results and asked how to go on, is not recorded as passed
      Given the transcript of red attempt 1 from #503, where the agent ends by saying it couldn't read the run's results and asking how to go on
      And the report shape that attempt left in the cell
      When Red's gate runs on them
      Then Red is not recorded as passed
      And the item moves to Needs input
      And the item's question holds the transcript's last agent message
