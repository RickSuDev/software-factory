@pbi-1031
Feature: This repo gives each command a cell runs 90 minutes, so the full BDD suite can finish
  A cell stops each command it runs once the repo's `command_timeout_minutes` has passed, and PBI 399 set this
  repo's limit to 40. The full BDD suite now runs longer than 40 minutes in a cell. So the cell stops the gate's
  bdd.run before it ends, and the attempt fails because time ran out, not because a scenario failed.
  With this item, this repo's ".factory/config.yml" sets `command_timeout_minutes` to 90. A command that ends within
  90 minutes is no longer stopped, and the attempt is judged on what the command reported. A command still running
  at 90 minutes is stopped there, and the attempt's finding says so.
  The scenarios that run a cell use the cell engine against a fake control plane, agent and repo host. The repo's
  ".factory/config.yml" is this repo's own file as it is in the checkout, and its commands are stand-ins whose run
  time and outcome each scenario sets. Time passes on a fake clock, so no scenario waits for real minutes. Unless a
  scenario says otherwise, the run is for item 482, whose scenarios were signed off.

  Rule: This repo's config sets `command_timeout_minutes` to 90

    @ac-1
    Scenario: This repo's own config gives each command a cell runs 90 minutes
      When the factory reads this repo's ".factory/config.yml"
      Then the config is valid
      And its time limit for each command a cell runs is 90 minutes

    @ac-1
    Scenario: This repo's own config no longer gives its commands 40 minutes
      When the factory reads this repo's ".factory/config.yml"
      Then its time limit for each command a cell runs is not 40 minutes

  Rule: A bdd.run that ends within 90 minutes is left to finish, and the attempt is judged on its report

    @ac-2
    Scenario: A full BDD run that takes 70 minutes and passes is left to finish, and Green's gate passes
      Given the repo's ".factory/config.yml" is this repo's own
      And this repo's bdd.run runs for 70 minutes and writes a whole report in which every scenario passed
      And every other command of the gate passes
      When the cell runs Green
      Then the cell didn't stop this repo's bdd.run
      And Green's gate passes
      And no finding of the attempt says the cell stopped a command at its time limit

    @ac-2
    Scenario: A full BDD run that takes 70 minutes and has a failing scenario is judged on its report, not on the clock
      Given the repo's ".factory/config.yml" is this repo's own
      And this repo's bdd.run runs for 70 minutes and writes a whole report in which these scenarios ended:
        | scenario              | in the report                |
        | Totals add up         | ended with every step passed |
        | Refunds show negative | ended failed on its Then     |
      When the cell runs Green
      Then the cell didn't stop this repo's bdd.run
      And Green's attempt fails
      And a finding of the attempt names "Refunds show negative"
      And no finding of the attempt says the BDD run didn't finish
      And no finding of the attempt says the cell stopped a command at its time limit

    @ac-2
    Scenario: A full BDD run that takes 89 minutes and passes is still left to finish
      Given the repo's ".factory/config.yml" is this repo's own
      And this repo's bdd.run runs for 89 minutes and writes a whole report in which every scenario passed
      And every other command of the gate passes
      When the cell runs Green
      Then the cell didn't stop this repo's bdd.run
      And Green's gate passes

  Rule: A command still running at 90 minutes is stopped there, and the attempt says it stopped at its time limit of 90 minutes

    @ac-3
    Scenario: A full BDD run still running at 90 minutes is stopped there
      Given the repo's ".factory/config.yml" is this repo's own
      And this repo's bdd.run runs for 100 minutes
      When the cell runs Green
      Then the cell stopped this repo's bdd.run after 90 minutes
      And Green's attempt fails
      And the attempt's finding says the cell stopped this repo's bdd.run at its time limit of 90 minutes

    @ac-3
    Scenario: The test command still running at 90 minutes is stopped there
      Given the repo's ".factory/config.yml" is this repo's own
      And the repo's "npm test" runs for 95 minutes
      When the cell runs Green
      Then the cell stopped "npm test" after 90 minutes
      And Green's attempt fails
      And the attempt's finding says the cell stopped "npm test" at its time limit of 90 minutes

    @ac-3
    Scenario: The next Green attempt's brief says the command stopped at its time limit of 90 minutes
      Given the repo's ".factory/config.yml" is this repo's own
      And the repo's "npm test" runs for 95 minutes on Green's first attempt and passes in 2 minutes after that
      When the cell runs Green
      Then Green's first attempt fails
      And Green's second attempt's brief, under "Your last attempt failed", says the cell stopped "npm test" at its time limit of 90 minutes
