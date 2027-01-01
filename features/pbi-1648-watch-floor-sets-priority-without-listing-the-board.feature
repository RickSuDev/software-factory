@pbi-1648
Feature: The watch-floor skill sets a priority without listing the whole board
  The watch-floor skill's command `watch-floor.mjs --priority <issue> <priority>` reads the whole board to find one
  issue's entry, and the skill's top-up step reads it again. Each read takes a large share of the hourly GitHub quota
  that the factory shares, so a few priority changes can leave the factory without any.
  With this item, the command asks GitHub about the one issue it was given, and the top-up step no longer lists the
  board. The command also adds an open issue the board doesn't hold yet, and refuses a closed issue or a number that
  isn't an issue's.
  This replaces #1566's rule that an issue the board doesn't hold is an error. An issue that #1566's scenarios leave
  off the board is open, so the command now adds it.
  The command scenarios run the real command against a stand-in `gh`, which holds the issues and the board, records
  every call made to it and never reaches GitHub. An issue a scenario puts on the board is open unless it says
  otherwise. "The board" is the factory's own, Software Factory Project. "Listing the board" is
  `gh project item-list`.

  # AC-1: an issue on the board gets its priority, and the board is never listed

  Rule: An open issue on the board gets its priority without the board being listed

    @ac-1
    Scenario Outline: Issue 7 goes from <before> to priority <after>
      Given a stand-in gh whose board lists issue 7 as entry "E7" with <before>
      When the watch-floor command "--priority 7 <after>" runs
      Then the watch-floor command succeeds
      And the stand-in gh's board shows issue 7 with priority "<after>"
      And the stand-in gh was asked to edit no entry other than "E7"
      And the stand-in gh was never asked to list the board

      Examples:
        | before       | after |
        | priority "3" | 1     |
        | priority "3" | 2     |
        | no priority  | 1     |

    @ac-1
    Scenario: An issue that is on another board too changes only on the factory's board
      Given a stand-in gh whose board lists issue 7 as entry "E7" with priority "3"
      And another board also holds issue 7, as entry "X7"
      When the watch-floor command "--priority 7 1" runs
      Then the watch-floor command succeeds
      And the stand-in gh's board shows issue 7 with priority "1"
      And the stand-in gh was asked to edit no entry other than "E7"
      And the stand-in gh was never asked to list the board

  # AC-2: an open issue that isn't on the board is added first

  Rule: An open issue that isn't on the board is added, gets its priority, and the command says it was added

    @ac-2
    Scenario Outline: Open issue 7 isn't on the board and is given priority <priority>
      Given a stand-in gh whose board lists no issues
      And issue 7 is open and not on the board
      When the watch-floor command "--priority 7 <priority>" runs
      Then the watch-floor command succeeds
      And the stand-in gh's board shows issue 7 with priority "<priority>"
      And the watch-floor command says that it added issue 7 to the board
      And the stand-in gh was never asked to list the board

      Examples:
        | priority |
        | 1        |
        | 2        |

    @ac-2
    Scenario: An issue that is only on another board is added to the factory's board
      Given a stand-in gh whose board lists no issues
      And issue 7 is open and not on the board
      And another board also holds issue 7, as entry "X7"
      When the watch-floor command "--priority 7 2" runs
      Then the watch-floor command succeeds
      And the stand-in gh's board shows issue 7 with priority "2"
      And the watch-floor command says that it added issue 7 to the board
      And the stand-in gh was never asked to edit entry "X7"

    @ac-2
    Scenario: The command doesn't say it added an issue that was on the board already
      Given a stand-in gh whose board lists issue 7 as entry "E7" with priority "3"
      When the watch-floor command "--priority 7 2" runs
      Then the watch-floor command succeeds
      And the watch-floor command doesn't say that it added an issue
      And the stand-in gh was never asked to list the board

    @ac-2
    Scenario: GitHub refuses to add the issue
      Given a stand-in gh whose board lists no issues
      And issue 7 is open and not on the board
      And the stand-in gh refuses to add an issue to the board
      When the watch-floor command "--priority 7 2" runs
      Then the watch-floor command ends with an error
      And the stand-in gh was asked to add issue 7 to the board
      And the watch-floor command doesn't say that it added an issue

  # AC-3: a closed issue, or a number no issue has, is an error, and the board stays as it was

  Rule: A closed issue or a number no issue has ends with an error that names it, and the board isn't changed

    @ac-3
    Scenario: The issue is closed and still on the board
      Given a stand-in gh whose board lists issue 7 as entry "E7" with priority "3"
      And issue 7 is closed
      When the watch-floor command "--priority 7 1" runs
      Then the watch-floor command ends with an error
      And the watch-floor command's error names issue 7
      And the watch-floor command's error says the issue is closed
      And the stand-in gh was asked to add no issue to the board
      And the stand-in gh was asked to edit no entry

    @ac-3
    Scenario: The issue is closed and not on the board
      Given a stand-in gh whose board lists no issues
      And issue 7 is closed
      When the watch-floor command "--priority 7 1" runs
      Then the watch-floor command ends with an error
      And the watch-floor command's error names issue 7
      And the watch-floor command's error says the issue is closed
      And the stand-in gh was asked to add no issue to the board
      And the stand-in gh was asked to edit no entry

    @ac-3
    Scenario Outline: The number isn't an issue's, because <why>
      Given a stand-in gh whose board lists no issues
      And <why>
      When the watch-floor command "--priority 7 1" runs
      Then the watch-floor command ends with an error
      And the watch-floor command's error names issue 7
      And the stand-in gh was asked to add no issue to the board
      And the stand-in gh was asked to edit no entry
      And the stand-in gh was never asked to list the board

      Examples:
        | why                                    |
        | nothing in the repo has the number 7   |
        | the number 7 belongs to a pull request |

  # AC-4: the skill's top-up step doesn't list the board

  Rule: An operator who follows the skill's top-up step never lists the board

    The top-up step is the part of the skill headed "Topping up the bug priorities", with its numbered steps and what
    it says to do when no bug is left to move.

    @ac-4
    Scenario: No command in the top-up step lists the board
      Given the text of the watch-floor skill
      When its top-up step is read
      Then the top-up step still gives the operator commands to run
      And no command in the top-up step lists the board
