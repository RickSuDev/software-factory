@pbi-1648
Feature: The watch-floor skill sets a priority without listing the whole board
  `watch-floor.mjs --priority <issue> <priority>` finds an issue's board entry with `gh project item-list`, which costs
  about 1,200 of the 5,000 GitHub points an hour that every `gh` call on the account shares, the factory's included.
  A few top-ups can use them up and stop the factory.
  With this item, the command reads the board a page at a time with a small query of its own, which costs about 12
  points, and the skill's top-up step lists priorities without `gh project item-list` too.
  These scenarios run the real command against a stand-in `gh`, which holds a board, records every call made to it and
  never reaches GitHub. It answers `gh project item-list` in full, so a command that still uses it is caught by the
  record of calls. It gives at most 100 entries to a page of a board query, as GitHub does, and refuses a query that
  asks for more.

  # AC-1: the priority is set, and the whole board is never listed

  Rule: Setting a priority never runs the costly board listing

    @ac-1
    Scenario Outline: An issue at priority <old> is set to priority <new>
      Given a stand-in gh whose board lists issue 7 as entry "E7" with priority "<old>"
      When the watch-floor command "--priority 7 <new>" runs
      Then the watch-floor command succeeds
      And the stand-in gh's board shows issue 7 with priority "<new>"
      And the stand-in gh was never asked to run "gh project item-list"

      Examples:
        | old | new |
        | 3   | 1   |
        | 2   | 1   |
        | 3   | 2   |

    @ac-1
    Scenario: An issue with no priority yet is set to priority 1
      Given a stand-in gh whose board lists issue 7 as entry "E7" with no priority
      When the watch-floor command "--priority 7 1" runs
      Then the watch-floor command succeeds
      And the stand-in gh's board shows issue 7 with priority "1"
      And the stand-in gh was never asked to run "gh project item-list"

  # AC-2: an entry past the first 100 is found on its own page

  Rule: The command reads on through the board's pages until it reaches the one that holds the issue

    @ac-2
    Scenario Outline: Issue 7 comes after <before> other issues on the board
      Given a stand-in gh whose board lists issue 7 as entry "E7" with priority "3"
      And the stand-in gh's board lists <before> other issues before issue 7
      When the watch-floor command "--priority 7 1" runs
      Then the stand-in gh was asked for the board page that holds issue 7
      And the watch-floor command succeeds
      And the stand-in gh's board shows issue 7 with priority "1"
      And the stand-in gh was asked to edit no entry other than "E7"

      Examples: The last entry of the first 100, and the first one past it
        | before |
        | 99     |
        | 100    |

      Examples: Several pages on
        | before |
        | 250    |
        | 600    |

  # AC-3: an issue the board doesn't hold is an error, and nothing is added or edited

  Rule: The command ends with an error, and adds and edits nothing, when the board doesn't hold the issue

    # The command does this today, so this scenario passes before the build and must go on passing.
    @ac-3 @regression
    Scenario: A board of one page doesn't hold issue 7
      Given a stand-in gh whose board lists these issues:
        | issue | entry | priority |
        | 70    | E70   | 3        |
        | 17    | E17   | 3        |
      When the watch-floor command "--priority 7 1" runs
      Then the watch-floor command ends with an error
      And the watch-floor command's error names issue 7
      And the stand-in gh was asked to add no entry
      And the stand-in gh was asked to edit no entry

    @ac-3
    Scenario: The command reads a board of several pages to its end before it says issue 7 isn't there
      Given a stand-in gh whose board lists 250 issues, none of them issue 7
      When the watch-floor command "--priority 7 1" runs
      Then the stand-in gh was asked for every page of the board
      And the watch-floor command ends with an error
      And the watch-floor command's error names issue 7
      And the stand-in gh was asked to add no entry
      And the stand-in gh was asked to edit no entry

  # AC-4: a page that fails ends the command with GitHub's error, and nothing is edited

  Rule: The command ends with GitHub's error, and edits nothing, when a page of the board can't be read

    @ac-4
    Scenario: The first page fails
      Given a stand-in gh whose board lists issue 7 as entry "E7" with priority "3"
      And the stand-in gh fails the board's first page with the error "API rate limit exceeded for user ID 1648"
      When the watch-floor command "--priority 7 1" runs
      Then the watch-floor command ends with an error
      And the watch-floor command's error includes "API rate limit exceeded for user ID 1648"
      And the stand-in gh was asked to edit no entry

    @ac-4
    Scenario: A later page fails after the first one was read
      Given a stand-in gh whose board lists issue 7 as entry "E7" with priority "3"
      And the stand-in gh's board lists 250 other issues before issue 7
      And the stand-in gh fails the board page that holds issue 7 with the error "Something went wrong while executing your query"
      When the watch-floor command "--priority 7 1" runs
      Then the watch-floor command ends with an error
      And the watch-floor command's error includes "Something went wrong while executing your query"
      And the stand-in gh was asked to edit no entry

  # AC-5: the skill's top-up step never lists the whole board

  Rule: The skill's top-up step has no command that runs the costly board listing

    # The step runs from "Topping up the bug priorities" to "Reading a lost claim", so it takes in "No bug left to move".
    @ac-5
    Scenario: An operator follows the top-up step
      Given the text of the watch-floor skill
      When its top-up step is read from start to end
      Then no command in the top-up step runs "gh project item-list"
