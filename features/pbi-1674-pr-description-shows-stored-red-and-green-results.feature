@pbi-1674
Feature: A PR's description shows each scenario's real red and green result, whichever claim ran it
  A PR's description has a table with each of the item's scenarios and its result at Red and at Green, and a line
  saying how many rounds self-review took. A run is often worked in more than one claim. Today the claim that opens
  the PR knows only the results of the stages it ran itself. When Red and Green ran in an earlier claim, each cell
  says "in the run's red report" or "in the run's green report", and the self-review line is missing, so the person
  who merges has to look the results up.
  With this item, the factory takes each scenario's result from the reports the run stored at Red and Green, and the
  number of self-review rounds from what the run recorded. A cell still points at the red report when that report
  doesn't hold the scenario.
  A result is "red" when the scenario failed on a Then, and "green" when it passed. A scenario of behaviour that
  already exists passes at Red too, so its red result is "green". Every scenario here runs against a fake control
  plane, a fake agent, a fake repo host and a fake CI, so it needs no model and no network.

  Background:
    Given a run whose item has the scenarios "Orders are saved in batches" and "A failed batch is retried"
    And the item also has the regression scenario "Existing orders still load"

  Rule: The table shows each scenario's own results from the run's stored reports

    @ac-1
    Scenario: Red and Green both ran in an earlier claim
      Given Red ran in an earlier claim, and its stored report holds these results:
        | scenario                    | result |
        | Orders are saved in batches | red    |
        | A failed batch is retried   | red    |
        | Existing orders still load  | green  |
      And Green ran in an earlier claim, and its stored report shows every scenario green
      When a new claim starts at open-pr and the factory opens the PR
      Then the scenario table in the PR's description is:
        | Scenario                    | Red   | Green |
        | Orders are saved in batches | red   | green |
        | A failed batch is retried   | red   | green |
        | Existing orders still load  | green | green |
      And no row of the scenario table holds "in the run's red report" or "in the run's green report"

    @ac-1
    Scenario: Red and Green each ran in a claim of their own
      Given Red ran in the run's first claim, and its stored report shows both new scenarios red and the regression scenario green
      And Green ran in the run's second claim, and its stored report shows every scenario green
      When a third claim starts at open-pr and the factory opens the PR
      Then the scenario table in the PR's description is:
        | Scenario                    | Red   | Green |
        | Orders are saved in batches | red   | green |
        | A failed batch is retried   | red   | green |
        | Existing orders still load  | green | green |

    @ac-1
    Scenario: Only Red ran in an earlier claim, and the claim that opens the PR runs Green itself
      Given Red ran in an earlier claim, and its stored report shows both new scenarios red and the regression scenario green
      When a new claim starts at green, every scenario passes there, and the factory opens the PR
      Then the scenario table in the PR's description is:
        | Scenario                    | Red   | Green |
        | Orders are saved in batches | red   | green |
        | A failed batch is retried   | red   | green |
        | Existing orders still load  | green | green |

    @ac-1
    Scenario: A stage that took two attempts shows the results of the attempt that passed
      Given Red's first attempt failed in an earlier claim, and its stored report shows "A failed batch is retried" green
      And Red's second attempt passed in an earlier claim, and its stored report shows both new scenarios red and the regression scenario green
      And Green's first attempt failed in an earlier claim, and its stored report shows "Orders are saved in batches" red
      And Green's second attempt passed in an earlier claim, and its stored report shows every scenario green
      When a new claim starts at open-pr and the factory opens the PR
      Then the scenario table in the PR's description is:
        | Scenario                    | Red   | Green |
        | Orders are saved in batches | red   | green |
        | A failed batch is retried   | red   | green |
        | Existing orders still load  | green | green |

  Rule: The description says how many rounds self-review took, whichever claim ran it

    @ac-2
    Scenario Outline: Self-review ran in an earlier claim
      Given Red and Green passed in an earlier claim, and their reports are stored
      And self-review passed in an earlier claim on its round <rounds>
      When a new claim starts at open-pr and the factory opens the PR
      Then the PR's description has the line "<line>"

      Examples:
        | rounds | line                       |
        | 2      | Self-review took 2 rounds. |
        | 1      | Self-review took 1 round.  |

  Rule: A description written again in a new claim still shows each scenario's own results

    Background:
      Given Red ran in an earlier claim, and its stored report shows both new scenarios red and the regression scenario green
      And Green ran in an earlier claim, and its stored report shows every scenario green
      And an earlier claim opened the PR, and its description's scenario table only points at the run's red and green reports

    @ac-3
    Scenario: The PR review passes in a new claim
      When a new claim starts at pr-review, the review passes, and the factory writes the description again
      Then the scenario table in the PR's description is:
        | Scenario                    | Red   | Green |
        | Orders are saved in batches | red   | green |
        | A failed batch is retried   | red   | green |
        | Existing orders still load  | green | green |

    @ac-3
    Scenario: The PR addresser writes a new summary in a new claim before the review passes
      When a new claim starts at address, the PR addresser writes a new summary, the review passes, and the factory writes the description again
      Then the PR's description starts with the PR addresser's new summary
      And the scenario table in the PR's description is:
        | Scenario                    | Red   | Green |
        | Orders are saved in batches | red   | green |
        | A failed batch is retried   | red   | green |
        | Existing orders still load  | green | green |

  Rule: A scenario the stored red report doesn't hold points at that report, and the others keep their own results

    @ac-4
    Scenario: The stored red report lacks one scenario
      Given Red ran in an earlier claim, and its stored report holds these results:
        | scenario                    | result |
        | Orders are saved in batches | red    |
        | Existing orders still load  | green  |
      And Green ran in an earlier claim, and its stored report shows every scenario green
      When a new claim starts at open-pr and the factory opens the PR
      Then the scenario table in the PR's description is:
        | Scenario                    | Red                     | Green |
        | Orders are saved in batches | red                     | green |
        | A failed batch is retried   | in the run's red report | green |
        | Existing orders still load  | green                   | green |

    @ac-4
    Scenario: The stored red report holds none of the item's scenarios
      Given Red ran in an earlier claim, and its stored report holds none of the item's scenarios
      And Green ran in an earlier claim, and its stored report shows every scenario green
      When a new claim starts at open-pr and the factory opens the PR
      Then the scenario table in the PR's description is:
        | Scenario                    | Red                     | Green |
        | Orders are saved in batches | in the run's red report | green |
        | A failed batch is retried   | in the run's red report | green |
        | Existing orders still load  | in the run's red report | green |
