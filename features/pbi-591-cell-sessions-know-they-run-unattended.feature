@pbi-591
Feature: Every cell's agent session is told it runs unattended, and never stops to wait for a user's go-ahead
  No user is attached to a factory cell. An agent that isn't told so can read a notice from a background job as a
  request for approval, stop, and wait for an answer that never comes. That has cost Green and Red whole attempts.
  With this item, the instructions of every agent session a cell starts hold one shared text, the unattended-run
  preamble, and the cell starts each session in the agent runtime's non-interactive mode, its "--print" flag.
  The sessions are those of the spec §6 stage table. The risk classifier of its Risk approval stage and the judge of the
  Definition of Done both run while the cell is at Open PR, so they are listed there. Sign-off, Merge and verify and
  Record Increment start no agent session in a cell.
  The scenarios run the cell engine against a fake control plane, a fake repo host and a stand-in for the agent
  runtime, so cells and CI run them and no model is called.

  Rule: The instructions of every agent session a cell starts hold the unattended-run preamble

    @ac-1
    Scenario Outline: The <agent> of <stage> is told that it runs unattended
      Given a cell whose run has reached <stage>
      When the cell calls the <agent> of <stage>
      Then the instructions the <agent> was given hold the unattended-run preamble once

      Examples:
        | stage                          | agent                    |
        | Understand                     | agent                    |
        | Specify                        | agent                    |
        | Red                            | agent                    |
        | Green                          | agent                    |
        | Self-review                    | self-reviewer            |
        | Open PR                        | agent                    |
        | Open PR                        | Definition of Done judge |
        | Open PR                        | risk classifier          |
        | PR review                      | PR reviewer              |
        | Address                        | addresser                |
        | the base merge's conflict pass | agent                    |

    @ac-1
    Scenario Outline: The agent that fixes a review's findings in <stage> is told that it runs unattended
      Given a cell whose run has reached <stage>
      And the first review of <stage> reports a finding to fix
      When the cell calls the agent that fixes the finding in <stage>
      Then the instructions the fixing agent was given hold the unattended-run preamble once

      Examples:
        | stage       |
        | Self-review |
        | PR review   |

    @ac-1
    Scenario: An agent that carries on after the factory stopped the earlier attempt is told that it runs unattended
      Given a cell whose run has reached Green
      And a drain of the factory stopped Green's earlier attempt
      When the cell calls the agent of Green
      Then the instructions the agent was given hold the unattended-run preamble once

  Rule: The preamble says that no one will answer, and what to do instead of waiting

    @ac-2
    Scenario Outline: The preamble says that <statement>
      When the text of the unattended-run preamble is read
      Then the unattended-run preamble says that <statement>

      Examples:
        | statement                                                                               |
        | the session runs inside an autonomous factory cell                                      |
        | no human is watching                                                                    |
        | no human will reply                                                                     |
        | the agent must never end its turn to ask for permission, confirmation or a go-ahead     |
        | notices from background jobs or tools are information, not approval requests            |
        | after a notice the agent waits for the job, checks its output or carries on             |
        | an agent that can't continue ends through its stage's failure path with a stated reason |
        | the agent never sits idle waiting for input                                             |

  Rule: The preamble's text stands in one source file, and every stage takes it from there

    @ac-3
    Scenario: Exactly one source file holds the preamble's text
      When the repo's source files and stage prompts are searched for each sentence of the unattended-run preamble
      Then exactly one file holds the preamble's sentences
      And no other file holds any one of them

    @ac-3
    Scenario: Every stage's instructions hold the text of that one file
      When the preamble in the instructions of each stage that starts an agent session is compared with the text in its source file
      Then each of those stages has the source file's text, word for word

  Rule: A cell starts every agent session in the agent runtime's non-interactive mode

    @ac-4
    Scenario Outline: The session of the <agent> of <stage> starts in non-interactive mode
      Given a cell whose run has reached <stage>
      When the cell calls the <agent> of <stage>
      Then the command that launches the <agent>'s session holds the non-interactive mode flag "--print"

      Examples:
        | stage                          | agent                    |
        | Understand                     | agent                    |
        | Specify                        | agent                    |
        | Red                            | agent                    |
        | Green                          | agent                    |
        | Self-review                    | self-reviewer            |
        | Open PR                        | agent                    |
        | Open PR                        | Definition of Done judge |
        | Open PR                        | risk classifier          |
        | PR review                      | PR reviewer              |
        | Address                        | addresser                |
        | the base merge's conflict pass | agent                    |

    @ac-4
    Scenario: A session the cell resumes starts in non-interactive mode too
      Given a cell whose run has reached Green
      And Green's agent ends its turn while a test run it started in the background still goes on
      When the cell resumes the agent's session to hand it the test run's result
      Then the command that launches the resumed session holds the non-interactive mode flag "--print"

  # The stand-in agent goes by its instructions. When they say that notices are information and that no one will reply,
  # it goes on with its work after a notice. When they don't, it takes the notice for a request for approval and ends its
  # turn asking for a go-ahead, as Green's attempt 2 of #562 did.
  Rule: A Green agent that sees a notice goes on until it commits, or fails with a stated reason

    @ac-5
    Scenario Outline: Green's agent goes on to commit its work after the notice that <notice>
      Given a Green attempt in a test harness that gives its agent no user input
      And Green's stand-in agent goes by what its instructions say about notices
      And the agent sees the notice that <notice> before it has committed anything
      When the Green attempt runs to its end
      Then the agent never ended its turn asking for a go-ahead
      And the agent's work is committed
      And the Green attempt passed

      Examples:
        | notice                                       |
        | a background job has finished                |
        | a background job is still running            |
        | a background job was stopped before it ended |
        | a tool call was refused by the cell          |

    @ac-5
    Scenario: Green's agent that can't go on after a notice fails with a stated reason
      Given a Green attempt in a test harness that gives its agent no user input
      And Green's stand-in agent goes by what its instructions say about notices
      And the agent sees the notice that a background job has finished before it has committed anything
      And the agent then finds that it can't do the work, because "the fixture file is missing"
      When the Green attempt runs to its end
      Then the agent never ended its turn asking for a go-ahead
      And the agent's last message gives "the fixture file is missing" as the reason it can't go on
      And the Green attempt is recorded as failed, with a failure reason
