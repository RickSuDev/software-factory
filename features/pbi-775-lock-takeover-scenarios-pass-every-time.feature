@pbi-775
Feature: Two of #582's lock-takeover scenarios pass every time in CI, so a merge whose code is green isn't read as red
  Two of #582's scenarios fail now and then on CI though the code they check is right. When one does, the merge that
  set it off is read as red. The two are:
  - "The new holder's first tick claims an item the old holder's tick had passed its lock check for", at
    `features/pbi-582-lost-lock-claims-nothing.feature:123`;
  - "The new holder's first tick claims the old holder's item even while the old holder's claim connection stays
    open", at `features/pbi-582-lost-lock-claims-nothing.feature:154`.
  This item makes both pass every time in CI, and keeps both failing when the worker's code is wrong.
  "Runs 20 times in a row under bdd:repeat in CI" means a scenario CI already selects runs the #582 scenario 20 times
  back to back with `npm run bdd:repeat` (#376). CI runs `npm run bdd -- --tags "not @local"`, so that scenario isn't
  tagged @local or @serial. It runs while the rest of the suite runs beside it, as CI runs it. One run of either #582
  scenario takes a few seconds on a quiet machine, so 20 runs add a few minutes to a build at most.
  These scenarios name the #582 scenarios by name, as bdd:repeat does. The line numbers above say which ones the item
  means.
  "The first worker's code is changed to claim after losing the lock" is a fault the test sets in every run: the first
  worker's claim goes ahead as it did before #582, without checking that its worker still holds the worker lock. The
  two #582 scenarios fail under that fault today, and they must still fail under it once this item is built.
  Scenarios tagged @db need Postgres, which each test starts for itself, so cells and CI both run them.

  Rule: CI runs #582's scenario for a takeover after the old holder's lock check 20 times in a row, and every run passes

    # Passes at Red outside CI: the flake doesn't come on demand, and the scenario passed 60 of 60 runs in a cell.
    @ac-1 @db @regression
    Scenario: The takeover-after-lock-check scenario passes on each of 20 runs back to back in CI
      When the owner runs bdd:repeat 20 times on "The new holder's first tick claims an item the old holder's tick had passed its lock check for"
      Then the script exits with code 0
      And the script reports that 20 of 20 runs passed
      And the script names no run as failed

  Rule: CI runs #582's scenario for a claim connection that stays open 20 times in a row, and every run passes

    # Passes at Red outside CI: the flake doesn't come on demand; it passed 20 of 20 runs in a cell, after 19 of 20 before.
    @ac-2 @db @regression
    Scenario: The open-claim-connection scenario passes on each of 20 runs back to back in CI
      When the owner runs bdd:repeat 20 times on "The new holder's first tick claims the old holder's item even while the old holder's claim connection stays open"
      Then the script exits with code 0
      And the script reports that 20 of 20 runs passed
      And the script names no run as failed

  Rule: Both scenarios still fail when the first worker claims after losing the lock

    # Passes at Red: the criterion asks that both scenarios keep failing under the fault, as they do today.
    @ac-3 @db @regression
    Scenario: The takeover-after-lock-check scenario fails on every run when the first worker claims after losing the lock
      Given the first worker claims after it has lost the worker lock, in every run
      When the owner runs bdd:repeat 3 times on "The new holder's first tick claims an item the old holder's tick had passed its lock check for"
      Then the script exits with a non-zero code
      And the script names runs 1, 2 and 3 as failed
      And each failed run failed at one of the scenario's Then steps

    # Passes at Red: the criterion asks that both scenarios keep failing under the fault, as they do today.
    @ac-3 @db @regression
    Scenario: The open-claim-connection scenario fails on every run when the first worker claims after losing the lock
      Given the first worker claims after it has lost the worker lock, in every run
      When the owner runs bdd:repeat 3 times on "The new holder's first tick claims the old holder's item even while the old holder's claim connection stays open"
      Then the script exits with a non-zero code
      And the script names runs 1, 2 and 3 as failed
      And each failed run failed at one of the scenario's Then steps
