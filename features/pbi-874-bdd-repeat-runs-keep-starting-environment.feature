@pbi-874
Feature: Every bdd:repeat run gets the environment bdd:repeat started with, so another scenario's fake npm can't leak into it
  `npm run bdd:repeat -- --times <n> --name "<scenario name>"` (#376) runs one scenario n times, one run after another.
  Several scenarios put a fake npm first on PATH for as long as they run, as #215's, #389's, #399's, #437's and #550's
  steps do. When such a scenario changes PATH in the harness's process while bdd:repeat is between runs, a later run
  can pick up the fake npm and "pass" without running anything real. Or the fake can stay on PATH after its scenario
  ends, and the next scenario in that worker runs it instead of the real npm.
  With this item, every run gets the environment bdd:repeat began with, whatever changes in the harness's process
  after that. And a scenario that puts a fake npm on PATH leaves PATH as it found it when it ends, whether it passed or
  failed.
  "The practice scenario" below is #376's practice scenario "Counts to three". Each of its runs records the npm it finds
  first on PATH and the value of every environment variable the scenario names. "The takeover scenario" is #376's
  scenario "The takeover scenario passes on each of 3 runs back to back". "A fake npm" is an npm that prints that it
  passed and runs nothing.

  Rule: Every run sees PATH as it was when bdd:repeat began

    @ac-1
    Scenario: A fake npm put first on PATH after the first run starts reaches neither the second run nor the third
      Given bdd:repeat is started in the harness's process to run the practice scenario 3 times
      And the real npm is first on PATH when bdd:repeat begins
      When a fake npm is put first on PATH in the harness's process while the first run is under way
      Then the second and third runs each found the real npm first on PATH
      And the second and third runs each saw PATH exactly as it was when bdd:repeat began
      And bdd:repeat reports that 3 of 3 runs passed

    @ac-1
    Scenario: A fake npm put first on PATH between the second and third runs doesn't reach the third run
      Given bdd:repeat is started in the harness's process to run the practice scenario 3 times
      And the real npm is first on PATH when bdd:repeat begins
      When a fake npm is put first on PATH in the harness's process after the second run ends and before the third starts
      Then the third run found the real npm first on PATH
      And the third run saw PATH exactly as it was when bdd:repeat began

    @ac-1
    Scenario: PATH taken back to how it was before the last run doesn't undo the protection for the runs between
      Given bdd:repeat is started in the harness's process to run the practice scenario 3 times
      When a fake npm is put first on PATH in the harness's process while the first run is under way
      And the fake npm is taken off PATH again while the third run is under way
      Then every run found the real npm first on PATH
      And no run's output says only that npm passed

  Rule: No change to any other environment variable in the harness's process reaches a later run

    @ac-2
    Scenario: A variable set in the harness's process between runs is unset in every later run
      Given bdd:repeat is started in the harness's process to run the practice scenario 3 times
      And PBI874_LATE_VARIABLE is not set when bdd:repeat begins
      When PBI874_LATE_VARIABLE is set to "leaked" in the harness's process after the first run ends
      Then PBI874_LATE_VARIABLE was not set in the second run
      And PBI874_LATE_VARIABLE was not set in the third run

    @ac-2
    Scenario: A variable changed in the harness's process between runs keeps its starting value in every later run
      Given PBI874_SETTING is "as started" when bdd:repeat begins
      And bdd:repeat is started in the harness's process to run the practice scenario 3 times
      When PBI874_SETTING is changed to "changed" in the harness's process after the first run ends
      Then PBI874_SETTING was "as started" in the second run
      And PBI874_SETTING was "as started" in the third run

    @ac-2
    Scenario: A variable removed from the harness's process between runs still has its starting value in every later run
      Given PBI874_SETTING is "as started" when bdd:repeat begins
      And bdd:repeat is started in the harness's process to run the practice scenario 3 times
      When PBI874_SETTING is removed from the harness's process after the first run ends
      Then PBI874_SETTING was "as started" in the second run
      And PBI874_SETTING was "as started" in the third run

    @ac-2
    Scenario: Several variables changed at different points between runs reach no later run
      Given PBI874_SETTING is "as started" when bdd:repeat begins
      And PBI874_LATE_VARIABLE is not set when bdd:repeat begins
      And bdd:repeat is started in the harness's process to run the practice scenario 3 times
      When PBI874_SETTING is changed to "changed" in the harness's process after the first run ends
      And PBI874_LATE_VARIABLE is set to "leaked" in the harness's process after the second run ends
      Then every run saw PBI874_SETTING as "as started"
      And no run saw PBI874_LATE_VARIABLE set

  Rule: A scenario that puts a fake npm on PATH leaves its worker's PATH as it found it, passed or failed

    @ac-3
    Scenario: PATH is back as it was once a passing scenario with a fake npm ends
      Given a cucumber worker whose PATH has the real npm first
      When a scenario in that worker puts a fake npm first on PATH and passes
      Then the worker's PATH is exactly as it was before that scenario began
      And the next scenario in that worker finds the real npm first on PATH

    @ac-3
    Scenario: PATH is back as it was once a failing scenario with a fake npm ends
      Given a cucumber worker whose PATH has the real npm first
      When a scenario in that worker puts a fake npm first on PATH and then fails at a later step
      Then the worker's PATH is exactly as it was before that scenario began
      And the next scenario in that worker finds the real npm first on PATH

    @ac-3
    Scenario: PATH is back as it was once a scenario that put two fake npms on PATH ends
      Given a cucumber worker whose PATH has the real npm first
      When a scenario in that worker puts one fake npm first on PATH, then a second one ahead of it, and passes
      Then the worker's PATH is exactly as it was before that scenario began
      And neither fake npm is anywhere on the worker's PATH

    @ac-3
    Scenario: PATH is back as it was once a scenario with a fake npm fails at the step that put it there
      Given a cucumber worker whose PATH has the real npm first
      When a scenario in that worker puts a fake npm first on PATH and fails in that same step
      Then the worker's PATH is exactly as it was before that scenario began

  Rule: The suite's bdd:repeat scenarios pass beside a scenario with a fake npm in parallel workers

    @ac-4 @db
    Scenario: The practice and takeover scenarios pass while a scenario in another worker keeps a fake npm on PATH
      Given `npm run bdd` runs with 2 workers
      And the suite holds #376's scenario "Every run passes, so the script exits 0", which repeats "Counts to three"
      And the suite holds the takeover scenario
      And the suite holds a scenario that puts a fake npm first on PATH and keeps it there while the other two run
      When the suite runs
      Then the scenario "Every run passes, so the script exits 0" passes
      And the takeover scenario passes

    @ac-4 @db
    Scenario: The practice and takeover scenarios pass when the scenario with a fake npm ran before them in the same worker
      Given `npm run bdd` runs with 2 workers
      And a scenario that puts a fake npm first on PATH runs first in each worker
      And the suite holds #376's scenario "Every run passes, so the script exits 0", which repeats "Counts to three"
      And the suite holds the takeover scenario
      When the suite runs
      Then the scenario "Every run passes, so the script exits 0" passes
      And the takeover scenario passes

    @ac-4 @db
    Scenario: The practice and takeover scenarios pass when the scenario with a fake npm fails beside them
      Given `npm run bdd` runs with 2 workers
      And the suite holds #376's scenario "Every run passes, so the script exits 0", which repeats "Counts to three"
      And the suite holds the takeover scenario
      And the suite holds a scenario that puts a fake npm first on PATH and then fails while the other two run
      When the suite runs
      Then the scenario "Every run passes, so the script exits 0" passes
      And the takeover scenario passes
