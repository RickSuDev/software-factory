@pbi-827
Feature: A test run a stage's agent starts reports the suite's own exit status, and has the cell's Postgres and worker settings
  When a stage's agent starts a test run in the background, the cell runs it and then tells the agent its exit status
  and its last lines of output (PBI 437). The cell runs the command as one shell line, so a suite piped through
  `grep` reports grep's exit status, not the suite's. A failing suite whose output grep filters reads as exit 0, and
  the agent takes it for a pass.
  The cell image sets FACTORY_PG_BIN, so a test can start its own Postgres from those binaries (PBI 22), and sets
  BDD_WORKERS, so `npm run bdd` runs in the cell's worker count (PBI 519). An agent's test run doesn't always get
  them, and then a test that starts its own Postgres fails to connect with an ENOENT socket error.
  With this item, the exit status the agent is given for a test run is the suite's own when the suite fails, even
  when a filter later in the pipe exits 0. Each test run an agent starts, whether the cell runs it in the background
  or the agent runs it in its own shell, has FACTORY_PG_BIN and BDD_WORKERS as the cell image sets them, and a test
  that starts its own Postgres connects to it.
  The scenarios run the cell engine against a fake control plane, a fake agent and a fake repo. Unless a scenario
  says otherwise, the run is for item 482, whose scenarios were signed off, and the cell image sets FACTORY_PG_BIN to
  the Postgres binaries installed in the cell and BDD_WORKERS to "2". The Postgres scenarios start a real Postgres
  from those binaries, so they run only where those binaries exist, as in a cell.

  Rule: The exit status the agent is given for a failing suite is the suite's own, even when a filter later in the pipe exits 0

    @ac-4
    Scenario: A failing suite piped through grep that exits 0 reports the suite's non-zero status
      Given Green's agent starts "npm test 2>&1 | grep -E 'passing|failing'" in the background
      And "npm test" prints "3 passing" and "1 failing" and exits 1
      And "grep" finds those lines and exits 0
      When the cell runs Green
      Then Green's agent is told the test run exited 1
      And Green's agent isn't told the test run exited 0

    @ac-4
    Scenario: The suite's own status comes through whatever non-zero status it exits with
      Given Red's agent starts "npm run bdd -- --tags @pbi-482 | grep -v '^$'" in the background
      And "npm run bdd -- --tags @pbi-482" prints "2 scenarios (2 failed)" and exits 2
      And "grep" finds lines to print and exits 0
      When the cell runs Red
      Then Red's agent is told the test run exited 2

    @ac-4
    Scenario: A failing suite whose output passes through more than one filter still reports the suite's status
      Given Green's agent starts "npm test 2>&1 | grep -E 'passing|failing' | tail -n 5" in the background
      And "npm test" prints "3 passing" and "1 failing" and exits 1
      And "grep" and "tail" both exit 0
      When the cell runs Green
      Then Green's agent is told the test run exited 1

    @ac-4
    Scenario: A failing suite wrapped in a shell call and piped through grep reports the suite's status
      Given Green's agent starts "bash -c \"npm test | grep failing\"" in the background
      And "npm test" prints "1 failing" and exits 1
      And "grep" finds that line and exits 0
      When the cell runs Green
      Then Green's agent is told the test run exited 1

    @ac-4
    Scenario: A failing suite the agent runs in its own shell, piped through grep, reports the suite's status
      Given Green's agent runs "npm test 2>&1 | grep -E 'passing|failing'" in its own shell, in the foreground
      And "npm test" prints "3 passing" and "1 failing" and exits 1
      And "grep" finds those lines and exits 0
      When the cell runs Green
      Then the exit status Green's agent sees for that command is 1

  Rule: Each test run a stage's agent starts has FACTORY_PG_BIN and BDD_WORKERS as the cell image sets them

    @ac-5 @regression
    Scenario: A test run the cell runs in the background for the agent holds both values
      Given Green's agent starts "npm test" in the background
      When the cell runs Green
      Then the environment of that test run holds FACTORY_PG_BIN as the cell image sets it
      And the environment of that test run holds BDD_WORKERS "2"

    @ac-5 @regression
    Scenario: A test run the agent runs in its own shell holds both values
      Given Green's agent runs "npm test" in its own shell, in the foreground
      When the cell runs Green
      Then the environment of that test run holds FACTORY_PG_BIN as the cell image sets it
      And the environment of that test run holds BDD_WORKERS "2"

    @ac-5 @regression
    Scenario Outline: The <stage> stage's agent's test runs hold both values
      Given <stage>'s agent starts "npm run bdd" in the background
      And <stage>'s agent runs "npm test" in its own shell, in the foreground
      When the cell runs <stage>
      Then the environment of each of those test runs holds FACTORY_PG_BIN as the cell image sets it
      And the environment of each of those test runs holds BDD_WORKERS "2"

      Examples:
        | stage       |
        | Red         |
        | Green       |
        | self-review |
        | PR review   |

    @ac-5 @regression
    Scenario: A cell image that sets another worker count passes that count on
      Given the cell image sets BDD_WORKERS to "3"
      And Green's agent starts "npm run bdd" in the background
      When the cell runs Green
      Then the environment of that test run holds BDD_WORKERS "3"

  Rule: A test that starts its own Postgres, in a test run a stage's agent starts, connects to it

    @ac-5 @regression
    Scenario: A test that starts its own Postgres, in a run the cell runs in the background, connects without an ENOENT socket error
      Given Green's agent starts a test run in the background whose test starts its own Postgres and queries it
      When the cell runs Green
      Then that test connected to its Postgres
      And that test run's output holds no ENOENT socket error
      And Green's agent is told the test run exited 0

    @ac-5 @regression
    Scenario: A test that starts its own Postgres, in a run the agent runs in its own shell, connects without an ENOENT socket error
      Given Green's agent runs a test run in its own shell, in the foreground, whose test starts its own Postgres and queries it
      When the cell runs Green
      Then that test connected to its Postgres
      And that test run's output holds no ENOENT socket error
      And the exit status Green's agent sees for that test run is 0
