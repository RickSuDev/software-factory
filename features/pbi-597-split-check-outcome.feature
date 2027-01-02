@pbi-597
Feature: Each split check keeps what came of it, and Run detail shows it
  When the readiness judge finds an item too big for one Sprint, the factory runs a split check: it asks the
  coding model to split the item into children, and checks the proposal. The check's row in the item's readiness
  record holds only what it spent, so nobody reading the item later can see what was proposed, or why the
  proposal was turned down. With this item the row also holds what came of the check: the title of each proposed
  child, or the reason the proposal was rejected, or that no split was proposed. Run detail shows it on that
  check's own row of the Readiness checks table. It isn't a judge's verdict, so the row's Verdict cell stays
  empty, as #348 settled. When a split check runs, how it decides and what the factory does next don't change.

  Background:
    Given item "597" titled "Checkout redesign" is an issue in the repo "acme/shop"
    And the split-checked item has these acceptance criteria:
      | index | text                                     |
      | 1     | A shopper can pay by card                |
      | 2     | A shopper can pay by bank transfer       |
      | 3     | A failed payment shows the reason        |
      | 4     | A receipt is emailed after every payment |
    And the readiness judge finds the item oversized each time it checks it

  Rule: A split check that proposes children keeps the title of each one

    @ac-1
    Scenario: The row holds every proposed child's title beside what the check spent
      Given the coding model will answer the split check with this split:
        | child | title            | criteria | needs |
        | 1     | Card payments    | 1, 3     |       |
        | 2     | Bank transfers   | 2        | 1     |
        | 3     | Payment receipts | 4        | 1, 2  |
      When the item's readiness check ends
      Then the split check's row in the readiness record holds these proposed children, in order:
        | title            |
        | Card payments    |
        | Bank transfers   |
        | Payment receipts |
      And that row still holds the model, effort, tokens and cost of the split check
      And that row holds no rejection reason
      And that row doesn't say that no split was proposed

    @ac-1
    Scenario: The row holds the proposed titles even when the factory doesn't file the split
      Given the coding model will answer the split check with this split:
        | child | title          | criteria | needs |
        | 1     | Card payments  | 1, 3     |       |
        | 2     | Other payments | 2, 4     | 1     |
      And the proposed child "Other payments" fails the repo's dor.md before and after its one rewrite
      When the item's readiness check ends
      Then the split check's row in the readiness record holds these proposed children, in order:
        | title          |
        | Card payments  |
        | Other payments |
      And the factory has filed no child of the item

  Rule: A split check whose proposal is rejected keeps the reason

    @ac-2
    Scenario Outline: The row holds the reason the proposal was rejected
      Given the coding model will answer the split check with a split that <fault>
      When the item's readiness check ends
      Then the split check's row in the readiness record holds the rejection reason "<reason>"
      And that row holds no proposed child
      And that row doesn't say that no split was proposed

      Examples:
        | fault                               | reason                                      |
        | has 5 children                      | it must have 2 to 4 children, not 5         |
        | gives its second child no title     | child 2 has no title                        |
        | gives criterion 4 to no child       | criterion 4 goes to no child                |
        | gives criterion 3 to two children   | criterion 3 goes to more than one child     |
        | has its second child need its third | child 2 needs child 3, which comes after it |

  Rule: A split check that proposes no split says so

    @ac-3
    Scenario Outline: The row says no split was proposed
      Given the coding model will answer the split check with <answer>
      When the item's readiness check ends
      Then the split check's row in the readiness record says that no split was proposed
      And that row holds no proposed child

      Examples:
        | answer                                     |
        | the words "I can't split this item"        |
        | a split that has an empty list of children |

    @ac-3
    Scenario: A split check the coding model never answered doesn't read as no split
      Given the coding model's run will fail during the split check
      When the item's readiness check ends
      Then the split check's row in the readiness record says that the coding model gave no answer
      And that row doesn't say that no split was proposed
      And that row holds no proposed child

  Rule: Run detail shows each split check's own outcome on that check's row

    @ac-4
    Scenario: A rejected proposal and a later accepted one each show on their own row
      Given the item's first readiness check ran a split check whose proposal was rejected because "criterion 4 goes to no child"
      And the item's text then changed
      And the item's second readiness check ran a split check that proposed the children "Card payments" and "Bank transfers"
      When Run detail is viewed for the split-checked item
      Then the first split check's row on Run detail shows the rejection reason "criterion 4 goes to no child"
      And the first split check's row on Run detail doesn't show "Card payments" or "Bank transfers"
      And the second split check's row on Run detail shows the proposed children "Card payments" and "Bank transfers"
      And the second split check's row on Run detail doesn't show "criterion 4 goes to no child"
      And both split checks' rows on Run detail have an empty Verdict cell

    @ac-4
    Scenario: A check that proposed no split and a later rejected proposal each show on their own row
      Given the item's first readiness check ran a split check that proposed no split
      And the item's text then changed
      And the item's second readiness check ran a split check whose proposal was rejected because "child 2 has no title"
      When Run detail is viewed for the split-checked item
      Then the first split check's row on Run detail says that no split was proposed
      And the first split check's row on Run detail doesn't show "child 2 has no title"
      And the second split check's row on Run detail shows the rejection reason "child 2 has no title"
      And the second split check's row on Run detail doesn't say that no split was proposed

    @ac-4
    Scenario: A check the coding model never answered and the one that asked again each show on their own row
      Given the item's first readiness check ran a split check that the coding model never answered
      And the item's second readiness check ran a split check that proposed the children "Card payments" and "Bank transfers"
      When Run detail is viewed for the split-checked item
      Then the first split check's row on Run detail says that the coding model gave no answer
      And the first split check's row on Run detail doesn't say that no split was proposed
      And the second split check's row on Run detail shows the proposed children "Card payments" and "Bank transfers"

  Rule: Run detail claims no split outcome for a row that holds none

    @ac-4 @regression
    Scenario: A split check recorded before outcomes were kept claims no outcome
      Given the item has a split check recorded with its spend and no outcome
      When Run detail is viewed for the split-checked item
      Then Run detail lists that split check with what it spent
      And that split check's row on Run detail doesn't say that no split was proposed

    @ac-4 @regression
    Scenario: A call that rewrote a proposed child isn't shown as a split check that proposed nothing
      Given the item's readiness check proposed a split and then asked the coding model to rewrite the child "Bank transfers"
      When Run detail is viewed for the split-checked item
      Then Run detail lists the rewrite call with what it spent
      And the rewrite call's row on Run detail doesn't say that no split was proposed
