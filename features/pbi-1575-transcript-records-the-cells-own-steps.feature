@pbi-1575
Feature: An attempt's transcript records each step the cell runs after the stage's agent finishes, with its start, end and result
  Once a stage's agent gives its final message, the cell goes on with work of its own: it runs the repo's commands,
  commits, pushes and makes requests to the cell API. Today nothing records when each of these started, how long it
  took or how it ended, so a gap of several minutes at the end of an attempt can't be explained.
  With this item, the cell writes a start entry to the attempt's transcript when such a step starts, and an end entry
  when it ends. A start entry holds the step's name and start time. An end entry holds the step's name, its end time,
  how long it took and whether it passed or failed. A command's entries name the command that ran. The transcript page
  and the Retro's digest show these steps as the factory's own. Which steps run, and how an attempt ends, don't change.

  A step is a command the cell runs, a commit, a push, or a request to the cell API that posts, reports or reads
  something for the stage. The lease renewals and the transcript's own uploads run in the background and aren't steps.
  The final transcript upload and the report that ends the attempt come too late to be recorded.

  The scenarios run the cell against a fake agent, a fake cell API, a fake blob store and a scratch repo, and each of
  the repo's commands is a stand-in. Every time comes from a fake clock. Where a table lists step entries, they come in
  that order in the transcript, and entries of other steps may come between them.

  Background:
    Given item 482 is in progress in a cell, in a scratch repo whose config gives these commands:
      | name           | command                |
      | bdd.parse      | npm run check-features |
      | bdd.run        | npx cucumber-js        |
      | commands.setup | npm ci                 |
      | commands.test  | npm test               |
      | commands.lint  | npm run lint           |
    And each step the cell runs ends as a passing attempt needs it to, unless the scenario says otherwise

  Rule: Each command the cell runs after the agent's final message has its own start entry and end entry, which name the command

    @ac-1
    Scenario: Specify's parse and dry run are recorded after the agent's final message, in the order they ran
      Given Specify's agent writes a feature file for item 482 and ends with the message "The scenarios are written."
      When the cell runs Specify attempt 1 of item 482 to its end
      Then the stored transcript of that attempt holds these step entries, all after the message "The scenarios are written.":
        | entry | command                   |
        | start | npm run check-features    |
        | end   | npm run check-features    |
        | start | npx cucumber-js --dry-run |
        | end   | npx cucumber-js --dry-run |

    @ac-1
    Scenario: Specify's setup and run on the unchanged code are recorded too
      Given Specify's agent writes a feature file for item 482 and ends with the message "The scenarios are written."
      When the cell runs Specify attempt 1 of item 482 to its end
      Then the stored transcript of that attempt holds these step entries, all after the message "The scenarios are written.":
        | entry | command                                |
        | end   | npx cucumber-js --dry-run              |
        | start | npm ci                                 |
        | end   | npm ci                                 |
        | start | npx cucumber-js --tags "@pbi-482"      |
        | end   | npx cucumber-js --tags "@pbi-482"      |

    @ac-2
    Scenario: Red's dry run and real run are recorded separately, each naming the command that ran
      Given Red's agent writes the step definitions for item 482 and ends with the message "The steps are defined."
      When the cell runs Red attempt 1 of item 482 to its end
      Then the stored transcript of that attempt holds these step entries, all after the message "The steps are defined.":
        | entry | command                           |
        | start | npx cucumber-js --dry-run         |
        | end   | npx cucumber-js --dry-run         |
        | start | npx cucumber-js --tags "@pbi-482" |
        | end   | npx cucumber-js --tags "@pbi-482" |

    @ac-2
    Scenario: Each command of Green's gate and each command of the Definition of Done is recorded
      Given the repo's Definition of Done has a line that runs "npm run check-docs"
      And Green's agent commits the change for item 482 and ends with the message "The change is in."
      When the cell runs Green attempt 1 of item 482 to its end, with its gate in the cell
      Then the stored transcript of that attempt holds these step entries, all after the message "The change is in.":
        | entry | command            |
        | start | npx cucumber-js    |
        | end   | npx cucumber-js    |
        | start | npm test           |
        | end   | npm test           |
        | start | npm run lint       |
        | end   | npm run lint       |
        | start | npm run check-docs |
        | end   | npm run check-docs |

  Rule: The commit and the push of a stage's work are each recorded

    @ac-3
    Scenario Outline: The cell's commit and push of a stage's work each have a start entry and an end entry
      Given <stage>'s agent leaves its work for item 482 uncommitted and ends with the message "My work is ready."
      When the cell runs <stage> attempt 1 of item 482 to its end, and the attempt passes
      Then the stored transcript of that attempt holds a start entry and then an end entry for the commit, after the message "My work is ready."
      And it holds a start entry and then an end entry for the push, after the commit's end entry

      Examples:
        | stage   |
        | Specify |
        | Red     |

  Rule: Each request the cell makes to the cell API for the stage is recorded, and the background ones aren't

    @ac-4
    Scenario: A request that reads the CI checks of Green's commit is recorded by name
      Given CI runs Green's gate for the repo, and passes on the commit Green pushes
      And Green's agent commits the change for item 482 and ends with the message "The change is in."
      When the cell runs Green attempt 1 of item 482 to its end
      Then the stored transcript of that attempt holds a start entry and then an end entry that name the request for the commit's CI checks, after the message "The change is in."

    @ac-4
    Scenario: A request that asks for failed CI checks to run again is recorded by name
      Given CI runs Green's gate for the repo, and its check "bdd" fails on the commit Green pushes and passes when it runs again
      And Green's agent commits the change for item 482 and ends with the message "The change is in."
      When the cell runs Green attempt 1 of item 482 to its end
      Then the stored transcript of that attempt holds a start entry and then an end entry that name the request to run the failed checks again, after the message "The change is in."

    @ac-4
    Scenario: Lease renewals and transcript uploads that happen during a step get no entries
      Given Specify's agent writes a feature file for item 482 and ends with the message "The scenarios are written."
      And the cell renews its lease and uploads the transcript so far while "npm run check-features" runs
      When the cell runs Specify attempt 1 of item 482 to its end
      Then the stored transcript of that attempt holds a start entry and an end entry for "npm run check-features", with no other entry between them
      And no step entry in that transcript names a lease renewal
      And no step entry in that transcript names a transcript upload

  Rule: A step's entries give its start time, its end time, how long it took and whether it passed or failed

    @ac-5
    Scenario Outline: A step that takes 7 minutes says so, with its result
      Given Green's agent commits the change for item 482 and finishes
      And "npm test" starts at "2027-01-02T08:19:20Z", the clock moves on 7 minutes while it runs, and it exits <exit code>
      When the cell runs Green attempt 1 of item 482 to its end, with its gate in the cell
      Then the start entry for "npm test" in that attempt's stored transcript gives the start time "2027-01-02T08:19:20Z"
      And the end entry for "npm test" gives the end time "2027-01-02T08:26:20Z"
      And the end entry for "npm test" gives a duration of 7 minutes
      And the end entry for "npm test" says the step <result>

      Examples:
        | exit code | result |
        | 0         | passed |
        | 1         | failed |

    @ac-5
    Scenario: Each step gets its own duration, not the time since the agent finished
      Given Green's agent commits the change for item 482 and finishes
      And the clock moves on 7 minutes while "npm test" runs
      And the clock moves on 2 minutes while "npm run lint" runs
      When the cell runs Green attempt 1 of item 482 to its end, with its gate in the cell
      Then the end entry for "npm test" in that attempt's stored transcript gives a duration of 7 minutes
      And the end entry for "npm run lint" gives a duration of 2 minutes

  Rule: A failed step's end entry says it failed, and the attempt ends as it would without the entries

    @ac-6
    Scenario: A command that exits with an error is recorded as failed, and the attempt fails for the same reason as today
      Given Specify's agent writes a feature file for item 482 and finishes
      And "npm run check-features" fails with exit code 1, printing "unexpected end of file"
      When the cell runs Specify attempt 1 of item 482 to its end
      Then the end entry for "npm run check-features" in that attempt's stored transcript says the step failed
      And Specify attempt 1 is recorded as failed
      And its failure reason says "bdd.parse exited 1: unexpected end of file"

    @ac-6
    Scenario: A command the cell stops at its time limit is recorded as failed, and the attempt fails for the same reason as today
      Given Specify's agent writes a feature file for item 482 and finishes
      And "npm run check-features" is still running at the time limit, so the cell stops it
      When the cell runs Specify attempt 1 of item 482 to its end
      Then the end entry for "npm run check-features" in that attempt's stored transcript says the step failed
      And Specify attempt 1 is recorded as failed
      And its failure reason says the cell stopped "npm run check-features" at its time limit

    @ac-6
    Scenario: Red's run that exits with an error because its scenarios fail is recorded as failed, and the attempt still passes
      Given Red's agent writes the step definitions for item 482 and finishes
      And every scenario of item 482 fails on a Then, so the real run of Red's scenarios exits 1
      When the cell runs Red attempt 1 of item 482 to its end
      Then the end entry for the real run in that attempt's stored transcript says the step failed
      And Red attempt 1 is recorded as passed

    @ac-6
    Scenario: A request the cell API refuses is recorded as failed, and the attempt fails on the CI failure as today
      Given CI runs Green's gate for the repo, and its check "bdd" fails on the commit Green pushes
      And the cell API refuses the request to run the failed checks again
      And Green's agent commits the change for item 482 and finishes
      When the cell runs Green attempt 1 of item 482 to its end
      Then the end entry for the request to run the failed checks again in that attempt's stored transcript says the step failed
      And Green attempt 1 is recorded as failed
      And its failure reason names the CI check "bdd"

    @ac-6
    Scenario: A push GitHub refuses is recorded as failed, and the attempt doesn't pass
      Given Specify's agent writes a feature file for item 482 and finishes
      And GitHub refuses every push of the item's branch
      When the cell runs Specify attempt 1 of item 482 to its end
      Then the last end entry for the push in that attempt's stored transcript says the step failed
      And Specify attempt 1 is not recorded as passed

  Rule: A step whose cell died keeps its start entry once an upload carried it, and shows as not finished

    @ac-7
    Scenario: A cell that dies during a step leaves the step's start entry in the stored transcript
      Given Green's agent commits the change for item 482 and finishes, and the cell has uploaded all its messages
      And "npm test" has started in Green attempt 1 and is still running
      When the next upload of the transcript so far is made, with no new message from the agent
      And the cell dies before "npm test" ends
      Then the stored transcript of Green attempt 1 holds the start entry for "npm test"
      And it holds no end entry for "npm test"

    @ac-7
    Scenario: The transcript page shows the step a cell died in as not finished
      Given the stored transcript of Green attempt 1 of item 482 ends with these steps, and its cell died during the last one:
        | step         | start                | duration  | result |
        | npm test     | 2027-01-02T08:19:20Z | 7 minutes | passed |
        | npm run lint | 2027-01-02T08:26:20Z |           |        |
      When a viewer opens the transcript page of that attempt
      Then the page shows the step "npm run lint" as not finished, with the start time "2027-01-02T08:26:20Z"
      And the page shows no duration and neither passed nor failed for the step "npm run lint"
      And the page shows the step "npm test" as passed

  Rule: The transcript page shows the steps in the order they ran, marked as the factory's and not as the agent's messages

    @ac-8
    Scenario: The page shows each step's name, start time, duration and result, after the agent's final message
      Given the stored transcript of Green attempt 1 of item 482 holds the agent's final message "The change is in.", then these steps:
        | step         | start                | duration   | result |
        | npm test     | 2027-01-02T08:19:20Z | 7 minutes  | passed |
        | npm run lint | 2027-01-02T08:26:20Z | 20 seconds | failed |
      When a viewer opens the transcript page of that attempt
      Then the page shows these steps in this order, after the message "The change is in.":
        | step         | start                | duration   | result |
        | npm test     | 2027-01-02T08:19:20Z | 7 minutes  | passed |
        | npm run lint | 2027-01-02T08:26:20Z | 20 seconds | failed |
      And each of those steps is marked as the factory's step
      And none of those steps is shown as the agent's message
      And the message "The change is in." isn't marked as the factory's step

    @ac-8
    Scenario: A command that ran twice shows as two steps, each with its own times and result
      Given the stored transcript of Green attempt 1 of item 482 holds the agent's final message "The change is in.", then these steps:
        | step     | start                | duration  | result |
        | npm test | 2027-01-02T08:19:20Z | 7 minutes | failed |
        | npm test | 2027-01-02T08:30:00Z | 5 minutes | passed |
      When a viewer opens the transcript page of that attempt
      Then the page shows these steps in this order, after the message "The change is in.":
        | step     | start                | duration  | result |
        | npm test | 2027-01-02T08:19:20Z | 7 minutes | failed |
        | npm test | 2027-01-02T08:30:00Z | 5 minutes | passed |

    @ac-8
    Scenario: A step that ran between two agent calls of one attempt shows between them
      Given the stored transcript of Green attempt 1 of item 482 holds the message "First call done.", then the step "npm test", then the message "Second call done."
      When a viewer opens the transcript page of that attempt
      Then the page shows, in order, the message "First call done.", the factory's step "npm test" and the message "Second call done."

    @ac-8
    Scenario: Markup in a step's name shows as the text it is
      Given the stored transcript of Green attempt 1 of item 482 holds the step "echo '<b>bold</b>'"
      When a viewer opens the transcript page of that attempt
      Then the page shows the factory's step "echo '<b>bold</b>'" as text
      And the page has no bold element that came from the step's name

  Rule: The Retro's digest of an attempt includes the steps, within the digest's size limit and with credentials removed

    @ac-9
    Scenario: The digest the Retro gets holds each step with its name, start time, duration and result
      Given the stored transcript of Green attempt 1 of item 482 holds the agent's final message "The change is in.", then these steps:
        | step         | start                | duration   | result |
        | npm test     | 2027-01-02T08:19:20Z | 7 minutes  | passed |
        | npm run lint | 2027-01-02T08:26:20Z | 20 seconds | failed |
      When the factory builds the Retro's prompt for item 482
      Then the digest of Green attempt 1 in that prompt holds these steps in this order, after the message "The change is in.":
        | step         | start                | duration   | result |
        | npm test     | 2027-01-02T08:19:20Z | 7 minutes  | passed |
        | npm run lint | 2027-01-02T08:26:20Z | 20 seconds | failed |
      And the digest gives each of those steps as the factory's step, not as an agent message or a tool call

    @ac-9
    Scenario: The digest says that a step its cell died in didn't finish
      Given the stored transcript of Green attempt 1 of item 482 ends with these steps, and its cell died during the last one:
        | step         | start                | duration  | result |
        | npm test     | 2027-01-02T08:19:20Z | 7 minutes | passed |
        | npm run lint | 2027-01-02T08:26:20Z |           |        |
      When the factory builds the Retro's prompt for item 482
      Then the digest of Green attempt 1 in that prompt says the step "npm run lint" started at "2027-01-02T08:26:20Z" and didn't finish

    @ac-9
    Scenario: A digest cut to its size limit still holds the last step
      Given the stored transcript of Green attempt 1 of item 482 holds 2,000 agent messages, each 500 characters long, and then the step "npm test"
      When the factory builds the Retro's prompt for item 482
      Then the digest of Green attempt 1 in that prompt holds the step "npm test"
      And that digest is no longer than the digest's size limit

    @ac-9
    Scenario: A credential in a stored step is removed from the digest
      Given the stored transcript of Green attempt 1 of item 482 holds a step whose command holds a GitHub token
      When the factory builds the Retro's prompt for item 482
      Then the digest of Green attempt 1 in that prompt holds that step, with "[removed]" in place of the token
      And the GitHub token appears nowhere in that prompt

  Rule: No step entry holds a token, an authorization header's value or a URL's password

    @ac-10
    Scenario Outline: A command that holds a credential is recorded without it
      Given the repo's test command is "npm test" followed by <credential>
      And Green's agent commits the change for item 482 and finishes
      When the cell runs Green attempt 1 of item 482 to its end, with its gate in the cell
      Then the stored transcript of that attempt holds a start entry and an end entry for a command that begins "npm test"
      And no step entry in that transcript holds <secret>

      Examples:
        | credential                  | secret             |
        | a GitHub token              | the GitHub token   |
        | a URL that holds a password | the URL's password |
        | an authorization header     | the header's value |

    @ac-10
    Scenario: A failed push with a GitHub token in its URL is recorded without the token
      Given the cell pushes to a URL that holds a GitHub token
      And Specify's agent writes a feature file for item 482 and finishes
      And GitHub refuses every push of the item's branch, with an error that quotes that URL
      When the cell runs Specify attempt 1 of item 482 to its end
      Then the last end entry for the push in that attempt's stored transcript says the step failed
      And no step entry in that transcript holds the GitHub token
