@pbi-1099
Feature: The time check warns when the scenario suite or one scenario runs past its time limit
  The scenario suite gets slower a little at a time, and nobody sees it until CI runs out of time. With this item, a
  script, the time check, reads the scenario report a suite run leaves behind. It prints a GitHub warning when the suite
  or one scenario took too long, and on `main` it also opens an issue when the suite did. It never fails the run.
  "The suite's limit" is the one the time check itself holds, so these scenarios stay true when the team changes it. The
  suite's total is the sum of its scenarios' own times, however many machines or workers ran them at once. One
  scenario's limit is 30 seconds.
  Each scenario runs the time check on a report made for it, whose times are written in it, so nothing here waits. A
  stand-in for GitHub holds the issues and never reaches GitHub. Unless a scenario says otherwise, the run is on another
  branch than `main`, there is a token, the stand-in GitHub holds no issue, and no scenario in the report took more than
  30 seconds.

  Rule: A suite within its limit, with no slow scenario, gets no warning

    @ac-1
    Scenario: The suite and each of its scenarios are within their limits
      Given a scenario report whose total is 1 minute below the suite's limit
      When the time check runs
      Then the time check exits 0
      And the time check prints no warning

    @ac-1
    Scenario: A scenario that took exactly 30 seconds is within the limit
      Given a scenario report whose total is 1 minute below the suite's limit
      And the scenario "Pay by card" in "features/checkout.feature" took 30 seconds in that report
      When the time check runs
      Then the time check exits 0
      And the time check prints no warning

  Rule: A suite over its limit gets a warning that names the limit and the total

    @ac-2
    Scenario: The suite's total is over the limit
      Given a scenario report whose total is 1 minute over the suite's limit
      When the time check runs
      Then the time check exits 0
      And the time check prints a GitHub warning that names the suite's limit and the report's total

  Rule: A scenario that took more than 30 seconds gets a warning that names it

    @ac-3
    Scenario: One scenario took 31 seconds in a suite within its limit
      Given a scenario report whose total is 1 minute below the suite's limit
      And the scenario "Pay by card" in "features/checkout.feature" took 31 seconds in that report
      When the time check runs
      Then the time check exits 0
      And the time check prints a GitHub warning that names "Pay by card", "features/checkout.feature" and 31 seconds
      And the time check prints no warning about the suite's total

    @ac-3
    Scenario: Each slow scenario is named
      Given a scenario report whose total is 1 minute below the suite's limit
      And the scenario "Pay by card" in "features/checkout.feature" took 31 seconds in that report
      And the scenario "Search by name" in "features/search.feature" took 45 seconds in that report
      When the time check runs
      Then the time check exits 0
      And the time check prints a GitHub warning that names "Pay by card", "features/checkout.feature" and 31 seconds
      And the time check prints a GitHub warning that names "Search by name", "features/search.feature" and 45 seconds

  Rule: The total doesn't depend on how many machines ran the suite

    @ac-4
    Scenario: The same scenarios and times on four machines and on one
      Given a scenario report from a single machine whose total is 1 minute over the suite's limit
      And a report with the same scenarios and times, joined from the reports of four machines that ran at once
      When the time check runs on each of the two reports
      Then each of the two warnings names the same total, which is the sum of the scenarios' times

  Rule: A run on main over the limit opens one issue, unless one about it is open

    @ac-5
    Scenario: No issue about it is open
      Given a scenario report of 12 scenarios, each with a different time, whose total is 1 minute over the suite's limit
      And the run is on "main"
      When the time check runs
      Then the stand-in GitHub holds one new issue, labelled "factory"
      And the new issue names the suite's limit, the report's total and the run's URL
      And the new issue names the ten slowest scenarios and neither of the other two

    @ac-5
    Scenario: An open issue about something else doesn't count
      Given a scenario report whose total is 1 minute over the suite's limit
      And the run is on "main"
      And the stand-in GitHub holds an open issue labelled "factory" with the title "The board shows a stale count"
      When the time check runs
      Then the stand-in GitHub holds one new issue, labelled "factory"

    @ac-5
    Scenario: The issue an earlier run opened is closed
      Given a scenario report whose total is 1 minute over the suite's limit
      And the run is on "main"
      And the time check opened an issue for an earlier run on "main", which has since been closed
      When the time check runs
      Then the stand-in GitHub holds one new issue, labelled "factory"

    @ac-6
    Scenario: The issue an earlier run opened is still open
      Given a scenario report whose total is 1 minute over the suite's limit
      And the run is on "main"
      And the time check opened an issue for an earlier run on "main", which is still open
      When the time check runs
      Then the time check exits 0
      And the time check prints a GitHub warning that names the suite's limit and the report's total
      And the stand-in GitHub holds only the issue the earlier run opened

  Rule: A run on another branch opens no issue

    @ac-7
    Scenario: The suite is over the limit on another branch
      Given a scenario report whose total is 1 minute over the suite's limit
      And the run is on "add-checkout"
      When the time check runs
      Then the time check exits 0
      And the time check prints a GitHub warning that names the suite's limit and the report's total
      And the stand-in GitHub holds no issue

  Rule: A report the time check can't read never fails the run

    @ac-8
    Scenario: The report is missing
      Given there is no scenario report
      And the run is on "main"
      When the time check runs
      Then the time check exits 0
      And the time check says the scenario report is missing
      And the stand-in GitHub holds no issue

    @ac-8
    Scenario Outline: The report is <report>
      Given a scenario report that is <report>
      And the run is on "main"
      When the time check runs
      Then the time check exits 0
      And the time check says the scenario report can't be read
      And the stand-in GitHub holds no issue

      Examples:
        | report                            |
        | an empty file                     |
        | text that isn't a scenario report  |
        | cut off in the middle of a line   |

  Rule: Without a token the time check still warns

    @ac-9
    Scenario: A run on main over the limit with no token
      Given a scenario report whose total is 1 minute over the suite's limit
      And the run is on "main"
      And there is no token in the environment
      When the time check runs
      Then the time check exits 0
      And the time check prints a GitHub warning that names the suite's limit and the report's total
      And the stand-in GitHub holds no issue
