@pbi-1636
Feature: The scenario times file names the CI run its times came from, and npm test fails when it names none
  CI shares the scenarios out over its machines by the times in features/scenario-times.json. Times measured anywhere
  but on CI's own machines share them out badly, and today nothing in the file says where its times came from.
  With this item, the script that writes the file, scripts/scenario-times.ts, asks for the URL of the CI run and puts
  it in the file. It refuses to write without one, or from a run in which a scenario failed. A check in `npm test`
  fails when the file names no CI run of this repo.
  "The times script" is scripts/scenario-times.ts. "The times file" is features/scenario-times.json. "A report" is what
  one machine of a CI run recorded about the scenarios it ran. "The times file check" is the one `npm test` runs.
  The scenarios that run the times script do so in a scratch copy of the repo, with practice reports, so the repo's own
  times file stays as it is. No scenario asks GitHub anything: a run is known by the form of its URL.

  Rule: The times script writes each scenario's time and the CI run's URL

    Background:
      Given a scratch copy of the repo whose times file holds older times

    @ac-1
    Scenario: The times and the URL of a passing CI run of several machines are in the file
      Given the reports of a CI run of 2 machines, in which these scenarios passed:
        | machine | scenario         | seconds |
        | 1       | The desk opens   | 12.5    |
        | 1       | The desk closes  | 3       |
        | 2       | The door is shut | 40.25   |
      When the times script runs on those reports with the run URL "https://github.com/RickSuDev/software-factory/actions/runs/53055341531"
      Then the times script succeeds
      And the times file holds exactly these scenario times:
        | scenario         | seconds |
        | The desk opens   | 12.5    |
        | The desk closes  | 3       |
        | The door is shut | 40.25   |
      And the times file names the run "https://github.com/RickSuDev/software-factory/actions/runs/53055341531"

    @ac-1
    Scenario: The file the times script writes passes the times file check
      Given the reports of a CI run of 2 machines, in which every scenario passed
      When the times script runs on those reports with the run URL "https://github.com/RickSuDev/software-factory/actions/runs/53055341531"
      And the times file check runs on the file it wrote
      Then the times file check passes
      And the times file names the run "https://github.com/RickSuDev/software-factory/actions/runs/53055341531"

  Rule: Without the CI run's URL, the times script writes nothing

    Background:
      Given a scratch copy of the repo whose times file holds older times
      And the reports of a CI run of 2 machines, in which every scenario passed

    @ac-2
    Scenario: The times script is given no URL
      When the times script runs on those reports with no run URL
      Then the times script fails
      And its message says the CI run's URL is missing
      And the times file is unchanged

    @ac-2
    Scenario Outline: The times script is given <given>, which is no run's URL
      When the times script runs on those reports with "<text>" in place of the run URL
      Then the times script fails
      And its message says the CI run's URL is missing
      And the times file is unchanged

      Examples:
        | given                         | text                                                    |
        | a pull request's page         | https://github.com/RickSuDev/software-factory/pull/1641 |
        | the page that lists every run | https://github.com/RickSuDev/software-factory/actions   |
        | a few words                   | measured on my laptop                                   |

  Rule: From a run in which a scenario failed, the times script writes nothing

    Background:
      Given a scratch copy of the repo whose times file holds older times

    @ac-3
    Scenario: One scenario failed on one of the machines
      Given the reports of a CI run of 2 machines, in which every scenario passed but "The door is shut" on machine 2, which failed
      When the times script runs on those reports with the run URL "https://github.com/RickSuDev/software-factory/actions/runs/53055341531"
      Then the times script fails
      And its message names the scenario "The door is shut"
      And its message names no scenario that passed
      And the times file is unchanged

    @ac-3
    Scenario: Scenarios failed on both machines
      Given the reports of a CI run of 2 machines, in which every scenario passed but "The desk opens" on machine 1 and "The door is shut" on machine 2, which failed
      When the times script runs on those reports with the run URL "https://github.com/RickSuDev/software-factory/actions/runs/53055341531"
      Then the times script fails
      And its message names the scenario "The desk opens"
      And its message names the scenario "The door is shut"
      And the times file is unchanged

  Rule: The times file the repo holds names a CI run of this repo

    @ac-4
    Scenario: The committed times file passes the check
      When the times file check runs on the repo's own times file, as `npm test` runs it
      Then the times file check passes
      And the repo's own times file names a GitHub Actions run of "RickSuDev/software-factory"

  Rule: A times file that names no CI run of this repo fails the check

    @ac-5
    Scenario Outline: The times file <state>
      Given a scratch copy of the repo whose times file <state>
      When the times file check runs in that copy, as `npm test` runs it
      Then the times file check fails
      And its message names the file "features/scenario-times.json"
      And its message says the file's times must come from a CI run

      Examples:
        | state                                                                                          |
        | holds times and names no run                                                                   |
        | names "measured on my laptop" as its run                                                       |
        | names "https://github.com/RickSuDev/software-factory/pull/1641" as its run                     |
        | names "https://github.com/acme/widgets/actions/runs/53055341531" as its run                    |
        | names "https://github.com/RickSuDev/software-factory-copy/actions/runs/53055341531" as its run |

  Rule: Naming the CI run changes nothing in how the scenarios are shared out

    # The sharing already passes over what it doesn't know in the times file, and has to keep doing so.
    @ac-6 @regression
    Scenario: Every machine gets the same scenarios whether or not the times file names its run
      Given two times files that both count 20 seconds for `npm test` and hold these times:
        | scenario    | seconds |
        | Long one    | 60      |
        | Short one   | 1       |
        | Long two    | 60      |
        | Short two   | 1       |
        | Long three  | 60      |
        | Short three | 1       |
      And only the first of them names its run, "https://github.com/RickSuDev/software-factory/actions/runs/53055341531"
      And the suite also holds a scenario "New one" that neither file has a time for
      When the scenarios are shared out from each of the two files over each number of machines from 1 to 8
      Then for each number of machines, every machine gets the same scenarios from both files
