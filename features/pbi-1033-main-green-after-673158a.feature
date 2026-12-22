@pbi-1033
Feature: main is green again after 673158a
  Commit 673158a merged #876. It changed how the PBI 133 scenarios start their own Postgres: the Before hook now
  starts it through a container host and moves to another free host port when its first pick is taken. It also
  added a stand-in for Docker that #876's scenarios start their Postgres through. Since that merge, CI fails on main.
  Where FACTORY_PG_BIN is set, as in a cell, Postgres runs from local binaries. There, the type check, the prose lint,
  the unit tests and the PBI 133 and #876 scenarios all pass on main. CI sets no FACTORY_PG_BIN, so on CI each of
  those Postgres instances is a Docker container. That is the path that differs, and the one these scenarios run.
  "As CI runs it" means without FACTORY_PG_BIN, with Postgres from Docker.

  Rule: Where Postgres comes from Docker, as on CI, the PBI 133 scenarios start their Postgres and pass

    @ac-1 @db
    Scenario: As CI runs it, the PBI 133 Before hook starts its Postgres container and its scenarios pass
      Given the code as main holds it now
      When the PBI 133 scenarios run as CI runs them
      Then the PBI 133 Before hook passes
      And every PBI 133 scenario passes

    @ac-1 @db
    Scenario: As CI runs it, a PBI 133 scenario that restarts Postgres gets it back on the same URL and passes
      Given the code as main holds it now
      When the PBI 133 scenario "The next scheduler tick after Postgres restarts succeeds" runs as CI runs it
      Then that scenario passes

  Rule: Where Postgres comes from Docker, as on CI, #876's scenarios pass

    @ac-1 @db
    Scenario: As CI runs it, every #876 scenario passes
      Given the code as main holds it now
      When the #876 scenarios run as CI runs them
      Then every #876 scenario passes

    @ac-1 @db
    Scenario: As CI runs it, the PBI 133 container moves to another free port when its pick is taken, and its scenario passes
      Given the code as main holds it now
      And another program will take the host port the PBI 133 Before hook picks for its Postgres container, after the pick and before the container binds it
      When the PBI 133 scenario "The next query after Postgres ends an idle connection succeeds" runs as CI runs it
      Then that scenario passes
      And the other program received no connection

  Rule: Every check CI runs passes on main

    @ac-1 @db @local
    Scenario: Every scenario CI runs passes on main's code, as CI runs it
      Given the code as main holds it now
      When the owner runs `npm run bdd -- --tags "not @local"` as CI runs it
      Then the run exits 0, with no scenario failed
      And the owner is told how many scenarios passed, failed and were skipped

    @ac-1 @local @regression
    Scenario: The type check, the build, the AppHost's type check and lint, the unit tests and the prose lint pass on main's code
      Given the code as main holds it now
      When the type check, the build, the AppHost's type check and lint, the unit tests and the prose lint each run, as CI runs them
      Then each of them passes
