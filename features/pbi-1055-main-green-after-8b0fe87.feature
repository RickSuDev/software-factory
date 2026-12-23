@pbi-1055
Feature: main is green again after 8b0fe87
  Commit 8b0fe87 merged #1049, the change for #997. It added the #997 scenarios, which run the #990 scenarios in
  scratch clones of the repo, each of which runs the deadlock's regression test again, and it changed the #990 steps
  to ask only that the branch holds #971's deadlock fix. CI's `ci` check failed on main for 8b0fe87 and passed on its
  first parent, b9bdc79. CI's `lint` check passed on both.
  Within the `ci` check, every step passed on 8b0fe87 except one: the scenario run, `npm run bdd -- --tags "not @local"`,
  which ended with exit code 1 after 94 minutes, so a scenario failed; the watchdog didn't stop it. On #997's own
  branch the whole `ci` check passed in 49 minutes.
  "The full run" below means the scenarios CI runs, every one not tagged @local, run as CI runs them, with nothing
  skipped, except this feature's own scenarios, which the full run leaves out so that it never runs itself. Each
  scenario below that makes the full run reads the same one run.

  Rule: Every scenario CI runs passes on main's code, in the full run as CI runs it

    @ac-1
    Scenario: The full run passes on main's code
      Given the code as main holds it now
      When the full run runs, as CI runs it
      Then the run exits 0, with no scenario failed
      And the watchdog didn't stop the run
      And the owner is told how many scenarios passed, failed and were skipped

    @ac-1
    Scenario: The scenarios 8b0fe87 added or changed pass in the full run, not only when run alone
      Given the code as main holds it now
      When the full run runs, as CI runs it
      Then every #997 scenario CI runs passed in that run
      And every #990 scenario CI runs passed in that run
      And none of them was stopped at its time limit

  Rule: Every other check CI runs on main keeps passing

    @ac-1 @regression
    Scenario: The type check, the build and the unit tests pass on main's code
      Given the code as main holds it now
      When the type check, the build and the unit tests each run, as CI runs them
      Then each of them passes

    @ac-1 @regression
    Scenario: The prose lint passes on main's code
      Given the code as main holds it now
      When the prose lint runs over every tracked Markdown and HTML file, as CI's `lint` check runs it
      Then it passes

    @ac-1 @local @regression
    Scenario: The AppHost's type check and lint pass on main's code
      Given the code as main holds it now
      When the AppHost's type check and lint run, as CI runs them after the Aspire restore
      Then each of them passes
