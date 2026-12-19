@pbi-958
Feature: Green's brief leaves the full suite to CI when CI runs Green's gate, so Green's attempt doesn't hold a WIP slot for a run CI repeats
  Since PBI 550, in a repo whose Definition of Done names a CI check on a line, such as `ci: ci`, Green's gate
  runs none of the repo's `bdd.run`, `commands.test` and `commands.lint` in the cell: it pushes Green's commit
  and CI runs them. Green's brief still tells Green that every scenario in the suite must pass, so Green runs
  the full suite in the cell itself before it hands over. That run takes about 23 minutes in this repo, holds
  a WIP slot all that time, and CI runs the same suite again on the pushed commit.
  With this item, in such a repo, Green's brief says CI runs those three commands after Green hands over,
  naming each one as the repo's config gives it, and tells Green to run only the scenarios and unit tests its
  change touches, not the full suite. A repo whose Definition of Done names no CI check gets the brief it gets
  today. A Green that follows a CI failure still has the failing scenarios named in its brief, as CI reported
  them.
  "Hands over" means Green's agent ends its turn and Green's gate takes the commit. The scenarios run the cell
  engine against a fake control plane, a fake agent, a fake repo host and a fake clock, and read the brief
  the fake agent was given.

  Background:
    Given a run for item 482 whose scenarios were signed off
    And the repo's "bdd.run" is "npm run bdd -- --tags \"not @local\""
    And the repo's "commands.test" is "npm test"
    And the repo's "commands.lint" is "npm run lint"

  Rule: In a repo whose Definition of Done names a CI check, Green's brief says CI runs the gate's commands after Green hands over, each named as the repo's config gives it

    @ac-1
    Scenario: Green's brief names the three commands CI runs after Green hands over
      Given the repo's Definition of Done line 1 is "Tests pass. `run: npm test` `ci: ci`"
      When the cell runs
      Then Green's brief says CI runs "npm run bdd -- --tags \"not @local\"", "npm test" and "npm run lint" after Green hands over

    @ac-1
    Scenario: Green's brief names the commands exactly as the repo's config gives them, not as a default
      Given the repo's "bdd.run" is "npx cucumber-js --profile ci --tags \"not @wip\""
      And the repo's "commands.test" is "pnpm vitest run"
      And the repo's "commands.lint" is "pnpm eslint ."
      And the repo's Definition of Done line 1 is "Tests pass. `ci: build`"
      When the cell runs
      Then Green's brief says CI runs "npx cucumber-js --profile ci --tags \"not @wip\"", "pnpm vitest run" and "pnpm eslint ." after Green hands over
      And Green's brief doesn't name "npm test"
      And Green's brief doesn't name "npm run lint"

    @ac-1
    Scenario: A Definition of Done that names its CI check on a later line still gets the note in Green's brief
      Given the repo's Definition of Done line 1 is "Prose rules hold. `run: npm run lint`"
      And the repo's Definition of Done line 2 is "Tests pass. `run: npm test` `ci: ci`"
      When the cell runs
      Then Green's brief says CI runs "npm run bdd -- --tags \"not @local\"", "npm test" and "npm run lint" after Green hands over

    @ac-1
    Scenario: The Green that follows a CI failure is also told CI runs the gate's commands after it hands over
      Given the repo's Definition of Done line 1 is "Tests pass. `run: npm test` `ci: ci`"
      And Green pushed "c0ffee1" and ended its claim while CI on it was still running
      And CI has since reported the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the scenario "Totals include VAT"
      When the next claim's cell runs from green
      Then Green's brief says CI runs "npm run bdd -- --tags \"not @local\"", "npm test" and "npm run lint" after Green hands over

  Rule: In a repo whose Definition of Done names a CI check, Green's brief tells Green to run only the scenarios and unit tests its change touches, not the full suite

    Background:
      Given the repo's Definition of Done line 1 is "Tests pass. `run: npm test` `ci: ci`"

    @ac-2
    Scenario: Green's brief tells Green to run only what its change touches and not the full suite
      When the cell runs
      Then Green's brief tells Green to run only the scenarios and unit tests its change touches
      And Green's brief tells Green not to run the full suite

    @ac-2
    Scenario: The Green that follows a CI failure is also told to run only what its change touches
      Given Green pushed "c0ffee1" and ended its claim while CI on it was still running
      And CI has since reported the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the scenario "Totals include VAT"
      When the next claim's cell runs from green
      Then Green's brief tells Green to run only the scenarios and unit tests its change touches
      And Green's brief tells Green not to run the full suite

  Rule: In a repo whose Definition of Done names no CI check, Green's brief is the one it is today

    Background:
      Given the repo's Definition of Done line 1 is "Tests pass. `run: npm test`"

    @ac-3 @regression
    Scenario: Green's brief holds no note that CI runs the gate's commands
      When the cell runs
      Then Green's brief doesn't say CI runs the gate's commands after Green hands over
      And Green's brief doesn't tell Green to run only the scenarios and unit tests its change touches
      And Green's brief doesn't tell Green not to run the full suite

    @ac-3 @regression
    Scenario: Green's brief still tells Green that every scenario in the suite must pass
      When the cell runs
      Then Green's brief says every scenario in the suite must pass, along with the repo's test and lint commands

    @ac-3 @regression
    Scenario: A Definition of Done that names a check only in its prose, with no CI check on any line, keeps today's brief
      Given the repo's Definition of Done line 1 is "Tests pass, and the ci workflow is green. `run: npm test`"
      When the cell runs
      Then Green's brief doesn't say CI runs the gate's commands after Green hands over
      And Green's brief doesn't tell Green not to run the full suite

  Rule: The Green that follows a CI failure has each failing scenario named in its brief as CI reported it, as today

    Background:
      Given the repo's Definition of Done line 1 is "Tests pass. `run: npm test` `ci: ci`"
      And Green pushed "c0ffee1" and ended its claim while CI on it was still running

    @ac-4 @regression
    Scenario: Green's brief names the failing scenarios CI reported, though Green ran other scenarios before it handed over
      Given Green ran only the scenario "Totals include VAT" before it handed over "c0ffee1"
      And CI has since reported the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201"
      And the job log of that run reports the scenarios "Refunds show negative" and "Exports split columns" failing
      When the next claim's cell runs from green
      Then Green's brief names the scenarios "Refunds show negative" and "Exports split columns"
      And Green's brief links "https://github.com/acme/widgets/actions/runs/7201"

    @ac-4 @regression
    Scenario: Green's brief names only the scenarios CI reported failing
      Given Green ran only the scenario "Totals include VAT" before it handed over "c0ffee1"
      And CI has since reported the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201"
      And the job log of that run reports the scenario "Refunds show negative" failing and the scenario "Exports split columns" passing
      When the next claim's cell runs from green
      Then Green's brief names the scenario "Refunds show negative"
      And Green's brief doesn't name the scenario "Exports split columns"

    @ac-4 @regression
    Scenario: A failed check whose job log names no failing scenario still links the run in Green's brief
      Given CI has since reported the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201"
      And the job log of that run names no failing scenario
      When the next claim's cell runs from green
      Then Green's brief links "https://github.com/acme/widgets/actions/runs/7201"
      And Green's brief says CI named no failing scenario for the check "ci"
