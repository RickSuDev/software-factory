@pbi-1028
Feature: The Retro comments on a closed retro issue the owner closed as not planned, instead of filing the same problem again
  Since #452 the filing sweep turns each mistake or inefficiency a Retro lists into work. Since #547, when an open issue
  in the repo covers the problem, the factory comments on it with the new occurrence and a link back to the PBI the
  Retro was on, and files nothing. Otherwise it files a new retro PBI that links each closed `retro` issue covering the
  problem. That holds even when the owner closed the earlier retro issue as not planned. The owner already decided not
  to do that work, and the factory files the same problem again on every Retro that finds it.
  With this item the factory reads why each covering closed `retro` issue was closed. When no open issue covers the
  problem and the newest covering closed `retro` issue was closed as not planned, the factory comments on that issue
  with the new occurrence and a link back to the PBI the Retro was on. It files nothing, and the issue stays closed.
  When the newest one was closed as completed, or the repo records no close reason for it, the factory files a new
  retro PBI as it does today. An open issue that covers the problem still gets the comment first. Spec §5 "Retro PBIs"
  says so.
  In these scenarios a higher issue number is also the issue closed later, so "newest" means the same thing either way.
  Every scenario runs the factory against a fake board, fake repos and a fake Retro agent, so it needs no model and
  no network. The spec scenarios read the design spec on main.

  Background:
    Given the factory's own repo is "acme/factory"
    And the factory's opt-in label is "factory"
    And a PBI "Checkout redesign", issue 120 in "acme/shop", whose run has these records:
      | stage       | record                       |
      | Specify     | Specify attempt 1 transcript |
      | Green       | Green attempt 1 transcript   |
      | Self Review | Self Review round 1 findings |
    And "acme/factory" and "acme/shop" each already have a `retro` label

  Rule: When no open issue covers the problem and the newest covering closed retro issue was closed as not planned, that issue gets the comment and nothing is filed

    @ac-1
    Scenario: A closed retro issue closed as not planned gets a comment with the new occurrence and a link back, and nothing is filed
      Given "acme/shop" has a closed issue 250 "Green ignores lint rules it was told about" with the label "retro"
      And issue 250 in "acme/shop" was closed as not planned on 2026-10-01
      And issue 250 covers the problem "Green broke the lint rule it was told about"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      When "Checkout redesign" closes as Done
      Then issue 250 in "acme/shop" gets one comment
      And that comment describes "Green broke the lint rule it was told about" in the Green stage
      And that comment links back to issue 120 in "acme/shop"
      And no retro PBI is filed in "acme/shop"
      And issue 250 in "acme/shop" stays closed

    @ac-1
    Scenario: A process problem whose retro issue in the factory's repo was closed as not planned gets a comment there
      Given "acme/factory" has a closed issue 60 "Specify writes scenarios that pass at Red" with the label "retro"
      And issue 60 in "acme/factory" was closed as not planned on 2026-10-01
      And issue 60 covers the problem "Specify wrote a scenario that passed at Red"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage   | record                       | about   |
        | Specify wrote a scenario that passed at Red | mistake | Specify | Specify attempt 1 transcript | process |
      When "Checkout redesign" closes as Done
      Then issue 60 in "acme/factory" gets one comment
      And that comment links back to issue 120 in "acme/shop"
      And no retro PBI is filed in "acme/factory"
      And issue 60 in "acme/factory" stays closed

    @ac-1
    Scenario: The issue that gets the comment keeps its labels and its close reason
      Given "acme/shop" has a closed issue 250 "Green ignores lint rules it was told about" with the label "retro"
      And issue 250 in "acme/shop" was closed as not planned on 2026-10-01
      And issue 250 covers the problem "Green broke the lint rule it was told about"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      When "Checkout redesign" closes as Done
      Then issue 250 in "acme/shop" gets one comment
      And issue 250 in "acme/shop" carries only the label "retro"
      And issue 250 in "acme/shop" is still closed as not planned

    @ac-1
    Scenario: Of two covering issues both closed as not planned, only the newest gets the comment
      Given "acme/shop" has a closed issue 230 "Green skips lint" with the label "retro"
      And issue 230 in "acme/shop" was closed as not planned on 2026-08-01
      And issue 230 covers the problem "Green broke the lint rule it was told about"
      And "acme/shop" has a closed issue 250 "Green ignores lint rules it was told about" with the label "retro"
      And issue 250 in "acme/shop" was closed as not planned on 2026-10-01
      And issue 250 covers the problem "Green broke the lint rule it was told about"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      When "Checkout redesign" closes as Done
      Then issue 250 in "acme/shop" gets one comment
      And issue 230 in "acme/shop" gets no comment
      And no retro PBI is filed in "acme/shop"

    @ac-1
    Scenario: The newest covering issue was closed as not planned after an older one was closed as completed, so the newest gets the comment
      Given "acme/shop" has a closed issue 230 "Green skips lint" with the label "retro"
      And issue 230 in "acme/shop" was closed as completed on 2026-08-01
      And issue 230 covers the problem "Green broke the lint rule it was told about"
      And "acme/shop" has a closed issue 250 "Green ignores lint rules it was told about" with the label "retro"
      And issue 250 in "acme/shop" was closed as not planned on 2026-10-01
      And issue 250 covers the problem "Green broke the lint rule it was told about"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      When "Checkout redesign" closes as Done
      Then issue 250 in "acme/shop" gets one comment
      And issue 230 in "acme/shop" gets no comment
      And no retro PBI is filed in "acme/shop"

    @ac-1
    Scenario: One problem's retro issue was closed as not planned and another problem has none, so the factory comments on one and files the other
      Given "acme/shop" has a closed issue 250 "Green ignores lint rules it was told about" with the label "retro"
      And issue 250 in "acme/shop" was closed as not planned on 2026-10-01
      And issue 250 covers the problem "Green broke the lint rule it was told about"
      And issue 250 doesn't cover the problem "Green left a failing test skipped"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
        | Green left a failing test skipped           | mistake | Green | Green attempt 1 transcript | code  |
      When "Checkout redesign" closes as Done
      Then issue 250 in "acme/shop" gets one comment
      And one retro PBI is filed in "acme/shop"
      And the retro PBI filed in "acme/shop" describes "Green left a failing test skipped"
      And that retro PBI doesn't link to issue 250 in "acme/shop"

    @ac-1
    Scenario: A closed issue without the retro label that was closed as not planned still never counts
      Given "acme/shop" has a closed issue 280 "Green ignores lint rules it was told about" without the label "retro"
      And issue 280 in "acme/shop" was closed as not planned on 2026-10-01
      And issue 280 covers the problem "Green broke the lint rule it was told about"
      And "acme/shop" has a closed issue 250 "Green ignores lint rules it was told about" with the label "retro"
      And issue 250 in "acme/shop" was closed as not planned on 2026-09-01
      And issue 250 covers the problem "Green broke the lint rule it was told about"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      When "Checkout redesign" closes as Done
      Then issue 250 in "acme/shop" gets one comment
      And issue 280 in "acme/shop" gets no comment
      And no retro PBI is filed in "acme/shop"

  Rule: When the newest covering closed retro issue was closed as completed, a new retro PBI links each closed covering issue, as today

    @ac-2 @regression
    Scenario: A closed retro issue closed as completed is linked from a new retro PBI and gets no comment
      Given "acme/shop" has a closed issue 250 "Green ignores lint rules it was told about" with the label "retro"
      And issue 250 in "acme/shop" was closed as completed on 2026-10-01
      And issue 250 covers the problem "Green broke the lint rule it was told about"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      When "Checkout redesign" closes as Done
      Then one retro PBI is filed in "acme/shop"
      And that retro PBI links to issue 250 in "acme/shop"
      And that retro PBI links back to issue 120 in "acme/shop"
      And issue 250 in "acme/shop" gets no comment
      And issue 250 in "acme/shop" stays closed

    @ac-2 @regression
    Scenario: Two closed retro issues both closed as completed are each linked from the new retro PBI
      Given "acme/shop" has a closed issue 230 "Green skips lint" with the label "retro"
      And issue 230 in "acme/shop" was closed as completed on 2026-08-01
      And issue 230 covers the problem "Green broke the lint rule it was told about"
      And "acme/shop" has a closed issue 250 "Green ignores lint rules it was told about" with the label "retro"
      And issue 250 in "acme/shop" was closed as completed on 2026-10-01
      And issue 250 covers the problem "Green broke the lint rule it was told about"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      When "Checkout redesign" closes as Done
      Then one retro PBI is filed in "acme/shop"
      And that retro PBI links to issue 230 in "acme/shop"
      And that retro PBI links to issue 250 in "acme/shop"
      And issue 230 in "acme/shop" gets no comment
      And issue 250 in "acme/shop" gets no comment

  Rule: An older covering issue closed as not planned doesn't count when a newer one was closed as completed

    @ac-3 @regression
    Scenario: An older issue closed as not planned and a newer one closed as completed, so a new retro PBI is filed linking both
      Given "acme/shop" has a closed issue 230 "Green skips lint" with the label "retro"
      And issue 230 in "acme/shop" was closed as not planned on 2026-08-01
      And issue 230 covers the problem "Green broke the lint rule it was told about"
      And "acme/shop" has a closed issue 250 "Green ignores lint rules it was told about" with the label "retro"
      And issue 250 in "acme/shop" was closed as completed on 2026-10-01
      And issue 250 covers the problem "Green broke the lint rule it was told about"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      When "Checkout redesign" closes as Done
      Then one retro PBI is filed in "acme/shop"
      And that retro PBI links to issue 230 in "acme/shop"
      And that retro PBI links to issue 250 in "acme/shop"
      And issue 230 in "acme/shop" gets no comment
      And issue 250 in "acme/shop" gets no comment
      And issue 230 in "acme/shop" stays closed

  Rule: An open issue that covers the problem gets the comment, even when a closed retro issue closed as not planned covers it too

    @ac-4 @regression
    Scenario: An open ordinary PBI and a retro issue closed as not planned both cover the problem, so only the open one gets the comment
      Given "acme/shop" has a closed issue 250 "Green ignores lint rules it was told about" with the label "retro"
      And issue 250 in "acme/shop" was closed as not planned on 2026-10-01
      And issue 250 covers the problem "Green broke the lint rule it was told about"
      And "acme/shop" has an open issue 301 "Green ignores lint rules it was told about" without the label "retro"
      And issue 301 covers the problem "Green broke the lint rule it was told about"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      When "Checkout redesign" closes as Done
      Then issue 301 in "acme/shop" gets one comment
      And issue 250 in "acme/shop" gets no comment
      And issue 250 in "acme/shop" stays closed
      And no retro PBI is filed in "acme/shop"

    @ac-4 @regression
    Scenario: An open retro PBI and a retro issue closed as not planned both cover the problem, so only the open one gets the comment
      Given "acme/shop" has a closed issue 250 "Green ignores lint rules it was told about" with the label "retro"
      And issue 250 in "acme/shop" was closed as not planned on 2026-10-01
      And issue 250 covers the problem "Green broke the lint rule it was told about"
      And "acme/shop" has an open issue 300 "Green ignores lint rules it was told about" with the label "retro"
      And issue 300 covers the problem "Green broke the lint rule it was told about"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      When "Checkout redesign" closes as Done
      Then issue 300 in "acme/shop" gets one comment
      And that comment links back to issue 120 in "acme/shop"
      And issue 250 in "acme/shop" gets no comment
      And no retro PBI is filed in "acme/shop"

  Rule: A covering closed retro issue with no recorded close reason gets a new retro PBI, as today

    @ac-5 @regression
    Scenario: The repo records no close reason for the covering closed retro issue, so a new retro PBI links to it
      Given "acme/shop" has a closed issue 250 "Green ignores lint rules it was told about" with the label "retro"
      And "acme/shop" records no close reason for issue 250
      And issue 250 covers the problem "Green broke the lint rule it was told about"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      When "Checkout redesign" closes as Done
      Then one retro PBI is filed in "acme/shop"
      And that retro PBI links to issue 250 in "acme/shop"
      And issue 250 in "acme/shop" gets no comment
      And issue 250 in "acme/shop" stays closed

    @ac-5 @regression
    Scenario: The newest covering issue has no recorded close reason and an older one was closed as not planned, so a new retro PBI is filed
      Given "acme/shop" has a closed issue 230 "Green skips lint" with the label "retro"
      And issue 230 in "acme/shop" was closed as not planned on 2026-08-01
      And issue 230 covers the problem "Green broke the lint rule it was told about"
      And "acme/shop" has a closed issue 250 "Green ignores lint rules it was told about" with the label "retro"
      And "acme/shop" records no close reason for issue 250
      And issue 250 covers the problem "Green broke the lint rule it was told about"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      When "Checkout redesign" closes as Done
      Then one retro PBI is filed in "acme/shop"
      And that retro PBI links to issue 230 in "acme/shop"
      And that retro PBI links to issue 250 in "acme/shop"
      And issue 230 in "acme/shop" gets no comment
      And issue 250 in "acme/shop" gets no comment

  Rule: The comment on a closed not-planned issue is made once per improvement, however often the Retro's filing runs

    @ac-6
    Scenario: The factory handles the same Retro a second time and makes no second comment on the not-planned issue
      Given "acme/shop" has a closed issue 250 "Green ignores lint rules it was told about" with the label "retro"
      And issue 250 in "acme/shop" was closed as not planned on 2026-10-01
      And issue 250 covers the problem "Green broke the lint rule it was told about"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      When "Checkout redesign" closes as Done
      And the factory handles the Retro of "Checkout redesign" a second time
      Then issue 250 in "acme/shop" gets one comment
      And no retro PBI is filed in "acme/shop"
      And issue 250 in "acme/shop" stays closed

    @ac-6
    Scenario: The Retro's filing is tried again after the repo refused another improvement, and the not-planned issue still gets one comment
      Given "acme/shop" has a closed issue 250 "Green ignores lint rules it was told about" with the label "retro"
      And issue 250 in "acme/shop" was closed as not planned on 2026-10-01
      And issue 250 covers the problem "Green broke the lint rule it was told about"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                          | kind         | stage       | record                       | about   |
        | Green broke the lint rule it was told about   | mistake      | Green       | Green attempt 1 transcript   | code    |
        | Self Review re-read files it had already read | inefficiency | Self Review | Self Review round 1 findings | process |
      And "acme/factory" refuses the first retro PBI the factory tries to file there
      When "Checkout redesign" closes as Done
      And the time comes to try the Retro's filing again
      Then issue 250 in "acme/shop" gets one comment
      And no retro PBI is filed in "acme/shop"
      And one retro PBI is filed in "acme/factory"

  Rule: Spec §5 "Retro PBIs" says a problem whose newest covering closed retro issue was closed as not planned gets a comment there

    @ac-7
    Scenario: Spec §5 says the factory comments on the newest covering closed retro issue when it was closed as not planned
      When a reader reads the "Retro PBIs" part of spec §5 of the design spec on main
      Then it says that when no open issue covers the problem and the newest covering closed `retro` issue was closed as not planned, the factory comments on that issue with the new occurrence and a link back to the PBI the Retro was on
      And it says the factory files nothing then
      And it says that issue stays closed

    @ac-7
    Scenario: Spec §5 says a new retro PBI is filed when the newest covering closed retro issue was closed as completed or has no recorded close reason
      When a reader reads the "Retro PBIs" part of spec §5 of the design spec on main
      Then it says that when the newest covering closed `retro` issue was closed as completed, the factory files a new retro PBI that links each closed covering issue
      And it says that a covering closed `retro` issue with no recorded close reason gets a new retro PBI filed
      And it still says that an open issue that covers the problem gets the comment, and nothing is filed
