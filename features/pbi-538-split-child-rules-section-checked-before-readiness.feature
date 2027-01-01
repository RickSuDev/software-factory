@pbi-538
Feature: A split's child says which of the factory's rules it changes, and is checked before the readiness judge sees it
  When an item is too big for one Sprint, the coding model writes 2 to 4 child items and the readiness judge checks
  each before any is filed. The coding model isn't told which changes are changes to the factory's rules, and can't see
  the rules it has to quote, so a child that changes one fails.
  With this item, the split request says which changes are rule changes, with #426 as its worked example, and gives the
  rules as `main` holds them. Each child is checked against `main` before the readiness judge is asked about it. A child
  that fails goes back to the coding model once, with the reason, and that uses no readiness round. A child that still
  fails stops the split from being filed, as today.
  A "readiness round" is one check of an item by the readiness judge. The rules are written out below as they read
  before #426 shipped. The board, the repo, the readiness judge and the coding model are fakes. The fake coding model
  knows only what its request tells it, and each scenario says what it does when its request doesn't tell it.

  Background:
    Given a repo "acme/factory" whose board's backlog status is "Backlog" and whose opt-in label is "factory"
    And "acme/factory" is the factory's own repo, and its Definition of Ready has these criteria:
      | text                                                                                                   |
      | The item names the plan task or spec section it implements.                                            |
      | An item that changes the factory's own rules says so under a `## Changes the factory's rules` section. |
    And on main, the spec holds these rules:
      | section | rule                                                                                                          |
      | §5      | Split --> Done: every filed child Done                                                                        |
      | §6      | Once every child the factory filed for the parent is Done, the next poll moves the parent from Split to Done. |
      | §6      | Green writes the code until every scenario passes.                                                            |
      | §7      | At most three items are in progress at once.                                                                  |
    And a parent issue "Fewer stuck items" in "acme/factory" on that board, carrying the label "factory"
    And the parent issue has these acceptance criteria:
      | index | text                                    |
      | 1     | A split parent closes without help      |
      | 2     | The parent's comment lists its children |
    And the readiness judge finds the parent issue oversized
    And the coding model proposes this split of the parent issue:
      | child | title         | body                                     | criteria | needs |
      | 1     | Close parents | Implements spec §6 for Fewer stuck items | 1        |       |
      | 2     | List children | Implements spec §6 for Fewer stuck items | 2        | 1     |
    And the readiness judge passes every child it is asked about on every line
    And the coding model quotes a Before only from the rule's text its request gives it

  Rule: A child that changes one of the factory's rules has a rules section, and a child that changes none has none

    @ac-1
    Scenario: A child that asks for the #426 change is filed with a rules section that quotes main
      Given child "Close parents" changes how a split parent counts its children as Done
      And the coding model takes that for a change to the factory's rules only when its request says it is one
      When the factory polls the backlog
      Then "acme/factory" holds exactly 2 new issues
      And the rules section of filed child "Close parents" has exactly these entries, each with an After:
        | heading | before                                                                                                        |
        | Spec §5 | Split --> Done: every filed child Done                                                                        |
        | Spec §6 | Once every child the factory filed for the parent is Done, the next poll moves the parent from Split to Done. |

    @ac-6
    Scenario: A child that changes what the Green stage does is filed with an entry for spec §6
      Given child "Close parents" changes what the Green stage does in the spec's stage table
      And the coding model takes that for a change to the factory's rules only when its request lists what a stage does as one
      When the factory polls the backlog
      Then "acme/factory" holds exactly 2 new issues
      And the rules section of filed child "Close parents" has exactly these entries, each with an After:
        | heading | before                                             |
        | Spec §6 | Green writes the code until every scenario passes. |

    @ac-5
    Scenario: A child that changes only scheduling in spec §7 is filed with no rules section
      Given child "Close parents" changes the rule "At most three items are in progress at once." in spec section "§7"
      And the coding model adds an entry for it unless its request says a change to spec section "§7" changes none of the factory's rules
      When the factory polls the backlog
      Then "acme/factory" holds exactly 2 new issues
      And filed child "Close parents" has no "## Changes the factory's rules" section

  Rule: A child that fails the check goes back to the coding model with the reason, before the readiness judge is asked about it

    @ac-2 @ac-3 @ac-4 @ac-7
    Scenario Outline: A child with <fault> goes back with the reason, and the judge sees only the corrected child
      Given child "Close parents" is first written with <fault>
      And the coding model corrects child "Close parents" when it goes back
      When the factory polls the backlog
      Then child "Close parents" went back to the coding model once, with a reason that names "<heading>"
      And child "List children" never went back to the coding model
      And no readiness round is recorded for child "Close parents" as first written
      And exactly one readiness round is recorded for child "Close parents" as corrected
      And "acme/factory" holds exactly 2 new issues
      And filed child "Close parents" holds the corrected text

      Examples:
        | fault                                     | heading               |
        | a Before for "Spec §6" that isn't on main | Spec §6               |
        | an entry "Spec §6" with no Before         | Spec §6               |
        | an entry "Spec §6" with no After          | Spec §6               |
        | an entry headed "src/gate/readiness.ts"   | src/gate/readiness.ts |

    @ac-8
    Scenario: A child that names only its parent issue goes back, because it names nothing it implements
      Given child "Close parents" is first written naming only its parent issue, and no plan task or spec section
      And the coding model corrects child "Close parents" when it goes back
      When the factory polls the backlog
      Then child "Close parents" went back to the coding model once, with a reason that says the item names nothing it implements
      And no readiness round is recorded for child "Close parents" as first written
      And exactly one readiness round is recorded for child "Close parents" as corrected
      And "acme/factory" holds exactly 2 new issues

    @ac-7
    Scenario: A child that still fails after it went back stops the split, and the proposal names the heading
      Given child "Close parents" is first written with a Before for "Spec §6" that isn't on main
      And the coding model leaves child "Close parents" as it was when it goes back
      When the factory polls the backlog
      Then child "Close parents" went back to the coding model once, with a reason that names "Spec §6"
      And "acme/factory" holds no new issues
      And the parent issue's split proposal comment says child "Close parents" fails because its Before for "Spec §6" isn't on main

  Rule: A filed child's rewritten body is checked too, before the factory edits its issue

    @ac-7
    Scenario: A filed child's rewrite that fails the check goes back, and the issue only ever gets the corrected text
      Given the factory has polled the backlog once and filed both children
      And the owner has added the label "factory" to child "Close parents"
      And the readiness judge now fails child "Close parents" once, on "An item that changes the factory's own rules says so under a `## Changes the factory's rules` section."
      And the coding model's rewrite of child "Close parents" has a Before for "Spec §6" that isn't on main
      And the coding model corrects that rewrite when it goes back
      When the factory polls the backlog again
      Then the rewrite of child "Close parents" went back to the coding model once, with a reason that names "Spec §6"
      And the issue of child "Close parents" was edited once, to the corrected text
      And no readiness round is recorded for the rewrite that failed the check

  Rule: A filed child that asks for the #426 change passes the rules criterion on its first readiness round

    @ac-9
    Scenario: The child for the #426 request passes the rules criterion the first time it is checked as an item
      Given child "Close parents" changes how a split parent counts its children as Done
      And the coding model takes that for a change to the factory's rules only when its request says it is one
      And the readiness judge finds that child "Close parents" changes spec sections "§5" and "§6"
      When the factory polls the backlog
      And the owner adds the label "factory" to child "Close parents", if it was filed
      And the factory polls the backlog again
      Then "acme/factory" holds exactly 2 new issues
      And exactly one readiness round is recorded for filed child "Close parents"
      And filed child "Close parents" waits only for the owner to approve its change to "§5" and "§6"
