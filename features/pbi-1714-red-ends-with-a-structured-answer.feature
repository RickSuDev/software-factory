@pbi-1714
Feature: Red's agent ends with a structured answer, so Red asks the owner only when the agent fills in a question
  Today the factory reads the last message of Red's agent and guesses from its wording whether the agent asked the
  owner something or couldn't read the run's results. The guess stopped finished work that asked nothing.
  With this item, Red's agent ends each turn of its session with an answer in three fields: a summary of what it did,
  what it couldn't read of the run's results, or nothing, and the one question it needs the owner to answer, or
  nothing. Red's gate reads the last two fields of the session's last answer, and never looks for a question in the
  summary. No other stage asks for such an answer.
  The scenarios run the cell engine against a fake control plane, a fake repo host, a fake shell, a fake clock and a
  fake Agent SDK. The fake SDK does as the real one does. It gives an answer in fields only to a session that asked for
  one, and the message that ends the turn is then that answer as JSON. To a session that didn't ask, it gives the
  summary alone, as the agent's plain last message. A step that names no value for a field leaves it with nothing.
  The factory may put notes of its own before the message it keeps for an attempt.
  "Every other condition to pass" means that the locked files are unchanged and that bdd.run's report, written during
  the attempt, holds a red verdict for every scenario Red expects.

  Background:
    Given a run for item 482 whose scenarios were signed off
    And item 482's Red attempts meet every other condition to pass

  Rule: Red passes when the answer names nothing unread and gives no question, whatever its summary says

    @ac-1
    Scenario: A summary with a heading the agent answers itself passes Red
      Given Red's agent answers with the summary "**Can they go green?** Yes. A throwaway implementation made all 33 scenarios pass, and I reverted it before committing."
      When item 482's Red stage runs
      Then item 482's Red stage passes on attempt 1
      And item 482's owner is asked nothing
      And the message kept for Red's attempt 1 ends with "**Can they go green?** Yes. A throwaway implementation made all 33 scenarios pass, and I reverted it before committing."

    @ac-1
    Scenario Outline: A summary that <reads like> passes Red when both other fields hold nothing
      Given Red's agent answers with the summary "<summary>"
      When item 482's Red stage runs
      Then item 482's Red stage passes on attempt 1
      And item 482's owner is asked nothing
      And the message kept for Red's attempt 1 ends with "<summary>"

      Examples:
        | reads like                        | summary                                                                                            |
        | a question and its answer         | **Do they fail for the right reason?** Yes. Each one fails on its Then.                            |
        | a choice left to the owner        | All three scenarios fail on their Then. It's up to you whether the billing stub stays after Green. |
        | the old question line             | QUESTION: Should Green also stub the billing service?                                              |
        | a read of the results that failed | The steps are written. I couldn't read the run's results.                                          |

  Rule: An answer that gives a question never passes Red, and the owner gets the question with the summary

    @ac-2
    Scenario: A question stops Red although every expected scenario is red
      Given Red's agent answers with the summary "The step definitions for the refund totals are written and committed."
      And that answer's question is "Name the currency the refund totals use."
      When item 482's Red stage runs
      Then no Red attempt of item 482 passes
      And item 482 waits in Needs input after 1 Red attempt
      And the question put to item 482's owner holds "Name the currency the refund totals use."
      And the question put to item 482's owner holds "The step definitions for the refund totals are written and committed."
      And the step definitions Red's agent wrote are on item 482's pushed branch

    @ac-2
    Scenario: An answer that gives a question and names unread results puts both to the owner
      Given Red's agent answers with the summary "The step definitions for the refund totals are written and committed."
      And that answer says it couldn't read "The last run's output stops after 200 lines."
      And that answer's question is "Name the currency the refund totals use."
      When item 482's Red stage runs
      Then no Red attempt of item 482 passes
      And item 482 waits in Needs input after 1 Red attempt
      And the question put to item 482's owner holds "Name the currency the refund totals use."
      And the question put to item 482's owner holds "The last run's output stops after 200 lines."
      And the question put to item 482's owner holds "The step definitions for the refund totals are written and committed."

    @ac-2
    Scenario: Red's brief asks for the three fields in place of a question line
      Given Red's agent answers with the summary "Step definitions are in place; the scenarios fail on their Then."
      When item 482's Red stage runs
      Then the brief of Red's attempt 1 asks for a summary, for what the agent couldn't read of the run's results, and for the one question it needs answered
      And the brief of Red's attempt 1 says to leave the last two empty when there is nothing to say
      And the brief of Red's attempt 1 doesn't ask for a line that starts "QUESTION:"

  Rule: An answer that names results the agent couldn't read never passes Red, and the owner is told what they are

    @ac-3
    Scenario: Unread results stop Red although every expected scenario is red and no question is given
      Given Red's agent answers with the summary "The step definitions for the refund totals are written and committed."
      And that answer says it couldn't read "The last run's output stops after 200 lines."
      When item 482's Red stage runs
      Then no Red attempt of item 482 passes
      And item 482 waits in Needs input after 1 Red attempt
      And the question put to item 482's owner holds "The last run's output stops after 200 lines."
      And the question put to item 482's owner holds "The step definitions for the refund totals are written and committed."
      And the step definitions Red's agent wrote are on item 482's pushed branch

  Rule: In a session of several turns, only the last turn's answer counts

    @ac-4
    Scenario Outline: A first answer that <first answer> doesn't stop Red when the last one holds neither, after <what starts the last turn>
      Given the first turn of Red's session ends with an answer that <first answer>
      And <what starts the last turn> starts the last turn of Red's session
      And the last turn ends with the summary "**Have I read the results?** Yes. All three scenarios fail on their Then." and nothing in the other two fields
      When item 482's Red stage runs
      Then item 482's Red stage passes on attempt 1
      And item 482's owner is asked nothing
      And the message kept for Red's attempt 1 ends with "**Have I read the results?** Yes. All three scenarios fail on their Then."

      Examples:
        | first answer         | what starts the last turn                           |
        | names unread results | the notice that a background task ended             |
        | names unread results | the result of a test run the cell ran for the agent |
        | gives a question     | the notice that a background task ended             |
        | gives a question     | the result of a test run the cell ran for the agent |

    @ac-4
    Scenario: A question in the last answer stops Red although the first answer held none
      Given the first turn of Red's session ends with an answer that holds only a summary
      And the notice that a background task ended starts the last turn of Red's session
      And the last turn ends with the summary "The step definitions for the refund totals are written and committed." and the question "Name the currency the refund totals use."
      When item 482's Red stage runs
      Then no Red attempt of item 482 passes
      And item 482 waits in Needs input after 1 Red attempt
      And the question put to item 482's owner holds "Name the currency the refund totals use."

  Rule: A session that ends with no answer the schema accepts fails its attempt, whatever the report holds

    @ac-5
    Scenario Outline: Red doesn't pass when its session <ends without an answer>
      Given every session of Red's agent <ends without an answer>
      When item 482's Red stage runs
      Then no Red attempt of item 482 passes
      And Red's attempt 1 is recorded as failed
      And a finding of item 482's Red stage says the agent gave no answer the factory could read

      Examples:
        | ends without an answer                                         |
        | stops after the SDK's last try for an answer that fits         |
        | finishes with a plain message and no answer                    |
        | runs out of turns before it answers                            |
        | finishes with an answer that leaves out the question field     |
        | gives a readable answer in its first turn and none in its last |

    @ac-5
    Scenario: The next attempt hears that the last one gave no readable answer, and passes with one
      Given the session of Red's attempt 1 finishes with a plain message and no answer
      And in attempt 2 Red's agent answers with the summary "Step definitions are in place; the scenarios fail on their Then."
      When item 482's Red stage runs
      Then Red's attempt 1 is recorded as failed
      And the brief of Red's attempt 2 says the agent gave no answer the factory could read
      And item 482's Red stage passes on attempt 2

  Rule: An edit to a locked feature file is undone, and doesn't keep the agent's question from the owner

    @ac-6
    Scenario Outline: An agent that edited a locked file and <fills in a field> still moves the item to Needs input
      Given Red's agent edits item 482's locked feature file
      And Red's agent answers with the summary "The step definitions for the refund totals are written and committed."
      And that answer <fills in a field> with "<words>"
      When item 482's Red stage runs
      Then no Red attempt of item 482 passes
      And item 482 waits in Needs input after 1 Red attempt
      And the question put to item 482's owner holds "<words>"
      And the question put to item 482's owner says the edit to the locked feature file was undone
      And item 482's locked feature file on the pushed branch is as it was signed off

      Examples:
        | fills in a field     | words                                        |
        | gives a question     | Name the currency the refund totals use.     |
        | names unread results | The last run's output stops after 200 lines. |

  Rule: A FEATURE CHANGE line in the summary still asks the owner for the change

    @ac-7 @regression
    Scenario: A summary with a FEATURE CHANGE line for the locked file the agent edited asks for that change
      Given Red's agent edits item 482's locked feature file
      And Red's agent answers with a summary whose last line asks to change that file because "An empty order is held, not refused"
      When item 482's Red stage runs
      Then item 482's owner is asked to approve the change to that file, with the reason "An empty order is held, not refused"
      And no Red attempt of item 482 passes
      And item 482's locked feature file on the pushed branch is as it was signed off

    @ac-7 @regression
    Scenario: A FEATURE CHANGE line in the summary of an earlier turn still asks for that change
      Given Red's agent edits item 482's locked feature file
      And the first turn of Red's session ends with a summary whose last line asks to change that file because "An empty order is held, not refused"
      And the notice that a background task ended starts the last turn of Red's session
      And the last turn ends with the summary "Step definitions are in place; the scenarios fail on their Then." and nothing in the other two fields
      When item 482's Red stage runs
      Then item 482's owner is asked to approve the change to that file, with the reason "An empty order is held, not refused"

  Rule: Only Red's session asks the SDK for a structured answer

    @ac-8 @regression
    Scenario Outline: The factory asks for no structured answer when it starts a session of <stage>
      When the factory starts a session of the stage "<stage>" for item 482
      Then that session reached the SDK
      And it asked the SDK for no structured answer

      Examples:
        | stage       |
        | understand  |
        | specify     |
        | green       |
        | self-review |
        | open-pr     |
        | pr-review   |
        | address     |

    @ac-8
    Scenario: Red's session asks for an answer with three required fields
      When the factory starts a session of the stage "red" for item 482
      Then that session reached the SDK
      And it asked the SDK for an answer with exactly these fields, each of them required:
        | field                                      | may hold        |
        | the summary                                | text            |
        | what it couldn't read of the run's results | text or nothing |
        | the question for the owner                 | text or nothing |

  Rule: The worker says as it starts that Red reads a structured answer

    Scenario: The worker's start lines hold this item's own line
      When the worker prints the lines it gives as it starts
      Then exactly one of those lines ends with "(#1714)"
      And that line says Red's agent ends with a structured answer
