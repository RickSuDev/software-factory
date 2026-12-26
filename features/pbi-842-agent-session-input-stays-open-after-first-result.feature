@pbi-842
Feature: A cell's agent session keeps its input open after its first result, so a Bash call in a later turn runs instead of being cancelled as if a user declined it
  A cell sends its agent the brief as a single message, and the agent's input closes once that first message is
  sent. A stage that starts a background task ends its first turn with a result, and the task's notification
  later starts a second turn in the same session. By then the session's input is closed, so the tool calls of
  that turn never reach the cell: the cell's PreToolUse hook doesn't see them, and each one comes back to the
  agent cancelled with "The user doesn't want to take this action right now", as if someone had declined it.
  No one did. The agent then waits for a user who isn't there, or gives up on work it was told to do.
  With this item, the session's input stays open after the first result, for as long as the session runs, so
  every later turn's tool calls go through the cell as the first turn's do, and the session still ends when
  the agent has finished.
  "The cell's own code declined it" means the cell's PreToolUse hook denied the call, or the cell interrupted
  the call, as it does to hand over a background run that ended. The scenarios drive the cell's agent call with a
  fake agent session that plays out the turns each scenario names, on no real clock, and read what the cell's
  hook saw, what each tool call's result told the agent, and when the session's input closed.
  The proof that the new unit test fails on main at e7a2dc7 is a one-off run against that commit's
  src/agent/run.ts, whose output goes in the PR body rather than in a scenario.

  Background:
    Given a cell's agent call for a stage of item 482

  Rule: A turn that a background task's notification starts after the first result runs its Bash calls, and the cell's PreToolUse hook sees each one

    @ac-1
    Scenario: The Bash call of a second turn runs after the first result
      Given the agent's first turn starts a background task and ends with a result
      And the background task's notification then starts a second turn
      And the second turn makes the Bash call "npm test"
      When the cell's agent call runs
      Then the Bash call "npm test" runs
      And the cell's PreToolUse hook saw the Bash call "npm test"
      And the agent call ends with the second turn's result

    @ac-1
    Scenario: Every Bash call of the later turn runs, not only its first
      Given the agent's first turn starts a background task and ends with a result
      And the background task's notification then starts a second turn
      And the second turn makes the Bash calls "npm run lint", "npm test" and "git status" in that order
      When the cell's agent call runs
      Then the Bash calls "npm run lint", "npm test" and "git status" each run
      And the cell's PreToolUse hook saw the Bash calls "npm run lint", "npm test" and "git status" in that order

    @ac-1
    Scenario: A third turn after a second notification also runs its Bash calls
      Given the agent's first turn starts two background tasks and ends with a result
      And the first background task's notification starts a second turn that makes the Bash call "npm test" and ends with a result
      And the second background task's notification then starts a third turn
      And the third turn makes the Bash call "npm run bdd"
      When the cell's agent call runs
      Then the Bash calls "npm test" and "npm run bdd" each run
      And the cell's PreToolUse hook saw the Bash calls "npm test" and "npm run bdd" in that order
      And the agent call ends with the third turn's result

    @ac-1
    Scenario: The cell's hook still rules on a later turn's Bash call, as it does in the first turn
      Given the agent's first turn starts a background task and ends with a result
      And the background task's notification then starts a second turn
      And the second turn makes the Bash call "npm test &", which the cell's hook refuses as a shell background
      When the cell's agent call runs
      Then the cell's PreToolUse hook saw the Bash call "npm test &"
      And the agent is told the cell's reason for refusing "npm test &"
      And the agent isn't told "The user doesn't want to take this action right now"

  Rule: The session still ends once the agent has finished, and its input closes only after the last turn's result

    @ac-1 @regression
    Scenario: A session whose only turn starts no background task ends with that turn's result
      Given the agent's only turn starts no background task and ends with a result
      When the cell's agent call runs
      Then the agent call ends with that result
      And the session's input is closed

    @ac-1
    Scenario: A session ends after the second turn's result once no background task is left
      Given the agent's first turn starts a background task and ends with a result
      And the background task's notification starts a second turn that makes the Bash call "npm test" and ends with a result
      And no background task is left
      When the cell's agent call runs
      Then the Bash call "npm test" runs
      And the agent call ends with the second turn's result
      And the session's input is closed only after that result

  Rule: No tool call in a cell's session is cancelled as declined by the user unless the cell's own code declined it

    @ac-2
    Scenario: A later turn's tool call isn't cancelled as declined by the user
      Given the agent's first turn starts a background task and ends with a result
      And the background task's notification then starts a second turn
      And the second turn makes the Bash call "npm test"
      When the cell's agent call runs
      Then no tool result the agent got says "The user doesn't want to take this action right now"

    @ac-2
    Scenario: A later turn's tool call other than Bash isn't cancelled either
      Given the agent's first turn starts a background task and ends with a result
      And the background task's notification then starts a second turn
      And the second turn reads the file "src/agent/run.ts" and then makes the Bash call "npm test"
      When the cell's agent call runs
      Then the agent gets the contents of "src/agent/run.ts"
      And no tool result the agent got says "The user doesn't want to take this action right now"

    @ac-2
    Scenario: A call the cell interrupts in a later turn is the only one cancelled as declined
      Given the agent's first turn starts a background task and ends with a result
      And the background task's notification then starts a second turn
      And the second turn makes the Bash call "npm test", and then the Bash call "sleep 600"
      And the cell interrupts the call while "sleep 600" runs, to hand over a background run that ended
      When the cell's agent call runs
      Then the Bash call "npm test" runs
      And the only tool result that says "The user doesn't want to take this action right now" is the one for "sleep 600"

  Rule: A unit test proves a second turn's Bash call runs after the first result

    @ac-3
    Scenario: The repo's unit tests include one that drives a second turn's Bash call after the first result
      When the repo's unit tests are listed
      Then one unit test drives an agent session whose second turn makes a Bash call after the first result
      And that test asserts the Bash call runs and the cell's PreToolUse hook sees it
