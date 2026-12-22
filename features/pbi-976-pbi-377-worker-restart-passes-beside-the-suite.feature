@pbi-976
Feature: PBI 377's worker-restart scenarios pass beside the rest of the suite, so a slow CI runner doesn't fail an unrelated change
  Two of #377's scenarios fail now and then on CI, while the rest of the suite runs beside them on a busy runner:
  "A worker whose lock connection is ended is started again within 30 seconds and works again", at
  `features/pbi-377-worker-started-again-after-lost-lock.feature:26`, and "A worker that loses the lock a second time,
  long after the first, is started again within 30 seconds both times", at line 82 of the same file. Each time one
  does, the build fails for a change that had nothing to do with restarting the worker.
  With this item, both scenarios pass every time they run beside the rest of the suite, on a quiet machine or a slow
  one. They still check what #377 promises: a worker that loses its lock is started again within 30 seconds, takes
  the worker lock again, and takes work again. #377's feature file stays as it is, so its scenarios are the same
  contract they were.
  "Beside the rest of the suite" means the scenario runs while other scenarios run at the same time in the suite's
  parallel workers, as they do on CI.
  "A slow runner" is a slowdown the test sets on the run it repeats: the run's own process is kept from running for
  100 milliseconds out of every 200, for as long as the run lasts. It stands in for a CI runner whose CPUs other work
  keeps busy. Because it slows only that run's process, the rest of the suite beside it runs at its usual pace.
  "A fault" is something the test makes go wrong in the run it repeats, in every run, to check that the scenario
  still catches it: the worker resource starts no worker again after an exit, or starts it again only after a delay
  the test sets; the started worker never takes the worker lock; or the started worker takes the lock but launches
  no cell.
  "bdd:repeat" is `npm run bdd:repeat` (#376): it runs one scenario a set number of times back to back, exits 0 only
  when every run passes, and names each run that failed with its reason.
  Scenarios tagged @db need Postgres, which each test starts for itself, so cells and CI both run them. Scenarios
  tagged @local repeat a scenario 20 times, on a slow runner or beside the whole suite, which would add many minutes
  to every build, so the owner runs them and the PR records the run. Cells and CI run each scenario once on a slow
  runner instead.

  Rule: The scenario at line 26 passes on each of 20 runs in a row beside the rest of the suite

    @ac-1 @db
    Scenario: The line-26 scenario passes on a slow runner
      Given every run that bdd:repeat starts runs on a slow runner
      When bdd:repeat runs "A worker whose lock connection is ended is started again within 30 seconds and works again" 1 time
      Then the script exits with code 0
      And the script reports that 1 of 1 runs passed
      And the script names no run as failed
      And the run was slowed for 100 milliseconds out of every 200

    @ac-1 @db @local
    Scenario: The line-26 scenario passes on each of 20 runs back to back on a slow runner
      Given every run that bdd:repeat starts runs on a slow runner
      When bdd:repeat runs "A worker whose lock connection is ended is started again within 30 seconds and works again" 20 times
      Then the script exits with code 0
      And the script reports that 20 of 20 runs passed
      And the script names no run as failed
      And every one of the 20 runs was slowed for 100 milliseconds out of every 200

    @ac-1 @db @local @serial
    Scenario: The line-26 scenario passes on each of 20 runs back to back while the whole suite runs beside it
      Given the owner starts `npm run bdd -- --tags "not @local"` on this checkout
      When the owner runs bdd:repeat 20 times on "A worker whose lock connection is ended is started again within 30 seconds and works again" while that suite run is still going
      Then the script exits with code 0
      And the script reports that 20 of 20 runs passed
      And the suite run was still going when the 20th run ended

  Rule: The scenario at line 82 passes on each of 20 runs in a row beside the rest of the suite

    @ac-2 @db
    Scenario: The line-82 scenario passes on a slow runner
      Given every run that bdd:repeat starts runs on a slow runner
      When bdd:repeat runs "A worker that loses the lock a second time, long after the first, is started again within 30 seconds both times" 1 time
      Then the script exits with code 0
      And the script reports that 1 of 1 runs passed
      And the script names no run as failed
      And the run was slowed for 100 milliseconds out of every 200

    @ac-2 @db @local
    Scenario: The line-82 scenario passes on each of 20 runs back to back on a slow runner
      Given every run that bdd:repeat starts runs on a slow runner
      When bdd:repeat runs "A worker that loses the lock a second time, long after the first, is started again within 30 seconds both times" 20 times
      Then the script exits with code 0
      And the script reports that 20 of 20 runs passed
      And the script names no run as failed
      And every one of the 20 runs was slowed for 100 milliseconds out of every 200

    @ac-2 @db @local @serial
    Scenario: The line-82 scenario passes on each of 20 runs back to back while the whole suite runs beside it
      Given the owner starts `npm run bdd -- --tags "not @local"` on this checkout
      When the owner runs bdd:repeat 20 times on "A worker that loses the lock a second time, long after the first, is started again within 30 seconds both times" while that suite run is still going
      Then the script exits with code 0
      And the script reports that 20 of 20 runs passed
      And the suite run was still going when the 20th run ended

  Rule: Both scenarios still fail when the worker isn't started again, or doesn't take work again

    # These pass at Red: #377's scenarios catch these faults today, and the criterion asks that they keep catching them.
    @ac-3 @db @regression
    Scenario: The line-26 scenario fails when the worker isn't started again after it loses its lock
      Given in every run that bdd:repeat starts, the worker resource starts no worker again after an exit
      When bdd:repeat runs "A worker whose lock connection is ended is started again within 30 seconds and works again" 1 time
      Then the script exits with a non-zero code
      And the script names run 1 as failed
      And the failed run's reason says the worker wasn't started again within 30 seconds of its exit

    @ac-3 @db @regression
    Scenario: The line-26 scenario fails when the worker is started again only after 2 minutes
      Given in every run that bdd:repeat starts, the worker resource starts the worker again only 2 minutes after an exit
      When bdd:repeat runs "A worker whose lock connection is ended is started again within 30 seconds and works again" 1 time
      Then the script exits with a non-zero code
      And the script names run 1 as failed
      And the failed run's reason says the worker wasn't started again within 30 seconds of its exit

    @ac-3 @db @regression
    Scenario: The line-26 scenario fails when the started worker never takes the worker lock
      Given in every run that bdd:repeat starts, a worker started again never takes the worker lock
      When bdd:repeat runs "A worker whose lock connection is ended is started again within 30 seconds and works again" 1 time
      Then the script exits with a non-zero code
      And the script names run 1 as failed
      And the failed run's reason says the started worker didn't take the worker lock

    @ac-3 @db @regression
    Scenario: The line-26 scenario fails when the started worker takes the lock but launches no cell
      Given in every run that bdd:repeat starts, a worker started again takes the worker lock but launches no cell
      When bdd:repeat runs "A worker whose lock connection is ended is started again within 30 seconds and works again" 1 time
      Then the script exits with a non-zero code
      And the script names run 1 as failed
      And the failed run's reason says no cell started for item "A"

    @ac-3 @db @regression
    Scenario: The line-82 scenario fails when the worker isn't started again after it loses its lock
      Given in every run that bdd:repeat starts, the worker resource starts no worker again after an exit
      When bdd:repeat runs "A worker that loses the lock a second time, long after the first, is started again within 30 seconds both times" 1 time
      Then the script exits with a non-zero code
      And the script names run 1 as failed
      And the failed run's reason says the worker wasn't started again within 30 seconds of its exit

    @ac-3 @db @regression
    Scenario: The line-82 scenario fails when the worker isn't started again after its second exit
      Given in every run that bdd:repeat starts, the worker resource starts the worker again after its first exit but not after its second
      When bdd:repeat runs "A worker that loses the lock a second time, long after the first, is started again within 30 seconds both times" 1 time
      Then the script exits with a non-zero code
      And the script names run 1 as failed
      And the failed run's reason says the worker wasn't started again within 30 seconds of its second exit

    @ac-3 @db @regression
    Scenario: The line-82 scenario fails when the worker started after the second exit never takes the worker lock
      Given in every run that bdd:repeat starts, a worker started again after its second exit never takes the worker lock
      When bdd:repeat runs "A worker that loses the lock a second time, long after the first, is started again within 30 seconds both times" 1 time
      Then the script exits with a non-zero code
      And the script names run 1 as failed
      And the failed run's reason says the started worker didn't take the worker lock

    @ac-3 @regression
    Scenario: This item leaves #377's feature file as it is
      Given this item's branch
      When its diff against its merge base with main is read, every commit included
      Then it adds, edits, deletes or renames no line of `features/pbi-377-worker-started-again-after-lost-lock.feature`
