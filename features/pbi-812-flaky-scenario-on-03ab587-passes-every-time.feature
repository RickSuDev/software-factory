@pbi-812
Feature: The scenario that failed CI on 03ab587 and passed on a re-run passes every time, and still fails when it should
  CI's `ci` check failed on commit 03ab587, in attempt 1 of run 48614310997, and passed on attempt 2 with no change
  to the code. In the failed attempt, the type check, the build and `npm test` all passed. Only the step
  `npm run bdd -- --tags "not @local"` failed. So the test that fails now and then is a scenario, not a unit test.
  The job log of the failed attempt names each scenario that failed in it.
  With this item, each scenario that failed in that run is found and fixed. Each one passes every time, and still
  fails, within the deadline it had before the fix, when the behaviour it checks doesn't happen. The PR names each
  failed scenario and the cause found for its intermittent failure.
  "The flaky scenario" means each scenario that the job log of the failed attempt names as failed. When it names
  more than one, each scenario below holds for each of them.
  "The cause, forced" means the condition the PR names as the cause of the intermittent failure, made to hold on
  every run instead of now and then. Forcing it is how a cell or CI can prove the fix in a few runs, where a flake
  that shows up once in many runs could otherwise pass by chance.
  "Before the fix" means the flaky scenario, its step definitions and the code they drive as they stood on main
  where this item's branch left it.
  Scenarios tagged @local run the full suite, or a scenario 20 times. The owner runs them once and the PR records
  the run. Cells and CI run the rest.

  Rule: The PR names each scenario that failed in the run, and the cause found for each

    @ac-1 @local
    Scenario: The PR body names each scenario that failed in the run and the cause of its intermittent failure
      Given the job log of the failed attempt of the `ci` check on 03ab587
      When the PR for this item is opened
      Then its body names each scenario that the job log names as failed, with its feature file
      And for each of them, its body names the cause found for its intermittent failure
      And its body names no scenario as failed in that run that the job log doesn't name as failed

    @ac-1
    Scenario: The cause found makes the flaky scenario fail before the fix, and no longer fails it after the fix
      Given the cause, forced
      When the flaky scenario as it stood before the fix runs 3 times back to back
      Then it fails on each of the 3 runs
      When the flaky scenario as it stands with the fix runs 3 times back to back
      Then it passes on each of the 3 runs

  Rule: The fixed scenario passes every time it is repeated

    @ac-2
    Scenario: The fixed scenario passes on each of 3 runs back to back with the cause forced
      Given the cause, forced
      When the owner runs `npm run bdd:repeat -- --times 3 --name` with the flaky scenario's name
      Then the script exits with code 0
      And the script reports that 3 of 3 runs passed

    @ac-2 @local
    Scenario: The fixed scenario passes on each of 20 runs back to back
      When the owner runs `npm run bdd:repeat -- --times 20 --name` with the flaky scenario's name
      Then the script exits with code 0
      And the script reports that 20 of 20 runs passed

    @ac-2 @local
    Scenario: The fixed scenario passes on each of 20 runs back to back with the cause forced
      Given the cause, forced
      When the owner runs `npm run bdd:repeat -- --times 20 --name` with the flaky scenario's name
      Then the script exits with code 0
      And the script reports that 20 of 20 runs passed

  Rule: The fixed scenario still fails when the behaviour it checks doesn't happen, within the deadline it had before

    @ac-3
    Scenario: The fixed scenario fails when the behaviour doesn't happen, and passes when it does, with the cause forced
      Given the cause, forced
      And the behaviour the flaky scenario checks never happens
      When the owner runs `npm run bdd:repeat -- --times 3 --name` with the flaky scenario's name
      Then the script exits with a non-zero code
      And the script names runs 1, 2 and 3 as failed
      And each run failed on a Then step, because the behaviour the scenario checks didn't happen
      And each run failed no later than the deadline the scenario had before the fix
      Given the behaviour the flaky scenario checks happens as it should
      When the owner runs `npm run bdd:repeat -- --times 3 --name` with the flaky scenario's name
      Then the script exits with code 0
      And the script reports that 3 of 3 runs passed

    @ac-3
    Scenario: With the cause forced, behaviour just inside the deadline passes, and behaviour just after it fails
      Given the cause, forced
      And the behaviour the flaky scenario checks happens just inside the deadline the scenario had before the fix
      When the flaky scenario runs 3 times back to back
      Then it passes on each of the 3 runs
      Given the behaviour the flaky scenario checks happens only just after that deadline
      When the flaky scenario runs 3 times back to back
      Then it fails on each of the 3 runs, on a Then step
      And each run failed no later than that deadline

    @ac-3
    Scenario: The fixed scenario's deadline is no longer than the one it had before the fix
      Given the flaky scenario as it stood before the fix, and as it stands with the fix
      When the deadlines the scenario waits on are compared
      Then no deadline it waits on is longer with the fix than it was before the fix

  Rule: The fix passes in the full suite and takes no test out of it, skips none and removes no assertion

    @ac-4 @db @local
    Scenario: The fixed scenario passes in the full suite at the default 4 workers
      Given the code with the fix in place
      When the owner runs `npm run bdd -- --tags "not @local"` at the default 4 parallel workers, as CI runs it
      Then the run exits 0, with no scenario failed, ambiguous, undefined or pending
      And the flaky scenario ran in it and passed
      And the owner is told how many scenarios passed, failed and were skipped

    @ac-4 @local @regression
    Scenario: The unit tests pass with the fix in place
      Given the code with the fix in place
      When the owner runs `npm test`
      Then it exits 0, with no test failed
      And no test is reported skipped or todo that wasn't skipped or todo before the fix

    @ac-4 @regression
    Scenario: Every scenario CI ran before the fix is still selected for CI's run
      Given the code with the fix in place
      When the owner dry-runs every scenario CI runs, with `npm run bdd -- --dry-run --tags "not @local"`
      Then every scenario CI selected before the fix is selected, the flaky scenario among them
      And no scenario that CI selected before the fix now carries a tag that keeps it out of CI's run

    @ac-4 @regression
    Scenario: The fixed scenario keeps every check it made before the fix
      Given the flaky scenario as it stood before the fix, and as it stands with the fix
      When their steps are compared
      Then every Then step it had before the fix is still in it with the fix
      And no step definition behind those Then steps has lost an assertion it made before the fix
