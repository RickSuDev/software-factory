@pbi-938
Feature: A retro PBI's merged-diff quote focuses on a line of text the Retro copied when it gave no line numbers
  Since #917 a retro PBI, or a comment on an open one, about an item's code quotes the part of the merged diff it is
  about. The Retro can name the lines the problem is on, and the quote then shows those lines. When it can't give line
  numbers, the quote starts from the top of the file and is cut at its longest length, so a problem far down a long new
  file isn't in it.
  With this item the Retro can give a match instead: the text of one line of the file, copied as merged. The quote then
  shows that line with the lines around it, and names its line number. Line numbers the merged diff holds still come
  first, and a match the file's part of the diff doesn't hold changes nothing.
  Every scenario runs the factory against a fake board, fake repos and a fake Retro agent, so it needs no model and no
  network.

  Background:
    Given the factory's own repo is "acme/factory"
    And the factory's opt-in label is "factory"
    And "acme/factory" and "acme/shop" each already have a `retro` label
    And a PBI "Checkout redesign", issue 120 in "acme/shop", whose run has these records:
      | stage   | record                       |
      | Specify | Specify attempt 1 transcript |
      | Green   | Green attempt 1 transcript   |
    And the merged diff of "Checkout redesign" adds the new file "features/checkout.feature" with 167 lines, each reading "step" and its line number
    And line 140 of the new file "features/checkout.feature" reads "Then the cart shows a total" instead

  Rule: A match alone focuses the quote on the line that holds its text

    @ac-1
    Scenario: A retro PBI quotes the matched line with three lines on each side, and names it
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                     | kind    | stage   | record                       | about | part                      | match                       |
        | Specify left the total's currency untold | mistake | Specify | Specify attempt 1 transcript | code  | features/checkout.feature | Then the cart shows a total |
      When "Checkout redesign" closes as Done
      And the worker sweeps Retros
      Then one retro PBI is filed in "acme/shop"
      And that retro PBI's quote holds lines 137 to 143 of "features/checkout.feature" and no other line of it
      And that retro PBI says its quote is around line 140

    @ac-1
    Scenario: A comment on an open retro PBI that covers the problem quotes the matched line the same way
      Given "acme/shop" has an open issue 300 "Totals name no currency" with the label "retro"
      And issue 300 covers the problem "Specify left the total's currency untold"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                     | kind    | stage   | record                       | about | part                      | match                       |
        | Specify left the total's currency untold | mistake | Specify | Specify attempt 1 transcript | code  | features/checkout.feature | Then the cart shows a total |
      When "Checkout redesign" closes as Done
      And the worker sweeps Retros
      Then issue 300 in "acme/shop" gets one comment
      And that comment's quote holds lines 137 to 143 of "features/checkout.feature" and no other line of it
      And that comment says its quote is around line 140

  Rule: A match the file's part of the diff doesn't hold leaves the quote starting from the top of the file

    @ac-2 @regression
    Scenario: A match that no file in the merged diff holds
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                     | kind    | stage   | record                       | about | part                      | match                          |
        | Specify left the total's currency untold | mistake | Specify | Specify attempt 1 transcript | code  | features/checkout.feature | Then the cart shows a discount |
      When "Checkout redesign" closes as Done
      And the worker sweeps Retros
      Then one retro PBI is filed in "acme/shop"
      And that retro PBI's quote starts at line 1 of "features/checkout.feature"
      And that retro PBI names no line its quote is around

    @ac-2 @regression
    Scenario: A match that only another file in the merged diff holds
      Given the merged diff of "Checkout redesign" adds the line "const total = price * qty" to "src/cart.ts"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                     | kind    | stage   | record                       | about | part                      | match                     |
        | Specify left the total's currency untold | mistake | Specify | Specify attempt 1 transcript | code  | features/checkout.feature | const total = price * qty |
      When "Checkout redesign" closes as Done
      And the worker sweeps Retros
      Then one retro PBI is filed in "acme/shop"
      And that retro PBI's quote starts at line 1 of "features/checkout.feature"
      And that retro PBI names no line its quote is around
      And that retro PBI doesn't quote the line "const total = price * qty"

  Rule: Lines the diff holds come before a match

    @ac-3 @regression
    Scenario: A problem with both lines and a match is quoted at its lines
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                     | kind    | stage   | record                       | about | part                      | lines | match                       |
        | Specify left the total's currency untold | mistake | Specify | Specify attempt 1 transcript | code  | features/checkout.feature | 90-92 | Then the cart shows a total |
      When "Checkout redesign" closes as Done
      And the worker sweeps Retros
      Then one retro PBI is filed in "acme/shop"
      And that retro PBI's quote holds lines 87 to 95 of "features/checkout.feature" and no other line of it
      And that retro PBI says its quote is around lines 90 to 92

  Rule: Only a code problem keeps its match

    @ac-4
    Scenario: The factory keeps a code problem's match and leaves a process problem's off, with its part and lines
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage   | record                       | about   | part                      | lines | match                       |
        | Specify left the total's currency untold    | mistake | Specify | Specify attempt 1 transcript | code    | features/checkout.feature |       | Then the cart shows a total |
        | Specify wrote a scenario that passed at Red | mistake | Specify | Specify attempt 1 transcript | process | features/checkout.feature | 140   | Then the cart shows a total |
      When "Checkout redesign" closes as Done
      And the worker sweeps Retros
      Then the recorded Retro of "Checkout redesign" keeps the match "Then the cart shows a total" for the problem "Specify left the total's currency untold"
      And the recorded Retro of "Checkout redesign" keeps no match, part or lines for the problem "Specify wrote a scenario that passed at Red"
