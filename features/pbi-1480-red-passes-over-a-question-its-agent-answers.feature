@pbi-1480
Feature: Red passes when the only question in its agent's last message is one the agent answers itself
  When Red's agent finishes, the factory reads its last message to see whether it asked the owner something (#820).
  Today a question the agent answers itself, such as the heading "**Can they pass?** Yes.", counts as a question to
  the owner. Finished work then counts as a failed attempt, the item waits in Needs input, and Red runs again. That
  happened to #413, #1533 and #371.
  With this item, a question the agent answers itself right after asking it asks the owner nothing, unless it asks the
  owner to choose, confirm or allow something. The answer needs no "Yes" or "No" first. A question the agent leaves
  open still goes to the owner, and so does a line that starts "QUESTION:", whatever follows it.
  The scenarios run the cell engine against a fake control plane, a fake agent, a fake repo host, a fake shell and a
  fake clock. In every scenario the report holds a red verdict for each scenario Red expects, so only the agent's last
  message decides. The scenarios of what must keep going to the owner are tagged @regression, since each holds today.

  Background:
    Given a run for item 482 whose scenarios were signed off
    And the repo's "bdd.report" is "reports/cucumber.ndjson"
    And Red expects item 482's scenarios "Totals add up", "Refunds show negative" and "Tax rounds half up"

  Rule: A question the agent answers itself right after asking it doesn't stop Red

    @ac-1
    Scenario: A question answered in the next sentence passes Red
      Given at Red, bdd.run writes a report during the attempt that holds a red verdict for "Totals add up", "Refunds show negative" and "Tax rounds half up"
      And Red's agent ends each attempt with this message:
        """
        Step definitions are in place; the scenarios fail on their Then. Why does it fail? Because the stub returns an empty list.
        """
      When Red's gate runs
      Then Red passes
      And the item does not move to Needs input

    @ac-1
    Scenario: Two questions, each answered right after it, pass Red
      Given at Red, bdd.run writes a report during the attempt that holds a red verdict for "Totals add up", "Refunds show negative" and "Tax rounds half up"
      And Red's agent ends each attempt with this message:
        """
        Step definitions are in place; the scenarios fail on their Then. Why does it fail? Because the stub returns an empty list.

        **Can they pass?** Yes. A throwaway implementation made all three pass, and I discarded it.
        """
      When Red's gate runs
      Then Red passes
      And the item does not move to Needs input

  Rule: A bold heading the agent answers on the same line doesn't stop Red, with or without a "Yes" or "No" first

    @ac-2
    Scenario Outline: A bold heading answered on the same line passes Red, as in <where it comes from>
      Given at Red, bdd.run writes a report during the attempt that holds a red verdict for "Totals add up", "Refunds show negative" and "Tax rounds half up"
      And Red's agent ends each attempt with this message:
        """
        Step definitions are in place; the scenarios fail on their Then.

        <heading and answer>
        """
      When Red's gate runs
      Then Red passes
      And the item does not move to Needs input

      Examples:
        | where it comes from | heading and answer                                                                                                                   |
        | #413's message      | **Can they go green?** Yes. A throwaway implementation made all 33 scenarios pass, and I reverted it before committing.              |
        | #371's message      | **Can they pass?** Yes. I wrote a throwaway implementation, ran the scenarios against it twice and all 31 passed, then discarded it. |
        | an answer of "No"   | **Do any pass already?** No. All three fail on their Then.                                                                           |

    @ac-3
    Scenario: #1533's bold heading in a list, answered without a "Yes", passes Red
      Given at Red, bdd.run writes a report during the attempt that holds a red verdict for "Totals add up", "Refunds show negative" and "Tax rounds half up"
      And Red's agent ends each attempt with this message:
        """
        Step definitions are in place; the scenarios fail on their Then.

        - **Can the steps pass?** I wrote a throwaway implementation, and all 30 scenarios passed against it. I then discarded it, so it isn't in the commit.
        """
      When Red's gate runs
      Then Red passes
      And the item does not move to Needs input

  Rule: A question that asks the owner to choose, confirm or allow something goes to the owner, even when the agent adds its own view

    @ac-4 @regression
    Scenario Outline: Asking the owner to <ask> and adding a view right after doesn't pass Red
      Given at Red, bdd.run writes a report during the attempt that holds a red verdict for "Totals add up", "Refunds show negative" and "Tax rounds half up"
      And Red's agent ends each attempt with this message:
        """
        <message>
        """
      When Red's gate runs
      Then Red does not pass
      And the item moves to Needs input
      And the item's question holds that message whole

      Examples:
        | ask              | message                                                                                 |
        | confirm a plan   | Should I stub the service? I think so, but please confirm.                              |
        | confirm a fact   | Can you confirm that the totals round half up? I believe they do.                       |
        | choose           | Which service should I stub, totals or refunds? I'd go with totals.                     |
        | allow something  | May I add a test-only route to the service? I'd say yes, since nothing else reaches it. |
        | allow it in bold | **Should I stub the totals service?** Yes, I think that's best.                         |

  Rule: A question the agent answers itself doesn't hide a later one it leaves open

    @ac-5 @regression
    Scenario: An open question after one answered in the next sentence goes to the owner with the whole message
      Given at Red, bdd.run writes a report during the attempt that holds a red verdict for "Totals add up", "Refunds show negative" and "Tax rounds half up"
      And Red's agent ends each attempt with this message:
        """
        Why does it fail? Because the stub returns an empty list.

        Where does the tax rate come from?
        """
      When Red's gate runs
      Then Red does not pass
      And the item moves to Needs input
      And the item's question holds that message whole

    @ac-5 @regression
    Scenario: An open question after an answered bold heading goes to the owner with the whole message
      Given at Red, bdd.run writes a report during the attempt that holds a red verdict for "Totals add up", "Refunds show negative" and "Tax rounds half up"
      And Red's agent ends each attempt with this message:
        """
        **Can they go green?** Yes. A throwaway implementation made all three scenarios pass.

        The spec gives two tax rates. Which one do the scenarios expect?
        """
      When Red's gate runs
      Then Red does not pass
      And the item moves to Needs input
      And the item's question holds that message whole

  Rule: A line that starts "QUESTION:" goes to the owner, whatever follows it

    @ac-6 @regression
    Scenario: A "QUESTION:" line followed by the agent's own recommendation doesn't pass Red
      Given at Red, bdd.run writes a report during the attempt that holds a red verdict for "Totals add up", "Refunds show negative" and "Tax rounds half up"
      And Red's agent ends each attempt with this message:
        """
        The step definitions are written.

        QUESTION: Does the tax rate come from the order or the customer? I recommend the order, since it holds the date.
        """
      When Red's gate runs
      Then Red does not pass
      And the item moves to Needs input
      And the item's question holds that message whole

    @ac-6 @regression
    Scenario: A "QUESTION:" line the agent answers itself doesn't pass Red
      Given at Red, bdd.run writes a report during the attempt that holds a red verdict for "Totals add up", "Refunds show negative" and "Tax rounds half up"
      And Red's agent ends each attempt with this message:
        """
        The step definitions are written.

        QUESTION: Why are there two tax rates? Because the spec gives one for each region. I recommend using both.
        """
      When Red's gate runs
      Then Red does not pass
      And the item moves to Needs input
      And the item's question holds that message whole
