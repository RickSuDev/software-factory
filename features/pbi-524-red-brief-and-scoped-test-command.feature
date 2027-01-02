@pbi-524
Feature: Red's agent is given the item's scenarios, their undefined steps, the paths of the existing step files and one scoped test command
  Today Red's agent has to find out for itself which scenarios are the item's, which of their steps have no
  definition, where step definitions live and how to run only those scenarios. It reads large parts of the repo and
  runs the whole suite to do so, and each pass adds to what it reads again on every turn.
  With this item, the factory works these out before it starts Red's agent and puts them in the agent's prompt, as
  the red brief. It gives the existing step files by path only: their step patterns would fill the prompt, which the
  agent is sent again on every turn, so the agent searches the files it needs. Each Red attempt's stage record
  also holds its input tokens, its wall time and its number of test runs, so a later Retro can tell whether this
  helped. What Red must prove stays as it is.
  A "test run" is one command of the agent's that runs scenarios or unit tests. A dry run executes none, so it
  doesn't count, and nor does a run the factory makes for itself to check the red proof.
  Unless a scenario says otherwise, item 482's scenarios carry "@pbi-482" and the repo's bdd.run is
  `npm run bdd -- --tags "not @local"`. The scenarios run the cell engine on a scratch repo with a fake agent, a fake
  repo host and a fake clock, so none of them needs a model or the network.

  Rule: The red brief lists every one of the item's scenarios by feature file path and scenario name

    @ac-1
    Scenario: Scenarios in two feature files are all listed, each with its own file
      Given the scratch repo's feature files hold these scenarios:
        | feature file                     | scenario              | tags     |
        | features/pbi-482-totals.feature  | Totals add up         | @pbi-482 |
        | features/pbi-482-totals.feature  | Tax rounds half up    | @pbi-482 |
        | features/pbi-482-refunds.feature | Refunds show negative | @pbi-482 |
      And none of item 482's scenarios has a step definition yet
      When the factory starts Red for item 482 in the scratch repo
      Then the red brief lists exactly these scenarios:
        | feature file                     | scenario              |
        | features/pbi-482-totals.feature  | Totals add up         |
        | features/pbi-482-totals.feature  | Tax rounds half up    |
        | features/pbi-482-refunds.feature | Refunds show negative |

    @ac-1
    Scenario: Another item's scenarios aren't listed, and the item's @local scenario is
      Given the scratch repo's feature files hold these scenarios:
        | feature file                    | scenario                  | tags            |
        | features/pbi-482-totals.feature | Totals add up             | @pbi-482        |
        | features/pbi-482-totals.feature | The export opens in Excel | @pbi-482 @local |
        | features/pbi-470-old.feature    | Old totals round down     | @pbi-470        |
      And none of item 482's scenarios has a step definition yet
      When the factory starts Red for item 482 in the scratch repo
      Then the red brief lists exactly these scenarios:
        | feature file                    | scenario                  |
        | features/pbi-482-totals.feature | Totals add up             |
        | features/pbi-482-totals.feature | The export opens in Excel |

  Rule: The red brief lists exactly the steps of the item's scenarios that a dry run of the test runner reports as having no definition

    @ac-2
    Scenario: Only the steps with no definition are listed
      Given item 482's scenario "Totals add up" in the scratch repo has these steps:
        | step                            | defined |
        | an invoice with 3 lines         | yes     |
        | the invoice's total is computed | no      |
        | the total is the sum of 3 lines | no      |
      When the factory starts Red for item 482 in the scratch repo
      Then the red brief lists exactly these steps as having no definition:
        | step                            |
        | the invoice's total is computed |
        | the total is the sum of 3 lines |

    @ac-2
    Scenario: Another item's undefined step isn't listed
      Given item 482's scenario "Totals add up" in the scratch repo has these steps:
        | step                            | defined |
        | the invoice's total is computed | no      |
      And item 470's scenario "Old totals round down" in the scratch repo has these steps:
        | step                     | defined |
        | the old total is rounded | no      |
      When the factory starts Red for item 482 in the scratch repo
      Then the red brief lists exactly these steps as having no definition:
        | step                            |
        | the invoice's total is computed |

    @ac-2
    Scenario: When every step already has a definition, the brief says none is missing
      Given item 482's scenario "Totals add up" in the scratch repo has these steps:
        | step                    | defined |
        | an invoice with 3 lines | yes     |
      When the factory starts Red for item 482 in the scratch repo
      Then the red brief says that no step of item 482's scenarios lacks a definition

    @ac-2
    Scenario: A retry's brief no longer lists a step the attempt before it defined
      Given item 482's scenario "Totals add up" in the scratch repo has these steps:
        | step                            | defined |
        | the invoice's total is computed | no      |
        | the total is the sum of 3 lines | no      |
      And Red's first attempt on item 482 defines only "the invoice's total is computed", and fails
      When the factory starts Red's second attempt on item 482 in the scratch repo
      Then the red brief lists exactly these steps as having no definition:
        | step                            |
        | the total is the sum of 3 lines |

    @ac-2
    Scenario: When the dry run fails, Red's agent still starts, and its brief says why the undefined steps are unknown
      Given a step file in the scratch repo has a syntax error, so the test runner's dry run fails
      When the factory starts Red for item 482 in the scratch repo
      Then the red brief says the undefined steps couldn't be listed, with the dry run's error
      And the red brief still gives the command that runs only item 482's scenarios

  Rule: The red brief lists the path of each existing step-definition file and none of the step patterns it defines

    @ac-3
    Scenario: Each step file is listed once by its path, and none of its patterns is in the prompt
      Given the scratch repo's step files define these step patterns:
        | step file                              | pattern                         |
        | features/steps/invoice.steps.ts        | an invoice with {int} lines     |
        | features/steps/invoice.steps.ts        | /^the invoice is (paid\|open)$/ |
        | features/steps/billing/refund.steps.ts | a refund of {int} EUR           |
      When the factory starts Red for item 482 in the scratch repo
      Then the red brief lists exactly these step files:
        | step file                              |
        | features/steps/invoice.steps.ts        |
        | features/steps/billing/refund.steps.ts |
      And Red's prompt holds none of these step patterns:
        | pattern                         |
        | an invoice with {int} lines     |
        | /^the invoice is (paid\|open)$/ |
        | a refund of {int} EUR           |

    @ac-3
    Scenario: A repo with no step definitions yet gets a brief that says so
      Given the scratch repo has no step-definition file
      When the factory starts Red for item 482 in the scratch repo
      Then the red brief says the repo has no step definitions yet

  Rule: The red brief gives one test command that runs the item's scenarios and no other

    @ac-4
    Scenario: The command runs the item's scenarios from every feature file that holds one, and nothing else
      Given the scratch repo's feature files hold these scenarios:
        | feature file                     | scenario              | tags      |
        | features/pbi-482-totals.feature  | Totals add up         | @pbi-482  |
        | features/pbi-482-refunds.feature | Refunds show negative | @pbi-482  |
        | features/pbi-482-refunds.feature | Shared setup works    | @pbi-470  |
        | features/pbi-48-old.feature      | Old totals round down | @pbi-48   |
        | features/pbi-4821-new.feature    | New totals round up   | @pbi-4821 |
      When the factory builds the red brief for item 482 in the scratch repo
      Then running the brief's test command in the scratch repo executes exactly these scenarios:
        | scenario              |
        | Totals add up         |
        | Refunds show negative |

    @ac-4
    Scenario Outline: The command keeps the repo's own way of running scenarios and adds the item's tag
      Given the scratch repo's bdd.run is '<bdd.run>'
      When the factory builds the red brief for item 482 in the scratch repo
      Then the brief's test command is '<test command>'

      Examples:
        | bdd.run                            | test command                                         |
        | npm run bdd -- --tags "not @local" | npm run bdd -- --tags "not @local" --tags "@pbi-482" |
        | npx cucumber-js --tags "not @slow" | npx cucumber-js --tags "not @slow" --tags "@pbi-482" |

  Rule: Red's prompt tells the agent to run tests with the scoped command, and to leave the full suite to CI

    @ac-5
    Scenario Outline: Whatever the item, Red's prompt says to use the brief's command and not the full suite
      When the factory renders Red's prompt for item <item>
      Then Red's prompt tells the agent to run tests with the command 'npm run bdd -- --tags "not @local" --tags "@pbi-<item>"'
      And Red's prompt tells the agent not to run the full suite

      Examples:
        | item |
        | 482  |
        | 7    |

    @ac-5
    Scenario: A retry's prompt says so too
      Given Red's first attempt on item 482 failed
      When the factory renders the prompt of Red's second attempt on item 482
      Then Red's prompt tells the agent to run tests with the command 'npm run bdd -- --tags "not @local" --tags "@pbi-482"'
      And Red's prompt tells the agent not to run the full suite

    @ac-5
    Scenario: The prompt says who checks other items' scenarios when Red edits a step file they use
      When the factory renders Red's prompt for item 482
      Then Red's prompt says that CI runs the other items' scenarios, so CI checks a step file Red edits that they also use

  Rule: A finished Red attempt's stage record holds its input tokens, wall time and number of test runs

    @ac-6
    Scenario Outline: An attempt that <ended> has all three in its record
      Given Red's agent used 120000 input tokens in an attempt on item 482 that started at 10:00 and ended at 10:31
      And in that attempt Red's agent ran these commands:
        | command                                              |
        | git status                                           |
        | npm run bdd -- --dry-run                             |
        | npm run bdd -- --tags "not @local" --tags "@pbi-482" |
        | npm run bdd -- --tags "not @local" --tags "@pbi-482" |
        | npm run bdd -- --tags "not @local"                   |
        | npm test                                             |
      When that Red attempt <ended> and the factory writes its stage record
      Then the stage record holds 120000 input tokens, a wall time of 31 minutes and 4 test runs

      Examples:
        | ended  |
        | passed |
        | failed |

    @ac-6
    Scenario: An attempt whose agent ran no test has 0 test runs in its record, not a blank
      Given Red's agent ran no test in an attempt on item 482
      When that Red attempt failed and the factory writes its stage record
      Then the stage record holds 0 test runs

    @ac-6
    Scenario: Each attempt's record counts only its own test runs
      Given Red's first attempt on item 482 failed after its agent made 3 test runs
      And Red's second attempt on item 482 passed after its agent made 1 test run
      When the factory has written both stage records
      Then the stage record of Red's first attempt holds 3 test runs
      And the stage record of Red's second attempt holds 1 test run

    @ac-6
    Scenario: The Retro is given the three figures of a Red attempt
      Given a Done item whose Red attempt 1 has 120000 input tokens, a wall time of 31 minutes and 4 test runs in its stage record
      When the Retro's records are built for that item
      Then the Retro's record of Red attempt 1 gives 120000 input tokens, a wall time of 31 minutes and 4 test runs

  Rule: With the brief in place, Red passes only when each scenario without @regression fails on a Then and each one with it passes

    @ac-7
    Scenario: An attempt given the brief passes Red when every scenario of the item fails on a Then
      Given Red's agent leaves every scenario of item 482 failing on an assertion in its Then
      When Red runs for item 482 in the scratch repo and its proof is checked
      Then the prompt of that Red attempt held the red brief
      And the red proof of item 482 is accepted

    @ac-7
    Scenario: An attempt given the brief passes Red when its @regression scenario passes and the others fail on a Then
      Given item 482's scenario "Old invoices still open" in the scratch repo is tagged @regression
      And Red's agent leaves "Old invoices still open" passing and the other scenarios of item 482 failing on an assertion in their Then
      When Red runs for item 482 in the scratch repo and its proof is checked
      Then the prompt of that Red attempt held the red brief
      And the red proof of item 482 is accepted

    @ac-7 @regression
    Scenario Outline: The red proof is refused when one of the item's scenarios without @regression <ends>
      Given Red's agent leaves the scenario "Totals add up" of item 482 so that it <ends>
      And Red's agent leaves the other scenarios of item 482 failing on an assertion in their Then
      When Red runs for item 482 in the scratch repo and its proof is checked
      Then the red proof of item 482 is refused, naming "Totals add up"

      Examples:
        | ends                       |
        | stops at an undefined step |
        | fails in its Given         |
        | fails in its When          |
        | passes                     |

    @ac-7 @regression
    Scenario: The red proof is refused when the item's @regression scenario fails
      Given item 482's scenario "Old invoices still open" in the scratch repo is tagged @regression
      And Red's agent leaves every scenario of item 482 failing on an assertion in its Then
      When Red runs for item 482 in the scratch repo and its proof is checked
      Then the red proof of item 482 is refused, naming "Old invoices still open"
