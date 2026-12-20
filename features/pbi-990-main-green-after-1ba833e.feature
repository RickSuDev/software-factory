@pbi-990
Feature: main is green again after 1ba833e, and the deadlock check still takes the fix out once the fix is on main
  Commit 1ba833e merged #971, the fix for the deadlock in the parallel BDD run. One of its scenarios,
  "The deadlock's regression test hangs or fails once the fix is taken out" in
  features/pbi-649-bdd-run-never-hangs.feature, builds a copy of the code without the fix and checks that the
  deadlock's regression test hangs or fails against that copy. It got "the code without the fix" by putting the
  fix's source files back as they stood where the branch left main. That worked on #971's own branch. Once the fix
  merged, main holds the fix, so on main, and on every branch cut from it since, the fix's files already match that
  point. Nothing is put back, the copy is the fixed code, and the scenario fails. That is the one scenario CI's
  `ci` check fails on main. CI's other steps, and the other 4505 scenarios, pass.
  "Before the fix" means the deadlock's code as it stood before #971 changed it, whatever main holds now.

  Rule: On main, the deadlock check builds its copy of the code without the fix, and the scenario passes

    @ac-1
    Scenario: On main as it stands with the fix merged, the scenario that takes the fix out passes
      Given the code as main holds it now, with #971's deadlock fix merged
      When the suite runs the scenario "The deadlock's regression test hangs or fails once the fix is taken out"
      Then that scenario passes

    @ac-1
    Scenario: On main, each source file the fix changed is put back as it stood before the fix
      Given the code as main holds it now, with #971's deadlock fix merged
      When the copy of the code without the fix is made, as that scenario makes it
      Then each source file the fix changed is put back in the copy
      And each file put back holds its content from before the fix, which differs from what main holds now
      And the deadlock's regression test is kept in the copy as main holds it

    @ac-1
    Scenario: On main, the deadlock's regression test hangs or fails against the copy without the fix
      Given the code as main holds it now, with #971's deadlock fix merged
      When the copy of the code without the fix is made, as that scenario makes it
      And the deadlock's regression test runs against that copy, stopped after 2 minutes if it hasn't ended
      Then the regression test did not pass against the copy
      And it either was stopped while still blocked or ended with a failing test

    @ac-1
    Scenario: On a later item's branch cut from main, the scenario that takes the fix out still passes
      Given an item's branch cut from main as main holds it now, with one commit of its own that touches no deadlock code
      When the suite runs the scenario "The deadlock's regression test hangs or fails once the fix is taken out" on that branch
      Then that scenario passes

    @ac-1
    Scenario: A file named as one the fix changed, which the fix never changed, still fails the scenario, and only that file is named
      Given the code as main holds it now, with #971's deadlock fix merged
      And the list of files the fix changed also names "README.md", which the fix never changed
      When the suite runs the scenario "The deadlock's regression test hangs or fails once the fix is taken out"
      Then that scenario fails
      And its failure names "README.md" as a file the fix never changed
      And its failure names no other file

  Rule: Every other check CI runs on main keeps passing

    @ac-1 @local @regression
    Scenario: The type check, the build, the unit tests and the prose lint pass on main's code
      Given the code as main holds it now
      When the type check, the build, the unit tests and the prose lint each run, as CI runs them
      Then each of them passes

    @ac-1 @db @local @regression
    Scenario: Every scenario CI runs passes on main's code
      Given the code as main holds it now
      When the owner runs `npm run bdd -- --tags "not @local"`, as CI runs it
      Then the run exits 0, with no scenario failed
      And the owner is told how many scenarios passed, failed and were skipped
