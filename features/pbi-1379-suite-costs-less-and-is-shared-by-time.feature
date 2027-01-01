@pbi-1379
Feature: The scenario suite costs less to run and is shared by time, so CI's slowest machine finishes sooner
  CI splits the scenario suite across machines by dealing the scenarios out in turn, whatever each one takes, so one
  machine can get many of the long ones and hold up the whole check. Some scenarios also do far more work than they
  need to show what they show.
  With this item the suite is shared out by the time each scenario was measured to take. A machine with room for it
  runs more nested runs at once. Steps are matched with their definitions a faster way, with the same outcome. And the
  scenarios of #5, #649 and #1210 that repeat work run only what they check.
  "A nested run" is a run of some of the suite's scenarios that a scenario starts itself. "A step definition" is the
  code that carries out a step. "The faster matching" is this item's way to find a step's definitions, and
  "cucumber-js's own" is the one it stands in for. "Arguments" are the values a definition takes from a step's text.
  "Shared out" means that each machine, told its own number and how many machines there are, works out which scenarios
  it runs. "The even share" is the measured times of all the scenarios shared out, added up and divided by the number
  of machines. "A machine's total" is the measured times of its own scenarios, added up. All of these are sums of
  recorded times, so no scenario here depends on how fast the machine it runs on is.
  "#1210's unit test outline" is its Scenario Outline whose rows each name a unit test file, a way the code is broken,
  and the behaviour whose tests must catch it. "The probe" is the unit test file that #5's scenario adds to show that
  the repo's test script finds it. "#649's contention scenario" is the one that runs a practice suite whose scenarios
  contend for the shared resource the deadlock came from, again and again.
  The build changes the wording of #649's contention scenario from 50 runs to 3, and that of #5's scenario where it
  needs to, in their own feature files, and leaves those files without this item's tag. The other scenarios in them
  stay as they are.

  Rule: A machine with more than 6 GiB of memory runs up to 4 nested runs at once, and any other machine runs 1

    @ac-1
    Scenario: The number of nested runs at once follows the machine's memory
      When the suite works out how many nested runs may go at once on machines with this much memory:
        | memory                 |
        | 4 GiB                  |
        | 6 GiB                  |
        | 1 byte more than 6 GiB |
        | 7 GiB                  |
        | 16 GiB                 |
      Then it answers these numbers of nested runs:
        | memory                 | nested runs at once |
        | 4 GiB                  | 1                   |
        | 6 GiB                  | 1                   |
        | 1 byte more than 6 GiB | 4                   |
        | 7 GiB                  | 4                   |
        | 16 GiB                 | 4                   |

  Rule: The faster matching finds the same step definitions, with the same arguments, as cucumber-js's own

    @ac-2
    Scenario: Every step of the suite's feature files gets the same definitions and arguments both ways
      Given every step of every scenario in the suite's feature files, those tagged @local and each row of an outline included
      When each step is matched against all the suite's step definitions with the faster matching and with cucumber-js's own
      Then at least one step was matched both ways
      And for every step both ways found the same step definitions
      And for every step both ways gave each definition found the same arguments

    @ac-2
    Scenario: A step that matches no definition, or more than one, gets the same answer both ways
      Given practice step definitions with these patterns:
        | pattern                              | kind                |
        | the clerk stamps {int} letter(s)     | cucumber expression |
        | the clerk stamps {word} letters      | cucumber expression |
        | the clerk files/shelves the {string} | cucumber expression |
        | {word} closes the desk               | cucumber expression |
        | ^the clerk (?:reads\|opens) (.+)$    | regular expression  |
        | closes the (desk\|door)              | regular expression  |
      When each of these practice steps is matched with the faster matching and with cucumber-js's own:
        | step                                |
        | the clerk stamps 1 letter           |
        | the clerk stamps 12 letters         |
        | the clerk stamps no letters         |
        | the clerk shelves the "blue folder" |
        | the clerk files the 'red folder'    |
        | the clerk opens the post            |
        | Ada closes the desk                 |
        | the porter closes the door          |
        | the clerk waters the plant          |
        | The clerk stamps 1 letter           |
      Then both ways found this many step definitions for each practice step:
        | step                                | definitions found |
        | the clerk stamps 1 letter           | 1                 |
        | the clerk stamps 12 letters         | 2                 |
        | the clerk stamps no letters         | 1                 |
        | the clerk shelves the "blue folder" | 1                 |
        | the clerk files the 'red folder'    | 1                 |
        | the clerk opens the post            | 1                 |
        | Ada closes the desk                 | 2                 |
        | the porter closes the door          | 1                 |
        | the clerk waters the plant          | 0                 |
        | The clerk stamps 1 letter           | 0                 |
      And for every practice step both ways found the same step definitions
      And for every practice step both ways gave each definition found the same arguments

  Rule: A row of #1210's unit test outline runs only the tests its behaviour names, and one of them catches the broken code

    @ac-3
    Scenario: Every row of the outline runs its behaviour's tests alone, and at least one of them fails
      When a nested run runs every row of #1210's unit test outline, noting each unit test that runs
      Then at least one row ran
      And in every row at least one unit test ran
      And in every row the only unit tests that ran are those the row's behaviour names
      And in every row at least one of those unit tests failed against the broken code
      And every row of the outline passed

  Rule: A row of #1210's unit test outline whose behaviour names no test in its file fails, and names the behaviour

    @ac-4
    Scenario Outline: A row fails and names its behaviour when <case>
      Given a copy of a row of #1210's unit test outline in which <case>
      When a nested run runs that row, noting each unit test that runs
      Then no unit test of the row's file ran
      And the row failed
      And the row's failure names its behaviour

      Examples:
        | case                                                                   |
        | the behaviour is one that no test was ever written for                 |
        | the test the behaviour names has since been given another name         |
        | the behaviour is one that only a test in another unit test file checks |

  Rule: #5's scenarios run the repo's test script over the probe alone, and a failing probe fails the script

    @ac-5
    Scenario: The repo's test script runs the probe and no other test file
      When a nested run runs #5's scenarios that run the repo's test script, noting each test file the script runs
      Then the script that ran is the one the repo's package.json names "test"
      And the probe is the only test file the script ran
      And the script ended with success
      And #5's scenarios that run the repo's test script passed

    @ac-5
    Scenario: A failing probe makes the script fail, and #5's scenario with it
      Given the probe's one test is made to fail
      When a nested run runs #5's scenario that expects the probe to pass, noting each test file the script runs
      Then the probe is the only test file the script ran
      And the script ended with a failure
      And #5's scenario failed on the step that checks how the script ended

  Rule: #649's contention scenario runs its practice suite 3 times, and checks each run as before

    @ac-6
    Scenario: The practice suite runs 3 times and every run passes the checks
      When a nested run runs #649's contention scenario, counting the practice suite's runs
      Then the practice suite ran 3 times
      And #649's contention scenario passed
      And it checked each of the 3 runs for these:
        | check                                                    |
        | the run ended with an exit status of its own             |
        | the run said at its start the idle window it watches for |
        | the watchdog didn't stop the run                         |
        | every practice scenario passed                           |

    @ac-6
    Scenario Outline: #649's contention scenario fails when in the third run <problem>
      Given a stand-in for the practice suite's runs in which every run is sound but the third, where <problem>
      When a nested run runs #649's contention scenario, counting the practice suite's runs
      Then the practice suite ran 3 times
      And #649's contention scenario failed on the step that checks that <check>

      Examples:
        | problem                                           | check                                                     |
        | the run is killed before it ends by itself        | each run ended with an exit status of its own             |
        | the run never says the idle window it watches for | each run said at its start the idle window it watches for |
        | the watchdog stops the run                        | the watchdog stopped none of the runs                     |
        | one practice scenario fails                       | every practice scenario passed in each run                |

  Rule: Scenarios with measured times are shared out so that each runs on one machine and no machine gets far more than its share

    @ac-7
    Scenario: The scenarios CI runs are shared out evenly on any number of machines from 1 to 8
      Given the scenarios CI runs, each with a measured time, a few of them many times longer than the rest
      When they are shared out by time over each number of machines from 1 to 8
      Then for each number of machines every scenario went to exactly one machine
      And for each number of machines no machine's total is above the even share by more than the longest scenario

    @ac-7
    Scenario Outline: <scenarios> are shared out over <machines> machines
      Given practice scenarios with these measured times in seconds: <times>
      When they are shared out by time over <machines> machines
      Then every practice scenario went to exactly one machine
      And no machine's total is above <most> seconds, the even share and the longest scenario together

      Examples:
        | scenarios                               | times                      | machines | most  |
        | Long and short scenarios in turn        | 60, 1, 60, 1, 60, 1        | 2        | 151.5 |
        | One scenario longer than all the others | 300, 10, 10, 10, 10, 20    | 3        | 420   |
        | Scenarios that all take the same time   | 30, 30, 30, 30, 30, 30, 30 | 4        | 82.5  |
        | Fewer scenarios than there are machines | 40, 20, 20                 | 8        | 50    |

    @ac-7
    Scenario: Scenarios that share a name, and the rows of one outline, each go to exactly one machine
      Given two practice feature files that each hold a scenario named "The desk opens", with different measured times
      And a practice outline of 5 rows that all have the same name, with a measured time for each row
      When they are shared out by time over 3 machines
      Then every practice scenario and every row went to exactly one machine
      And no machine's total is above the even share by more than the longest scenario

    @ac-7
    Scenario: The suite's own command runs on each machine the share that machine was given by time
      Given a practice suite whose scenarios have these measured times, in the order the suite holds them:
        | scenario    | measured seconds |
        | Long one    | 60               |
        | Short one   | 1                |
        | Long two    | 60               |
        | Short two   | 1                |
        | Long three  | 60               |
        | Short three | 1                |
      When `npm run bdd` runs the practice suite once as machine 1 of 2 and once as machine 2 of 2
      Then every scenario of the practice suite ran on exactly one of the 2 machines
      And neither machine's total of measured times is above 151.5 seconds, the even share and the longest scenario together

  Rule: A scenario still goes to exactly one machine when its time, or every time, is unknown

    @ac-8
    Scenario: A scenario with no measured time is shared out with the rest
      Given 6 practice scenarios with measured times and 3 with none
      And the times file also holds a time for a scenario the suite no longer has
      When they are shared out by time over each number of machines from 1 to 8
      Then for each number of machines all 9 practice scenarios went to exactly one machine
      And no machine was given the scenario the suite no longer has

    @ac-8
    Scenario Outline: The scenarios are still shared out when the times file <state>
      Given 9 practice scenarios and a times file that <state>
      When they are shared out by time over each number of machines from 1 to 8
      Then the sharing out ended without an error
      And for each number of machines all 9 practice scenarios went to exactly one machine

      Examples:
        | state                                           |
        | is missing                                      |
        | is empty                                        |
        | is cut off halfway                              |
        | can't be opened                                 |
        | holds a list of names where times should be     |
        | gives some scenarios a time that isn't a number |
