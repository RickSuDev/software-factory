@pbi-1055
Feature: main is green again after 8b0fe87
  Commit 8b0fe87 merged #1049, the change for #997. It added the #997 scenarios, which run the #990 scenarios in
  scratch clones of the repo, each of which runs the deadlock's regression test again, and it changed the #990 steps
  to ask only that the branch holds #971's deadlock fix. CI's `ci` check failed on main for 8b0fe87 and passed on its
  first parent, b9bdc79. CI's `lint` check passed on both.
  Within the `ci` check, every step passed on 8b0fe87 except one: the scenario run, `npm run bdd -- --tags "not @local"`.
  It failed after 94 minutes, where the whole `ci` check on b9bdc79 took 65 minutes and on #997's own branch 49.
  Run alone, the #997 and #990 scenarios pass on main's code. So "passes" below means passes in the full run, as CI
  runs it, with every other scenario beside it.
  "As CI runs it" means what .github/workflows/ci.yml runs on a push to main: the same commands, with nothing skipped.

  Rule: Every scenario CI runs passes on main's code, in the full run as CI runs it

    @ac-1 @local
    Scenario: The full scenario run CI makes passes on main's code
      Given the code as main holds it now
      When the owner runs `npm run bdd -- --tags "not @local"`, as CI runs it
      Then the run exits 0, with no scenario failed
      And the watchdog didn't stop the run
      And the owner is told how many scenarios passed, failed and were skipped

    @ac-1 @local
    Scenario: The scenarios 8b0fe87 added or changed pass in the full run, not only when run alone
      Given the code as main holds it now
      When the owner runs `npm run bdd -- --tags "not @local"`, as CI runs it
      Then every #997 scenario CI runs passes in that run
      And every #990 scenario CI runs passes in that run
      And none of them was stopped at its time limit

  Rule: Every other check CI runs on main keeps passing

    @ac-1 @local @regression
    Scenario: The type check, the build, the AppHost's checks and the unit tests pass on main's code
      Given the code as main holds it now
      When the type check, the build, the AppHost's type check and lint, and the unit tests each run, as CI runs them
      Then each of them passes

    @ac-1 @local @regression
    Scenario: The prose lint passes on main's code
      Given the code as main holds it now
      When the prose lint runs over every tracked Markdown and HTML file, as CI's `lint` check runs it
      Then it passes
