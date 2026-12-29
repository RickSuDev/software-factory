@pbi-841
Feature: A test run quoted as $'...' or after -- in a shell's -c is still a test run, so sending it to the background can't escape the limit
  Since #509 the cell reads the quoted command of a `bash -c`, `sh -c` or `zsh -c` call for its program, so a test
  run wrapped in a shell is handled as the same run unwrapped: the cell refuses it when the agent sends it to the
  background with `&` or `nohup`, and runs it within the repo's `command_timeout_minutes` when the agent starts it with
  `run_in_background: true`. The cell finds the quoted command only when it follows `-c` straight away in double or
  single quotes. A shell takes two more ways to write it: quoted as `$'...'`, as in `bash -c $'npm test'`, or after a
  `--` that ends the shell's options, as in `bash -c -- "npm test"`. Written either way, the program the cell reads is
  `bash`, not the suite, so the run escapes both the refusal and the limit.
  With this item, the cell finds the quoted command in those two forms as well, and handles the test run inside the way
  it handles the same run unwrapped. A command in those forms that runs no test suite, such as a `tail -f` on a log,
  stays with the agent as it does today.
  The scenarios run the cell engine against a fake control plane, agent and repo, as #509's do. The test runs are
  stand-ins, and each test sets how long a stand-in runs, what it prints and how it ends. Time passes on a fake
  clock, so no scenario waits for real minutes. Unless a scenario says otherwise, the run is for item 482, whose
  scenarios were signed off, and the repo's ".factory/config.yml" has no `command_timeout_minutes` key, so its limit
  is 15 minutes. Commands are written between backticks.

  Rule: A test run quoted as $'...' or after -- and sent to the background with & is refused, with the message an unwrapped one gets

    @ac-1
    Scenario Outline: A test run written <form> and sent to the background with & is refused
      When Green's agent calls Bash with the command `<command>`
      Then the cell refuses the call
      And "<suite>" does not run, in the agent's shell or by the cell
      And the agent hears the message a test run sent to the background with "&" or "nohup" gets, for `<command>`
      And that message tells the agent to call Bash again with `run_in_background: true` and no "&" or "nohup"

      Examples:
        | form                                | suite       | command                                              |
        | as $'...'                           | npm test    | bash -c $'npm test' &                                |
        | after --                            | npm test    | bash -c -- "npm test" &                              |
        | after -- in single quotes           | npm test    | bash -c -- 'npm test' &                              |
        | as $'...' after --                  | npm test    | bash -c -- $'npm test' &                             |
        | as $'...' with its output to a log  | npm run bdd | bash -c $'npm run bdd > /tmp/bdd.log 2>&1' &         |
        | as $'...' in sh                     | npm test    | sh -c $'npm test' &                                  |
        | after -- in zsh, as a login shell   | npm run bdd | zsh -lc -- "npm run bdd" &                           |
        | as $'...' holding an escaped quote  | npm run bdd | bash -c $'npm run bdd -- --tags \'@ac-1\'' &         |
        | as $'...' with a change of folder   | npm test    | bash -c $'cd web && npm test' &                      |

    @ac-1
    Scenario Outline: The refusal for a test run written <form> is word for word the one an unwrapped `npm test &` gets
      Given Green's agent called Bash with the command `npm test &` and heard the cell's refusal
      When Green's agent calls Bash with the command `<command>`
      Then the cell refuses the call
      And the refusal it hears says the same as the first, with only the command changed

      Examples:
        | form      | command                 |
        | as $'...' | bash -c $'npm test' &   |
        | after --  | bash -c -- "npm test" & |

    @ac-1
    Scenario Outline: A test run written <form> with & inside the quoted command is refused too
      When Green's agent calls Bash with the command `<command>`
      Then the cell refuses the call
      And "npm test" does not run, in the agent's shell or by the cell
      And the agent hears the message a test run sent to the background with "&" or "nohup" gets, for `<command>`

      Examples:
        | form                 | command                                         |
        | as $'...'            | bash -c $'npm test > /tmp/test.log 2>&1 &'      |
        | after --, with nohup | bash -c -- "nohup npm test > /tmp/test.log &"   |

    @ac-1
    Scenario: A stage whose $'...' background test run was refused goes on with no run left behind
      When Red's agent calls Bash with the command `bash -c $'npm run bdd > /tmp/bdd.log 2>&1' &`
      And the cell refuses the call
      Then no "npm run bdd" is running
      And Red is not waiting on the log of "npm run bdd"

  Rule: A test run quoted as $'...' or after -- and started with run_in_background: true runs within command_timeout_minutes

    @ac-2
    Scenario Outline: The cell takes a background test run written <form>, as it takes the run unwrapped
      Given the stand-in for "npm test" runs for 3 minutes, prints "2 scenarios (2 passed)" as its last line and exits 0
      When Green's agent calls Bash with `run_in_background: true` and the command `<command>`
      Then the cell runs the test run "npm test" itself
      And the agent's own shell does not run `<command>`
      And the agent hears that the cell runs `<command>` for it, in the words an unwrapped background test run gets

      Examples:
        | form      | command               |
        | as $'...' | bash -c $'npm test'   |
        | after --  | bash -c -- "npm test" |

    @ac-2
    Scenario Outline: A background test run written <form> that ends gives the stage its result
      Given the stand-in for "npm test" runs for 3 minutes, prints these lines last and exits 1:
        | line                                 |
        | Refunds show negative ✖              |
        | AssertionError: expected -5, got 5   |
        | 2 scenarios (1 failed, 1 passed)     |
      When Green's agent calls Bash with `run_in_background: true` and the command `<command>`
      And the cell runs Green
      Then Green has gone on by 8 minutes after it started
      And the result Green goes on with says `<command>` exited 1
      And the result Green goes on with includes the line "AssertionError: expected -5, got 5"
      And the result Green goes on with ends with the line "2 scenarios (1 failed, 1 passed)"

      Examples:
        | form      | command               |
        | as $'...' | bash -c $'npm test'   |
        | after --  | bash -c -- "npm test" |

    @ac-2
    Scenario Outline: A background test run written <form> still going at the default limit of 15 minutes is stopped
      Given the stand-in for "npm test" runs for 20 minutes, printing only "....." with no line end after it
      When Green's agent calls Bash with `run_in_background: true` and the command `<command>`
      And the cell runs Green
      Then the run is stopped at 15 minutes after it started
      And no "npm test" is running
      And Green gets the message a gate command gets when the cell stops it at its time limit of 15 minutes
      And Green has gone on by 20 minutes after it started

      Examples:
        | form      | command               |
        | as $'...' | bash -c $'npm test'   |
        | after --  | bash -c -- "npm test" |

    @ac-2
    Scenario Outline: A repo's own command_timeout_minutes is the limit for a background test run written <form>
      Given the repo's ".factory/config.yml" sets `command_timeout_minutes` to 40
      And the stand-in for "npm test" runs for 50 minutes
      When Red's agent calls Bash with `run_in_background: true` and the command `<command>`
      And the cell runs Red
      Then the run is still running at 39 minutes after it started
      And the run is stopped at 40 minutes after it started
      And Red gets the message that says the cell stopped the run at its time limit of 40 minutes

      Examples:
        | form      | command               |
        | as $'...' | bash -c $'npm test'   |
        | after --  | bash -c -- "npm test" |

  Rule: A command quoted as $'...' or after -- that runs no test suite stays with the agent

    @ac-3 @regression
    Scenario Outline: A command written <form> that runs no test suite, started in the background, stays with the agent
      When Green's agent calls Bash with `run_in_background: true` and the command `<command>`
      Then the cell does not run `<command>` itself
      And the agent's own shell runs `<command>` in the background
      And the agent hears no message from the cell about `<command>`

      Examples:
        | form                         | command                                                                |
        | as $'...'                    | bash -c $'tail -f /tmp/bdd.log'                                        |
        | after --                     | bash -c -- "tail -f /tmp/bdd.log"                                      |
        | as $'...', as a wait loop    | bash -c $'until grep -q scenarios /tmp/bdd.log; do sleep 10; done'     |

    @ac-3 @regression
    Scenario Outline: A follow of a log written <form> and sent to the background with & is not refused
      When Green's agent calls Bash with the command `<command>`
      Then the cell does not refuse the call
      And the agent's own shell runs `<command>`

      Examples:
        | form      | command                             |
        | as $'...' | bash -c $'tail -f /tmp/bdd.log' &   |
        | after --  | bash -c -- "tail -f /tmp/bdd.log" & |
