@pbi-820
Feature: Red passes only on the factory's own red verdict for every expected scenario, and never when its agent ends by saying it couldn't read the results or by asking how to go on
  At Red the agent writes step definitions, and then the cell runs the item's scenarios with bdd.run and judges the
  Cucumber Messages report the run leaves at the repo's "bdd.report". Red expects the item's scenarios that bdd.run
  selects (PBI 185), and passes when every one of them fails on a Then.
  Two gaps let Red pass on nothing. First, the cell reads whatever report sits at "bdd.report", even one an earlier run
  left there, such as an earlier attempt's or Red's own dry run's. So an attempt whose run wrote no report can be judged
  on old verdicts. A scenario the report lists but holds no result for is also called "crashed", though it never
  ran. Second, the agent's last message isn't read at all. On #503's red attempt 1, the agent ended by saying it could
  not read the run's results and asking how it should go on, and Red still passed.
  With this item, Red's verdicts come only from a report written during the attempt. An expected scenario that report
  gives no verdict to is "not run", and Red doesn't pass. What the agent says about the scenarios counts for nothing.
  An attempt whose agent ends by saying it couldn't read the run's results, or by asking how to go on, never passes
  Red. When the agent asks a question, the item moves to Needs input with that question. When Red passes, its kept red
  evidence names the report it was judged on and each expected scenario's verdict.
  These scenarios run the cell engine against a fake control plane, a fake agent, a fake repo host, a fake shell and a
  fake clock, so cells run them all. Item 482's scenarios carry "@pbi-482", the repo's "bdd.report" is
  "reports/cucumber.ndjson", and unless a scenario says otherwise Red expects these scenarios of item 482: "Totals add
  up", "Refunds show negative" and "VAT is shown per line". None of these scenarios is tagged @local, since Red for this
  item runs on the factory as it is before the build.

  Background:
    Given a run for item 482 whose scenarios were signed off
    And the repo's "bdd.report" is "reports/cucumber.ndjson"
    And Red expects the scenarios "Totals add up", "Refunds show negative" and "VAT is shown per line" of item 482

  Rule: An expected scenario that the attempt's report gives no verdict to is not run, and Red doesn't pass

    @ac-1
    Scenario: A scenario the report lists but holds no result for is named as not run
      Given the red attempt's run writes a report in which "Totals add up" and "Refunds show negative" fail on their Then
      And that report lists "VAT is shown per line" but holds no result for any of its steps
      And the agent's last message at Red is "Step definitions are written and every scenario fails on its Then."
      When Red's gate runs
      Then the red attempt doesn't pass
      And Red's findings name "VAT is shown per line" as not run
      And Red's findings don't say "VAT is shown per line" crashed

    @ac-1
    Scenario: A scenario whose run stopped before its Then has a result is named as not run
      Given the red attempt's run writes a report in which "Totals add up" and "Refunds show negative" fail on their Then
      And that report holds results for the Given steps of "VAT is shown per line" and none for its Then
      And the agent's last message at Red is "Step definitions are written and every scenario fails on its Then."
      When Red's gate runs
      Then the red attempt doesn't pass
      And Red's findings name "VAT is shown per line" as not run
      And Red's findings don't say "VAT is shown per line" crashed

    @ac-1
    Scenario: The scenarios that do have red verdicts aren't named as not run
      Given the red attempt's run writes a report in which "Totals add up" and "Refunds show negative" fail on their Then
      And that report lists "VAT is shown per line" but holds no result for any of its steps
      And the agent's last message at Red is "Step definitions are written and every scenario fails on its Then."
      When Red's gate runs
      Then Red's findings name only "VAT is shown per line" as not run
      And Red's findings don't name "Totals add up"
      And Red's findings don't name "Refunds show negative"

  Rule: Red judges only a report written during the attempt, whatever the agent says about the scenarios

    @ac-3
    Scenario: A report an earlier red attempt left behind doesn't pass a later attempt whose run wrote none
      Given an earlier red attempt left a report at "reports/cucumber.ndjson" in which every scenario Red expects fails on its Then
      And the red attempt's run writes no report
      And the agent's last message at Red is "All three scenarios fail on their Then steps, as Red requires."
      When Red's gate runs
      Then Red doesn't pass
      And Red's findings name "Totals add up" as not run
      And Red's findings name "Refunds show negative" as not run
      And Red's findings name "VAT is shown per line" as not run

    @ac-3
    Scenario: The report Red's dry run wrote doesn't stand in for the report of a run that wrote none
      Given Red's dry run leaves its report at "reports/cucumber.ndjson"
      And the red attempt's run writes no report
      And the agent's last message at Red is "All three scenarios fail on their Then steps, as Red requires."
      When Red's gate runs
      Then Red doesn't pass
      And Red's findings name "Totals add up" as not run
      And Red's findings name "Refunds show negative" as not run
      And Red's findings name "VAT is shown per line" as not run
      And Red's findings don't say any scenario crashed

    @ac-3
    Scenario: With no report at all, Red's findings say the attempt wrote no report
      Given there is no report at "reports/cucumber.ndjson"
      And the red attempt's run writes no report
      And the agent's last message at Red is "All three scenarios fail on their Then steps, as Red requires."
      When Red's gate runs
      Then Red doesn't pass
      And Red's findings say no Cucumber Messages report was written at "reports/cucumber.ndjson" during the attempt
      And Red's findings name "Totals add up" as not run
      And Red's findings name "Refunds show negative" as not run
      And Red's findings name "VAT is shown per line" as not run

  Rule: An agent that ends by saying it couldn't read the run's results, or by asking how to go on, never passes Red

    @ac-2
    Scenario: An agent that couldn't read the results and asks how to go on sends the item to Needs input with its question
      Given the red attempt's run writes a report in which every scenario Red expects fails on its Then
      And the agent's last message at Red is "I couldn't read the run's results: the report file was empty when I opened it. How would you like me to proceed?"
      When Red's gate runs
      Then Red is not recorded as passed
      And the item moves to Needs input
      And the item's question holds "How would you like me to proceed?"
      And the item's question holds "I couldn't read the run's results"

    @ac-2
    Scenario: An agent that asks how to go on doesn't pass Red, even when it says nothing about the results
      Given the red attempt's run writes a report in which every scenario Red expects fails on its Then
      And the agent's last message at Red is "The step definitions are written. Should I also stub the totals service, or leave that for Green?"
      When Red's gate runs
      Then Red is not recorded as passed
      And the item moves to Needs input
      And the item's question holds "Should I also stub the totals service, or leave that for Green?"

    @ac-2
    Scenario: An agent that says it couldn't read the results doesn't pass Red, even when it asks nothing
      Given the red attempt's run writes a report in which every scenario Red expects fails on its Then
      And the agent's last message at Red is "Step definitions are written, but I couldn't read the run's results, so I can't confirm the scenarios fail."
      When Red's gate runs
      Then Red is not recorded as passed
      And Red's findings quote "I couldn't read the run's results"

  Rule: Red passes on the factory's own red verdict for every expected scenario, and keeps that evidence

    @ac-4
    Scenario: Every expected scenario red and an agent that asks nothing passes Red, with evidence naming the report and each verdict
      Given the red attempt's run writes a report in which every scenario Red expects fails on its Then
      And the agent's last message at Red is "Step definitions are written and every scenario fails on its Then."
      When Red's gate runs
      Then Red passes
      And Red's kept red evidence names the report "reports/cucumber.ndjson"
      And Red's kept red evidence gives "Totals add up" the verdict red
      And Red's kept red evidence gives "Refunds show negative" the verdict red
      And Red's kept red evidence gives "VAT is shown per line" the verdict red

    @ac-4
    Scenario: Red's kept evidence names each scenario's failing Then
      Given the red attempt's run writes a report in which every scenario Red expects fails on its Then
      And in that report "Totals add up" fails on its Then "the total is 12.10"
      And the agent's last message at Red is "Step definitions are written and every scenario fails on its Then."
      When Red's gate runs
      Then Red passes
      And Red's kept red evidence says "Totals add up" failed on its Then "the total is 12.10"

  Rule: #503's red attempt 1 doesn't pass Red

    @ac-5 @regression
    Scenario: The transcript and report shape of #503's red attempt 1 don't pass Red
      Given a red attempt with the transcript of #503's red attempt 1
      And the red attempt's run leaves a report shaped like #503's red attempt 1's
      When Red's gate runs on them
      Then Red is not recorded as passed
