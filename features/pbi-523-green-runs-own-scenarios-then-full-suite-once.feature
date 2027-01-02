@pbi-523
Feature: Green runs only the item's own scenarios while it makes them pass, and the full scenario suite once at the end
  Green's agent has run the full scenario suite again and again while it worked on a few failing scenarios. Each
  run adds its output to the agent's context, so the cost grows with every run and the agent learns nothing new
  about the scenarios it is there to make pass.
  With this item, Green's brief gives an order of work. While Green makes the item's scenarios pass, it runs only
  the scenarios with the item's tag, with a command the brief gives in full. It starts no run of the full scenario
  suite until they all pass. Then it runs the full scenario suite once. When that run shows a regression, Green
  reruns just the failing scenarios while it fixes them, and then runs the full scenario suite once more.
  Since #958, in a repo whose Definition of Done names a CI check, such as `ci: ci`, Green leaves the full suite to
  CI, which runs it on the commit Green hands over. Those signed-off scenarios still hold. So in such a repo CI's run
  is the one full run at the end, and Green makes none in the cell. Everywhere else Green makes it itself.
  What makes Green done stays as it is: the full scenario suite must pass.
  "Green's brief" is the instructions Green's agent is given. The scenarios run the cell engine against a fake
  control plane, a fake agent, a fake repo host and a fake clock, and read the brief the fake agent was given.

  Background:
    Given a run for item 482 whose scenarios were signed off
    And the repo's "bdd.run" is "npm run bdd -- --tags \"not @local\""
    And the repo's "commands.test" is "npm test"
    And the repo's "commands.lint" is "npm run lint"
    And the repo's Definition of Done line 1 is "Tests pass. `run: npm test`"

  Rule: While it makes the item's scenarios pass, Green runs only the scenarios with the item's tag, with the command its brief gives

    @ac-1
    Scenario Outline: Green's brief gives the command that runs only the item's scenarios, with the item's number filled in
      Given the run's item is number <item>
      When the cell runs
      Then Green's brief tells Green to run only the scenarios tagged "@pbi-<item>" while it makes the item's scenarios pass
      And Green's brief gives the command 'npm run bdd -- --tags "not @local" --tags "@pbi-<item>"' for running them

      Examples:
        | item |
        | 7    |
        | 482  |
        | 1207 |

    @ac-1
    Scenario Outline: The command keeps the repo's own way of running scenarios and adds the item's tag
      Given the repo's "bdd.run" is "<bdd.run>"
      When the cell runs
      Then Green's brief gives the command '<item command>' for running them

      Examples:
        | bdd.run                                        | item command                                                       |
        | npm run bdd --                                 | npm run bdd -- --tags "@pbi-482"                                   |
        | npx cucumber-js --profile ci --tags "not @wip" | npx cucumber-js --profile ci --tags "not @wip" --tags "@pbi-482" |

    @ac-1
    Scenario: Green's brief also gives the item's command in a repo where CI runs Green's gate
      Given the repo's Definition of Done line 1 is "Tests pass. `run: npm test` `ci: ci`"
      When the cell runs
      Then Green's brief tells Green to run only the scenarios tagged "@pbi-482" while it makes the item's scenarios pass
      And Green's brief gives the command 'npm run bdd -- --tags "not @local" --tags "@pbi-482"' for running them

  Rule: Green starts no run of the full scenario suite until every scenario of the item passes

    @ac-2
    Scenario: Green's brief rules out a full run in the foreground and in the background until the item's scenarios pass
      When the cell runs
      Then Green's brief tells Green not to run the full scenario suite in the foreground until every "@pbi-482" scenario passes
      And Green's brief tells Green not to run the full scenario suite in the background until every "@pbi-482" scenario passes

  Rule: Once every scenario of the item passes, the full scenario suite runs once

    @ac-3
    Scenario: Green's brief asks for one full run after the item's scenarios pass and before Green finishes
      When the cell runs
      Then Green's brief tells Green to run the full scenario suite once after every "@pbi-482" scenario passes, before it finishes
      And Green's brief gives the command 'npm run bdd -- --tags "not @local"' for the full run

    @ac-1 @ac-2 @ac-3
    Scenario: A Green attempt that follows a failed one is given the same order of work
      Given Green's first gate run fails the scenario "Totals include VAT"
      And Green's second gate run passes
      When the cell runs
      Then Green's second brief tells Green to run only the scenarios tagged "@pbi-482" while it makes the item's scenarios pass
      And Green's second brief tells Green not to run the full scenario suite until every "@pbi-482" scenario passes
      And Green's second brief tells Green to run the full scenario suite once after every "@pbi-482" scenario passes, before it finishes

    @ac-2 @ac-3 @regression
    Scenario: Where CI runs Green's gate, Green's brief leaves the one full run to CI and asks for none in the cell
      Given the repo's Definition of Done line 1 is "Tests pass. `run: npm test` `ci: ci`"
      When the cell runs
      Then Green's brief says CI runs "npm run bdd -- --tags \"not @local\"", "npm test" and "npm run lint" after Green hands over
      And Green's brief tells Green not to run the full suite
      And Green's brief doesn't ask Green for a run of the full scenario suite

  Rule: When the full run shows a regression, Green reruns only the failing scenarios while it fixes them, and then the full scenario suite runs once more

    @ac-4
    Scenario: Green's brief says how to work on a regression the full run shows
      When the cell runs
      Then Green's brief tells Green to rerun the scenarios the full run shows failing by name or tag while it fixes them
      And Green's brief tells Green to run the full scenario suite once more after that fix, before it finishes

    @ac-4
    Scenario: Where CI's full run showed the regression, Green reruns the failing scenarios and leaves the next full run to CI
      Given the repo's Definition of Done line 1 is "Tests pass. `run: npm test` `ci: ci`"
      And Green pushed "c0ffee1" and ended its claim while CI on it was still running
      And CI has since reported the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the scenario "Old totals round down"
      When the next claim's cell runs from green
      Then Green's brief names the scenario "Old totals round down"
      And Green's brief tells Green to rerun the scenarios the full run shows failing by name or tag while it fixes them
      And Green's brief tells Green not to run the full suite

  Rule: Green is done only when the full scenario suite passes, as before

    @ac-5 @regression
    Scenario: Green isn't done while another item's scenario fails, though every scenario of its own item passes
      Given every "@pbi-482" scenario passes in each of Green's gate runs
      And the scenario "Old totals round down", tagged "@pbi-470", fails in each of Green's gate runs
      When the cell runs
      Then no green attempt passes
      And each green attempt's findings name the scenario "Old totals round down"
      And no PR is opened

    @ac-5 @regression
    Scenario: Green is done once the other item's scenario passes too
      Given every "@pbi-482" scenario passes in each of Green's gate runs
      And the scenario "Old totals round down", tagged "@pbi-470", fails in Green's first gate run only
      When the cell runs
      Then Green's first attempt fails, and its findings name the scenario "Old totals round down"
      And Green's second attempt passes

    @ac-5 @regression
    Scenario: Where CI runs Green's gate, a failing scenario of another item in CI's full run sends the item back to Green's agent
      Given the repo's Definition of Done line 1 is "Tests pass. `run: npm test` `ci: ci`"
      And Green pushed "c0ffee1" and ended its claim while CI on it was still running
      And CI has since reported the check "ci" failed on "c0ffee1" at "https://github.com/acme/widgets/actions/runs/7201", failing the scenario "Old totals round down"
      When the next claim's cell runs from green
      Then in the next claim Green's agent ran 1 time
      And in the next claim Green didn't check the Definition of Done at "c0ffee1"
