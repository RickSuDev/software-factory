@pbi-1803
Feature: The Retro's prompt holds no credential from a last message, an answer or a feature change request
  The Retro reads the records of an item's run in its prompt, which says that [removed] marks a credential that was
  taken out. Today that is true of transcript digests and readiness checks only. An attempt's last message, the review
  findings taken from it, a question and its answer, and a feature change request with the owner's decision on it reach
  the prompt as they were written, credentials included.
  With this item, the factory takes the credentials out of each of those texts too, and does so before it cuts a long
  one, since half a token can no longer be told for one.
  In every scenario "the token" is a made-up one: "ghp_" followed by 36 letters. {token} stands for it in a text. The
  prompt's own instructions mention [removed], so each scenario looks for it in the record the text belongs to. No
  scenario needs a model or the network.

  Background:
    Given a closed item "Invoice export" whose records the Retro is about to read

  Rule: An attempt's last message reaches the prompt with its credentials taken out

    @ac-1
    Scenario: A token in an attempt's last message reads as [removed]
      Given the item's Green attempt 1 ended with the last message "I pushed with {token} and the tests pass"
      When the factory builds the Retro's prompt for the item
      Then the prompt's record "Green attempt 1 transcript" holds "I pushed with [removed] and the tests pass"
      And the prompt doesn't hold the token anywhere

    @ac-1
    Scenario: A token in a review's last message reads as [removed] in the review's findings too
      Given the item's PR Review attempt 1 ended with the last message "The README shows {token} in its example"
      When the factory builds the Retro's prompt for the item
      Then the prompt's record "PR Review attempt 1 transcript" holds "The README shows [removed] in its example"
      And the prompt's record "PR Review round 1 findings" holds "The README shows [removed] in its example"
      And the prompt doesn't hold the token anywhere

    @ac-1
    Scenario: Every token in a last message is taken out, not only the first
      Given the item's Green attempt 1 ended with the last message "I tried {token} first and then {token} again"
      When the factory builds the Retro's prompt for the item
      Then the prompt's record "Green attempt 1 transcript" holds "I tried [removed] first and then [removed] again"
      And the prompt doesn't hold the token anywhere

    @ac-1 @regression
    Scenario: A last message with no credential reaches the prompt as it was written
      Given the item's Green attempt 1 ended with the last message "I pushed the branch and the tests pass"
      When the factory builds the Retro's prompt for the item
      Then the prompt's record "Green attempt 1 transcript" holds "I pushed the branch and the tests pass"

  Rule: A question and its answer reach the prompt with their credentials taken out

    @ac-2
    Scenario: A token in the answer to a question reads as [removed]
      Given the item's question "Which account should the export use?" was answered with "Use {token} for now"
      When the factory builds the Retro's prompt for the item
      Then the prompt's record "Question 1" holds "Use [removed] for now"
      And the prompt's record "Question 1" holds "Which account should the export use?"
      And the prompt doesn't hold the token anywhere

    @ac-2
    Scenario: A token in the question itself reads as [removed]
      Given the item's question "May I keep using {token} here?" was answered with "No, ask for a new one"
      When the factory builds the Retro's prompt for the item
      Then the prompt's record "Question 1" holds "May I keep using [removed] here?"
      And the prompt's record "Question 1" holds "No, ask for a new one"
      And the prompt doesn't hold the token anywhere

  Rule: A feature change request and the owner's decision on it reach the prompt with their credentials taken out

    @ac-3
    Scenario Outline: A token in <where> of a feature change request reads as [removed]
      Given the item has a feature change request in which <where> is "Given the export signs in with {token} first"
      When the factory builds the Retro's prompt for the item
      Then the prompt's record "Feature change request 1" holds "Given the export signs in with [removed] first"
      And the prompt doesn't hold the token anywhere

      Examples:
        | where                                        |
        | the reason                                   |
        | a line it takes out                          |
        | a line it adds                               |
        | a line it keeps, next to one that it changes |

    @ac-3
    Scenario Outline: A token in what the owner said when they <decision> a feature change request reads as [removed]
      Given the item has a feature change request that the owner <decision> with the text "The export signs in with {token} now"
      When the factory builds the Retro's prompt for the item
      Then the prompt's record "Feature change request 1" holds "The export signs in with [removed] now"
      And the prompt doesn't hold the token anywhere

      Examples:
        | decision    |
        | approved    |
        | turned down |

  Rule: Credentials are taken out before a long text is cut, so no part of one is left at the cut

    @ac-4
    Scenario: A token that the cut would split leaves no part of itself in an attempt's last message
      Given the item's Green attempt 1 ended with a last message in which the token starts 10 characters before the point where the Retro cuts it
      When the factory builds the Retro's prompt for the item
      Then the prompt holds no part of the token, not even its first 4 characters
      And the prompt's record "Green attempt 1 transcript" holds "[removed]"

    @ac-4
    Scenario Outline: A token that the cut would split leaves no part of itself in <text>
      Given the item has <text> in which the token starts 10 characters before the point where the Retro cuts it
      When the factory builds the Retro's prompt for the item
      Then the prompt holds no part of the token, not even its first 4 characters
      And the prompt's record "<record>" holds "[removed]"

      Examples:
        | text                                             | record                     |
        | a PR Review attempt's findings                   | PR Review round 1 findings |
        | a question                                       | Question 1                 |
        | an answer to a question                          | Question 1                 |
        | a feature change request's reason                | Feature change request 1   |
        | a line that a feature change request adds        | Feature change request 1   |
        | the owner's decision on a feature change request | Feature change request 1   |
