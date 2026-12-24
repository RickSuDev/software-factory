@pbi-726
Feature: npm run coverage measures src/ line and branch coverage under the scenario suite, as a baseline any change to the suite is held to
  Nothing today says how much of the factory's code the scenario suite runs. So a change that drops, merges or
  rewrites scenarios can quietly stop exercising code, and no one sees it.
  With this item, `npm run coverage` runs the scenario suite, as `npm run bdd` runs it, and writes
  `reports/coverage-summary.json`. The summary gives line coverage and branch coverage, as percentages, for each
  source file under `src/` and for all of them together. A source file here is a `.ts` file under `src/` that
  isn't a unit test (`*.test.ts`). A file the scenarios never run is still listed, at 0%. Code counts as covered
  whether it ran in the suite's own process or in a child process a scenario started, such as the BFF.
  Arguments after `--` choose the scenarios, as they do for `npm run bdd`, so a scenario here can measure one
  feature file in seconds.
  `npm run coverage:compare -- <before> <after>` holds one summary against another. It passes when no file's
  line or branch coverage dropped, and fails naming each file that dropped with both figures.
  Scenarios tagged @db need Postgres, which each test starts for itself, so CI and cells run them. The scenario
  that measures the whole suite on `main` is tagged @local, since it runs every scenario a second time; the owner
  runs it once and the PR records the totals.
  The baseline the PR body gives is also recorded on the branch, in
  `docs/superpowers/spikes/2026-12-pbi-726-coverage-baseline.md`, where platform test results land. The record names
  the commit it was measured on and gives main's totals, so a cell can check it before any PR exists, and the PR body
  quotes it.

  Rule: npm run coverage writes a summary of src/ line and branch coverage under the scenarios

    @ac-1 @local
    Scenario: Measuring the whole suite on main writes a summary for every source file and the totals
      Given the code as main holds it now
      When the owner runs `npm run coverage`
      Then it exits 0
      And `reports/coverage-summary.json` exists
      And the summary gives line coverage and branch coverage for every source file under `src/`
      And the summary gives total line coverage and total branch coverage for `src/`
      And each figure in the summary is a percentage from 0 to 100

    @ac-1 @db
    Scenario: Measuring one feature file's scenarios writes a summary and exits 0 when they pass
      Given the code as main holds it now
      And no `reports/coverage-summary.json` exists
      When the owner runs `npm run coverage -- features/pbi-288-bff-sign-in-sessions.feature`
      Then it exits 0
      And `reports/coverage-summary.json` exists
      And the summary gives line coverage and branch coverage for every source file under `src/`
      And the summary gives total line coverage and total branch coverage for `src/`

    @ac-1 @db
    Scenario: The summary lists no unit test file
      Given the code as main holds it now
      When the owner runs `npm run coverage -- features/pbi-288-bff-sign-in-sessions.feature`
      Then the summary lists no file whose name ends in `.test.ts`
      And the summary lists no file outside `src/`

    @ac-1
    Scenario: A source file no chosen scenario runs is listed at 0%
      Given the code as main holds it now
      When the owner runs `npm run coverage -- features/pbi-10-adapters.feature`
      Then the summary lists `src/bff/main.ts`
      And it gives `src/bff/main.ts` 0% line coverage

    @ac-1
    Scenario: A run whose scenarios fail exits non-zero
      Given a feature file whose one scenario fails on its Then step
      When the owner runs `npm run coverage` on just that feature file
      Then it exits non-zero
      And its output names the failed scenario

  Rule: Code that only a child process started by a scenario runs counts as covered

    @ac-2 @db
    Scenario: The BFF's entry point, which only the BFF child process runs, shows as covered after a BFF scenario
      Given the code as main holds it now
      And the scenarios of `features/pbi-288-bff-sign-in-sessions.feature` start the BFF as a child process from `src/bff/main.ts`
      When the owner runs `npm run coverage -- features/pbi-288-bff-sign-in-sessions.feature`
      Then it exits 0
      And the summary gives `src/bff/main.ts` line coverage above 0%

    @ac-2 @db
    Scenario: The BFF's sign-in callback route, which only a BFF scenario calls, shows as covered
      Given the code as main holds it now
      When the owner runs `npm run coverage -- features/pbi-288-bff-sign-in-sessions.feature`
      Then the summary gives `src/bff/app.ts` line coverage above 0%
      And the lines of `src/bff/app.ts` that handle "/auth/callback" are counted as covered

  Rule: npm run coverage:compare fails when any file's line or branch coverage drops

    @ac-3
    Scenario: Two identical summaries compare clean
      Given a coverage summary where `src/core/a.ts` has 80% line coverage and 60% branch coverage
      And a second coverage summary identical to the first
      When the owner runs `npm run coverage:compare` on the first summary, then the second
      Then it exits 0

    @ac-3
    Scenario: A file whose coverage rises compares clean
      Given a coverage summary where `src/core/a.ts` has 80% line coverage and 60% branch coverage
      And a second coverage summary where `src/core/a.ts` has 90% line coverage and 70% branch coverage
      When the owner runs `npm run coverage:compare` on the first summary, then the second
      Then it exits 0

    @ac-3
    Scenario: A drop in one file's line coverage fails, naming the file and both figures
      Given a coverage summary where `src/core/a.ts` has 80% line coverage and 60% branch coverage
      And a second coverage summary where `src/core/a.ts` has 75% line coverage and 60% branch coverage
      When the owner runs `npm run coverage:compare` on the first summary, then the second
      Then it exits non-zero
      And its output names `src/core/a.ts`
      And its output gives the line coverage as 80% before and 75% after

    @ac-3
    Scenario: A drop in one file's branch coverage fails, naming the file and both figures
      Given a coverage summary where `src/core/a.ts` has 80% line coverage and 60% branch coverage
      And a second coverage summary where `src/core/a.ts` has 80% line coverage and 50% branch coverage
      When the owner runs `npm run coverage:compare` on the first summary, then the second
      Then it exits non-zero
      And its output names `src/core/a.ts`
      And its output gives the branch coverage as 60% before and 50% after

    @ac-3
    Scenario: Only the file that dropped is named
      Given a coverage summary where `src/core/a.ts` has 80% line coverage and `src/core/b.ts` has 70% line coverage
      And a second coverage summary where `src/core/a.ts` has 80% line coverage and `src/core/b.ts` has 65% line coverage
      When the owner runs `npm run coverage:compare` on the first summary, then the second
      Then it exits non-zero
      And its output names `src/core/b.ts` with 70% before and 65% after
      And its output doesn't name `src/core/a.ts`

    @ac-3
    Scenario: A summary that can't be read fails, naming it
      Given a coverage summary where `src/core/a.ts` has 80% line coverage and 60% branch coverage
      And no file at `reports/missing-summary.json`
      When the owner runs `npm run coverage:compare` on the first summary, then `reports/missing-summary.json`
      Then it exits non-zero
      And its output names `reports/missing-summary.json`

  Rule: The PR gives main's coverage as the baseline

    @ac-4
    Scenario: The branch records main's total line and branch coverage, measured on the branch's base
      Given this item's branch
      When `docs/superpowers/spikes/2026-12-pbi-726-coverage-baseline.md` is read
      Then it gives `main`'s total line coverage and total branch coverage for `src/`, as percentages from 0 to 100
      And it says they come from `npm run coverage`
      And the commit it says they were measured on is the branch's merge base with main

    @ac-4 @local
    Scenario: The PR body gives main's total line and branch coverage measured on the PR's base
      Given this item's pull request
      When its body is read
      Then it gives `main`'s total line coverage and total branch coverage for `src/`, as percentages
      And it says they come from `npm run coverage` on the PR's base commit
      And both figures match the totals `npm run coverage` writes on that base commit
      And both figures match the ones `docs/superpowers/spikes/2026-12-pbi-726-coverage-baseline.md` records

  Rule: This item changes no CI workflow

    # Passes at Red: the criterion asks that the CI workflows stay as they are.
    @ac-5 @regression
    Scenario: The item's diff changes no file under .github/workflows
      Given this item's branch
      When its diff against its merge base with main is read, every commit included
      Then it adds, edits, deletes or renames no file under `.github/workflows`
