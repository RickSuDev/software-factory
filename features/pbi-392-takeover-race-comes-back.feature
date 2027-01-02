@pbi-392
Feature: A scenario fails if the #157 takeover race comes back
  #157's scenario "When the working worker loses its lock connection, the standby takes over within 30 seconds", "the
  takeover scenario" here, used to fail now and then because of a race in the test's own set-up. The first worker heard
  late that it had lost the worker lock, so it polled the board once more and took in a copy of item "H" of its own. The
  test set that copy aside but left it free to claim, so the standby tried it first on every tick, failed, and never
  reached item "H". #376 ended the race by putting the copy on hold as it's set aside: "the hold on the copy" here, the
  `held = true` change in `rehome`.
  The race came only now and then, so nothing fails for certain if the hold is lost. This item adds a fault,
  `first-notices-late`, that makes the race happen in every run. With the hold the takeover scenario passes under the
  fault, and without it the scenario fails.
  The fault sets an order of events, not a number of seconds: the first worker hears of its lost lock only once its
  board poll has taken in a copy of item "H". So the race happens on a fast machine and on a slow one. Each run's report
  says that it happened, so a run in which the fault did nothing can't count as a pass.
  "The hold on the copy is taken out" is done by the test for the runs it starts, and changes nothing in this checkout.
  The 30 seconds are the workers' own time, on the clock the test controls (#396).
  Scenarios tagged @db need Postgres, which each test starts for itself, so cells and CI both run them. @ac-2 also asks
  the PR to quote both runs. No scenario checks that, since only the PR can show it: its review does.

  Rule: With the hold on the copy, the takeover scenario passes every time the first worker hears late

    @ac-1 @db
    Scenario: The takeover scenario passes on each of 3 runs under the first-notices-late fault
      Given the `first-notices-late` fault is set for every run
      When the owner runs `npm run bdd:repeat -- --times 3 --name "When the working worker loses its lock connection, the standby takes over within 30 seconds"`
      Then the script exits with code 0
      And the script reports that 3 of 3 runs passed
      And the report of each run says the first worker took in a copy of item "H" before it heard of its lost lock

  Rule: Without the hold on the copy, the takeover scenario fails under the same fault, and the script names each run that timed out

    @ac-2 @db
    Scenario: The takeover scenario times out on each of 3 runs under the fault when the hold on the copy is taken out
      Given the `first-notices-late` fault is set for every run
      And the hold on the copy is taken out for every run
      When the owner runs `npm run bdd:repeat -- --times 3 --name "When the working worker loses its lock connection, the standby takes over within 30 seconds"`
      Then the script exits with a non-zero code
      And the script names runs 1, 2 and 3 as failed
      And each run failed because the second worker launched no cell for item "H" within 30 seconds on its clock
      And the report of each run says the first worker took in a copy of item "H" before it heard of its lost lock

    @ac-2 @db
    Scenario: Only the run without the hold on the copy times out, and the script names that run
      Given the `first-notices-late` fault is set for every run
      And the hold on the copy is taken out for run 2 only
      When the owner runs `npm run bdd:repeat -- --times 3 --name "When the working worker loses its lock connection, the standby takes over within 30 seconds"`
      Then the script exits with a non-zero code
      And the script names run 2 as failed
      And the script reports that 2 of 3 runs passed
      And run 2 failed because the second worker launched no cell for item "H" within 30 seconds on its clock
      And the report of each run says the first worker took in a copy of item "H" before it heard of its lost lock
