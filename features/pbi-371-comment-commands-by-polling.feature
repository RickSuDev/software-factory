@pbi-371
Feature: The factory reads /approve, /changes and /answer comments by polling, so they count under aspire run
  Under `aspire run` the factory runs on a person's own machine, where GitHub's webhook can't reach it. Until now a
  "/approve", "/changes" or "/answer" comment only reached the factory by webhook, so on a local factory such a
  comment did nothing.
  With this item, each poll of a board also reads the new comments on the board's items. A command it finds is
  applied by the same rules as one GitHub delivers: its author must be allowed to decide, it must be on the item's
  own repo, and it only answers a question that was asked before the comment was posted. The webhook keeps working
  where it can reach the factory, and a comment that arrives both ways is applied once.
  Floor says when the factory last read comments. A comment posted since then hasn't been read by a poll yet. When
  the factory has several boards, Floor gives the time of the board read longest ago, so the time holds for every
  board.
  Scenarios tagged @db need Postgres, which each test starts for itself, so cells and CI both run them. They run the
  worker's poll against fake boards that hold the comments people post. "The worker polls every board once" means one
  poll of each board, and then all the work that poll queued. No webhook delivery arrives unless a scenario says so.
  The scenario about an issue with many comments uses the factory's own GitHub adapter against a stand-in for GitHub.
  Scenarios that open Floor use a stub in place of the API and a fake clock, as PBI 280's do.

  # ---------------------------------------------------------------------------------------------------------------
  # AC-1: a comment is applied within one poll, by the rules a webhook delivery uses
  # ---------------------------------------------------------------------------------------------------------------

  Rule: One poll applies a command posted on an item, with no webhook

    @ac-1 @db
    Scenario: A product owner's "/approve" signs off the scenarios
      Given a fresh factory database with two boards, "main" and "side"
      And "Pat" is a product owner with the GitHub login "pat"
      And item "#11" on board "main" is waiting in "SignOff" for its scenarios to be signed off
      And "pat" has posted the comment "/approve" on issue "#11" in the item's own repo
      When the worker polls every board once
      Then the scenarios of item "#11" are signed off by "Pat" and its run resumes at Red
      And item "#11" on the board has exactly one comment saying the scenarios were signed off

    @ac-1 @db
    Scenario: A product owner's "/changes" sends the scenarios back with the note
      Given a fresh factory database with two boards, "main" and "side"
      And "Pat" is a product owner with the GitHub login "pat"
      And item "#11" on board "main" is waiting in "SignOff" for its scenarios to be signed off
      And "pat" has posted the comment "/changes Cover refunds too" on issue "#11" in the item's own repo
      When the worker polls every board once
      Then the scenarios of item "#11" were sent back for changes, and are not signed off
      And item "#11" on the board has exactly one comment saying the scenarios were sent back for changes, quoting "Cover refunds too"

    @ac-1 @db
    Scenario: An operator's "/answer" answers the factory's question
      Given a fresh factory database with two boards, "main" and "side"
      And "Olga" is an operator but not a product owner, with the GitHub login "olga"
      And item "#11" on board "main" is waiting in "NeedsInput" for an answer
      And "olga" has posted the comment "/answer Use euros" on issue "#11" in the item's own repo
      When the worker polls every board once
      Then the question of item "#11" is answered with "Use euros" by "Olga", and the item is queued again
      And item "#11" on the board has exactly one comment saying the answer was received, quoting "Use euros"

    @ac-1 @db
    Scenario: A product owner's "/approve" approves a feature change request
      Given a fresh factory database with two boards, "main" and "side"
      And "Pat" is a product owner with the GitHub login "pat"
      And item "#11" on board "main" is waiting for a decision on its feature change request
      And "pat" has posted the comment "/approve" on issue "#11" in the item's own repo
      When the worker polls every board once
      Then the feature change request of item "#11" is approved by "Pat", and the item is queued again

    @ac-1 @db
    Scenario: A late "/answer" brings back an item that timed out waiting for it
      Given a fresh factory database with two boards, "main" and "side"
      And "Pat" is a product owner with the GitHub login "pat"
      And item "#11" on board "main" went to "Abandoned" after timing out on a question still waiting for an answer
      And "pat" has posted the comment "/answer Port 8080" on issue "#11" in the item's own repo
      When the worker polls every board once
      Then the question of item "#11" is answered with "Port 8080" by "Pat", and the item is queued again

    @ac-1 @db
    Scenario: Commands on one item are applied in the order they were posted
      Given a fresh factory database with two boards, "main" and "side"
      And "Pat" is a product owner with the GitHub login "pat"
      And item "#11" on board "main" is waiting in "SignOff" for its scenarios to be signed off
      And "pat" has posted the comment "/changes Cover refunds too" on issue "#11" in the item's own repo
      And "pat" has then posted the comment "/approve" on issue "#11" in the item's own repo
      When the worker polls every board once
      Then the scenarios of item "#11" were sent back for changes, and are not signed off
      And item "#11" on the board has no comment saying the scenarios were signed off

    @ac-1 @db
    Scenario: A command on an issue that already has more comments than GitHub lists on one page is applied
      Given GitHub lists an issue's comments 100 to a page, oldest first
      And an item waits for its scenarios to be signed off, and its issue already has 120 comments with no command
      And its product owner has then posted the comment "/approve" on that issue
      When the worker polls that board once through the factory's own GitHub adapter
      Then that item's scenarios are signed off by its product owner

    @ac-1 @db
    Scenario: The worker that `aspire run` starts applies a comment at its next poll
      Given a fresh factory database with two boards, "main" and "side"
      And "Pat" is a product owner with the GitHub login "pat"
      And item "#11" on board "main" is waiting in "SignOff" for its scenarios to be signed off
      And the worker is running with the settings `aspire run` gives it, on a fake clock, and has finished its first poll
      And "pat" has posted the comment "/approve" on issue "#11" in the item's own repo
      When the worker's clock moves on by one poll interval and that poll finishes
      Then the scenarios of item "#11" are signed off by "Pat"

  Rule: A comment that one poll misses is applied by the next

    @ac-1 @db
    Scenario: A comment posted while a poll is reading comments is applied by the next poll
      Given a fresh factory database with two boards, "main" and "side"
      And "Pat" is a product owner with the GitHub login "pat"
      And item "#11" on board "main" is waiting in "SignOff" for its scenarios to be signed off
      And "pat" posts the comment "/approve" on issue "#11" just after a poll has read that issue's comments and before that poll ends
      When the worker polls every board once
      Then the scenarios of item "#11" are signed off by "Pat"

    @ac-1 @db
    Scenario: When GitHub fails to list one item's comments, other items' commands are applied and the next poll tries again
      Given a fresh factory database with two boards, "main" and "side"
      And "Pat" is a product owner with the GitHub login "pat"
      And item "#11" on board "main" is waiting in "SignOff" for its scenarios to be signed off
      And item "#12" on board "side" is waiting in "SignOff" for its scenarios to be signed off
      And "pat" has posted the comment "/approve" on issue "#11" in the item's own repo
      And "pat" has posted the comment "/approve" on issue "#12" in the item's own repo
      And GitHub fails the next read of comments on board "main"
      When the worker polls every board once
      Then the scenarios of item "#12" are signed off by "Pat"
      And item "#11" is still waiting in "SignOff" with its scenarios not signed off
      When the worker polls every board once
      Then the scenarios of item "#11" are signed off by "Pat"

  Rule: Only someone allowed to decide, on the item's own repo, can decide by comment

    @ac-1 @db
    Scenario: A command from someone with no account on the factory is refused with one reply
      Given a fresh factory database with two boards, "main" and "side"
      And item "#11" on board "main" is waiting in "SignOff" for its scenarios to be signed off
      And "mallory" has posted the comment "/approve" on issue "#11" in the item's own repo
      When the worker polls every board once
      Then item "#11" on the board has exactly one reply to "mallory" saying only a product owner can sign off scenarios
      And item "#11" is still waiting in "SignOff" with its scenarios not signed off

    @ac-1 @db
    Scenario: An operator who isn't a product owner can't sign off scenarios
      Given a fresh factory database with two boards, "main" and "side"
      And "Olga" is an operator but not a product owner, with the GitHub login "olga"
      And item "#11" on board "main" is waiting in "SignOff" for its scenarios to be signed off
      And "olga" has posted the comment "/approve" on issue "#11" in the item's own repo
      When the worker polls every board once
      Then item "#11" on the board has exactly one reply to "olga" saying only a product owner can sign off scenarios
      And item "#11" is still waiting in "SignOff" with its scenarios not signed off

    @ac-1 @db
    Scenario: A command on the same issue number in another repo doesn't touch the item
      Given a fresh factory database with two boards, "main" and "side"
      And "Pat" is a product owner with the GitHub login "pat"
      And item "#11" on board "main" is waiting in "SignOff" for its scenarios to be signed off
      And "pat" has posted the comment "/approve" on issue "#11" in the repo "octo/another-repo"
      And "pat" has then posted the comment "/changes Cover refunds too" on issue "#11" in the item's own repo
      When the worker polls every board once
      Then the scenarios of item "#11" were sent back for changes, and are not signed off
      And item "#11" on the board has no comment saying the scenarios were signed off

    @ac-1 @db
    Scenario: A comment that only mentions a command isn't one
      Given a fresh factory database with two boards, "main" and "side"
      And "Pat" is a product owner with the GitHub login "pat"
      And item "#11" on board "main" is waiting in "SignOff" for its scenarios to be signed off
      And "pat" has posted the comment "I'll /approve this tomorrow" on issue "#11" in the item's own repo
      And "pat" has then posted the comment "/changes Cover refunds too" on issue "#11" in the item's own repo
      When the worker polls every board once
      Then the scenarios of item "#11" were sent back for changes, and are not signed off
      And item "#11" on the board has no comment saying the scenarios were signed off

  # ---------------------------------------------------------------------------------------------------------------
  # AC-2: a comment is applied once
  # ---------------------------------------------------------------------------------------------------------------

  Rule: A comment is applied once, whether it arrives by poll, by webhook, or both

    @ac-2 @db
    Scenario: A webhook delivery of a comment that a poll already applied changes nothing
      Given a fresh factory database with two boards, "main" and "side"
      And "Pat" is a product owner with the GitHub login "pat"
      And item "#11" on board "main" is waiting in "SignOff" for its scenarios to be signed off
      And "pat" has posted the comment "/changes Cover refunds too" on issue "#11" in the item's own repo
      When the worker polls every board once
      Then the scenarios of item "#11" were sent back for changes, and are not signed off
      When GitHub's webhook delivers that same comment, and the worker handles the delivery
      Then item "#11" has exactly one decision recorded
      And item "#11" on the board has exactly one comment saying the scenarios were sent back for changes, quoting "Cover refunds too"

    @ac-2 @db
    Scenario: A late webhook delivery of a comment that a poll already applied doesn't answer the next question
      Given a fresh factory database with two boards, "main" and "side"
      And "Pat" is a product owner with the GitHub login "pat"
      And item "#11" on board "main" is waiting in "NeedsInput" for an answer
      And "pat" has posted the comment "/answer Use euros" on issue "#11" in the item's own repo
      When the worker polls every board once
      Then the question of item "#11" is answered with "Use euros" by "Pat", and the item is queued again
      When the factory asks a new question on item "#11", "Which port?"
      And GitHub's webhook delivers that same comment, and the worker handles the delivery
      Then the question "Which port?" of item "#11" is still open, with no answer recorded
      And item "#11" has exactly one decision recorded

    @ac-2 @db
    Scenario: A poll repeats nothing the webhook already applied, and applies what the webhook missed
      Given a fresh factory database with two boards, "main" and "side"
      And "Pat" is a product owner with the GitHub login "pat"
      And item "#11" on board "main" is waiting in "SignOff" for its scenarios to be signed off
      And item "#12" on board "main" is waiting in "SignOff" for its scenarios to be signed off
      And "pat" has posted the comment "/approve" on issue "#11" in the item's own repo
      And GitHub's webhook delivers that same comment, and the worker handles the delivery
      And "pat" has posted the comment "/approve" on issue "#12" in the item's own repo
      When the worker polls every board once
      Then item "#12" has exactly one decision recorded
      And item "#11" has exactly one decision recorded
      And item "#11" on the board has exactly one comment saying the scenarios were signed off

    @ac-2 @db
    Scenario: Later polls don't apply a comment again, even after the worker restarts
      Given a fresh factory database with two boards, "main" and "side"
      And "Pat" is a product owner with the GitHub login "pat"
      And item "#11" on board "main" is waiting in "SignOff" for its scenarios to be signed off
      And "pat" has posted the comment "/changes Cover refunds too" on issue "#11" in the item's own repo
      When the worker polls every board once
      And the worker polls every board once
      And the worker restarts, and polls every board once
      Then item "#11" has exactly one decision recorded
      And item "#11" on the board has exactly one comment saying the scenarios were sent back for changes, quoting "Cover refunds too"

    @ac-2 @db
    Scenario: A refused command that arrives both ways gets one reply
      Given a fresh factory database with two boards, "main" and "side"
      And item "#11" on board "main" is waiting in "SignOff" for its scenarios to be signed off
      And "mallory" has posted the comment "/approve" on issue "#11" in the item's own repo
      When the worker polls every board once
      Then item "#11" on the board has exactly one reply to "mallory" saying only a product owner can sign off scenarios
      When GitHub's webhook delivers that same comment, and the worker handles the delivery
      Then item "#11" on the board has exactly one reply to "mallory" saying only a product owner can sign off scenarios

  # ---------------------------------------------------------------------------------------------------------------
  # AC-3: a comment never answers a question asked after it was posted
  # ---------------------------------------------------------------------------------------------------------------

  Rule: A comment posted before a question is never applied to it, however late a poll reads the comment

    @ac-3 @db
    Scenario: An "/approve" posted before the sign-off question doesn't sign off, and a "/changes" posted after it counts
      Given a fresh factory database with two boards, "main" and "side"
      And "Pat" is a product owner with the GitHub login "pat"
      And item "#11" on board "main" is waiting in "SignOff" for its scenarios to be signed off
      And "pat" had posted the comment "/approve" on issue "#11" before that question was asked
      And "pat" has posted the comment "/changes Cover refunds too" on issue "#11" in the item's own repo
      When the worker polls every board once
      Then the scenarios of item "#11" were sent back for changes, and are not signed off
      And item "#11" on the board has no comment saying the scenarios were signed off

    @ac-3 @db
    Scenario: An "/answer" to an earlier question, read only after the next question was asked, doesn't answer the next one
      Given a fresh factory database with two boards, "main" and "side"
      And "Pat" is a product owner with the GitHub login "pat"
      And item "#11" on board "main" is waiting in "NeedsInput" for an answer
      And "pat" has posted the comment "/answer Use euros" on issue "#11" in the item's own repo
      And that question is answered on the dashboard before any poll reads the comment
      And the factory asks a new question on item "#11", "Which port?"
      When the worker polls every board once
      Then the question "Which port?" of item "#11" is still open, with no answer recorded
      When "pat" has posted the comment "/answer Port 8080" on issue "#11" in the item's own repo
      And the worker polls every board once
      Then the question of item "#11" is answered with "Port 8080" by "Pat", and the item is queued again

    @ac-3 @db
    Scenario: An "/approve" posted before a feature change request doesn't approve it, and one posted after it does
      Given a fresh factory database with two boards, "main" and "side"
      And "Pat" is a product owner with the GitHub login "pat"
      And item "#11" on board "main" is waiting for a decision on its feature change request
      And "pat" had posted the comment "/approve" on issue "#11" before that request was made
      When the worker polls every board once
      Then item "#11" still waits for a decision on its feature change request
      When "pat" has posted the comment "/approve" on issue "#11" in the item's own repo
      And the worker polls every board once
      Then the feature change request of item "#11" is approved by "Pat", and the item is queued again

  # ---------------------------------------------------------------------------------------------------------------
  # AC-4: Floor shows when the factory last read comments
  # ---------------------------------------------------------------------------------------------------------------

  Rule: Floor says when the factory last read comments

    @ac-4
    Scenario Outline: Floor shows how long ago the factory last read comments
      Given the factory last read comments <old> before the SPA's clock
      When I open Floor in the SPA
      Then Floor says when comments were read: "<line>"

      Examples:
        | old        | line                                               |
        | 20 seconds | The factory last read comments under a minute ago. |
        | 4 minutes  | The factory last read comments 4 min ago.          |
        | 3 hours    | The factory last read comments 3 h ago.            |

    @ac-4
    Scenario: Floor says so when the factory hasn't read comments yet
      Given the factory has never read comments
      When I open Floor in the SPA
      Then Floor says when comments were read: "The factory hasn't read comments yet."

    @ac-4
    Scenario: Floor kept open shows a newer read when it reads the floor again
      Given the factory last read comments 4 minutes before the SPA's clock
      And I am a viewer with Floor open in the SPA
      And the factory, asked for the floor again, has just read comments
      When the factory sends an event on the stream
      And a second passes
      Then Floor says when comments were read: "The factory last read comments under a minute ago."

  Rule: The time Floor shows holds for every board, and only a read that succeeded moves it on

    @ac-4 @db
    Scenario: A poll that finds no command still counts as reading comments
      Given a fresh factory database with two boards, "main" and "side"
      And no item waits for a decision
      When the worker polls every board once at 10:00
      Then the API's floor says comments were last read at 10:00

    @ac-4 @db
    Scenario: Each poll moves the time on
      Given a fresh factory database with two boards, "main" and "side"
      When the worker polls every board once at 10:00
      And the worker polls every board once at 10:05
      Then the API's floor says comments were last read at 10:05

    @ac-4 @db
    Scenario: With several boards, the time is the one of the board read longest ago
      Given a fresh factory database with two boards, "main" and "side"
      And item "#11" on board "main" is waiting in "SignOff" for its scenarios to be signed off
      And the worker polls every board once at 10:00
      And GitHub fails the next read of comments on board "main"
      When the worker polls every board once at 10:05
      Then the API's floor says comments were last read at 10:00

    @ac-4 @db
    Scenario: Before any poll has read comments, the API's floor says they were never read
      Given a fresh factory database with two boards, "main" and "side"
      When the API is asked for the floor before the worker's first poll
      Then the API's floor says comments were never read
