@pbi-879
Feature: A Retro reads how its item closed, so it doesn't blame the factory for an item the owner closed by hand
  Since #451 every item that closes and ran a stage gets a Retro, which reads the records of the item's run and
  writes down what went well and what can be improved. The records hold each readiness check, stage attempt, review
  round, CI failure, question, CI re-run and feature change request, but nothing about the close itself. An item the
  owner closed by hand while it waited in SignOff looks, to the Retro, like an item the factory stalled on, so the
  Retro can blame the factory for work the owner chose to stop.
  With this item the records built for a Retro end with one close record. It names the event that closed the item, the
  state it left and the state it reached, when it closed, and who closed it: a person, or the factory. When a person
  closed the item's issue with a comment, the close record also carries that person's login and the comment's text.
  Every record a Retro got before this change is still there.
  Every scenario runs the factory against a fake board, fake repos and a fake Retro agent, so it needs no model and no
  network.

  Background:
    Given the factory's own repo is "acme/factory"
    And the factory's opt-in label is "factory"

  Rule: An item a person closed by hand gets a close record that names the withdrawal and says a person closed it

    @ac-1
    Scenario: An item the owner closes by hand while it waits in SignOff gets a close record naming the withdrawal
      Given a PBI "Dark mode", issue 130 in "acme/shop", whose run has these records:
        | stage   | record                       |
        | Specify | Specify attempt 1 transcript |
      And "Dark mode" waits in SignOff
      When the owner "maria" closes issue 130 in "acme/shop" at "2026-12-20T10:15:00Z"
      And the records for the Retro of "Dark mode" are built
      Then the records hold one close record
      And the close record names the event "withdrawn"
      And the close record says "Dark mode" went from "SignOff" to "Abandoned"
      And the close record says it closed at "2026-12-20T10:15:00Z"
      And the close record says a person closed it
      And the close record doesn't say the factory closed it

    @ac-1
    Scenario: The close record comes after every other record of the run
      Given a PBI "Dark mode", issue 130 in "acme/shop", whose run has these records:
        | stage   | record                       |
        | Specify | Specify attempt 1 transcript |
        | Specify | Specify attempt 2 transcript |
      And "Dark mode" waits in SignOff
      When the owner "maria" closes issue 130 in "acme/shop"
      And the records for the Retro of "Dark mode" are built
      Then the last of the records is the close record
      And the records hold every one of these records, in order:
        | stage   | record                       |
        | Specify | Specify attempt 1 transcript |
        | Specify | Specify attempt 2 transcript |

    @ac-1
    Scenario: An item the owner withdraws from SignOff by taking its label off gets a close record that a person closed it
      Given a PBI "Dark mode", issue 130 in "acme/shop", whose run has these records:
        | stage   | record                       |
        | Specify | Specify attempt 1 transcript |
      And "Dark mode" waits in SignOff
      When the owner "maria" takes the label "factory" off issue 130 in "acme/shop"
      And the records for the Retro of "Dark mode" are built
      Then the close record names the event "withdrawn"
      And the close record says "Dark mode" went from "SignOff" to "Abandoned"
      And the close record says a person closed it

    @ac-1
    Scenario: The Retro's prompt shows the close record, so the Retro reads that a person closed the item
      Given a PBI "Dark mode", issue 130 in "acme/shop", whose run has these records:
        | stage   | record                       |
        | Specify | Specify attempt 1 transcript |
      And "Dark mode" waits in SignOff
      When the owner "maria" closes issue 130 in "acme/shop" at "2026-12-20T10:15:00Z"
      And the worker sweeps Retros
      Then the Retro's prompt lists the close record of "Dark mode"
      And the Retro's prompt says "Dark mode" was withdrawn from "SignOff" to "Abandoned" by a person

  Rule: A person who closed the issue with a comment is named in the close record, with the comment's text

    @ac-2
    Scenario: An issue a person closes with a comment gives a close record with their login and the comment
      Given a PBI "Dark mode", issue 130 in "acme/shop", whose run has these records:
        | stage   | record                       |
        | Specify | Specify attempt 1 transcript |
      And "Dark mode" waits in SignOff
      When "maria" closes issue 130 in "acme/shop" with the comment "We dropped dark mode from this quarter's plan."
      And the records for the Retro of "Dark mode" are built
      Then the close record names the person "maria"
      And the close record carries the comment "We dropped dark mode from this quarter's plan."

    @ac-2
    Scenario: The comment is the one the person closed the issue with, not an earlier comment on the issue
      Given a PBI "Dark mode", issue 130 in "acme/shop", whose run has these records:
        | stage   | record                       |
        | Specify | Specify attempt 1 transcript |
      And "Dark mode" waits in SignOff
      And "devon" commented "Can we ship this before the holidays?" on issue 130 in "acme/shop"
      When "maria" closes issue 130 in "acme/shop" with the comment "Not needed any more."
      And the records for the Retro of "Dark mode" are built
      Then the close record names the person "maria"
      And the close record carries the comment "Not needed any more."
      And the close record doesn't carry the comment "Can we ship this before the holidays?"
      And the close record doesn't name the person "devon"

    @ac-2
    Scenario: An issue a person closes without a comment gives a close record with their login and no comment
      Given a PBI "Dark mode", issue 130 in "acme/shop", whose run has these records:
        | stage   | record                       |
        | Specify | Specify attempt 1 transcript |
      And "Dark mode" waits in SignOff
      When "maria" closes issue 130 in "acme/shop" with no comment
      And the records for the Retro of "Dark mode" are built
      Then the close record names the person "maria"
      And the close record carries no comment

  Rule: An item the factory closed itself gets a close record that names the event and says the factory closed it

    @ac-3
    Scenario: A sign-off that timed out gives a close record naming the timeout and saying the factory closed it
      Given a PBI "Dark mode", issue 130 in "acme/shop", whose run has these records:
        | stage   | record                       |
        | Specify | Specify attempt 1 transcript |
      And "Dark mode" waits in SignOff
      When the sign-off of "Dark mode" times out
      And the records for the Retro of "Dark mode" are built
      Then the records hold one close record
      And the close record names the event "timed_out"
      And the close record says "Dark mode" went from "SignOff" to "Abandoned"
      And the close record says the factory closed it
      And the close record doesn't say a person closed it
      And the close record names no person and carries no comment

    @ac-3
    Scenario: A question that timed out gives a close record naming the timeout and saying the factory closed it
      Given a PBI "Dark mode", issue 130 in "acme/shop", whose run has these records:
        | stage | record                     |
        | Green | Green attempt 1 transcript |
      And "Dark mode" waits in NeedsInput on a question Green asked
      When the question on "Dark mode" times out
      And the records for the Retro of "Dark mode" are built
      Then the close record names the event "timed_out"
      And the close record says "Dark mode" went from "NeedsInput" to "Abandoned"
      And the close record says the factory closed it

  Rule: An item that reached Done gets a close record naming the move to Done, and keeps every record it had

    @ac-4
    Scenario: An item that reaches Done gets a close record naming the transition to Done
      Given a PBI "Checkout redesign", issue 120 in "acme/shop", whose run has these records:
        | stage       | record                       |
        | Specify     | Specify attempt 1 transcript |
        | Green       | Green attempt 1 transcript   |
        | Self Review | Self Review round 1 findings |
      When "Checkout redesign" closes as Done
      And the records for the Retro of "Checkout redesign" are built
      Then the records hold one close record
      And the close record names the event "dod_verified"
      And the close record says "Checkout redesign" went from "Accepted" to "Done"
      And the close record says the factory closed it

    @ac-4
    Scenario: An item that reaches Done keeps every record it had before, with the close record added after them
      Given a PBI "Checkout redesign", issue 120 in "acme/shop", whose run has these records:
        | stage       | record                       |
        | Readiness   | Readiness check 1            |
        | Specify     | Specify attempt 1 transcript |
        | Green       | Green attempt 1 transcript   |
        | Green       | Green attempt 1 CI failure   |
        | Green       | Green attempt 2 transcript   |
        | Self Review | Self Review round 1 findings |
        | CI          | CI re-run of abc1234         |
      When "Checkout redesign" closes as Done
      And the records for the Retro of "Checkout redesign" are built
      Then the records hold every one of these records, in order:
        | stage       | record                       |
        | Readiness   | Readiness check 1            |
        | Specify     | Specify attempt 1 transcript |
        | Green       | Green attempt 1 transcript   |
        | Green       | Green attempt 1 CI failure   |
        | Green       | Green attempt 2 transcript   |
        | Self Review | Self Review round 1 findings |
        | CI          | CI re-run of abc1234         |
      And the last of the records is the close record
      And the close record says "Checkout redesign" went from "Accepted" to "Done"

    @ac-4 @regression
    Scenario: Every record a Retro got before this change is still built for an item that reached Done
      Given a PBI "Checkout redesign", issue 120 in "acme/shop", whose run has these records:
        | stage          | record                       |
        | Readiness      | Readiness check 1            |
        | Specify        | Specify attempt 1 transcript |
        | Green          | Green attempt 1 transcript   |
        | Feature change | Feature change request 1     |
        | Green          | Green attempt 2 transcript   |
        | PR Review      | PR Review round 1 findings   |
      When "Checkout redesign" closes as Done
      And the records for the Retro of "Checkout redesign" are built
      Then the records hold every one of these records, in order:
        | stage          | record                       |
        | Readiness      | Readiness check 1            |
        | Specify        | Specify attempt 1 transcript |
        | Green          | Green attempt 1 transcript   |
        | Feature change | Feature change request 1     |
        | Green          | Green attempt 2 transcript   |
        | PR Review      | PR Review round 1 findings   |
