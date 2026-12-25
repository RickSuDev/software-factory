@pbi-1194 @db
Feature: The scenario that made `tests (4)` flaky on d80b51f passes however much else its test process logs
  On d80b51f, #666's commit, the `tests (4)` and `ci` checks failed on their first run and passed on a re-run with no
  code change. The factory filed #1187 for the one test that first run named as failing: the scenario
  "A trusted comment in a still-open thread after the question re-queues the item at address" in
  features/pbi-305-no-review-text-requeue.feature. It failed at "the scheduler runs once". That step fails when any
  error is logged anywhere in the test process while the scheduler runs, not just an error the scheduler logs. On that
  run, a worker that an earlier scenario had started and stopped kept logging "rate limit: reading the shared holds
  failed, so this process keeps to its own", and that line landed during the scheduler's run.
  #1186 stopped that one worker from logging. The step still fails on any error from outside the scheduler, so the next
  stray line from another scenario's leftovers can fail it again. With this item, the step fails only on errors the
  scheduler logs itself. Each step keeps the time limit it had, so the scenario still fails when the item isn't
  re-queued.
  CI's fourth test machine runs only scenarios: the first machine runs the unit tests. So that failed run named no unit
  test.
  "The flaky scenario" below means the scenario named above. "A leftover job" is something left running in the test
  process that logs "rate limit: reading the shared holds failed, so this process keeps to its own" as an error every
  100 milliseconds, as the stopped worker did on d80b51f.

  Rule: The flaky scenario passes while a leftover job logs errors during its scheduler's run

    @ac-1
    Scenario: The flaky scenario passes while a leftover job logs errors the whole time it runs
      Given a leftover job is running in the test process
      When the suite runs the flaky scenario once
      Then the scenario passes
      And at least one of the leftover job's errors was logged while the scenario's scheduler ran

    @ac-1
    Scenario: 20 runs in a row of the flaky scenario pass while a leftover job logs errors in each run
      Given each run's test process has a leftover job running
      When the owner runs `npm run bdd:repeat -- --times 20 --name "A trusted comment in a still-open thread after the question re-queues the item at address"`
      Then the script exits 0
      And it reports that all 20 runs passed

  Rule: The flaky scenario still fails when the behaviour it checks doesn't happen

    @ac-3
    Scenario: An error the scheduler logs itself still fails the scheduler step, which names that error and not the leftover job's
      Given a leftover job is running in the test process
      And the scheduler logs an error of its own, "scheduler: claiming item 482 failed", while it runs
      When the suite runs the flaky scenario once
      Then the scenario fails at "the scheduler runs once"
      And its failure names the error "scheduler: claiming item 482 failed"
      And its failure doesn't name the leftover job's error

    @ac-3 @regression
    Scenario: The flaky scenario fails when the trusted comment doesn't send the item back to address
      Given a poller that leaves an item's question open after a trusted comment in a still-open thread
      When the suite runs the flaky scenario once against that poller
      Then the scenario fails at "item 482's question is answered by the factory"

    @ac-3 @regression
    Scenario: Each step of the flaky scenario keeps the 5 minutes it had on d80b51f to finish
      When the owner reads the time limit of each step in the flaky scenario
      Then each step has 5 minutes to finish

  Rule: The failed run on d80b51f named no unit test, because CI's fourth test machine runs no unit tests

    @ac-2 @regression
    Scenario: Only CI's first test machine runs the unit tests
      When the owner reads CI's workflow
      Then only the first test machine runs `npm test`
      And the fourth test machine runs only scenarios

  Rule: The full suite passes at CI's worker count

    @ac-4
    Scenario: The flaky scenario's feature passes in 4 workers while a leftover job logs errors in every worker
      Given `BDD_WORKERS` is set to 4, as CI sets it
      And each worker's test process has a leftover job running
      When the suite runs features/pbi-305-no-review-text-requeue.feature with `npm run bdd -- --tags "not @local"`
      Then the run exits 0, with no scenario failed, ambiguous, undefined or pending
      And the run used 4 workers

    @ac-4 @regression
    Scenario: A dry run of every scenario CI runs, at 4 workers, finds no ambiguous, undefined or pending step
      Given `BDD_WORKERS` is set to 4, as CI sets it
      When the owner dry-runs every scenario CI runs, with `npm run bdd -- --dry-run --tags "not @local"`
      Then no scenario is reported ambiguous, undefined or pending

    @ac-4 @local @regression
    Scenario: Every scenario CI runs passes with 4 workers
      Given `BDD_WORKERS` is set to 4, as CI sets it
      When the owner runs `npm run bdd -- --tags "not @local"`
      Then the run exits 0, with no scenario failed, ambiguous, undefined or pending
