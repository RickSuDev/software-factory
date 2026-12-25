@pbi-1173
Feature: The cell goes on once an interrupted agent's turn ends, so a wait loop the agent left running can't stall the attempt
  When a stage's agent starts a test run in the background, the cell runs it and, once it has ended, interrupts a call
  still going 4 minutes later, to hand the agent the run's result (PBI 437, PBI 517). An agent may also have left a
  background command of its own running, one that isn't a test run, such as a loop that waits for a line in the test
  run's log that never comes. Such a command never ends. The interrupted agent's turn ends with its result message,
  but the call doesn't return while that command still runs, so the stage's next call never starts and the attempt
  goes silent until it is failed as stalled.
  With this item, a call the cell interrupted returns once its agent's turn has ended, with its result message's cost,
  tokens and session. The cell stops each background command the agent left running, and the stage's next call, which
  resumes the same session, says that the cell interrupted the agent and names each command it stopped. A call the
  cell didn't interrupt still returns only once the background commands its agent left have ended, as today.
  The scenarios run the cell engine with the cell's own agent call, `runAgent`, against a fake control plane, a fake
  repo and a fake agent process. The fake process stands in for the Agent SDK's query, which `runAgent` already takes
  as an argument. It sends its messages, its result message included, and keeps its message stream open while a
  background command the agent left still runs, as the real one does. The test runs and the commands the agent leaves
  running are stand-ins, and each scenario sets how long a stand-in runs and how it ends. Time passes on a fake clock,
  so no scenario waits for real minutes. When the fake clock has nothing left to run and a call still hasn't returned,
  "the cell runs Green" ends anyway, so a call that never returns fails a scenario on a Then, not on a time-out in the
  When. Unless a scenario says otherwise, the run is for item 482,
  whose scenarios were signed off, the repo's ".factory/config.yml" has no `command_timeout_minutes` key, so its limit
  is 15 minutes, and the stall timeout is 10 minutes.

  Background:
    Given Green's agent starts "npm test" in the background
    And "npm test" runs for 3 minutes, prints "3 scenarios (3 passed)" as its last line and exits 0

  Rule: An interrupted call returns once its agent's turn ends, whatever background command the agent left running

    @ac-1
    Scenario: The stage's next call starts after the interrupt although the agent's wait loop never ends
      Given Green's agent leaves "until grep -q passing test.log; do sleep 5; done" running in the background, and it never ends
      And Green's agent then waits on the log of "npm test" for a line that never comes
      When the cell runs Green
      Then the cell interrupts Green's agent's call 7 minutes after Green started
      And Green's agent's turn ends with its result message
      And Green's next call starts by 8 minutes after Green started
      And Green's next call starts without waiting for "until grep -q passing test.log; do sleep 5; done" to end

    @ac-1
    Scenario: The attempt whose agent left a never-ending command running isn't failed as stalled
      Given Green's agent leaves "tail -f test.log" running in the background, and it never ends
      And Green's agent then waits on the log of "npm test" for a line that never comes
      And Green's next call ends its stage with success 2 minutes after it starts
      When the cell runs Green
      And the stall check runs 20 minutes after Green started
      Then Green's attempt is not recorded as failed
      And Green's attempt's message does not give a stall as the reason
      And Green's attempt ends with success

    @ac-1
    Scenario: An interrupt during a tool call also lets the next call start, past a never-ending command
      Given Green's agent leaves "tail -f test.log" running in the background, and it never ends
      And Green's agent is reading "test.log" when the cell interrupts its call
      When the cell runs Green
      Then the cell interrupts Green's agent's call during its read of "test.log"
      And Green's next call starts by 8 minutes after Green started

    @ac-1
    Scenario: The next call starts past two never-ending commands the agent left running
      Given Green's agent leaves "tail -f test.log" running in the background, and it never ends
      And Green's agent leaves "while true; do sleep 10; done" running in the background, and it never ends
      And Green's agent then waits on the log of "npm test" for a line that never comes
      When the cell runs Green
      Then the cell interrupts Green's agent's call
      And Green's next call starts by 8 minutes after Green started

  Rule: The cell stops each background command an interrupted agent left running before the stage's next call starts

    @ac-2
    Scenario: The wait loop the agent left running is no longer running when the next call starts
      Given Green's agent leaves "until grep -q passing test.log; do sleep 5; done" running in the background, and it never ends
      And Green's agent then waits on the log of "npm test" for a line that never comes
      When the cell runs Green
      Then when Green's next call starts, "until grep -q passing test.log; do sleep 5; done" is no longer running

    @ac-2
    Scenario: Every command the agent left running is stopped, not only the first
      Given Green's agent leaves "tail -f test.log" running in the background, and it never ends
      And Green's agent leaves "while true; do sleep 10; done" running in the background, and it never ends
      And Green's agent then waits on the log of "npm test" for a line that never comes
      When the cell runs Green
      Then when Green's next call starts, "tail -f test.log" is no longer running
      And when Green's next call starts, "while true; do sleep 10; done" is no longer running

  Rule: The stage's next call says the cell interrupted the agent and names each background command the cell stopped

    @ac-3
    Scenario: The next call's message says the cell interrupted the agent and names the command it stopped
      Given Green's agent leaves "until grep -q passing test.log; do sleep 5; done" running in the background, and it never ends
      And Green's agent then waits on the log of "npm test" for a line that never comes
      When the cell runs Green
      Then the message of Green's next call says the cell interrupted the agent
      And that message says the cell stopped "until grep -q passing test.log; do sleep 5; done"
      And that message says "npm test" exited 0

    @ac-3
    Scenario: The next call's message names each of two commands the cell stopped
      Given Green's agent leaves "tail -f test.log" running in the background, and it never ends
      And Green's agent leaves "while true; do sleep 10; done" running in the background, and it never ends
      And Green's agent then waits on the log of "npm test" for a line that never comes
      When the cell runs Green
      Then the message of Green's next call says the cell interrupted the agent
      And that message says the cell stopped "tail -f test.log"
      And that message says the cell stopped "while true; do sleep 10; done"

  Rule: An interrupted call returns its result message's cost, tokens and session, and the next call resumes that session

    @ac-4
    Scenario: The interrupted call's cost, tokens and session are its result message's, and the next call resumes it
      Given Green's agent leaves "tail -f test.log" running in the background, and it never ends
      And Green's agent then waits on the log of "npm test" for a line that never comes
      And the result message of Green's agent's interrupted call reports a cost of $0.42, 12000 input tokens, 800 output tokens and session "sess-green-1"
      When the cell runs Green
      Then Green's interrupted call returns a cost of $0.42
      And Green's interrupted call returns 12000 input tokens and 800 output tokens
      And Green's interrupted call returns session "sess-green-1"
      And Green's next call resumes session "sess-green-1"

    @ac-4
    Scenario: The result message's totals rule over the token counts of the messages before it
      Given Green's agent leaves "tail -f test.log" running in the background, and it never ends
      And Green's agent then waits on the log of "npm test" for a line that never comes
      And the messages of Green's agent's interrupted call before its result report 5000 input tokens and 300 output tokens
      And the result message of Green's agent's interrupted call reports a cost of $0.42, 12000 input tokens, 800 output tokens and session "sess-green-1"
      When the cell runs Green
      Then Green's interrupted call returns 12000 input tokens and 800 output tokens
      And the stage's meter counts $0.42 for Green's interrupted call

  Rule: A call the cell didn't interrupt returns only once the background commands its agent left have ended, as today

    @ac-5 @regression
    Scenario: A call that ends on its own waits for a background command that ends after the agent's turn
      Given Green's agent leaves "sleep 120" running in the background, and it ends 2 minutes after the agent's turn ends
      And Green's agent's call ends on its own 1 minute after Green started
      When the cell runs Green
      Then the cell does not interrupt Green's agent's call
      And Green's agent's call returns only once "sleep 120" has ended
