@pbi-726
Feature: npm run coverage measures src/ line and branch coverage under the scenario suite, as a baseline any change to the suite is held to
  `npm run coverage` runs the scenario suite the way `npm run bdd` does and measures how much of the code under src/
  the scenarios ran. It writes reports/coverage-summary.json, which gives each file under src/ its line coverage and
  its branch coverage, and the totals across src/. Code counts as covered whether the scenarios ran it in the
  suite's own processes or in a child process a scenario started, such as a BFF a scenario starts and calls.
  `npm run coverage:compare` holds a change to the suite to a baseline. Given the baseline summary and a new one, it
  exits 0 when no file's coverage dropped. When a file's line or branch coverage dropped, it exits non-zero and names
  each such file with its figure in the baseline and its figure now.
  Most scenarios run `npm run coverage` against a practice suite, whose scenarios run known parts of a practice
  project's src/, so cells and CI can run them in seconds. The scenario that runs the whole suite on main carries the
  tag @local, because it adds a full run of the suite to every build. The owner runs it once and the PR states what
  it reports.

  Rule: A coverage run writes line and branch coverage for each file under src/, and the totals

    @ac-1
    Scenario: A coverage run of a passing practice suite writes each src/ file's line and branch coverage
      Given a practice project whose src/ holds a module the practice suite runs every line and branch of
      And its src/ holds a second module the practice suite runs half the lines of, taking one side of its one branch
      When the owner runs `npm run coverage` on the practice suite
      Then the run exits 0
      And reports/coverage-summary.json gives the first module 100% line coverage and 100% branch coverage
      And it gives the second module less than 100% line coverage and 50% branch coverage
      And it gives totals for line coverage and branch coverage across src/

    @ac-1
    Scenario: A file under src/ that no scenario runs is listed with no coverage
      Given a practice project whose src/ holds a module the practice suite runs
      And its src/ holds a module no scenario of the practice suite loads
      When the owner runs `npm run coverage` on the practice suite
      Then the run exits 0
      And reports/coverage-summary.json lists the module no scenario loads with 0% line coverage
      And the totals count that module's lines as not covered

    @ac-1
    Scenario: Code outside src/ is left out of the summary
      Given a practice project whose src/ holds a module the practice suite runs
      And the practice suite's own step definitions and support code run as well, from outside src/
      When the owner runs `npm run coverage` on the practice suite
      Then reports/coverage-summary.json lists only files under src/
      And its totals count only files under src/

    @ac-1
    Scenario: A coverage run whose scenarios fail exits non-zero
      Given a practice project whose src/ holds a module the practice suite runs
      And one scenario of the practice suite fails
      When the owner runs `npm run coverage` on the practice suite
      Then the run exits non-zero

    @ac-1 @db @local
    Scenario: A coverage run of the whole suite on main writes the summary and exits 0
      Given the code as main holds it now
      When the owner runs `npm run coverage` with no arguments
      Then the run exits 0, with no scenario failed, ambiguous, undefined or pending
      And reports/coverage-summary.json lists every file under src/, each with line coverage and branch coverage
      And it gives totals for line coverage and branch coverage across src/

  Rule: Code that only a child process a scenario starts runs shows as covered

    @ac-2
    Scenario: A module that only a child process runs shows as covered
      Given a practice project whose src/ holds a module that no step runs in the suite's own processes
      And a practice scenario starts a child process that runs every line of that module and then exits
      When the owner runs `npm run coverage` on the practice suite
      Then the run exits 0
      And reports/coverage-summary.json gives that module 100% line coverage

    @ac-2
    Scenario: A route of a server that a scenario starts, calls and stops shows as covered
      Given a practice project whose src/ holds a server with two routes, which no step runs in the suite's own processes
      And a practice scenario starts that server as a child process, calls one of its routes, and stops the server when the scenario ends, the way a BFF scenario stops the BFF
      When the owner runs `npm run coverage` on the practice suite
      Then the run exits 0
      And reports/coverage-summary.json counts the lines of the route the scenario called as covered
      And it counts the lines of the route no scenario called as not covered

    @ac-2
    Scenario: A module that only a child of a child process runs shows as covered
      Given a practice project whose src/ holds a module that no step runs in the suite's own processes
      And a practice scenario starts a child process, which starts a process of its own that runs every line of that module
      When the owner runs `npm run coverage` on the practice suite
      Then reports/coverage-summary.json gives that module 100% line coverage

  Rule: Comparing two summaries fails, naming the file and both figures, when a file's coverage drops

    @ac-3
    Scenario: Two identical summaries compare clean
      Given a baseline coverage summary
      And a new coverage summary identical to it
      When the owner runs `npm run coverage:compare` on the baseline and the new summary
      Then the comparison exits 0

    @ac-3
    Scenario: A file whose coverage rose compares clean
      Given a baseline coverage summary in which src/a.ts has 60% line coverage and 50% branch coverage
      And a new coverage summary in which src/a.ts has 80% line coverage and 75% branch coverage, and every other figure is the same
      When the owner runs `npm run coverage:compare` on the baseline and the new summary
      Then the comparison exits 0

    @ac-3
    Scenario: A file whose line coverage dropped fails the comparison
      Given a baseline coverage summary in which src/a.ts has 80% line coverage
      And a new coverage summary in which src/a.ts has 60% line coverage, and every other figure is the same
      When the owner runs `npm run coverage:compare` on the baseline and the new summary
      Then the comparison exits non-zero
      And its output names src/a.ts as dropping in line coverage from 80% to 60%

    @ac-3
    Scenario: A file whose branch coverage dropped fails the comparison, though its line coverage held
      Given a baseline coverage summary in which src/a.ts has 90% line coverage and 75% branch coverage
      And a new coverage summary in which src/a.ts has 90% line coverage and 50% branch coverage, and every other figure is the same
      When the owner runs `npm run coverage:compare` on the baseline and the new summary
      Then the comparison exits non-zero
      And its output names src/a.ts as dropping in branch coverage from 75% to 50%
      And its output doesn't say src/a.ts dropped in line coverage

    @ac-3
    Scenario: Each file whose coverage dropped is named, and a file that held is not
      Given a baseline coverage summary in which src/a.ts has 80% line coverage, src/b.ts has 70% branch coverage and src/c.ts has 100% line coverage
      And a new coverage summary in which src/a.ts has 60% line coverage, src/b.ts has 40% branch coverage and src/c.ts has 100% line coverage
      When the owner runs `npm run coverage:compare` on the baseline and the new summary
      Then the comparison exits non-zero
      And its output names src/a.ts as dropping in line coverage from 80% to 60%
      And its output names src/b.ts as dropping in branch coverage from 70% to 40%
      And its output doesn't name src/c.ts

    @ac-3
    Scenario: A summary that can't be read fails the comparison, saying which
      Given a baseline coverage summary
      And no new coverage summary at the path the comparison is given
      When the owner runs `npm run coverage:compare` on the baseline and that path
      Then the comparison exits non-zero
      And its output names the path it couldn't read
