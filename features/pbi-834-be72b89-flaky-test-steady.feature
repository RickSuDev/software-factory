@pbi-834
Feature: The test that flaked on be72b89's first CI run passes every time, and still fails when what it waits for never happens
  CI's first run of commit be72b89 failed on one scenario or unit test, and a re-run of the same commit passed. So
  the test is flaky: the same code passes or fails by chance. This item finds that test, finds the condition that
  made it fail, such as a race, a deadline too short for a loaded machine, or state another scenario left behind,
  and fixes the cause.
  "The flaky test" below means the scenario or unit test that failed on CI's first run of be72b89. "Its deadline"
  means how long the flaky test waited for the behaviour it checks before the fix. The fix keeps that deadline and
  keeps the test in the parallel suite: it doesn't make the test wait longer, doesn't tag it @serial, and doesn't
  tag it out of `npm run bdd`.
  "The forced condition" means a test seam that makes the condition behind be72b89's failure happen on every run,
  so the failure no longer depends on chance.
  Scenarios tagged @db need Postgres, which each test starts for itself, so cells and CI both run them. The one
  scenario tagged @local runs the whole suite, which a cell's own suite run can't run inside itself.

  Rule: The flaky test passes on every one of 20 runs in a row

    @ac-1 @db
    Scenario: The flaky test passes on each of 20 runs back to back
      Given the code with this item's fix
      When the owner runs the flaky test 20 times in a row, with `npm run bdd:repeat -- --times 20 --name "<scenario name>"` for a scenario
      Then the run exits with code 0
      And it reports that 20 of 20 runs passed
      And it names no run that failed

    @ac-1 @db
    Scenario: The flaky test passes on each of 20 runs back to back with BDD_WORKERS at 4 and the machine kept busy
      Given the code with this item's fix
      And BDD_WORKERS is 4
      And the machine is kept busy by other work for the whole time the runs take
      When the owner runs the flaky test 20 times in a row
      Then it reports that 20 of 20 runs passed

    @ac-1
    Scenario: The item names the flaky test and the condition that made it fail on be72b89
      Given the code with this item's fix
      When the owner reads the item's write-up of the be72b89 failure
      Then it names the flaky test, with its feature file or test file
      And it names the condition that made the flaky test fail on CI's first run of be72b89
      And it links that CI run

  Rule: A test that forces the condition behind be72b89's failure fails on the code before the fix and passes on the fixed code

    @ac-2 @db
    Scenario: The flaky test fails on every run under the forced condition on the code before the fix
      Given the code as it was before this item's fix
      And the forced condition happens on every run
      When the owner runs the flaky test 5 times in a row
      Then every one of the 5 runs fails
      And each failure is the same failure CI reported on its first run of be72b89

    @ac-2 @db
    Scenario: The flaky test passes on every run under the forced condition on the fixed code
      Given the code with this item's fix
      And the forced condition happens on every run
      When the owner runs the flaky test 5 times in a row
      Then every one of the 5 runs passes

    @ac-2 @db
    Scenario: The test of the forced condition is part of the suite, so a change that brings the cause back fails it
      Given the code with this item's fix
      When the owner lists the tests `npm run bdd` and `npm test` select
      Then a test that forces the condition behind be72b89's failure is among them
      And it carries no @local tag

  Rule: The flaky test still fails within its old deadline when what it waits for never happens

    @ac-3 @db
    Scenario: The flaky test fails within its deadline when the behaviour it waits for never happens
      Given the code with this item's fix
      And the behaviour the flaky test waits for is kept from ever happening
      When the flaky test runs
      Then it fails
      And it fails no later than its deadline from before the fix
      And its failure says the behaviour it waited for didn't happen

    @ac-3
    Scenario: The fix doesn't make the flaky test wait longer than its deadline from before the fix
      Given the code as it was before this item's fix
      And the code with this item's fix
      When the owner compares how long the flaky test waits for the behaviour it checks in each
      Then the fixed code waits no longer than the code before the fix

  Rule: The fixed test stays in the parallel suite, with no @serial tag and no tag that leaves it out of npm run bdd

    @ac-4
    Scenario: npm run bdd still selects the fixed scenario after the fix
      Given the code with this item's fix
      When the owner dry-runs `npm run bdd -- --dry-run --tags "not @local"`
      Then the flaky test is among the scenarios it selects

    @ac-4
    Scenario: The fixed scenario carries no @serial tag and no tag it didn't carry before the fix
      Given the code as it was before this item's fix
      And the code with this item's fix
      When the owner reads the flaky test's tags in each
      Then the fixed scenario carries no @serial tag
      And it carries no @local tag
      And it carries no tag that the code before the fix didn't give it

  Rule: The suite passes under npm run bdd with BDD_WORKERS at 4 after the fix

    @ac-5 @db
    Scenario: The flaky test's feature file passes beside the feature files that ran with it on be72b89, with BDD_WORKERS at 4
      Given the code with this item's fix
      And BDD_WORKERS is 4
      When the owner runs `npm run bdd` on the flaky test's feature file together with the feature files that ran beside it on CI's first run of be72b89
      Then the run exits with code 0
      And every scenario it selects passes
      And no scenario in it is reported failed, ambiguous, undefined or pending

    @ac-5 @db
    Scenario: The flaky test's feature file passes 3 times in a row with BDD_WORKERS at 4
      Given the code with this item's fix
      And BDD_WORKERS is 4
      When the owner runs `npm run bdd` on the flaky test's feature file 3 times in a row
      Then each of the 3 runs exits with code 0
      And every scenario each run selects passes

    @ac-5 @db @local
    Scenario: Every scenario npm run bdd selects passes with BDD_WORKERS at 4
      Given the code with this item's fix
      And BDD_WORKERS is 4
      When the owner runs `npm run bdd -- --tags "not @local"`, as CI runs it
      Then the run exits with code 0
      And no scenario in it is reported failed, ambiguous, undefined or pending
