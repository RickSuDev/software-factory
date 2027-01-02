@pbi-1792
Feature: The usage recorded for an attempt the factory closes counts each finished response's real output tokens
  While an attempt runs, its cell reports the tokens and cost used so far, and the factory records the last report when
  it closes the attempt, as on a withdrawal (#1525). A response begins with an output count that is only a placeholder,
  and its real count comes when it ends. Today the usage so far keeps the placeholder, so the attempt is recorded with
  too few output tokens and too low a cost for each response that no result message covers.
  With this item, the usage so far counts a finished response's real output, as the usage of an attempt the cell ends
  itself already does (#1217). A result message's figures still take the place of everything before it.
  In these scenarios "began with" gives the usage each of a response's messages carries, and "ended with" gives the
  output count that comes as the response ends. A subagent's response has no such ending count.
  Scenarios tagged @db need Postgres, which each test starts for itself, so cells and CI both run them. The board, the
  repo host, the agents and the cells are fakes, and time passes on a fake clock.

  Rule: The usage so far counts the output a finished response ended with, not the count it began with

    Background:
      Given the model's API rates are $4 per million tokens in and $20 per million tokens out

    @ac-1
    Scenario: A finished response counts the 500 output tokens it ended with
      Given an attempt's only agent call has sent no result message
      And the call streamed a response that began with 100000 tokens in and 1 token out, and ended with 500 tokens out
      When the cell reports the attempt's usage so far
      Then the report gives 100000 tokens in, 500 tokens out and a cost of $0.41

    @ac-2
    Scenario: The output a finished response ended with is charged at the model's rate for tokens out
      Given an attempt's only agent call has sent no result message
      And the call streamed a response that began with 0 tokens in and 1 token out, and ended with 500 tokens out
      When the cell reports the attempt's usage so far
      Then the report gives 0 tokens in, 500 tokens out and a cost of $0.01

    @ac-1
    Scenario: A finished response that came as several messages is counted once
      Given an attempt's only agent call has sent no result message
      And the call streamed a response in 3 messages that began with 100000 tokens in and 1 token out, and ended with 500 tokens out
      When the cell reports the attempt's usage so far
      Then the report gives 100000 tokens in, 500 tokens out and a cost of $0.41

    @ac-1
    Scenario: Each finished response of a call counts its own output
      Given an attempt's only agent call has sent no result message
      And the call streamed a response that began with 100000 tokens in and 1 token out, and ended with 500 tokens out
      And the call streamed a response that began with 100000 tokens in and 1 token out, and ended with 1500 tokens out
      When the cell reports the attempt's usage so far
      Then the report gives 200000 tokens in, 2000 tokens out and a cost of $0.84

    @ac-1
    Scenario: A response that ends after one report has its real output in the next
      Given an attempt's only agent call has sent no result message
      And the call is streaming a response that began with 100000 tokens in and 1 token out, and hasn't ended
      And the cell has reported the attempt's usage so far
      When the response ends with 500 tokens out
      And the cell reports the attempt's usage so far
      Then the report gives 100000 tokens in, 500 tokens out and a cost of $0.41

    @ac-1
    Scenario: A response still being written counts what it began with, beside a finished one's real output
      Given an attempt's only agent call has sent no result message
      And the call streamed a response that began with 100000 tokens in and 1 token out, and ended with 500 tokens out
      And the call is streaming a response that began with 100000 tokens in and 1 token out, and hasn't ended
      When the cell reports the attempt's usage so far
      Then the report gives 200000 tokens in, 501 tokens out and a cost of $0.81

    @ac-1
    Scenario: A call cut off before its result message keeps its finished response's output once the next call is running
      Given an attempt's first agent call was cut off before its result message, after a response that began with 100000 tokens in and 1 token out and ended with 500 tokens out
      And its second agent call has sent no result message
      And the call streamed a response that began with 100000 tokens in and 1 token out, and ended with 1500 tokens out
      When the cell reports the attempt's usage so far
      Then the report gives 200000 tokens in, 2000 tokens out and a cost of $0.84

  Rule: A subagent's response still counts the usage its own messages give

    Scenario: A subagent's response that comes while the agent's is being written leaves each with its own count
      Given the model's API rates are $4 per million tokens in and $20 per million tokens out
      And an attempt's only agent call has sent no result message
      And the call is streaming a response that began with 100000 tokens in and 1 token out, and hasn't ended
      And a subagent of the call sent a response whose messages give 50000 tokens in and 1000 tokens out
      When the response the call is streaming ends with 500 tokens out
      And the cell reports the attempt's usage so far
      Then the report gives 150000 tokens in, 1500 tokens out and a cost of $0.63

  Rule: The usage so far and the usage the cell records as it ends an attempt are the same for the same responses

    Scenario: An attempt whose call was cut off ends with the usage last reported for it
      Given the model's API rates are $4 per million tokens in and $20 per million tokens out
      And an attempt's only agent call was cut off before its result message, after a response that began with 100000 tokens in and 1 token out and ended with 500 tokens out
      When the cell reports the attempt's usage so far
      And the cell ends the attempt
      Then the report gives 100000 tokens in, 500 tokens out and a cost of $0.41
      And the cell's final figures for the attempt are 100000 tokens in, 500 tokens out and a cost of $0.41

  Rule: An attempt closed because its item was withdrawn records the output tokens last reported

    @ac-3 @db @regression
    Scenario: A withdrawn item's attempt records the 500 output tokens of its last usage report
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has green attempt 1 started and not yet reported
      And the cell last reported green attempt 1's usage so far as 100000 tokens in, 500 tokens out and a cost of $0.41
      When a person closes the item on the board
      And the poller runs once
      Then green attempt 1 records 100000 tokens in, 500 tokens out and a cost of $0.41
      And green's attempt 1 is recorded as stopped

    @ac-3 @db
    Scenario: A finished response's real output reaches the record of a withdrawn item's attempt
      Given the model's API rates are $4 per million tokens in and $20 per million tokens out
      And the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has green attempt 1 started and not yet reported
      And green attempt 1's only agent call streamed a response that began with 100000 tokens in and 1 token out and ended with 500 tokens out, and has sent no result message
      And the cell reported that usage so far to the factory
      When a person closes the item on the board
      And the poller runs once
      Then green attempt 1 records 100000 tokens in, 500 tokens out and a cost of $0.41

  Rule: A result message's figures take the place of whatever the responses before it counted

    Background:
      Given the model's API rates are $4 per million tokens in and $20 per million tokens out

    @ac-4 @regression
    Scenario Outline: A result giving 800 output tokens is what counts after a response that ended with <counted>
      Given an attempt's only agent call streamed a response that began with 100000 tokens in and 1 token out and ended with <counted> tokens out
      And the call then finished with a result message giving 110000 tokens in, 800 tokens out and a cost of $0.50
      When the cell reports the attempt's usage so far
      Then the report gives 110000 tokens in, 800 tokens out and a cost of $0.50

      Examples:
        | counted |
        | 500     |
        | 1200    |

    Scenario: A response that comes after a result message adds its real output to the result's
      Given an attempt's only agent call sent a result message giving 110000 tokens in, 800 tokens out and a cost of $0.50, and went on
      And the call streamed a response that began with 100000 tokens in and 1 token out, and ended with 500 tokens out
      When the cell reports the attempt's usage so far
      Then the report gives 210000 tokens in, 1300 tokens out and a cost of $0.91
