@pbi-1031
Feature: This repo gives each command a cell runs 60 minutes, so the full BDD suite can finish
  This repo's ".factory/config.yml" sets `command_timeout_minutes` to 40, which #399 added when the full suite
  outgrew the 15 minutes a cell gives by default. The full BDD suite now runs past 40 minutes, so a cell stops the
  gate's bdd.run before it ends, and the attempt fails because of the clock, not because of a failing scenario.
  With this item, this repo's ".factory/config.yml" sets `command_timeout_minutes` to 60. A command that ends within
  60 minutes is judged as it would be with no time limit. A command still running at 60 minutes is stopped there, and
  the attempt's message names the limit of 60 minutes.
  The scenarios that read the config read this repo's own ".factory/config.yml" from the checkout. The scenarios
  that run a cell run the cell engine against a fake control plane, agent and repo, with this repo's own
  ".factory/config.yml" as the repo's config. The repo's commands are stand-ins, and each test sets how long a
  stand-in runs and how it ends. Time passes on a fake clock, so no scenario waits for real minutes. Unless a
  scenario says otherwise, the run is for item 1031, whose scenarios were signed off.

  Rule: This repo's config sets the command time limit to 60 minutes

    @ac-1
    Scenario: The factory reads a command time limit of 60 minutes from this repo's config
      When the factory reads this repo's ".factory/config.yml"
      Then the config is valid
      And its `command_timeout_minutes` is 60

    @ac-1
    Scenario: This repo's config no longer gives commands 40 minutes
      When the factory reads this repo's ".factory/config.yml"
      Then its `command_timeout_minutes` is not 40

  Rule: A bdd.run that ends within 60 minutes runs to its end and the attempt is judged on its report

    @ac-2
    Scenario: A full BDD run that passes in 45 minutes isn't stopped, and Green's gate passes on its report
      Given the repo's config is this repo's ".factory/config.yml"
      And the repo's bdd.run runs for 45 minutes and writes a whole report with every scenario passed
      And every other command of the gate passes
      When the cell runs Green
      Then the cell didn't stop the repo's bdd.run
      And Green's gate passes
      And no finding of the attempt says the cell stopped a command at its time limit

    @ac-2
    Scenario: A full BDD run that passes in 45 minutes at Red's check is judged on its report
      Given the repo's config is this repo's ".factory/config.yml"
      And the repo's bdd.run runs for 45 minutes and writes a whole report in which every new scenario fails on a Then
      When the cell runs Red
      Then the cell didn't stop the repo's bdd.run
      And Red's check of the report passes
      And no finding of the attempt says the cell stopped a command at its time limit

    @ac-2
    Scenario: A full BDD run that ends in 45 minutes with a failing scenario fails on that scenario, not on the clock
      Given the repo's config is this repo's ".factory/config.yml"
      And the repo's bdd.run runs for 45 minutes and writes a whole report in which "Refunds show negative" fails and every other scenario passes
      And every other command of the gate passes
      When the cell runs Green
      Then the cell didn't stop the repo's bdd.run
      And Green's attempt fails
      And the attempt's finding reports "Refunds show negative" as a failing scenario
      And no finding of the attempt says the cell stopped a command at its time limit

    @ac-2
    Scenario: A full BDD run that passes in 59 minutes, just inside the limit, isn't stopped
      Given the repo's config is this repo's ".factory/config.yml"
      And the repo's bdd.run runs for 59 minutes and writes a whole report with every scenario passed
      And every other command of the gate passes
      When the cell runs Green
      Then the cell didn't stop the repo's bdd.run
      And Green's gate passes

  Rule: A command still running at 60 minutes is stopped there, and the attempt's message names the limit of 60 minutes

    @ac-3
    Scenario: A full BDD run still running at 60 minutes is stopped there
      Given the repo's config is this repo's ".factory/config.yml"
      And the repo's bdd.run runs for 70 minutes
      When the cell runs Green
      Then the cell stopped the repo's bdd.run after 60 minutes
      And Green's attempt fails
      And the attempt's finding says the cell stopped the repo's bdd.run at its time limit of 60 minutes

    @ac-3
    Scenario: The repo's test command still running at 60 minutes is stopped there
      Given the repo's config is this repo's ".factory/config.yml"
      And the repo's commands.test runs for 70 minutes
      When the cell runs Green
      Then the cell stopped the repo's commands.test after 60 minutes
      And Green's attempt fails
      And the attempt's finding says the cell stopped the repo's commands.test at its time limit of 60 minutes

    @ac-3
    Scenario: The next Green attempt's brief says the command was stopped at its time limit of 60 minutes
      Given the repo's config is this repo's ".factory/config.yml"
      And the repo's bdd.run runs for 70 minutes on Green's first attempt and passes in 30 minutes after that
      And every other command of the gate passes
      When the cell runs Green
      Then Green's first attempt fails
      And Green's second attempt's brief, under "Your last attempt failed", says the cell stopped the repo's bdd.run at its time limit of 60 minutes
      And Green's second attempt's brief doesn't mention a time limit of 40 minutes
