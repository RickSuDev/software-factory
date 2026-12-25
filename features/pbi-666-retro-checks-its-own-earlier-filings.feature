@pbi-666
Feature: A Retro checks its own earlier filings before it files, so one Retro doesn't file the same problem twice
  Since #452 a Retro files a retro PBI for each mistake or inefficiency under "What can be improved", or comments on
  an open issue that already covers the problem. Before it files, it asks which issues in the repo cover the problem.
  Today it leaves out every issue the same Retro filed for its other improvements. So when two improvements of one
  Retro describe the same problem, as when Green and Self Review each missed the same lint rule, the Retro files two
  retro PBIs for that one problem.
  With this item the Retro's own earlier filings count too. When a later improvement has the same problem as one the
  Retro has already filed, the Retro comments on that retro PBI with the later improvement's stage and record, and
  files nothing new. Improvements with different problems still each get their own retro PBI. A filing that stopped
  after filing a retro PBI but before recording it still finds that PBI by its hidden marker when the sweep runs
  again, and files and comments nothing new for that improvement. The issue of the item the Retro is on is still
  never weighed, even while it is open.
  Every scenario runs the factory against a fake board, fake repos and a fake Retro agent, so it needs no model and
  no network.

  Background:
    Given the factory's own repo is "acme/factory"
    And the factory's opt-in label is "factory"
    And a PBI "Checkout redesign", issue 120 in "acme/shop", whose run has these records:
      | stage       | record                       |
      | Specify     | Specify attempt 1 transcript |
      | Green       | Green attempt 1 transcript   |
      | Self Review | Self Review round 1 findings |
    And "acme/factory" and "acme/shop" each already have a `retro` label

  Rule: A later improvement with the same problem as one the Retro already filed gets a comment on that retro PBI

    @ac-1
    Scenario: Two improvements with the same problem file one retro PBI, and the second becomes a comment on it
      Given no issue in "acme/shop" covers the problem "Green broke the lint rule it was told about"
      And the problem "Self Review let a lint break through" is the same problem as "Green broke the lint rule it was told about"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage       | record                       | about |
        | Green broke the lint rule it was told about | mistake | Green       | Green attempt 1 transcript   | code  |
        | Self Review let a lint break through        | mistake | Self Review | Self Review round 1 findings | code  |
      When "Checkout redesign" closes as Done
      Then one retro PBI is filed in "acme/shop"
      And the retro PBI filed in "acme/shop" describes "Green broke the lint rule it was told about"
      And that retro PBI gets one comment
      And that comment describes "Self Review let a lint break through" in the Self Review stage
      And that comment names the record "Self Review round 1 findings"
      And that comment links back to issue 120 in "acme/shop"

    @ac-1
    Scenario: A process problem raised twice in one Retro files one retro PBI in the factory's repo and comments on it
      Given no issue in "acme/factory" covers the problem "Specify wrote a scenario that passed at Red"
      And the problem "Red accepted a scenario that already passed" is the same problem as "Specify wrote a scenario that passed at Red"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage   | record                       | about   |
        | Specify wrote a scenario that passed at Red | mistake | Specify | Specify attempt 1 transcript | process |
        | Red accepted a scenario that already passed | mistake | Green   | Green attempt 1 transcript   | process |
      When "Checkout redesign" closes as Done
      Then one retro PBI is filed in "acme/factory"
      And that retro PBI gets one comment
      And that comment describes "Red accepted a scenario that already passed" in the Green stage
      And that comment names the record "Green attempt 1 transcript"

    @ac-1
    Scenario: Three improvements with the same problem file one retro PBI and two comments, each naming its own stage and record
      Given no issue in "acme/shop" covers the problem "Green broke the lint rule it was told about"
      And the problem "Self Review let a lint break through" is the same problem as "Green broke the lint rule it was told about"
      And the problem "Specify never named the lint rule" is the same problem as "Green broke the lint rule it was told about"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage       | record                       | about |
        | Green broke the lint rule it was told about | mistake | Green       | Green attempt 1 transcript   | code  |
        | Self Review let a lint break through        | mistake | Self Review | Self Review round 1 findings | code  |
        | Specify never named the lint rule           | mistake | Specify     | Specify attempt 1 transcript | code  |
      When "Checkout redesign" closes as Done
      Then one retro PBI is filed in "acme/shop"
      And that retro PBI gets 2 comments
      And one comment on that retro PBI describes "Self Review let a lint break through" in the Self Review stage and names the record "Self Review round 1 findings"
      And one comment on that retro PBI describes "Specify never named the lint rule" in the Specify stage and names the record "Specify attempt 1 transcript"

    @ac-1
    Scenario: The retro PBI for the first improvement gets no comment for that first improvement
      Given no issue in "acme/shop" covers the problem "Green broke the lint rule it was told about"
      And the problem "Self Review let a lint break through" is the same problem as "Green broke the lint rule it was told about"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage       | record                       | about |
        | Green broke the lint rule it was told about | mistake | Green       | Green attempt 1 transcript   | code  |
        | Self Review let a lint break through        | mistake | Self Review | Self Review round 1 findings | code  |
      When "Checkout redesign" closes as Done
      Then one retro PBI is filed in "acme/shop"
      And no comment on that retro PBI describes "Green broke the lint rule it was told about"

    @ac-1
    Scenario: The Retro's page shows both improvements going to the one retro PBI, the first filed and the second commented on
      Given no issue in "acme/shop" covers the problem "Green broke the lint rule it was told about"
      And the problem "Self Review let a lint break through" is the same problem as "Green broke the lint rule it was told about"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage       | record                       | about |
        | Green broke the lint rule it was told about | mistake | Green       | Green attempt 1 transcript   | code  |
        | Self Review let a lint break through        | mistake | Self Review | Self Review round 1 findings | code  |
      When "Checkout redesign" closes as Done
      Then one retro PBI is filed in "acme/shop"
      And the Retro of "Checkout redesign" records "Green broke the lint rule it was told about" as filed as that retro PBI
      And the Retro of "Checkout redesign" records "Self Review let a lint break through" as commented on that retro PBI

    @ac-1
    Scenario: A Retro with two same-problem improvements that the factory handles a second time adds no second PBI or comment
      Given no issue in "acme/shop" covers the problem "Green broke the lint rule it was told about"
      And the problem "Self Review let a lint break through" is the same problem as "Green broke the lint rule it was told about"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage       | record                       | about |
        | Green broke the lint rule it was told about | mistake | Green       | Green attempt 1 transcript   | code  |
        | Self Review let a lint break through        | mistake | Self Review | Self Review round 1 findings | code  |
      When "Checkout redesign" closes as Done
      And the factory handles the Retro of "Checkout redesign" a second time
      Then one retro PBI is filed in "acme/shop"
      And that retro PBI gets one comment

  Rule: Improvements whose problems differ each get their own retro PBI, as today

    @ac-2 @regression
    Scenario: Two improvements with different problems file one retro PBI each, and neither gets a comment
      Given no issue in "acme/shop" covers the problem "Green broke the lint rule it was told about"
      And no issue in "acme/shop" covers the problem "Green left a failing test skipped"
      And the problem "Green left a failing test skipped" is a different problem from "Green broke the lint rule it was told about"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
        | Green left a failing test skipped           | mistake | Green | Green attempt 1 transcript | code  |
      When "Checkout redesign" closes as Done
      Then 2 retro PBIs are filed in "acme/shop"
      And one retro PBI filed in "acme/shop" describes "Green broke the lint rule it was told about"
      And one retro PBI filed in "acme/shop" describes "Green left a failing test skipped"
      And no retro PBI filed in "acme/shop" gets a comment

    @ac-2 @regression
    Scenario: A process problem and a code problem that differ are each filed in their own repo
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                          | kind         | stage       | record                       | about   |
        | Green broke the lint rule it was told about   | mistake      | Green       | Green attempt 1 transcript   | code    |
        | Self Review re-read files it had already read | inefficiency | Self Review | Self Review round 1 findings | process |
      When "Checkout redesign" closes as Done
      Then one retro PBI is filed in "acme/shop"
      And one retro PBI is filed in "acme/factory"
      And no retro PBI filed in "acme/shop" gets a comment
      And no retro PBI filed in "acme/factory" gets a comment

  Rule: A filing that stopped after filing a retro PBI but before recording it finds that PBI by its marker

    @ac-3 @regression
    Scenario: The sweep runs again after a stop between filing and recording, and files and comments nothing new
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the worker will stop after it files the first retro PBI in "acme/shop" and before it records that filing
      When "Checkout redesign" closes as Done
      And the time comes to try the Retro's filing again
      Then one retro PBI is filed in "acme/shop"
      And that retro PBI gets no comment
      And the Retro of "Checkout redesign" records "Green broke the lint rule it was told about" as filed as that retro PBI

    @ac-3
    Scenario: After a stop, the found retro PBI gets no comment for its own improvement and one for the later same-problem improvement
      Given no issue in "acme/shop" covers the problem "Green broke the lint rule it was told about"
      And the problem "Self Review let a lint break through" is the same problem as "Green broke the lint rule it was told about"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage       | record                       | about |
        | Green broke the lint rule it was told about | mistake | Green       | Green attempt 1 transcript   | code  |
        | Self Review let a lint break through        | mistake | Self Review | Self Review round 1 findings | code  |
      And the worker will stop after it files the first retro PBI in "acme/shop" and before it records that filing
      When "Checkout redesign" closes as Done
      And the time comes to try the Retro's filing again
      Then one retro PBI is filed in "acme/shop"
      And that retro PBI gets one comment
      And that comment describes "Self Review let a lint break through" in the Self Review stage
      And no comment on that retro PBI describes "Green broke the lint rule it was told about"

    @ac-3 @regression
    Scenario: After a stop, a later improvement with a different problem still gets its own retro PBI
      Given no issue in "acme/shop" covers the problem "Green broke the lint rule it was told about"
      And no issue in "acme/shop" covers the problem "Green left a failing test skipped"
      And the problem "Green left a failing test skipped" is a different problem from "Green broke the lint rule it was told about"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
        | Green left a failing test skipped           | mistake | Green | Green attempt 1 transcript | code  |
      And the worker will stop after it files the first retro PBI in "acme/shop" and before it records that filing
      When "Checkout redesign" closes as Done
      And the time comes to try the Retro's filing again
      Then 2 retro PBIs are filed in "acme/shop"
      And no retro PBI filed in "acme/shop" gets a comment

  Rule: The issue of the item the Retro is on is never weighed, even while it is open

    @ac-4 @regression
    Scenario: A Retro on an item closed Not Done doesn't weigh the item's own open issue, and files a retro PBI
      Given "Checkout redesign" is at Human Review
      And issue 120 in "acme/shop" covers the problem "Green broke the lint rule it was told about"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      When the Product Owner closes "Checkout redesign" as Not Done
      Then issue 120 in "acme/shop" stays open
      And issue 120 in "acme/shop" isn't among the issues the factory weighs for "Green broke the lint rule it was told about"
      And issue 120 in "acme/shop" gets no comment
      And one retro PBI is filed in "acme/shop"

    @ac-4
    Scenario: With the item's own issue open, two same-problem improvements file one retro PBI and comment on it, not on the item's issue
      Given "Checkout redesign" is at Human Review
      And issue 120 in "acme/shop" covers the problem "Green broke the lint rule it was told about"
      And issue 120 in "acme/shop" covers the problem "Self Review let a lint break through"
      And the problem "Self Review let a lint break through" is the same problem as "Green broke the lint rule it was told about"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage       | record                       | about |
        | Green broke the lint rule it was told about | mistake | Green       | Green attempt 1 transcript   | code  |
        | Self Review let a lint break through        | mistake | Self Review | Self Review round 1 findings | code  |
      When the Product Owner closes "Checkout redesign" as Not Done
      Then one retro PBI is filed in "acme/shop"
      And that retro PBI gets one comment
      And issue 120 in "acme/shop" isn't among the issues the factory weighs for "Self Review let a lint break through"
      And issue 120 in "acme/shop" gets no comment
