@pbi-1556
Feature: Every stage's agent has the issue tool, and its brief names it
  A tool an agent isn't told about goes unused, and an agent held to a list of tools can't call one that isn't on it.
  The self-reviewer, the PR reviewer and the addresser are each held to such a list.
  With this item, each agent a cell's stage calls can use the issue tool, and the brief it's given names it.
  The scenarios run the cell engine against a fake control plane, a fake agent and a fake repo host, so cells run them.

  Rule: Each stage's agent can use the issue tool and is told of it

    @ac-3 @engine
    Scenario Outline: The <agent> of <stage> has the issue tool
      Given a cell whose run has reached <stage>
      When the cell calls the <agent> of <stage>
      Then the issue tool is among the tools the <agent> can use
      And the brief the <agent> was given names the issue tool

      Examples:
        | stage                              | agent         |
        | Understand                         | agent         |
        | Specify                            | agent         |
        | Red                                | agent         |
        | Green                              | agent         |
        | Self-review                        | self-reviewer |
        | Open PR                            | agent         |
        | PR review                          | PR reviewer   |
        | Address                            | addresser     |
        | the base merge's conflict pass     | agent         |

    @ac-3 @engine
    Scenario Outline: The agent that fixes a review's findings in <stage> has the issue tool too
      Given a cell whose run has reached <stage>
      And the first review of <stage> reports a finding to fix
      When the cell calls the agent that fixes the finding in <stage>
      Then the issue tool is among the tools the fixing agent can use
      And the brief the fixing agent was given names the issue tool

      Examples:
        | stage       |
        | Self-review |
        | PR review   |
