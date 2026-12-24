@pbi-681
Feature: Scenarios that start a test run inside themselves load only what they run, and none repeats a scenario 20 times
  Some of the suite's scenarios start a test run of their own inside them, a nested run, to check how other scenarios
  behave. Each such run loads every file under features/steps, close to 300 of them, even when the scenarios it runs
  need two. And one scenario CI runs repeats the standby takeover scenario 20 times back to back. Together these take
  up to a quarter of the suite's time.
  With this item, the suite has one shared helper that starts a nested run. It loads features/support, as every run
  does, and from features/steps only the step files that define the steps of the scenarios it runs. Every place in
  the step files that starts a nested run goes through it, apart from the few the helper's own file lists by name,
  each with its reason. And no scenario CI runs repeats one of the suite's own scenarios more than 3 times.
  "A place that starts a nested run" is code in a step file that starts cucumber-js, whether through its bin,
  `npx cucumber-js`, `npm run bdd` or `npm run bdd:repeat`.
  "The scenarios CI runs" are those `npm run bdd -- --tags "not @local"` selects.
  "A practice feature" and "practice step files" are files the test writes for itself in a scratch copy of the repo,
  beside the suite's own step files, so the scenario sets which steps pass and which fail.
  Before the build there is no shared helper. A step that starts a nested run through it finds none and records that,
  so the scenarios for the first three criteria fail on their Then.

  Rule: A nested run loads features/support and only the step files that define its steps, and reports what a full run reports

    @ac-1
    Scenario: A nested run of a feature whose steps two step files define loads those two and no other step file
      Given a practice feature with three scenarios, one that passes, one that fails on its last step and one that passes
      And its steps are defined across two practice step files, named for other items than the feature
      And the suite's own step files are there beside them
      When a step starts a nested run of the practice feature through the shared helper
      Then the nested run loaded every file under features/support
      And it loaded those two practice step files
      And it loaded no other file under features/steps

    @ac-1
    Scenario: A nested run that loads only two step files reports each scenario's result as a run that loads them all does
      Given a practice feature with three scenarios, one that passes, one that fails on its last step and one that passes
      And its steps are defined across two practice step files, named for other items than the feature
      And the suite's own step files are there beside them
      When a step starts a nested run of the practice feature through the shared helper
      And the practice feature is also run with every file under features/steps loaded
      Then both runs report the same three scenarios
      And each scenario has the same result in both runs
      And both runs end with the same exit code

    @ac-1
    Scenario: Steps that carry values still find the step files that define them
      Given a practice feature whose steps carry a number and a quoted name
      And its steps are defined across two practice step files, named for other items than the feature
      And the suite's own step files are there beside them
      When a step starts a nested run of the practice feature through the shared helper
      Then the nested run loaded those two practice step files and no other file under features/steps
      And every scenario of the practice feature passed

  Rule: A nested run of a step that no step file defines fails and names that step

    @ac-2
    Scenario: A scenario with a step no step file defines fails its nested run, which names the step
      Given a practice feature with one scenario whose steps a practice step file defines, apart from the step "When the kettle sings a song nobody wrote"
      And no step file defines "When the kettle sings a song nobody wrote"
      When a step starts a nested run of the practice feature through the shared helper
      Then the nested run fails
      And it reports the scenario as undefined, not passed
      And its output names the step "When the kettle sings a song nobody wrote" as undefined

  Rule: Every place in the step files that starts a nested run goes through the shared helper, or is listed with its reason

    @ac-3
    Scenario: Each place in the suite's step files that starts a nested run uses the shared helper or is on its list
      Given the suite's step files
      When each place that starts a nested run is read
      Then each one starts it through the shared helper, unless the helper's own file lists it by name
      And no place is left that starts cucumber-js some other way without being on that list

    @ac-3
    Scenario: Each place the helper's file lists names a real place that starts a nested run, and gives its reason
      Given the shared helper's own file
      When its list of places that start a nested run without the helper is read
      Then each place on it is a step file in features/steps that starts a nested run
      And each place on it gives a reason, such as a step that checks `npm run bdd` itself

  Rule: No scenario CI runs repeats one of the suite's own scenarios more than 3 times

    @ac-4
    Scenario: None of the scenarios CI runs repeats a scenario of the suite more than 3 times
      Given the suite's feature files
      When the scenarios CI runs are read
      Then none of them runs one of the suite's own scenarios more than 3 times, back to back or otherwise
