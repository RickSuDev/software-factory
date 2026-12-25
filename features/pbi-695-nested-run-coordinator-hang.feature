@pbi-695
Feature: A nested cucumber run that a scenario starts can't hang its cell once its workers have exited
  Some of the suite's scenarios start a nested cucumber run over other scenarios and wait for it to end. PBI 396's
  scenarios do, to run PBI 157's, PBI 158's and PBI 376's scenarios as `npm run bdd` does. A nested run has a
  coordinator, the cucumber-js process the step starts, and, when it runs in parallel, workers that the coordinator
  hands scenarios to. Today the step waits for the coordinator to end, with no limit short of the scenario's own time
  limit. In a cell under its caps, a nested run's workers can all exit, for instance when the kernel kills one at the
  cell's memory cap, while its coordinator keeps running and never writes a `testRunFinished` to its report. The step
  then waits on it for good, and the cell's run hangs until its command timeout kills it, with nothing to say which
  nested run it was waiting on.
  With this item, once every worker of a nested run has exited, its coordinator has a time limit to end. If it's still
  running when that time limit passes, the step kills it, and the scenario fails, naming the nested run that didn't
  finish. A nested run whose workers are still running isn't killed for it, and a coordinator that ends within the
  time limit isn't killed.
  "A practice suite" is a small suite whose steps the test sets to pass, run for a while or block, and whose
  coordinator the test can keep running after its workers have exited. "The coordinator time limit" is the time limit
  a nested run's coordinator has to end once its workers have all exited. "Names the nested run" means the failure
  gives the feature files and tags the nested run was started with.
  The scenarios that start a practice suite run it as a nested run, the way PBI 396's scenarios start theirs, with a
  short coordinator time limit, so cells and CI both run them. Scenarios tagged @db need Postgres, which each test
  starts for itself. The scenario tagged @local needs Docker and the image "factory-cell:local", so CI and cells skip
  it, and the owner runs it and the PR records what it reports.

  Rule: The @pbi-396 scenarios end in a cell under its caps, each nested run either finishing or named in a failure

    @ac-1 @local @serial
    Scenario: Run in a fresh cell under the cell's caps, the @pbi-396 scenarios end, and no nested run of theirs is left hanging
      Given the factory runs in the owner's Docker
      When a fresh cell, under the cell's caps, runs `npm run bdd -- --tags "@pbi-396"` on a copy of the checkout it runs from
      Then the command ends with an exit status of its own before the cell's command timeout
      And every nested run the scenarios started either ended with a `testRunFinished` in its report, or the scenario that started it failed within its time limit and named that nested run
      And no process of any nested run is still running in the cell
      And the owner is told, for each nested run, whether it finished or which scenario's failure named it

    @ac-1 @db
    Scenario: A PBI 396 scenario whose nested run loses every worker fails soon after, and names its nested run
      Given the coordinator time limit is 5 seconds
      When PBI 396's step runs every scenario of PBI 158 not tagged @local as a nested run
      And every worker of that nested run is killed once it has started a scenario, as the kernel kills one at the cell's memory cap
      Then the step ends within 30 seconds of the last worker being killed
      And the step fails
      And its failure names the nested run of PBI 158's scenarios not tagged @local as the one that didn't finish
      And no process of that nested run is still running

  Rule: Once a nested run's workers have all exited, a coordinator still running past its time limit is killed and the scenario fails

    @ac-2
    Scenario: A coordinator still running after its workers have exited is killed once the time limit passes
      Given a practice suite of 2 scenarios that each pass
      And the practice suite's coordinator keeps running after its workers have exited
      And the coordinator time limit is 5 seconds
      When a scenario starts the practice suite as a nested run with 2 workers
      Then both workers of the nested run exited
      And the step killed the coordinator no sooner than 5 seconds and within 30 seconds after the last worker exited
      And the scenario fails
      And its failure names the practice suite's nested run as the one that didn't finish
      And its failure says the nested run's workers had all exited and its coordinator was still running after 5 seconds
      And no process of the nested run is still running

    @ac-2
    Scenario: A coordinator whose workers were killed mid-scenario is killed once the time limit passes
      Given a practice suite of 2 scenarios that each block forever, printing nothing
      And the coordinator time limit is 5 seconds
      When a scenario starts the practice suite as a nested run with 2 workers
      And both workers of the nested run are killed while their scenarios run
      Then the nested run's report holds no `testRunFinished`
      And the step killed the coordinator no sooner than 5 seconds and within 30 seconds after the last worker was killed
      And the scenario fails
      And its failure names the practice suite's nested run as the one that didn't finish
      And no process of the nested run is still running

    @ac-2
    Scenario: Workers that run quietly past the time limit aren't cut short, and the coordinator left behind them is killed
      Given a practice scenario "Thinks quietly" that runs for 10 seconds, prints nothing and passes
      And the practice suite's coordinator keeps running after its workers have exited
      And the coordinator time limit is 5 seconds
      When a scenario starts the practice suite as a nested run with 1 worker
      Then "Thinks quietly" passed in the nested run's report
      And the coordinator was still running when "Thinks quietly" finished
      And the step killed the coordinator no sooner than 5 seconds and within 30 seconds after the worker exited
      And the scenario fails
      And its failure names the practice suite's nested run as the one that didn't finish

    @ac-2
    Scenario: Of two nested runs in one scenario, only the one whose coordinator outlives its time limit is killed and named
      Given the coordinator time limit is 5 seconds
      And a practice suite "Ends late" of 2 scenarios that each pass, whose coordinator ends 2 seconds after its workers have exited
      And a practice suite "Never ends" of 2 scenarios that each pass, whose coordinator keeps running after its workers have exited
      When a scenario starts "Ends late" and then "Never ends", each as a nested run with 2 workers
      Then the nested run of "Ends late" ended with a `testRunFinished` in its report
      And the step didn't kill the coordinator of "Ends late"
      And the step killed the coordinator of "Never ends" no sooner than 5 seconds and within 30 seconds after its last worker exited
      And the scenario fails
      And its failure names the nested run of "Never ends" as the one that didn't finish
      And its failure doesn't name the nested run of "Ends late"
