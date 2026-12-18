@pbi-917
Feature: The Retro files nothing for a problem in the item's code that a later stage of the same run already fixed
  Since #452 a Retro files a retro PBI, or comments on one, for each mistake or inefficiency it finds in an item's run.
  A problem about the item's own feature files or code goes to the item's repo, and a problem about the factory's
  process goes to the factory's repo. The Retro reads the run's records stage by stage. When a later stage changed
  what an earlier one made, the Retro can still file the earlier stage's problem. A feature change can rewrite a
  locked scenario after Specify, or an address round can fix code a review flagged. Either way the retro PBI asks for
  work `main` doesn't need, and a reader can't find the problem in the merged code.
  With this item the Retro's prompt asks it to list only problems the run's merged result still has, and to leave out
  any that a later record shows fixed. A retro PBI about the item's feature files or code quotes the part of the merged
  diff it is about, so a reader can see the problem on `main`. A problem in the factory's process is still filed as it
  is today, such as a stage that cost a retry, even when the run went on to fix the item's code.
  Every scenario runs the factory against a fake board, fake repos and a fake Retro agent, so it needs no model and no
  network.

  Background:
    Given the factory's own repo is "acme/factory"
    And the factory's opt-in label is "factory"
    And "acme/factory" and "acme/shop" each already have a `retro` label

  Rule: The Retro is asked to list only problems the merged result still has, and to leave out any a later record shows fixed

    @ac-1
    Scenario: A run with a feature change gets a Retro prompt that asks only for problems the merged result still has
      Given a PBI "Checkout redesign", issue 120 in "acme/shop", whose run has these records:
        | stage          | record                       |
        | Specify        | Specify attempt 1 transcript |
        | Green          | Green attempt 1 transcript   |
        | Feature change | Feature change request 1     |
        | Green          | Green attempt 2 transcript   |
      And the feature change rewrote a scenario that Specify attempt 1 wrote
      When "Checkout redesign" closes as Done
      And the worker sweeps Retros
      Then the Retro's prompt asks it to list only problems the run's merged result still has
      And the Retro's prompt asks it to leave out any problem a later record shows fixed

    @ac-1
    Scenario: A run with an address round that fixed code a review flagged gets the same ask in its Retro prompt
      Given a PBI "Checkout redesign", issue 120 in "acme/shop", whose run has these records:
        | stage       | record                       |
        | Specify     | Specify attempt 1 transcript |
        | Green       | Green attempt 1 transcript   |
        | PR Review   | PR Review round 1 findings   |
        | Address     | Address attempt 1 transcript |
      And the address round changed the code that PR Review round 1 flagged in Green's work
      When "Checkout redesign" closes as Done
      And the worker sweeps Retros
      Then the Retro's prompt asks it to list only problems the run's merged result still has
      And the Retro's prompt asks it to leave out any problem a later record shows fixed

    @ac-1
    Scenario: The Retro's prompt lists the feature change among the run's records, after the Specify attempt it changed
      Given a PBI "Checkout redesign", issue 120 in "acme/shop", whose run has these records:
        | stage          | record                       |
        | Specify        | Specify attempt 1 transcript |
        | Green          | Green attempt 1 transcript   |
        | Feature change | Feature change request 1     |
      And the feature change rewrote a scenario that Specify attempt 1 wrote
      When "Checkout redesign" closes as Done
      And the worker sweeps Retros
      Then the Retro's prompt lists the record "Feature change request 1"
      And the Retro's prompt lists "Feature change request 1" after "Specify attempt 1 transcript"

    @ac-1
    Scenario: The Retro's prompt lists the address round after the review round whose findings it answered
      Given a PBI "Checkout redesign", issue 120 in "acme/shop", whose run has these records:
        | stage       | record                       |
        | Green       | Green attempt 1 transcript   |
        | PR Review   | PR Review round 1 findings   |
        | Address     | Address attempt 1 transcript |
      And the address round changed the code that PR Review round 1 flagged in Green's work
      When "Checkout redesign" closes as Done
      And the worker sweeps Retros
      Then the Retro's prompt lists "Address attempt 1 transcript" after "PR Review round 1 findings"

    @ac-1
    Scenario: A run closed as Not Done after an address round gets the same ask in its Retro prompt
      Given a PBI "Checkout redesign", issue 120 in "acme/shop", whose run has these records:
        | stage       | record                       |
        | Green       | Green attempt 1 transcript   |
        | PR Review   | PR Review round 1 findings   |
        | Address     | Address attempt 1 transcript |
      And the address round changed the code that PR Review round 1 flagged in Green's work
      And "Checkout redesign" is at Human Review
      When the Product Owner closes "Checkout redesign" as Not Done
      And the worker sweeps Retros
      Then the Retro's prompt asks it to list only problems the run's merged result still has
      And the Retro's prompt asks it to leave out any problem a later record shows fixed

  Rule: A retro PBI about the item's feature files or code quotes the part of the merged diff it is about

    @ac-2
    Scenario: A retro PBI about the item's code quotes the lines of the merged diff it is about
      Given a PBI "Checkout redesign", issue 120 in "acme/shop", whose run has these records:
        | stage   | record                       |
        | Specify | Specify attempt 1 transcript |
        | Green   | Green attempt 1 transcript   |
      And the merged diff of "Checkout redesign" adds the line "const total = price * qty" to "src/cart.ts"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                 | kind    | stage | record                     | about | part        |
        | Green left the cart total unrounded  | mistake | Green | Green attempt 1 transcript | code  | src/cart.ts |
      When "Checkout redesign" closes as Done
      And the worker sweeps Retros
      Then one retro PBI is filed in "acme/shop"
      And that retro PBI names the file "src/cart.ts"
      And that retro PBI quotes the line "const total = price * qty" from the merged diff

    @ac-2
    Scenario: A retro PBI about the item's feature files quotes the merged feature file's lines it is about
      Given a PBI "Checkout redesign", issue 120 in "acme/shop", whose run has these records:
        | stage   | record                       |
        | Specify | Specify attempt 1 transcript |
        | Green   | Green attempt 1 transcript   |
      And the merged diff of "Checkout redesign" adds the line "Then the cart shows a total" to "features/checkout.feature"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                     | kind    | stage   | record                       | about | part                      |
        | Specify left the total's currency untold | mistake | Specify | Specify attempt 1 transcript | code  | features/checkout.feature |
      When "Checkout redesign" closes as Done
      And the worker sweeps Retros
      Then one retro PBI is filed in "acme/shop"
      And that retro PBI names the file "features/checkout.feature"
      And that retro PBI quotes the line "Then the cart shows a total" from the merged diff

    @ac-2
    Scenario: A retro PBI quotes the code as it was merged, not as an earlier stage first wrote it
      Given a PBI "Checkout redesign", issue 120 in "acme/shop", whose run has these records:
        | stage       | record                       |
        | Green       | Green attempt 1 transcript   |
        | PR Review   | PR Review round 1 findings   |
        | Address     | Address attempt 1 transcript |
      And Green attempt 1 wrote the line "let total = price * qty" in "src/cart.ts"
      And the address round changed that line to "const total = price * qty"
      And the merged diff of "Checkout redesign" adds the line "const total = price * qty" to "src/cart.ts"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                 | kind    | stage | record                     | about | part        |
        | Green left the cart total unrounded  | mistake | Green | Green attempt 1 transcript | code  | src/cart.ts |
      When "Checkout redesign" closes as Done
      And the worker sweeps Retros
      Then the retro PBI filed in "acme/shop" quotes the line "const total = price * qty" from the merged diff
      And the retro PBI filed in "acme/shop" doesn't quote the line "let total = price * qty"

    @ac-2
    Scenario: A retro PBI about code in the factory's own repo quotes the merged diff too
      Given a PBI "Floor heartbeat", issue 284 in "acme/factory", whose run has the record "Green attempt 1 transcript"
      And the merged diff of "Floor heartbeat" adds the line "setInterval(beat, 1000)" to "src/floor.ts"
      And the Retro agent replies with a Retro whose improvements are:
        | text                        | kind    | stage | record                     | about | part         |
        | Green left a worker ticking | mistake | Green | Green attempt 1 transcript | code  | src/floor.ts |
      When "Floor heartbeat" closes as Done
      And the worker sweeps Retros
      Then one retro PBI is filed in "acme/factory"
      And that retro PBI quotes the line "setInterval(beat, 1000)" from the merged diff

    @ac-2
    Scenario: A comment on an open retro PBI that covers a code problem quotes the merged diff too
      Given a PBI "Checkout redesign", issue 120 in "acme/shop", whose run has these records:
        | stage | record                     |
        | Green | Green attempt 1 transcript |
      And the merged diff of "Checkout redesign" adds the line "const total = price * qty" to "src/cart.ts"
      And "acme/shop" has an open issue 300 "Cart totals go unrounded" with the label "retro"
      And issue 300 covers the problem "Green left the cart total unrounded"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                 | kind    | stage | record                     | about | part        |
        | Green left the cart total unrounded  | mistake | Green | Green attempt 1 transcript | code  | src/cart.ts |
      When "Checkout redesign" closes as Done
      And the worker sweeps Retros
      Then issue 300 in "acme/shop" gets one comment
      And that comment quotes the line "const total = price * qty" from the merged diff

    @ac-2 @regression
    Scenario: A retro PBI about the factory's process quotes no part of the item's merged diff
      Given a PBI "Checkout redesign", issue 120 in "acme/shop", whose run has these records:
        | stage   | record                       |
        | Specify | Specify attempt 1 transcript |
        | Green   | Green attempt 1 transcript   |
      And the merged diff of "Checkout redesign" adds the line "const total = price * qty" to "src/cart.ts"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage   | record                       | about   | part |
        | Specify wrote a scenario that passed at Red | mistake | Specify | Specify attempt 1 transcript | process |      |
      When "Checkout redesign" closes as Done
      And the worker sweeps Retros
      Then one retro PBI is filed in "acme/factory"
      And that retro PBI doesn't quote the line "const total = price * qty"

  Rule: A problem in the factory's process is filed as today, even when the run went on to fix the item's code

    @ac-3
    Scenario: The Retro's prompt asks it to keep listing process problems, such as a stage that cost a retry, even when the code was fixed
      Given a PBI "Checkout redesign", issue 120 in "acme/shop", whose run has these records:
        | stage | record                     |
        | Green | Green attempt 1 transcript |
        | Green | Green attempt 1 CI failure |
        | Green | Green attempt 2 transcript |
      And Green attempt 2 fixed the code whose tests failed in CI
      When "Checkout redesign" closes as Done
      And the worker sweeps Retros
      Then the Retro's prompt asks it to still list a problem in the factory's process, such as a stage that cost a retry, when a later record shows the item's code fixed

    @ac-3 @regression
    Scenario: A stage that cost a retry is filed in the factory's repo, though the next attempt fixed the item's code
      Given a PBI "Checkout redesign", issue 120 in "acme/shop", whose run has these records:
        | stage | record                     |
        | Green | Green attempt 1 transcript |
        | Green | Green attempt 1 CI failure |
        | Green | Green attempt 2 transcript |
      And Green attempt 2 fixed the code whose tests failed in CI
      And the Retro agent replies with a Retro whose improvements are:
        | text                                                       | kind         | stage | record                     | about   |
        | Green pushed without running the tests, so CI sent it back | inefficiency | Green | Green attempt 1 CI failure | process |
      When "Checkout redesign" closes as Done
      And the worker sweeps Retros
      Then one retro PBI is filed in "acme/factory"
      And that retro PBI describes "Green pushed without running the tests, so CI sent it back"
      And that retro PBI links back to issue 120 in "acme/shop"
      And no retro PBI is filed in "acme/shop"

    @ac-3 @regression
    Scenario: A review round that cost an address round is filed in the factory's repo, though the address round fixed the code
      Given a PBI "Checkout redesign", issue 120 in "acme/shop", whose run has these records:
        | stage       | record                       |
        | Green       | Green attempt 1 transcript   |
        | PR Review   | PR Review round 1 findings   |
        | Address     | Address attempt 1 transcript |
      And the address round changed the code that PR Review round 1 flagged in Green's work
      And the Retro agent replies with a Retro whose improvements are:
        | text                                                          | kind         | stage | record                     | about   |
        | Green missed what PR Review flagged, costing an address round | inefficiency | Green | Green attempt 1 transcript | process |
      When "Checkout redesign" closes as Done
      And the worker sweeps Retros
      Then one retro PBI is filed in "acme/factory"
      And that retro PBI describes "Green missed what PR Review flagged, costing an address round"

    @ac-3 @regression
    Scenario: A process problem covered by an open retro PBI in the factory's repo still gets a comment, though the run fixed the code
      Given a PBI "Checkout redesign", issue 120 in "acme/shop", whose run has these records:
        | stage | record                     |
        | Green | Green attempt 1 transcript |
        | Green | Green attempt 1 CI failure |
        | Green | Green attempt 2 transcript |
      And Green attempt 2 fixed the code whose tests failed in CI
      And "acme/factory" has an open issue 77 "Green pushes without running the tests" with the label "retro"
      And issue 77 covers the problem "Green pushed without running the tests, so CI sent it back"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                                       | kind         | stage | record                     | about   |
        | Green pushed without running the tests, so CI sent it back | inefficiency | Green | Green attempt 1 CI failure | process |
      When "Checkout redesign" closes as Done
      And the worker sweeps Retros
      Then issue 77 in "acme/factory" gets one comment
      And no retro PBI is filed in "acme/factory"
