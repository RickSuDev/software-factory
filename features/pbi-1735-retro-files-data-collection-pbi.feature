@pbi-1735
Feature: The Retro files a data collection PBI when a fix depends on a fact no record holds
  The owner wants every decision to rest on data. Today the Retro files a fix even when nobody has measured the
  problem, and nothing holds that fix back until the data exists.
  With this item, when the writer of a retro PBI says its fix depends on a fact no record holds, the factory also files
  a PBI that collects the data, and files the fix blocked by it. It first checks every issue in that repo with the
  `data-collection` label, open or closed, so the same fact is never collected twice. `CLAUDE.md` tells every session
  to do the same.
  "The writer" is the agent that writes a retro PBI. "The original PBI" is the retro PBI for the problem itself. "The
  data collection PBI" is the one the factory files to get the fact recorded, in the same repo as the original PBI.
  "Checkout redesign" and its two repos are made up. Every scenario about filing runs the factory against a fake board,
  fake repos and fake agents on a fake clock, so it needs no model and no network. Whether an issue covers a fact is
  what the scenario says it is.

  Background:
    Given the factory's own repo is "acme/factory"
    And the factory's opt-in label is "factory"
    And a PBI "Checkout redesign", issue 120 in "acme/shop", whose run has these records:
      | stage       | record                       |
      | Specify     | Specify attempt 1 transcript |
      | Green       | Green attempt 1 transcript   |
      | Self Review | Self Review round 1 findings |
    And "acme/factory" and "acme/shop" each already have a `retro` label
    And "acme/factory" and "acme/shop" each already have a `data-collection` label

  Rule: A fix that depends on a fact no record holds gets a data collection PBI, and its original PBI is filed blocked by it

    @ac-1
    Scenario: A missing fact files a data collection PBI, and the original PBI blocked by it
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the writer says the fix for "Green broke the lint rule it was told about" depends on the fact "how many lint rules each Green run breaks", which no record holds
      When "Checkout redesign" closes as Done
      Then one data collection PBI is filed in "acme/shop"
      And that data collection PBI carries the labels "data-collection", "retro" and "factory"
      And one original PBI is filed in "acme/shop" for "Green broke the lint rule it was told about"
      And the original PBI for "Green broke the lint rule it was told about" carries the labels "retro" and "factory"
      And the original PBI for "Green broke the lint rule it was told about" doesn't carry the label "data-collection"
      And the original PBI for "Green broke the lint rule it was told about" is blocked by that data collection PBI and nothing else
      And the body of the original PBI for "Green broke the lint rule it was told about" names that data collection PBI

    @ac-1
    Scenario: The data collection PBI says what to record, where, and which decision needs it
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the writer says the fix for "Green broke the lint rule it was told about" depends on the fact "how many lint rules each Green run breaks", which no record holds
      And the writer says to record "how many lint rules each Green run breaks" in "the Green attempt's record"
      And the writer says "how many lint rules each Green run breaks" is needed to decide "which lint rules Green's brief repeats"
      When "Checkout redesign" closes as Done
      Then one data collection PBI is filed in "acme/shop"
      And that data collection PBI says to record "how many lint rules each Green run breaks"
      And that data collection PBI says to record it in "the Green attempt's record"
      And that data collection PBI says it is needed to decide "which lint rules Green's brief repeats"
      And that data collection PBI has acceptance criteria
      And that data collection PBI links back to issue 120 in "acme/shop"

    @ac-1
    Scenario: The writer is asked whether the fix depends on a fact no record holds
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the writer says the fix for "Green broke the lint rule it was told about" depends on the fact "how many lint rules each Green run breaks", which no record holds
      When "Checkout redesign" closes as Done
      Then the request to write the original PBI for "Green broke the lint rule it was told about" asks for any fact the fix depends on that no record holds
      And the request to write the original PBI for "Green broke the lint rule it was told about" asks what to record, where, and which decision needs it

    @ac-1
    Scenario: A process problem files both PBIs in the factory's repo
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                          | kind         | stage       | record                       | about   |
        | Self Review re-read files it had already read | inefficiency | Self Review | Self Review round 1 findings | process |
      And the writer says the fix for "Self Review re-read files it had already read" depends on the fact "which files each Self Review round reads", which no record holds
      When "Checkout redesign" closes as Done
      Then one data collection PBI is filed in "acme/factory"
      And one original PBI is filed in "acme/factory" for "Self Review re-read files it had already read"
      And the original PBI for "Self Review re-read files it had already read" is blocked by that data collection PBI and nothing else
      And no data collection PBI is filed in "acme/shop"

    @ac-1
    Scenario: Both PBIs go on the backlog board that maps their repo
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the writer says the fix for "Green broke the lint rule it was told about" depends on the fact "how many lint rules each Green run breaks", which no record holds
      When "Checkout redesign" closes as Done
      Then one data collection PBI is filed in "acme/shop"
      And that data collection PBI is on the backlog board
      And the original PBI for "Green broke the lint rule it was told about" is on the backlog board

    @ac-1
    Scenario: A repo without a data-collection label gets one before its first data collection PBI
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And "acme/shop" has no `data-collection` label
      And the writer says the fix for "Green broke the lint rule it was told about" depends on the fact "how many lint rules each Green run breaks", which no record holds
      When "Checkout redesign" closes as Done
      Then "acme/shop" has a `data-collection` label
      And one data collection PBI is filed in "acme/shop"
      And that data collection PBI carries the labels "data-collection", "retro" and "factory"

    @ac-1
    Scenario: The Retro records the problem as filed as its original PBI, not as the data collection PBI
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the writer says the fix for "Green broke the lint rule it was told about" depends on the fact "how many lint rules each Green run breaks", which no record holds
      When "Checkout redesign" closes as Done
      Then one data collection PBI is filed in "acme/shop"
      And the Retro of "Checkout redesign" records "Green broke the lint rule it was told about" as filed as its original PBI

  Rule: An open data collection issue that covers the fact blocks the original PBI, whoever filed it, and no second one is filed

    @ac-2
    Scenario: An open data collection issue a person filed, without the retro label, blocks the original PBI
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the writer says the fix for "Green broke the lint rule it was told about" depends on the fact "how many lint rules each Green run breaks", which no record holds
      And "acme/shop" has an open issue 400 "Record the lint breaks of each Green run" with the label "data-collection"
      And issue 400 in "acme/shop" was filed by a person
      And issue 400 in "acme/shop" covers the fact "how many lint rules each Green run breaks"
      When "Checkout redesign" closes as Done
      Then no data collection PBI is filed in "acme/shop"
      And one original PBI is filed in "acme/shop" for "Green broke the lint rule it was told about"
      And the original PBI for "Green broke the lint rule it was told about" is blocked by issue 400 in "acme/shop" and nothing else
      And the body of the original PBI for "Green broke the lint rule it was told about" links to issue 400 in "acme/shop"

    @ac-2
    Scenario: An open data collection issue an earlier Retro filed, with the retro label, blocks the original PBI
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the writer says the fix for "Green broke the lint rule it was told about" depends on the fact "how many lint rules each Green run breaks", which no record holds
      And "acme/shop" has an open issue 400 "Record the lint breaks of each Green run" with the labels "data-collection" and "retro"
      And issue 400 in "acme/shop" was filed by the Retro on another PBI
      And issue 400 in "acme/shop" covers the fact "how many lint rules each Green run breaks"
      When "Checkout redesign" closes as Done
      Then no data collection PBI is filed in "acme/shop"
      And one original PBI is filed in "acme/shop" for "Green broke the lint rule it was told about"
      And the original PBI for "Green broke the lint rule it was told about" is blocked by issue 400 in "acme/shop" and nothing else

    @ac-2
    Scenario: An open and a closed data collection issue both cover the fact, so the open one blocks the original PBI
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the writer says the fix for "Green broke the lint rule it was told about" depends on the fact "how many lint rules each Green run breaks", which no record holds
      And "acme/shop" has a closed issue 390 "Record the lint breaks of each Green run" with the label "data-collection"
      And issue 390 in "acme/shop" covers the fact "how many lint rules each Green run breaks"
      And "acme/shop" has an open issue 380 "Record the lint breaks of each Green run again" with the label "data-collection"
      And issue 380 in "acme/shop" covers the fact "how many lint rules each Green run breaks"
      When "Checkout redesign" closes as Done
      Then no data collection PBI is filed in "acme/shop"
      And one original PBI is filed in "acme/shop" for "Green broke the lint rule it was told about"
      And the original PBI for "Green broke the lint rule it was told about" is blocked by issue 380 in "acme/shop" and nothing else

    @ac-2
    Scenario: An open data collection issue about another fact doesn't count, so a data collection PBI is filed
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the writer says the fix for "Green broke the lint rule it was told about" depends on the fact "how many lint rules each Green run breaks", which no record holds
      And "acme/shop" has an open issue 401 "Record the tests Green skips" with the label "data-collection"
      And issue 401 in "acme/shop" doesn't cover the fact "how many lint rules each Green run breaks"
      When "Checkout redesign" closes as Done
      Then one data collection PBI is filed in "acme/shop"
      And one original PBI is filed in "acme/shop" for "Green broke the lint rule it was told about"
      And the original PBI for "Green broke the lint rule it was told about" is blocked by that data collection PBI and nothing else

    @ac-2
    Scenario: An open issue about the fact without the data-collection label doesn't count, so a data collection PBI is filed
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the writer says the fix for "Green broke the lint rule it was told about" depends on the fact "how many lint rules each Green run breaks", which no record holds
      And "acme/shop" has an open issue 402 "Record the lint breaks of each Green run" without the label "data-collection"
      And issue 402 in "acme/shop" covers the fact "how many lint rules each Green run breaks"
      When "Checkout redesign" closes as Done
      Then one data collection PBI is filed in "acme/shop"
      And one original PBI is filed in "acme/shop" for "Green broke the lint rule it was told about"
      And the original PBI for "Green broke the lint rule it was told about" is blocked by that data collection PBI and nothing else

  Rule: A fact that only a closed data collection issue covers leaves the original PBI free to start, with a link to that issue

    @ac-3
    Scenario Outline: A closed data collection issue is linked from the original PBI and blocks nothing, whatever it was closed as
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the writer says the fix for "Green broke the lint rule it was told about" depends on the fact "how many lint rules each Green run breaks", which no record holds
      And "acme/shop" has a closed issue 390 "Record the lint breaks of each Green run" with the label "data-collection"
      And issue 390 in "acme/shop" was closed as <close reason> on 2026-10-01
      And issue 390 in "acme/shop" covers the fact "how many lint rules each Green run breaks"
      When "Checkout redesign" closes as Done
      Then no data collection PBI is filed in "acme/shop"
      And one original PBI is filed in "acme/shop" for "Green broke the lint rule it was told about"
      And the body of the original PBI for "Green broke the lint rule it was told about" links to issue 390 in "acme/shop"
      And the original PBI for "Green broke the lint rule it was told about" is blocked by nothing
      And issue 390 in "acme/shop" stays closed

      Examples:
        | close reason |
        | completed    |
        | not planned  |

  Rule: Two problems of one Retro that need the same fact share one data collection PBI

    @ac-4
    Scenario: Two problems that need the same fact file one data collection PBI, which blocks both original PBIs
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
        | Green left a failing test skipped           | mistake | Green | Green attempt 1 transcript | code  |
      And the writer says the fix for "Green broke the lint rule it was told about" depends on the fact "how many lint rules each Green run breaks", which no record holds
      And the writer says the fix for "Green left a failing test skipped" depends on the fact "how many lint rules each Green run breaks", which no record holds
      When "Checkout redesign" closes as Done
      Then one data collection PBI is filed in "acme/shop"
      And one original PBI is filed in "acme/shop" for "Green broke the lint rule it was told about"
      And one original PBI is filed in "acme/shop" for "Green left a failing test skipped"
      And the original PBI for "Green broke the lint rule it was told about" is blocked by that data collection PBI and nothing else
      And the original PBI for "Green left a failing test skipped" is blocked by that data collection PBI and nothing else
      And the body of the original PBI for "Green broke the lint rule it was told about" names that data collection PBI
      And the body of the original PBI for "Green left a failing test skipped" names that data collection PBI

    @ac-4
    Scenario: The same fact in other words still files one data collection PBI
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
        | Green left a failing test skipped           | mistake | Green | Green attempt 1 transcript | code  |
      And the writer says the fix for "Green broke the lint rule it was told about" depends on the fact "how many lint rules each Green run breaks", which no record holds
      And the writer says the fix for "Green left a failing test skipped" depends on the fact "the count of lint breaks per Green attempt", which no record holds
      And the fact "the count of lint breaks per Green attempt" is the same fact as "how many lint rules each Green run breaks"
      When "Checkout redesign" closes as Done
      Then one data collection PBI is filed in "acme/shop"
      And the original PBI for "Green broke the lint rule it was told about" is blocked by that data collection PBI and nothing else
      And the original PBI for "Green left a failing test skipped" is blocked by that data collection PBI and nothing else

    @ac-4
    Scenario: Two problems that need different facts file a data collection PBI each
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
        | Green left a failing test skipped           | mistake | Green | Green attempt 1 transcript | code  |
      And the writer says the fix for "Green broke the lint rule it was told about" depends on the fact "how many lint rules each Green run breaks", which no record holds
      And the writer says the fix for "Green left a failing test skipped" depends on the fact "how often Green skips a test", which no record holds
      When "Checkout redesign" closes as Done
      Then 2 data collection PBIs are filed in "acme/shop"
      And the original PBI for "Green broke the lint rule it was told about" is blocked only by the data collection PBI for the fact "how many lint rules each Green run breaks"
      And the original PBI for "Green left a failing test skipped" is blocked only by the data collection PBI for the fact "how often Green skips a test"

  Rule: A fix that depends on no missing fact gets one PBI with no blocker, as today

    @ac-5 @regression
    Scenario: No missing fact files one PBI with no blocker and no data collection PBI
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the writer names no missing fact for the fix for "Green broke the lint rule it was told about"
      When "Checkout redesign" closes as Done
      Then one retro PBI is filed in "acme/shop"
      And that retro PBI carries the labels "factory" and "retro"
      And the original PBI for "Green broke the lint rule it was told about" is blocked by nothing
      And no data collection PBI is filed in "acme/shop"
      And the factory created no label in "acme/shop"

    @ac-5 @regression
    Scenario: An open data collection issue doesn't block a fix that depends on no missing fact
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the writer names no missing fact for the fix for "Green broke the lint rule it was told about"
      And "acme/shop" has an open issue 400 "Record the lint breaks of each Green run" with the label "data-collection"
      When "Checkout redesign" closes as Done
      Then one retro PBI is filed in "acme/shop"
      And the original PBI for "Green broke the lint rule it was told about" is blocked by nothing
      And no data collection PBI is filed in "acme/shop"

    @ac-5
    Scenario: Of two problems, only the one whose fix depends on a missing fact is blocked
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
        | Green left a failing test skipped           | mistake | Green | Green attempt 1 transcript | code  |
      And the writer says the fix for "Green broke the lint rule it was told about" depends on the fact "how many lint rules each Green run breaks", which no record holds
      And the writer names no missing fact for the fix for "Green left a failing test skipped"
      When "Checkout redesign" closes as Done
      Then one data collection PBI is filed in "acme/shop"
      And the original PBI for "Green broke the lint rule it was told about" is blocked by that data collection PBI and nothing else
      And one original PBI is filed in "acme/shop" for "Green left a failing test skipped"
      And the original PBI for "Green left a failing test skipped" is blocked by nothing

  Rule: Filing that stops partway goes on from what was filed, so each PBI is filed once and the blocker is added

    @ac-6
    Scenario: The worker stops after filing the data collection PBI, and the next try files only the original PBI
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the writer says the fix for "Green broke the lint rule it was told about" depends on the fact "how many lint rules each Green run breaks", which no record holds
      And the worker will stop after it files the data collection PBI in "acme/shop"
      When "Checkout redesign" closes as Done
      And the time comes to try the Retro's filing again
      Then one data collection PBI is filed in "acme/shop"
      And one original PBI is filed in "acme/shop" for "Green broke the lint rule it was told about"
      And the original PBI for "Green broke the lint rule it was told about" is blocked by that data collection PBI and nothing else
      And the body of the original PBI for "Green broke the lint rule it was told about" names that data collection PBI

    @ac-6
    Scenario: The next try files no second data collection PBI when the writer words the fact differently
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the writer says the fix for "Green broke the lint rule it was told about" depends on the fact "how many lint rules each Green run breaks", which no record holds
      And the worker will stop after it files the data collection PBI in "acme/shop"
      And the writer calls the fact "the count of lint breaks per Green attempt" when it is asked again
      When "Checkout redesign" closes as Done
      And the time comes to try the Retro's filing again
      Then one data collection PBI is filed in "acme/shop"
      And one original PBI is filed in "acme/shop" for "Green broke the lint rule it was told about"
      And the original PBI for "Green broke the lint rule it was told about" is blocked by that data collection PBI and nothing else

    @ac-6
    Scenario: The repo refuses the original PBI once, and the next try files it blocked by the data collection PBI
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the writer says the fix for "Green broke the lint rule it was told about" depends on the fact "how many lint rules each Green run breaks", which no record holds
      And "acme/shop" refuses the original PBI for "Green broke the lint rule it was told about" the first time the factory tries to file it
      When "Checkout redesign" closes as Done
      And the time comes to try the Retro's filing again
      Then one data collection PBI is filed in "acme/shop"
      And one original PBI is filed in "acme/shop" for "Green broke the lint rule it was told about"
      And the original PBI for "Green broke the lint rule it was told about" is blocked by that data collection PBI and nothing else

    @ac-6
    Scenario: The worker stops after filing the original PBI, and the next try adds only the blocker
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the writer says the fix for "Green broke the lint rule it was told about" depends on the fact "how many lint rules each Green run breaks", which no record holds
      And the worker will stop after it files the original PBI for "Green broke the lint rule it was told about" and before it adds the blocker
      When "Checkout redesign" closes as Done
      And the time comes to try the Retro's filing again
      Then one data collection PBI is filed in "acme/shop"
      And one original PBI is filed in "acme/shop" for "Green broke the lint rule it was told about"
      And the original PBI for "Green broke the lint rule it was told about" is blocked by that data collection PBI and nothing else

    @ac-6
    Scenario: The repo refuses the blocker once, and the next try adds it
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the writer says the fix for "Green broke the lint rule it was told about" depends on the fact "how many lint rules each Green run breaks", which no record holds
      And "acme/shop" refuses the blocker of the original PBI for "Green broke the lint rule it was told about" the first time the factory tries to add it
      When "Checkout redesign" closes as Done
      And the time comes to try the Retro's filing again
      Then one data collection PBI is filed in "acme/shop"
      And one original PBI is filed in "acme/shop" for "Green broke the lint rule it was told about"
      And the original PBI for "Green broke the lint rule it was told about" is blocked by that data collection PBI and nothing else

    @ac-6
    Scenario: The original PBI stays off the backlog board while its blocker is missing
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the writer says the fix for "Green broke the lint rule it was told about" depends on the fact "how many lint rules each Green run breaks", which no record holds
      And "acme/shop" refuses the blocker of the original PBI for "Green broke the lint rule it was told about" the first time the factory tries to add it
      When "Checkout redesign" closes as Done
      Then one data collection PBI is filed in "acme/shop"
      And one original PBI is filed in "acme/shop" for "Green broke the lint rule it was told about"
      And the original PBI for "Green broke the lint rule it was told about" isn't on the backlog board

    @ac-6
    Scenario: The next try adds a missing blocker that is an open issue someone else filed
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the writer says the fix for "Green broke the lint rule it was told about" depends on the fact "how many lint rules each Green run breaks", which no record holds
      And "acme/shop" has an open issue 400 "Record the lint breaks of each Green run" with the label "data-collection"
      And issue 400 in "acme/shop" covers the fact "how many lint rules each Green run breaks"
      And "acme/shop" refuses the blocker of the original PBI for "Green broke the lint rule it was told about" the first time the factory tries to add it
      When "Checkout redesign" closes as Done
      And the time comes to try the Retro's filing again
      Then no data collection PBI is filed in "acme/shop"
      And one original PBI is filed in "acme/shop" for "Green broke the lint rule it was told about"
      And the original PBI for "Green broke the lint rule it was told about" is blocked by issue 400 in "acme/shop" and nothing else

    @ac-6
    Scenario: Filing stops between two problems that share a fact, and the next try blocks the second by the same data collection PBI
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
        | Green left a failing test skipped           | mistake | Green | Green attempt 1 transcript | code  |
      And the writer says the fix for "Green broke the lint rule it was told about" depends on the fact "how many lint rules each Green run breaks", which no record holds
      And the writer says the fix for "Green left a failing test skipped" depends on the fact "how many lint rules each Green run breaks", which no record holds
      And "acme/shop" refuses the original PBI for "Green left a failing test skipped" the first time the factory tries to file it
      When "Checkout redesign" closes as Done
      And the time comes to try the Retro's filing again
      Then one data collection PBI is filed in "acme/shop"
      And one original PBI is filed in "acme/shop" for "Green broke the lint rule it was told about"
      And one original PBI is filed in "acme/shop" for "Green left a failing test skipped"
      And the original PBI for "Green broke the lint rule it was told about" is blocked by that data collection PBI and nothing else
      And the original PBI for "Green left a failing test skipped" is blocked by that data collection PBI and nothing else

    @ac-6
    Scenario: A Retro handled a second time files neither PBI again
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the writer says the fix for "Green broke the lint rule it was told about" depends on the fact "how many lint rules each Green run breaks", which no record holds
      When "Checkout redesign" closes as Done
      And the factory handles the Retro of "Checkout redesign" a second time
      Then one data collection PBI is filed in "acme/shop"
      And one original PBI is filed in "acme/shop" for "Green broke the lint rule it was told about"
      And the original PBI for "Green broke the lint rule it was told about" is blocked by that data collection PBI and nothing else

  Rule: CLAUDE.md tells every session to collect a missing fact before it settles a fix or a decision

    Scenario: CLAUDE.md asks for a data collection item when an item or a decision depends on a fact no record holds
      When the repo's "CLAUDE.md" is read for its data collection guidance
      Then it says to file an item with the `data-collection` label when a new item depends on a fact no record holds
      And it says to do the same when a decision depends on a fact no record holds
      And it says the data collection item states what to record, where, and which decision needs it
      And it says to file the item that needs the fact as blocked by the data collection item

    Scenario: CLAUDE.md asks for a check of the existing data collection items first
      When the repo's "CLAUDE.md" is read for its data collection guidance
      Then it says to check every issue with the `data-collection` label, open or closed, before filing one
      And it says that an open one that covers the fact blocks the item, and no second one is filed
      And it says that a closed one that covers the fact is linked, and blocks nothing
