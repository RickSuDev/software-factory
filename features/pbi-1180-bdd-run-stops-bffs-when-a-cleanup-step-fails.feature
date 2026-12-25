@pbi-1180
Feature: A run of the suite always stops the servers it started, even when one of its cleanup steps fails
  When a BDD run ends, `npm run bdd` cleans up after it in steps. It first stops the test databases the run started
  (#486), and only then stops every other process the run started, the BFFs among them (#468). Today, when stopping
  the test databases fails, the steps after it never run, so the run's BFFs are left running and keep their ports.
  Then #468's check "no BFF process the run started is still running" fails, and its message says which BFFs still run
  but not how the run ended or what it printed, so there is nothing to tell why they were left.
  With this item, every BFF the run started is stopped however its other cleanup steps go. A cleanup step that fails
  is named in the run's output, with why it failed, and the run's exit code says it didn't pass. When the check for
  leftover BFFs fails, its message holds the run's exit code and the last lines of its output.
  To see this, the test runs practice scenarios as a whole BDD run, the way #468's scenarios do. Each practice scenario
  starts a BFF through the shared BFF start step, and the test records each BFF's process and port. "Stopping the test
  databases fails" means the test makes that cleanup step fail with a reason of its own, which the test knows.
  "Still running" means a process with that BFF's process id is running and isn't a zombie.

  Rule: Every BFF the run started is stopped, even when stopping its test databases fails

    # A scenario's own hooks stop its BFF when the scenario ends, so only BFFs whose scenarios never got to end are left
    # for the run's cleanup. Killing cucumber-js outright leaves every BFF to it.
    @ac-1
    Scenario: Stopping the test databases fails as the run ends, and every BFF the run started is still stopped
      Given a BDD run of practice scenarios in 2 cucumber workers, none tagged with a BFF item's tag, each of which starts a BFF and then waits
      And every practice scenario's BFF answers on its port
      And stopping the run's test databases will fail as the run ends
      When the run's cucumber-js process is killed outright
      And the run ends
      Then no BFF process the run started is still running

    @ac-1
    Scenario: Stopping the test databases fails, and a BFF that ignores being asked to stop is still stopped
      Given a BDD run of practice scenarios in 2 cucumber workers, none tagged with a BFF item's tag, each of which starts a BFF and then waits
      And one practice scenario's BFF keeps running when it is asked to stop
      And every practice scenario's BFF answers on its port
      And stopping the run's test databases will fail as the run ends
      When the run's cucumber-js process is killed outright
      And the run ends
      Then no BFF process the run started is still running

  Rule: A cleanup step that fails is named in the run's output with why, and the run doesn't pass

    @ac-2
    Scenario: Stopping the test databases fails, so the output names that step and why, and the run doesn't pass
      Given a BDD run of practice scenarios in 2 cucumber workers, none tagged with a BFF item's tag, each of which starts a BFF
      And every practice scenario passes
      And stopping the run's test databases will fail as the run ends
      When the BDD run ends
      Then the run's output says that stopping the test databases failed
      And the run's output gives the reason stopping the test databases failed
      And the run's exit code says it did not pass

    @ac-2
    Scenario: Stopping the test databases fails in a run with a failing scenario, and the output still names that step
      Given a BDD run of practice scenarios in 2 cucumber workers, none tagged with a BFF item's tag, each of which starts a BFF
      And one practice scenario fails on its last step
      And stopping the run's test databases will fail as the run ends
      When the BDD run ends
      Then the run's output says that stopping the test databases failed
      And the run's output gives the reason stopping the test databases failed
      And the run's exit code says it did not pass

  Rule: A failed check for leftover BFFs says how the run ended and what it last printed

    @ac-3
    Scenario: A BFF is still running after the run ends, so the check's message holds the exit code and the run's last output
      Given a finished BDD run of practice scenarios, each of which started a BFF
      And one of the run's BFFs is still running and listening on its port after the run ended
      When the check "no BFF process the run started is still running" is made
      Then the check fails
      And its message holds the run's exit code
      And its message holds the last lines of the run's output

    @ac-3
    Scenario: A run that passed leaves a BFF running, and the check's message still holds the exit code and last output
      Given a finished BDD run of practice scenarios, each of which started a BFF, whose exit code says it passed
      And one of the run's BFFs is still running and listening on its port after the run ended
      When the check "no BFF process the run started is still running" is made
      Then the check fails
      And its message holds the run's exit code
      And its message holds the last lines of the run's output

  Rule: A run whose cucumber-js process is killed outright still leaves no BFF running, as today

    @ac-4 @regression
    Scenario: The run's cucumber-js process is killed outright, and no BFF it started is still running
      Given a BDD run of practice scenarios in 2 cucumber workers, none tagged with a BFF item's tag, each of which starts a BFF and then waits
      And every practice scenario's BFF answers on its port
      When the run's cucumber-js process is killed outright
      And the run ends
      Then the run's exit code says it did not pass
      And no BFF process the run started is still running
