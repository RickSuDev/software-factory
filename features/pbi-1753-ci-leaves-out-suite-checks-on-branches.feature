@pbi-1753
Feature: CI leaves out the scenarios that test only the test suite on branches that don't change the test tooling
  Many scenarios check only the test suite itself: how it runs, its step code, or whether another scenario is steady.
  They break when the test tooling changes, and most branches don't change it. With this item CI leaves them out on
  such a branch, and `main` still runs every scenario.
  "The list" is the list in the code that names those scenarios, and "a listed scenario" is one it names. Each row of an
  outline counts as a scenario.
  "The test tooling" is `src/bdd/`, `features/support/`, the scripts that run the suite, `package.json`,
  `package-lock.json`, cucumber-js's configuration and `.github/workflows/ci.yml`.
  "CI runs the suite" means that each of CI's machines runs `npm run bdd` in GitHub Actions with the tag filter
  `not @local` and its own machine number, as CI's test jobs do. "The scenarios CI selects" are the ones that filter
  selects.
  "What a branch changes" is what differs between its newest commit and the commit where it left `main`.
  Every branch here belongs to a practice repo that the scenario builds for itself, with a practice suite and a list of
  its own. No scenario asks anything about the branch it runs on itself.

  Background:
    Given a practice repo whose suite holds these scenarios, each feature file with a step file of its own:
      | feature file                        | scenario                       | tag    | on the list |
      | features/pbi-9001-desk.feature      | The desk opens                 |        | no          |
      | features/pbi-9001-desk.feature      | The desk closes                |        | no          |
      | features/pbi-9002-steady.feature    | The desk scenario is steady    |        | yes         |
      | features/pbi-9002-steady.feature    | The report is whole            |        | yes         |
      | features/pbi-9002-steady.feature    | The clerk is paid              |        | no          |
      | features/pbi-9003-nested.feature    | A nested run ends by itself    |        | yes         |
      | features/pbi-9003-nested.feature    | The owner watches a nested run | @local | yes         |

  Rule: On a branch that changes no test tooling and no listed scenario's files, CI runs every scenario but the listed ones

    @ac-1
    Scenario Outline: The listed scenarios are left out on a branch that changes only <file>
      Given a branch that changes only "<file>"
      When CI runs the suite on the branch over 2 machines
      Then no listed scenario ran on any machine
      And every other scenario CI selects ran on exactly one machine

      Examples:
        | file                             |
        | src/worker/desk.ts               |
        | docs/desk.md                     |
        | scripts/build-spa.ts             |
        | features/pbi-9001-desk.feature   |
        | features/steps/pbi-9001.steps.ts |

    @ac-1
    Scenario: Test tooling that changed on main after the branch left it doesn't count as the branch's change
      Given a branch that changes only "src/worker/desk.ts"
      And "main" has changed "src/bdd/run.ts" since the branch left it
      When CI runs the suite on the branch over 2 machines
      Then no listed scenario ran on any machine
      And every other scenario CI selects ran on exactly one machine

    @ac-1
    Scenario: A branch whose name ends in "main" is still a branch
      Given a branch named "fix/main" that changes only "src/worker/desk.ts"
      When CI runs the suite on the branch over 2 machines
      Then no listed scenario ran on any machine
      And every other scenario CI selects ran on exactly one machine

    @ac-1
    Scenario: A scenario that shares its name with a listed one in another feature file still runs
      Given the practice suite also holds a scenario "The report is whole" in "features/pbi-9004-report.feature", which isn't on the list
      And a branch that changes only "src/worker/desk.ts"
      When CI runs the suite on the branch over 2 machines
      Then the scenario "The report is whole" of "features/pbi-9004-report.feature" ran on exactly one machine
      And no listed scenario ran on any machine

    @ac-1
    Scenario: A listed outline is left out with all its rows
      Given the practice suite also holds an outline of 3 rows in "features/pbi-9004-report.feature", which is on the list
      And a branch that changes only "src/worker/desk.ts"
      When CI runs the suite on the branch over 2 machines
      Then no row of that outline ran on any machine
      And every scenario CI selects that isn't on the list ran on exactly one machine

    @ac-1
    Scenario: This repo's own suite is shared out without its listed scenarios on any number of machines from 1 to 8
      Given this repo's own suite and its own list
      And a practice branch that changes no test tooling and no listed scenario's files
      When the scenarios CI selects are shared out for that branch over each number of machines from 1 to 8
      Then at least one scenario was left out
      And for each number of machines no listed scenario went to any machine
      And for each number of machines every other scenario CI selects went to exactly one machine

  Rule: On main CI runs every scenario, the listed ones included

    @ac-2
    Scenario Outline: A push to main that changes only <file> runs every scenario
      Given a push to "main" that changes only "<file>"
      When CI runs the suite on "main" over 2 machines
      Then every scenario CI selects ran on exactly one machine, the listed ones included
      And each machine's output says the list left out no scenario, because this is a run on main

      Examples:
        | file               |
        | src/worker/desk.ts |
        | src/bdd/run.ts     |

  Rule: On a branch that changes the test tooling CI leaves no scenario out

    @ac-3 @ac-8
    Scenario Outline: No scenario is left out on a branch that changes <file>
      Given a branch that changes "src/worker/desk.ts" and "<file>"
      When CI runs the suite on the branch over 2 machines
      Then every scenario CI selects ran on exactly one machine, the listed ones included
      And each machine's output says the list left out no scenario, because the branch changes the test tooling

      Examples:
        | file                       |
        | src/bdd/run.ts             |
        | src/bdd/fixtures/a/b.txt   |
        | features/support/memory.ts |
        | scripts/bdd.ts             |
        | scripts/bdd-repeat.ts      |
        | package.json               |
        | package-lock.json          |
        | cucumber.json              |
        | .github/workflows/ci.yml   |

    @ac-3
    Scenario Outline: No scenario is left out on a branch that <change>
      Given a branch that <change>
      When CI runs the suite on the branch over 2 machines
      Then every scenario CI selects ran on exactly one machine, the listed ones included
      And each machine's output says the list left out no scenario, because the branch changes the test tooling

      Examples:
        | change                                                                            |
        | deletes "features/support/memory.ts"                                              |
        | moves "src/bdd/lines-of.ts" to "src/core/lines-of.ts" unchanged                   |
        | changes "src/bdd/run.ts" in its first commit and "docs/desk.md" in its newest one |

  Rule: On a branch that changes a listed scenario's feature file or step file, CI runs every scenario of that feature file

    @ac-4
    Scenario Outline: A branch that changes <file> runs every scenario of that feature
      Given a branch that changes only "<file>"
      When CI runs the suite on the branch over 2 machines
      Then every scenario CI selects from "features/pbi-9002-steady.feature" ran on exactly one machine, the listed ones included
      And the listed scenario "A nested run ends by itself" ran on no machine
      And every scenario CI selects that isn't on the list ran on exactly one machine

      Examples:
        | file                             |
        | features/pbi-9002-steady.feature |
        | features/steps/pbi-9002.steps.ts |

    @ac-4
    Scenario: A change to the second of a feature's two step files counts too
      Given "features/pbi-9002-steady.feature" has a second step file, "features/steps/pbi-9002-report.steps.ts"
      And a branch that changes only "features/steps/pbi-9002-report.steps.ts"
      When CI runs the suite on the branch over 2 machines
      Then every scenario CI selects from "features/pbi-9002-steady.feature" ran on exactly one machine, the listed ones included
      And the listed scenario "A nested run ends by itself" ran on no machine

  Rule: When CI can't read what a branch changes, it leaves no scenario out and says why

    @ac-5 @ac-8
    Scenario Outline: No scenario is left out when <problem>
      Given a branch that changes only "src/worker/desk.ts"
      And in CI's checkout of the branch <problem>
      When CI runs the suite on the branch over 2 machines
      Then every scenario CI selects ran on exactly one machine, the listed ones included
      And each machine's output says the list left out no scenario, because what the branch changes couldn't be read
      And each machine's output gives the reason it couldn't be read

      Examples:
        | problem                                               |
        | there is no "origin/main"                             |
        | the history stops short of where the branch left main |
        | there is no git history at all                        |

  Rule: The unit tests fail on a name on the list that matches no scenario of the suite, and give that name

    @ac-6
    Scenario: The unit tests pass with the list as it stands
      Given a scratch copy of this repo
      When the unit tests that check the list run in that copy
      Then they ran a check that each name on the list matches a scenario of the suite
      And the list's unit tests pass

    @ac-6
    Scenario: A name on the list that matches no scenario fails the unit tests, which give the name
      Given a scratch copy of this repo
      And the copy's list also names "A suite check no feature file holds"
      When the unit tests that check the list run in that copy
      Then the list's unit tests fail
      And the failure gives the listed name "A suite check no feature file holds"

    @ac-6
    Scenario: A listed scenario that was given another name fails the unit tests, which give the name on the list
      Given a scratch copy of this repo
      And in the copy's feature files the first scenario on the list has been given another name
      When the unit tests that check the list run in that copy
      Then the list's unit tests fail
      And the failure gives the name that is still on the list

  Rule: A run in a cell or on a person's machine leaves no scenario out because of the list

    @ac-7
    Scenario Outline: <run> runs the listed scenarios that CI leaves out on the same branch
      Given a branch that changes only "src/worker/desk.ts"
      When CI runs the suite on the branch over 2 machines
      And <run> runs the scenarios CI selects on the same branch
      Then no listed scenario ran on any of CI's machines
      And every scenario CI selects ran in <run>, the listed ones included

      Examples:
        | run                                                 |
        | a cell                                              |
        | a person's machine                                  |
        | a person's machine that shares the suite out in two |

  Rule: A CI run on a branch says how many scenarios the list left out, or why it left out none

    @ac-8
    Scenario: The output gives the number of scenarios left out of the whole suite and the reason
      Given a branch that changes only "src/worker/desk.ts"
      When CI runs the suite on the branch over 2 machines
      Then each machine's output says the list left out 3 scenarios of the suite, because the branch doesn't change the test tooling

    @ac-8
    Scenario: The number leaves out the scenarios kept because the branch changes their feature file
      Given a branch that changes only "features/pbi-9002-steady.feature"
      When CI runs the suite on the branch over 2 machines
      Then each machine's output says the list left out 1 scenario of the suite, because the branch doesn't change the test tooling

    @ac-8
    Scenario: The output says why none was left out when the branch changes the files of every listed scenario
      Given a branch that changes only "features/pbi-9002-steady.feature" and "features/steps/pbi-9003.steps.ts"
      When CI runs the suite on the branch over 2 machines
      Then every scenario CI selects ran on exactly one machine, the listed ones included
      And each machine's output says the list left out no scenario, because the branch changes the listed scenarios' own files

    @ac-8
    Scenario: A run in which a scenario fails still says how many were left out
      Given the practice scenario "The desk opens" fails
      And a branch that changes only "src/worker/desk.ts"
      When CI runs the suite on the branch over 2 machines
      Then the machine that ran "The desk opens" ended with a failure
      And each machine's output says the list left out 3 scenarios of the suite, because the branch doesn't change the test tooling
