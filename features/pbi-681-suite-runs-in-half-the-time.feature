@pbi-681
Feature: The scenario suite runs in half the time, in CI and in a cell, with no drop in code coverage
  On main at 5755d4c, CI run 48257592266 took 17 min 56 s in its BDD step to run `npm run bdd -- --tags "not @local"`
  on `ubuntu-latest` with 4 workers. This item makes the suite run in at most half that time, on CI and in a factory
  cell. It keeps everything the suite checks: no file under src/ loses line or branch coverage, every acceptance
  criterion a scenario covers on the base is still covered on the head, each changed scenario still fails when the
  behaviour it checks is broken, and a scenario whose waits were cut still passes every time.
  "The base" is the PR's base commit and "the head" is the PR's head commit.
  "CI's BDD step" is the step of CI's `tests` job that runs `npm run bdd -- --tags "not @local"`. Where CI splits the
  suite across machines, the step that took longest on any machine is the one that counts.
  "A factory cell" is a container started from the cell image built from this checkout's `cell/Dockerfile`, with the
  limits every cell gets: 2 CPUs and 6 GiB of memory. It runs the suite in the 2 workers the cell image sets.
  The scenarios tagged @local read a CI run, start a cell, or run the whole suite, so the owner runs them and the PR
  body records what they report. They fail before the build because no PR, CI run or PR body yet shows what they ask.

  Rule: CI's BDD step takes at most half as long on the head as it took on main at 5755d4c

    @ac-1 @local
    Scenario: CI's BDD step on the PR's head takes at most 8 min 58 s
      Given CI run 48257592266 on main at 5755d4c, whose BDD step took 17 min 56 s
      And the CI run on the PR's head, on `ubuntu-latest` with 4 workers as in run 48257592266
      When the owner reads the time CI's BDD step reports on the PR's head
      Then that run's BDD step passed
      And the longest BDD step in that run took at most 8 min 58 s

  Rule: In a factory cell, the suite takes at most half as long on the head as on the base, measured back to back

    @ac-2 @local @serial @db
    Scenario: The head runs the suite in at most half the base's time in the same cell
      Given a fresh factory cell started from the cell image built from this checkout's `cell/Dockerfile`
      And `docker inspect` on the cell shows a limit of 2 CPUs and 6 GiB of memory
      And the cell runs the suite in 2 workers
      When the cell runs `npm run bdd -- --tags "not @local"` on the base, and then on the head, back to back
      Then both runs exit 0
      And the head's run took at most half as long as the base's run
      And `docker inspect` on the cell shows it was never stopped for running out of memory
      And the PR body gives the base's time and the head's time from that cell

  Rule: No file under src/ loses line or branch coverage, and the PR body gives both totals

    @ac-3 @local @db
    Scenario: The head's coverage summary compares clean against the base's
      Given `npm run coverage` has written a coverage summary on the base
      And `npm run coverage` has written a coverage summary on the head
      When the owner runs `npm run coverage:compare` on the base's summary and the head's summary
      Then the comparison exits 0
      And its output names no file under src/ as dropping in line coverage or branch coverage
      And the PR body gives the base's totals and the head's totals for line coverage and branch coverage across src/

  Rule: Every item and criterion a scenario covers on the base is still covered on the head

    # Passes at Red: the criterion asks that the coverage of items and criteria already in the suite be kept.
    @ac-4 @regression
    Scenario: Each item and criterion pair that tags a scenario on the base tags a scenario on the head
      Given a dry run of `bdd.run` on the base, listing each scenario's tags
      And a dry run of `bdd.run` on the head, listing each scenario's tags
      When the owner lists each `@pbi-N` and `@ac-M` pair that tags a scenario in each dry run
      Then every pair from the base's dry run tags at least one scenario in the head's dry run

  Rule: No scenario in the head's CI run takes longer than 30 seconds

    @ac-5 @local
    Scenario: Every scenario in CI's run on the PR's head takes at most 30 seconds
      Given the CI run on the PR's head
      When the owner reads each scenario's time from that run's scenario report
      Then every scenario in the report took at most 30 seconds
      And the report lists every scenario the run's BDD steps ran

  Rule: Each changed feature's scenarios still fail when the behaviour they check is broken

    @ac-6 @local
    Scenario: For each changed feature, one scenario fails against a broken copy of the code it covers
      Given the feature files the head changes from the base
      When the owner, for each changed feature, breaks the behaviour one of its scenarios checks in a copy of the code it covers
      And runs that scenario against that broken copy
      Then each of those scenarios fails, on a step that checks an outcome
      And the PR body names, for each changed feature, the scenario run, the code broken, and that it failed

  Rule: Each scenario whose waits changed passes every one of 20 runs back to back

    @ac-7 @local @db
    Scenario: Each scenario whose waits the head changed passes 20 of 20 runs
      Given the scenarios whose waits, time limits or polling intervals the head changes from the base
      When the owner runs `npm run bdd:repeat -- --times 20` on each of them
      Then the script exits with code 0 for each of them
      And the script reports that 20 of 20 runs passed for each of them
      And the PR body names each of those scenarios with its 20 of 20 result