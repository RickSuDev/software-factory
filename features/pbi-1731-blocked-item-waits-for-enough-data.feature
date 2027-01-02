@pbi-1731
Feature: An item blocked by a data collection PBI waits until enough data is in, not only until that PBI closes
  A data collection PBI closes when its recording ships, and at that moment nothing is recorded yet. Before this item,
  an item blocked by it was free to start right then, with no more data than before.
  With this item, a data collection PBI says how much data is enough, in a `## Enough data` section that holds one line:
  a number of attempts of one stage, a number of finished items, or a number of days. An item blocked by it stays in
  Queued after that PBI closes as completed, until that much is in. Floor and Run detail show how far the count is. The
  Retro writes the section into each data collection PBI it files, and blocks a new PBI by a closed data collection PBI
  whose data isn't all in yet.
  Counting starts once the data collection PBI is Done and the factory runs a commit that holds its merge, whichever
  comes later, since attempts by older code record nothing new.

  The board, GitHub, the cells, the agents and the clock are fakes, and so is the commit the factory runs, so no
  scenario needs a model, the network or a real wait. Each scenario that needs Postgres starts its own. "The factory
  looks for work" means that it polls the backlog and then the scheduler claims what it can. There is always a free
  slot, and nothing but what a scenario names holds an item back. An item that is "claimable" is claimed when the
  factory looks for work. "Enough data is" gives the line under the `## Enough data` heading of an issue.

  Background:
    Given the factory runs the code of its own repo "acme/factory", on a fake clock
    And the backlog board of "acme/factory" has the opt-in label "factory"

  Rule: An item blocked by a closed data collection PBI is claimed only once the amount of data that PBI asks for is in

    @ac-1
    Scenario: The item isn't claimed after 19 of 20 red attempts, and is claimed after the 20th
      Given data collection PBI 400, where enough data is "20 red attempts"
      And item "A" is Queued and blocked by issue 400
      And PBI 400 is Done, its issue is closed as completed, and counting has started for it
      When 19 red attempts end
      And the factory looks for work
      Then item "A" isn't claimed and stays in Queued
      When 1 more red attempt ends
      And the factory looks for work
      Then item "A" is claimed

    @ac-1
    Scenario: The item isn't claimed at the moment the data collection PBI closes, with nothing recorded yet
      Given data collection PBI 400, where enough data is "20 red attempts"
      And item "A" is Queued and blocked by issue 400
      And PBI 400 is Done, its issue is closed as completed, and counting has started for it
      When the factory looks for work
      Then item "A" isn't claimed and stays in Queued

    @ac-1
    Scenario: More data than was asked for lets the item go too
      Given data collection PBI 400, where enough data is "20 red attempts"
      And item "A" is Queued and blocked by issue 400
      And PBI 400 is Done, its issue is closed as completed, and counting has started for it
      When 19 red attempts end
      And the factory looks for work
      Then item "A" isn't claimed and stays in Queued
      When 4 more red attempts end
      And the factory looks for work
      Then item "A" is claimed

    @ac-1
    Scenario: Start now doesn't take an item past the data it waits for
      Given data collection PBI 400, where enough data is "20 red attempts"
      And item "A" is Queued and blocked by issue 400
      And PBI 400 is Done, its issue is closed as completed, and counting has started for it
      And an operator has marked item "A" Start now
      When 19 red attempts end
      And the factory looks for work
      Then item "A" isn't claimed and stays in Queued

    @ac-1
    Scenario: An item that waits for data doesn't hold up an item behind it
      Given data collection PBI 400, where enough data is "20 red attempts"
      And item "A" is Queued and blocked by issue 400
      And item "B" is Queued behind item "A" and blocked by nothing
      And PBI 400 is Done, its issue is closed as completed, and counting has started for it
      When the factory looks for work
      Then item "A" isn't claimed and stays in Queued
      And item "B" is claimed

    @ac-1 @regression
    Scenario: A closed issue without the data-collection label holds nothing back, even when it has an Enough data section
      Given an ordinary issue 410 without the "data-collection" label, where enough data is "20 red attempts"
      And item "A" is Queued and blocked by issue 410
      And issue 410 is closed as completed
      When the factory looks for work
      Then item "A" is claimed

  Rule: Only what happens after counting started counts, and only what the line names

    @ac-2
    Scenario: Attempts that ended before counting started don't count
      Given data collection PBI 400, where enough data is "3 red attempts"
      And item "A" is Queued and blocked by issue 400
      And 5 red attempts have ended
      And PBI 400 is Done, its issue is closed as completed, and counting has started for it
      When 2 red attempts end
      And the factory looks for work
      Then item "A" isn't claimed and stays in Queued
      And the count for PBI 400 is 2 of 3
      When 1 more red attempt ends
      And the factory looks for work
      Then item "A" is claimed

    @ac-2
    Scenario: While the factory still runs a commit without the merge, a Done data collection PBI counts nothing
      Given data collection PBI 400, where enough data is "3 red attempts"
      And item "A" is Queued and blocked by issue 400
      And PBI 400 is Done and its issue is closed as completed
      And the factory runs a commit that doesn't hold the merge of PBI 400
      When 5 red attempts end
      And the factory looks for work
      Then item "A" isn't claimed and stays in Queued
      And the count for PBI 400 is 0 of 3
      When the factory starts running a commit that holds the merge of PBI 400
      And the factory looks for work
      And 3 red attempts end
      And the factory looks for work
      Then item "A" is claimed

    @ac-2
    Scenario: While the data collection PBI isn't Done yet, attempts by code that holds its merge don't count
      Given data collection PBI 400, where enough data is "3 red attempts"
      And item "A" is Queued and blocked by issue 400
      And PBI 400 is merged but not Done yet, and the factory runs a commit that holds its merge
      And 5 red attempts have ended
      And PBI 400 then becomes Done and its issue is closed as completed
      When 2 red attempts end
      And the factory looks for work
      Then item "A" isn't claimed and stays in Queued
      And the count for PBI 400 is 2 of 3

    @ac-2
    Scenario: A restart onto a newer commit that still holds the merge keeps the count
      Given data collection PBI 400, where enough data is "3 red attempts"
      And item "A" is Queued and blocked by issue 400
      And PBI 400 is Done, its issue is closed as completed, and counting has started for it
      And 2 red attempts have ended
      When the factory restarts onto a newer commit that also holds the merge of PBI 400
      And the factory looks for work
      Then item "A" isn't claimed and stays in Queued
      And the count for PBI 400 is 2 of 3
      When 1 more red attempt ends
      And the factory looks for work
      Then item "A" is claimed

    @ac-2
    Scenario: An attempt counts from when it ends, even when it began before counting started
      Given data collection PBI 400, where enough data is "1 red attempts"
      And item "A" is Queued and blocked by issue 400
      And a red attempt is running
      And PBI 400 is Done, its issue is closed as completed, and counting has started for it
      When the factory looks for work
      Then item "A" isn't claimed and stays in Queued
      And the count for PBI 400 is 0 of 1
      When the running red attempt ends
      And the factory looks for work
      Then item "A" is claimed

    @ac-2
    Scenario: Attempts count whichever item they were on, and whether they passed or failed
      Given data collection PBI 400, where enough data is "3 red attempts"
      And item "A" is Queued and blocked by issue 400
      And PBI 400 is Done, its issue is closed as completed, and counting has started for it
      When a red attempt on item "B" ends as failed
      And a red attempt on item "B" ends as passed
      And the factory looks for work
      Then item "A" isn't claimed and stays in Queued
      And the count for PBI 400 is 2 of 3
      When a red attempt on item "C" ends as passed
      And the factory looks for work
      Then item "A" is claimed

    @ac-2
    Scenario Outline: Only <stage> attempts count when the line names <stage>
      Given data collection PBI 400, where enough data is "2 <stage> attempts"
      And item "A" is Queued and blocked by issue 400
      And PBI 400 is Done, its issue is closed as completed, and counting has started for it
      When 5 <other> attempts end
      And 1 <stage> attempt ends
      And the factory looks for work
      Then item "A" isn't claimed and stays in Queued
      And the count for PBI 400 is 1 of 2
      When 1 more <stage> attempt ends
      And the factory looks for work
      Then item "A" is claimed

      Examples:
        | stage       | other       |
        | understand  | specify     |
        | specify     | understand  |
        | red         | green       |
        | green       | red         |
        | self-review | pr-review   |
        | open-pr     | address     |
        | pr-review   | self-review |
        | address     | open-pr     |

    @ac-2
    Scenario: Finished items count when they reach Done after counting started
      Given data collection PBI 400, where enough data is "2 finished items"
      And item "A" is Queued and blocked by issue 400
      And 3 other items have reached Done
      And PBI 400 is Done, its issue is closed as completed, and counting has started for it
      When the factory looks for work
      Then item "A" isn't claimed and stays in Queued
      And the count for PBI 400 is 0 of 2
      When 1 other item reaches Done
      And 1 other item is withdrawn to Abandoned
      And the factory looks for work
      Then item "A" isn't claimed and stays in Queued
      And the count for PBI 400 is 1 of 2
      When 1 other item reaches Done
      And the factory looks for work
      Then item "A" is claimed

    @ac-2
    Scenario: Days count from when counting started
      Given data collection PBI 400, where enough data is "7 days"
      And item "A" is Queued and blocked by issue 400
      And PBI 400 is Done and its issue is closed as completed
      And the factory starts running a commit that holds the merge of PBI 400 2 days later
      When the clock reaches 6 days and 23 hours after counting started
      And the factory looks for work
      Then item "A" isn't claimed and stays in Queued
      And the count for PBI 400 is 6 of 7
      When the clock reaches 7 days after counting started
      And the factory looks for work
      Then item "A" is claimed

  Rule: An item with two blockers stays blocked until both let it go

    @ac-3
    Scenario: The ordinary blocker closes first, and the item still waits for the data
      Given data collection PBI 400, where enough data is "20 red attempts"
      And an ordinary issue 410 that is open
      And item "A" is Queued and blocked by issues 400 and 410
      And PBI 400 is Done, its issue is closed as completed, and counting has started for it
      And 19 red attempts have ended
      When issue 410 closes as completed
      And the factory looks for work
      Then item "A" isn't claimed and stays in Queued
      When 1 more red attempt ends
      And the factory looks for work
      Then item "A" is claimed

    @ac-3
    Scenario: The data is in first, and the item still waits for the ordinary blocker to close
      Given data collection PBI 400, where enough data is "20 red attempts"
      And an ordinary issue 410 that is open
      And item "A" is Queued and blocked by issues 400 and 410
      And PBI 400 is Done, its issue is closed as completed, and counting has started for it
      And 19 red attempts have ended
      When the factory looks for work
      Then the count for PBI 400 is 19 of 20
      When 1 more red attempt ends
      And the factory looks for work
      Then item "A" isn't claimed and stays in Queued
      When issue 410 closes as completed
      And the factory looks for work
      Then item "A" is claimed

    @ac-3
    Scenario: Two closed data collection PBIs each hold the item until their own amount is in
      Given data collection PBI 400, where enough data is "2 red attempts"
      And data collection PBI 401, where enough data is "3 green attempts"
      And item "A" is Queued and blocked by issues 400 and 401
      And PBI 400 is Done, its issue is closed as completed, and counting has started for it
      And PBI 401 is Done, its issue is closed as completed, and counting has started for it
      When 2 red attempts end
      And 2 green attempts end
      And the factory looks for work
      Then item "A" isn't claimed and stays in Queued
      When 1 more green attempt ends
      And the factory looks for work
      Then item "A" is claimed

  Rule: A data collection PBI closed as not planned holds nothing back

    @ac-4 @regression
    Scenario: An item blocked by a data collection PBI closed as not planned is claimed with no data in
      Given data collection PBI 400, where enough data is "20 red attempts"
      And item "A" is Queued and blocked by issue 400
      And issue 400 is closed as not planned
      When the factory looks for work
      Then item "A" is claimed

    @ac-4
    Scenario: A completed data collection PBI that is later closed as not planned lets the item go
      Given data collection PBI 400, where enough data is "20 red attempts"
      And item "A" is Queued and blocked by issue 400
      And PBI 400 is Done, its issue is closed as completed, and counting has started for it
      When the factory looks for work
      Then item "A" isn't claimed and stays in Queued
      When the owner reopens issue 400 and closes it as not planned
      And the factory looks for work
      Then item "A" is claimed

  Rule: A data collection PBI whose amount can't be read holds its dependents only until it closes, and its Run detail says so

    @ac-5
    Scenario: With no Enough data section, the item is claimed once the data collection PBI closes
      Given data collection PBI 400 with no "## Enough data" section
      And item "A" is Queued and blocked by issue 400
      When the factory looks for work
      Then item "A" isn't claimed and stays in Queued
      And PBI 400's Run detail says that no amount was read
      When PBI 400 becomes Done and its issue is closed as completed
      And the factory looks for work
      Then item "A" is claimed
      And PBI 400's Run detail says that no amount was read

    @ac-5
    Scenario Outline: With "<line>" in the section, no amount is read and the item is claimed once the data collection PBI closes
      Given data collection PBI 400, where enough data is "<line>"
      And item "A" is Queued and blocked by issue 400
      And PBI 400 is Done, its issue is closed as completed, and counting has started for it
      When the factory looks for work
      Then item "A" is claimed
      And PBI 400's Run detail says that no amount was read

      Examples:
        | line                       |
        | 0 red attempts             |
        | -5 red attempts            |
        | 2.5 days                   |
        | twenty red attempts        |
        | 20 attempts                |
        | 20 purple attempts         |
        | 3 weeks                    |
        | red attempts               |
        | 20 red attempts and 7 days |
        | enough to decide           |

    @ac-5
    Scenario: With nothing under the Enough data heading, no amount is read
      Given data collection PBI 400 whose "## Enough data" section is empty
      And item "A" is Queued and blocked by issue 400
      And PBI 400 is Done, its issue is closed as completed, and counting has started for it
      When the factory looks for work
      Then item "A" is claimed
      And PBI 400's Run detail says that no amount was read

    @ac-5
    Scenario: Only a data collection PBI with no amount says that none was read
      Given data collection PBI 400 with no "## Enough data" section
      And data collection PBI 401, where enough data is "20 red attempts"
      And item "B" is Queued and carries no "data-collection" label
      When the factory polls the backlog
      Then PBI 400's Run detail says that no amount was read
      And PBI 401's Run detail doesn't say that no amount was read
      And item "B"'s Run detail doesn't say that no amount was read

  Rule: Removing the dependency on GitHub frees the item at the next board poll, whatever the count

    @ac-6
    Scenario Outline: The owner removes the dependency at <count> of 20, and the item is claimed after the next poll
      Given data collection PBI 400, where enough data is "20 red attempts"
      And item "A" is Queued and blocked by issue 400
      And PBI 400 is Done, its issue is closed as completed, and counting has started for it
      And <count> red attempts have ended
      When the factory looks for work
      Then item "A" isn't claimed and stays in Queued
      When the owner removes item "A"'s dependency on issue 400 on GitHub
      And the factory looks for work
      Then item "A" is claimed

      Examples:
        | count |
        | 0     |
        | 19    |

  Rule: Floor and Run detail show the count so far and the amount asked for while an item waits for data

    @ac-7
    Scenario Outline: Both pages say how many <counted> are in
      Given data collection PBI 400, where enough data is "<enough>"
      And item "A" is Queued and blocked by issue 400
      And PBI 400 is Done, its issue is closed as completed, and counting has started for it
      And <so far> have been counted
      When the factory polls the backlog
      Then Floor's "Production Line" shows item "A" with "<shown>"
      And item "A"'s Run detail shows "<shown>"

      Examples:
        | counted        | enough            | so far           | shown                                            |
        | red attempts   | 20 red attempts   | 12 red attempts  | Waits for data from #400: 12 of 20 red attempts  |
        | finished items | 10 finished items | 4 finished items | Waits for data from #400: 4 of 10 finished items |
        | days           | 7 days            | 3 days           | Waits for data from #400: 3 of 7 days            |

    @ac-7
    Scenario: Before counting has started, both pages show a count of 0
      Given data collection PBI 400, where enough data is "20 red attempts"
      And item "A" is Queued and blocked by issue 400
      And PBI 400 is Done and its issue is closed as completed
      And the factory runs a commit that doesn't hold the merge of PBI 400
      When the factory polls the backlog
      Then Floor's "Production Line" shows item "A" with "Waits for data from #400: 0 of 20 red attempts"
      And item "A"'s Run detail shows "Waits for data from #400: 0 of 20 red attempts"

    @ac-7
    Scenario: With one blocker open and one short of data, both pages name both
      Given data collection PBI 400, where enough data is "20 red attempts"
      And an ordinary issue 410 that is open
      And item "A" is Queued and blocked by issues 400 and 410
      And PBI 400 is Done, its issue is closed as completed, and counting has started for it
      And 12 red attempts have ended
      When the factory polls the backlog
      Then Floor's "Production Line" shows item "A" with "Waits for data from #400: 12 of 20 red attempts"
      And Floor's "Production Line" says that item "A" waits on #410, which is still open
      And Floor's "Production Line" doesn't say that #400 is still open
      And item "A"'s Run detail shows "Waits for data from #400: 12 of 20 red attempts"
      And item "A"'s Run detail says that it waits on #410, which is still open
      And item "A"'s Run detail doesn't say that #400 is still open

    @ac-7
    Scenario: Once the data is in, neither page says that the item waits for data
      Given data collection PBI 400, where enough data is "20 red attempts"
      And item "A" is Queued and blocked by issue 400
      And PBI 400 is Done, its issue is closed as completed, and counting has started for it
      And 19 red attempts have ended
      When the factory polls the backlog
      Then Floor's "Production Line" shows item "A" with "Waits for data from #400: 19 of 20 red attempts"
      When 1 more red attempt ends
      And the factory polls the backlog
      Then Floor's "Production Line" doesn't say that item "A" waits for data
      And item "A"'s Run detail doesn't say that it waits for data

  Rule: A data collection PBI the Retro files says how much data is enough, in one of the three forms

    @ac-8
    Scenario Outline: The Retro's data collection PBI holds the amount its writer gave, "<amount>"
      Given a Retro finds a process problem whose fix depends on a fact that no record holds
      And no data collection PBI in "acme/factory" covers that fact
      And the writer says that enough data is "<amount>"
      When the factory files what the Retro found
      Then one data collection PBI is filed in "acme/factory"
      And its "## Enough data" section holds the one line "<amount>"

      Examples:
        | amount            |
        | 20 red attempts   |
        | 10 finished items |
        | 7 days            |

    @ac-8
    Scenario: The writer is asked how much data is enough, in one of the three forms
      Given a Retro finds a process problem whose fix depends on a fact that no record holds
      And no data collection PBI in "acme/factory" covers that fact
      When the factory files what the Retro found
      Then the request to the writer asks how much data is enough when a fact is missing
      And that request gives the three forms: attempts of a stage, finished items and days

    @ac-8
    Scenario Outline: An amount <problem> is never filed, and the PBI is filed once the writer gives one in a right form
      Given a Retro finds a process problem whose fix depends on a fact that no record holds
      And no data collection PBI in "acme/factory" covers that fact
      And the writer's first reply <first reply>
      And each later reply of the writer says that enough data is "7 days"
      When the factory files what the Retro found, trying again until it is done
      Then one data collection PBI is filed in "acme/factory"
      And its "## Enough data" section holds the one line "7 days"

      Examples:
        | problem         | first reply                                |
        | in another form | says that enough data is "a few weeks"     |
        | that is missing | names the missing fact and gives no amount |

  Rule: A PBI the Retro files is blocked by a closed data collection PBI for the same fact until its data is in

    @ac-9
    Scenario: At 3 of 20, the new PBI is blocked by the closed data collection PBI and is claimed after the 20th
      Given data collection PBI 400, where enough data is "20 red attempts"
      And PBI 400 is Done, its issue is closed as completed, and counting has started for it
      And 3 red attempts have ended
      And a Retro finds a process problem whose fix depends on the fact PBI 400 collects
      When the factory files what the Retro found
      Then no second data collection PBI is filed in "acme/factory"
      And the PBI for the problem links to issue 400 and is blocked by it and nothing else
      When the readiness gate has queued the PBI for the problem
      And the factory looks for work
      Then the PBI for the problem isn't claimed and stays in Queued
      And the count for PBI 400 is 3 of 20
      When 16 more red attempts end
      And the factory looks for work
      Then the PBI for the problem isn't claimed and stays in Queued
      When 1 more red attempt ends
      And the factory looks for work
      Then the PBI for the problem is claimed

    @ac-9
    Scenario: The repo refuses the blocker once, and the next try adds the closed data collection PBI as the blocker
      Given data collection PBI 400, where enough data is "20 red attempts"
      And PBI 400 is Done, its issue is closed as completed, and counting has started for it
      And 3 red attempts have ended
      And a Retro finds a process problem whose fix depends on the fact PBI 400 collects
      And "acme/factory" refuses the first blocker the factory tries to add
      When the factory files what the Retro found, trying again until it is done
      Then one PBI is filed for the problem
      And the PBI for the problem links to issue 400 and is blocked by it and nothing else

    @ac-9 @regression
    Scenario: A closed data collection PBI whose data is already in is linked and blocks nothing
      Given data collection PBI 400, where enough data is "20 red attempts"
      And PBI 400 is Done, its issue is closed as completed, and counting has started for it
      And 20 red attempts have ended
      And a Retro finds a process problem whose fix depends on the fact PBI 400 collects
      When the factory files what the Retro found
      Then no second data collection PBI is filed in "acme/factory"
      And the PBI for the problem links to issue 400 and is blocked by nothing

    @ac-9 @regression
    Scenario: A data collection PBI closed as not planned is linked and blocks nothing, though it names an amount
      Given data collection PBI 400, where enough data is "20 red attempts"
      And issue 400 is closed as not planned
      And a Retro finds a process problem whose fix depends on the fact PBI 400 collects
      When the factory files what the Retro found
      Then no second data collection PBI is filed in "acme/factory"
      And the PBI for the problem links to issue 400 and is blocked by nothing

    @ac-9 @regression
    Scenario: A closed data collection PBI that names no amount is linked and blocks nothing
      Given data collection PBI 400 with no "## Enough data" section
      And PBI 400 is Done and its issue is closed as completed
      And a Retro finds a process problem whose fix depends on the fact PBI 400 collects
      When the factory files what the Retro found
      Then no second data collection PBI is filed in "acme/factory"
      And the PBI for the problem links to issue 400 and is blocked by nothing

  Rule: The spec says where collected data lives

    # This covers point 5 of the issue, which no acceptance criterion names. It holds the spec to what it says, not to
    # exact wording.
    Scenario: The spec's data model section says that the database holds collected data, and an issue never the only copy
      When a person reads the design spec's "Data model" section on collected data
      Then it says that collected data is kept in the factory's database, where a query reads it
      And it says that long text goes to blob storage, with a database row pointing to it
      And it says that an issue holds the conclusion and the query behind it, never the only copy of the data
