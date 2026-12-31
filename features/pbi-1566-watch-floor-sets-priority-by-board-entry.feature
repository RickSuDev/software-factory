@pbi-1566
Feature: The watch-floor skill sets an item's priority by its board entry
  The watch-floor skill keeps three open bugs at each of Priority 1 and 2. Its "Set" step has `gh` find a bug's board
  entry by the issue's URL, which `gh` can't do, so the priority isn't set.
  With this item, the skill's script has a command for it: `watch-floor.mjs --priority <issue> <priority>`. The command
  finds the issue's entry in the board's listing, sets the Priority field on that entry, and reads the priority back.
  It succeeds only when the priority it reads is the one it was asked to set. The skill comments on the issue only
  after that success.
  These scenarios run the real command against a stand-in `gh`, which holds a board, records every call made to it and
  never reaches GitHub. The stand-in lists no more entries than it is asked for, as `gh` does. A run that starts
  watching the Floor has not run the priority command, so it neither succeeds nor ends with an error.

  # AC-1: the command sets the priority on the issue's board entry

  Rule: The priority is set on the board entry that holds the issue, never by the issue's URL

    @ac-1
    Scenario Outline: The command sets issue 7's priority to <priority> on its board entry
      Given a stand-in gh whose board lists issue 7 as entry "E7" with priority "3"
      When the watch-floor command "--priority 7 <priority>" runs
      Then the stand-in gh was asked to set the Priority field of entry "E7" to the option named "<priority>"
      And the stand-in gh was never asked to find a board entry by issue URL
      And the watch-floor command succeeds

      Examples:
        | priority |
        | 1        |
        | 2        |

    @ac-1
    Scenario: An issue with no priority yet gets one
      Given a stand-in gh whose board lists issue 7 as entry "E7" with no priority
      When the watch-floor command "--priority 7 1" runs
      Then the stand-in gh was asked to set the Priority field of entry "E7" to the option named "1"
      And the stand-in gh was never asked to find a board entry by issue URL
      And the watch-floor command succeeds

    @ac-1
    Scenario: Only the issue's own entry changes when other issue numbers contain the same digit
      Given a stand-in gh whose board lists these issues:
        | issue | entry | priority |
        | 70    | E70   | 3        |
        | 17    | E17   | 3        |
        | 7     | E7    | 3        |
      When the watch-floor command "--priority 7 1" runs
      Then the stand-in gh was asked to set the Priority field of entry "E7" to the option named "1"
      And the stand-in gh was asked to edit no entry other than "E7"

    @ac-1
    Scenario: The issue's entry is found on a board of hundreds of entries
      Given a stand-in gh whose board lists issue 7 as entry "E7" with priority "3"
      And the stand-in gh's board lists 600 other issues before issue 7
      When the watch-floor command "--priority 7 1" runs
      Then the stand-in gh was asked to set the Priority field of entry "E7" to the option named "1"
      And the watch-floor command succeeds

  # AC-2: another priority read back after the edit is an error

  Rule: The command ends with an error when the priority it reads back isn't the one it set

    @ac-2
    Scenario Outline: The board still shows priority <read> after the edit
      Given a stand-in gh whose board lists issue 7 as entry "E7" with priority "<read>"
      And the stand-in gh accepts each edit but goes on showing issue 7 with priority "<read>"
      When the watch-floor command "--priority 7 1" runs
      Then the watch-floor command ends with an error
      And the watch-floor command's error names issue 7
      And the watch-floor command's error says it read priority "<read>"

      Examples:
        | read |
        | 2    |
        | 3    |

    @ac-2
    Scenario: The board shows no priority after the edit
      Given a stand-in gh whose board lists issue 7 as entry "E7" with no priority
      And the stand-in gh accepts each edit but goes on showing issue 7 with no priority
      When the watch-floor command "--priority 7 1" runs
      Then the watch-floor command ends with an error
      And the watch-floor command's error names issue 7
      And the watch-floor command's error says it read no priority

  # AC-3: an issue the board doesn't hold is an error, and nothing is edited

  Rule: The command ends with an error and edits nothing when the board doesn't hold the issue

    @ac-3
    Scenario: The board holds other issues but not issue 7
      Given a stand-in gh whose board lists these issues:
        | issue | entry | priority |
        | 70    | E70   | 3        |
        | 17    | E17   | 3        |
      When the watch-floor command "--priority 7 1" runs
      Then the watch-floor command ends with an error
      And the watch-floor command's error names issue 7
      And the stand-in gh was asked to edit no entry

    @ac-3
    Scenario: The board is empty
      Given a stand-in gh whose board lists no issues
      When the watch-floor command "--priority 7 1" runs
      Then the watch-floor command ends with an error
      And the watch-floor command's error names issue 7
      And the stand-in gh was asked to edit no entry

  # AC-4: the skill's "Set" step uses the command, and the comment waits for its success

  Rule: The skill sets a priority with the script's command and comments only after it succeeds

    @ac-4
    Scenario: The "Set" step calls the script's priority command
      Given the text of the watch-floor skill
      When its "Set" step is read
      Then the "Set" step calls the watch-floor script's "--priority" command with the issue's number and its new priority
      And the "Set" step doesn't have gh find the board entry by issue URL

    @ac-4
    Scenario: The comment follows only a success
      Given the text of the watch-floor skill
      When its "Set" step is read
      Then the "Set" step says to go on to the comment only when the "--priority" command succeeds
