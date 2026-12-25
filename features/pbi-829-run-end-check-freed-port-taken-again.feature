@pbi-829
Feature: The BDD run-end check doesn't call a BFF's freed port leaked when another scenario takes it
  #468's scenarios end a BDD run, then check that no BFF the run started is still running and that each port one of
  its BFFs listened on is free. The port check is the step "every port a BFF in the run listened on is free", at
  `features/steps/pbi-468.steps.ts:640`. It fails whenever some process holds one of those ports. But once a BFF has
  exited, its port goes back to the machine, and while the rest of the suite runs beside the check, another scenario
  can pick that same port for a server of its own. The check then reports a leak the run never made, and the
  scenario "A BDD run whose cucumber worker dies leaves no BFF running", at
  `features/pbi-468-scenario-bff-exits-with-its-scenario.feature:103`, fails now and then.
  With this item, the check fails only for a BFF of the run that is still running when the run ends, and its message
  names that BFF: its process id, the port it listened on and the practice scenario that started it. A port that a
  BFF of the run freed and some other process took afterwards doesn't fail the check.
  "Another process" is one the test starts itself, outside the BDD run, that opens a server on the port. "Still
  running" means a process with that BFF's process id is running and isn't a zombie. "Beside the rest of the suite"
  means the scenario runs as CI runs it, with `npm run bdd:repeat` (#376) while the rest of the suite runs in the
  other cucumber workers.
  No scenario CI runs repeats one of the suite's own scenarios more than 3 times (#681), so CI's scenarios below run it
  3 times in a row. Their 20-run copies are tagged @local, so the owner runs them and CI doesn't.

  Rule: A port a run's BFF freed doesn't fail the check when another process takes it after the BFF exits

    @ac-1
    Scenario: Another process takes a port after the run's BFF on it exits, and the check passes
      Given a BDD run of practice scenarios in 2 cucumber workers, none tagged with a BFF item's tag, each of which starts a BFF
      When the BDD run ends
      And another process opens a server on the port one of the run's BFFs listened on, after that BFF has exited
      And the check "every port a BFF in the run listened on is free" is made
      Then the check passes
      And the server the other process opened is still answering on that port

    @ac-1
    Scenario: Other processes take every port the run's BFFs freed, and the check still passes
      Given a BDD run of practice scenarios in 2 cucumber workers, none tagged with a BFF item's tag, each of which starts a BFF
      When the BDD run ends
      And another process opens a server on each port the run's BFFs listened on, after the BFF on it has exited
      And the check "every port a BFF in the run listened on is free" is made
      Then the check passes

    @ac-1
    Scenario: A run stopped from outside whose freed port another process takes still passes the check
      Given a BDD run of practice scenarios in 2 cucumber workers, none tagged with a BFF item's tag, each of which starts a BFF and then waits
      And every practice scenario's BFF answers on its port
      When the run is sent SIGTERM
      And the run ends
      And another process opens a server on the port one of the run's BFFs listened on, after that BFF has exited
      And the check "every port a BFF in the run listened on is free" is made
      Then the check passes

  Rule: A BFF of the run still running when the run ends fails the check, and the failure names that BFF

    @ac-2
    Scenario: One of the run's BFFs is still running when the run ends, so the check fails and names it
      Given a finished BDD run of practice scenarios, each of which started a BFF
      And one of the run's BFFs is still running and listening on its port after the run ended
      When the check "every port a BFF in the run listened on is free" is made
      Then the check fails
      And its message names the still-running BFF's process id, the port it listened on and the practice scenario that started it

    @ac-2
    Scenario: A still-running BFF that no longer holds its port still fails the check
      Given a finished BDD run of practice scenarios, each of which started a BFF
      And one of the run's BFFs is still running after the run ended, but no longer listening on its port
      When the check "every port a BFF in the run listened on is free" is made
      Then the check fails
      And its message names the still-running BFF's process id, the port it listened on and the practice scenario that started it

    @ac-2
    Scenario: Two of the run's BFFs are still running, so the failure names both
      Given a finished BDD run of practice scenarios, each of which started a BFF
      And two of the run's BFFs are still running and listening on their ports after the run ended
      When the check "every port a BFF in the run listened on is free" is made
      Then the check fails
      And its message names each still-running BFF's process id, the port it listened on and the practice scenario that started it

    @ac-2
    Scenario: One BFF still runs while another's freed port was taken, and the failure names only the one still running
      Given a finished BDD run of practice scenarios, each of which started a BFF
      And one of the run's BFFs is still running and listening on its port after the run ended
      And another process opens a server on the port another of the run's BFFs listened on, after that BFF has exited
      When the check "every port a BFF in the run listened on is free" is made
      Then the check fails
      And its message names the still-running BFF's process id, the port it listened on and the practice scenario that started it
      And its message doesn't name the port the other process took

  Rule: The scenario whose cucumber worker dies passes on every one of 3 runs in a row beside the rest of the suite, and of 20 when the owner runs it

    @ac-3
    Scenario: The scenario passes on each of 3 runs in a row while another process takes each port a BFF frees
      Given another process that opens a server on each port a BFF of a BDD run listens on, as soon as that BFF exits
      When the owner runs bdd:repeat 3 times on "A BDD run whose cucumber worker dies leaves no BFF running"
      Then the script exits with code 0
      And the script reports that 3 of 3 runs passed
      And the other process took at least one port a BFF freed during the runs

    @ac-3 @local @serial
    Scenario: The scenario passes on each of 20 runs in a row while another process takes each port a BFF frees
      Given another process that opens a server on each port a BFF of a BDD run listens on, as soon as that BFF exits
      When the owner runs bdd:repeat 20 times on "A BDD run whose cucumber worker dies leaves no BFF running"
      Then the script exits with code 0
      And the script reports that 20 of 20 runs passed
      And the other process took at least one port a BFF freed during the runs

    # Not a regression: today the scenario fails about one run in 20 even on its own.
    # The scenario above forces a freed port to be taken; this one guards the scenario as CI runs it, beside the suite.
    @ac-3
    Scenario: The scenario passes on each of 3 runs in a row beside the rest of the suite, as CI runs it
      When the owner runs bdd:repeat 3 times on "A BDD run whose cucumber worker dies leaves no BFF running"
      Then the script exits with code 0
      And the script reports that 3 of 3 runs passed
      And the script names no run as failed

    # Three runs often miss a flake that comes about one run in 20, so the owner keeps the 20-run check, outside CI.
    @ac-3 @local @serial
    Scenario: The scenario passes on each of 20 runs in a row beside the rest of the suite, as the owner runs it
      When the owner runs bdd:repeat 20 times on "A BDD run whose cucumber worker dies leaves no BFF running"
      Then the script exits with code 0
      And the script reports that 20 of 20 runs passed
      And the script names no run as failed
