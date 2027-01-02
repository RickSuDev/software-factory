@pbi-538
Feature: A proposed rewrite quotes the rules it changes from main, and one that fails the check goes back once
  When an item a person wrote fails only lines of the Definition of Ready, the factory asks the coding model for one
  rewrite and shows it to the owner (#439). The coding model can't see the factory's rules, so where a Before belongs it
  writes a placeholder, and since #880 such a rewrite is dropped. The owner then has to write the section by hand.
  With this item, the rewrite request says which changes are rule changes, with #426 as its worked example, and gives
  the rules as `main` holds them. A rewrite that fails the check against `main` goes back to the coding model once, with
  the reason. One that still fails isn't offered to the owner, as today.
  A "readiness round" is one check of an item by the readiness judge. Item "512" is an issue a person, "dana", wrote in
  the factory's own repo, and "olive" is the owner. The rules are written out below as they read before #426 shipped.
  The board, the repo, the readiness judge and the coding model are fakes. The fake coding model knows only what its
  request tells it.

  Background:
    Given item "512" titled "Split parents close on their own" is an issue "dana" wrote in the repo "acme/factory"
    And "olive" is the owner of the factory
    And "acme/factory" is the factory's own repo, and its Definition of Ready has these criteria:
      | text                                                                                                   |
      | The item names the plan task or spec section it implements.                                            |
      | An item that changes the factory's own rules says so under a `## Changes the factory's rules` section. |
    And on main, the spec holds these rules:
      | section | rule                                                                                                          |
      | §5      | Split --> Done: every filed child Done                                                                        |
      | §6      | Once every child the factory filed for the parent is Done, the next poll moves the parent from Split to Done. |
      | §6      | Green writes the code until every scenario passes.                                                            |
    And item "512"'s body has no "## Changes the factory's rules" section
    And the coding model writes "TODO" for a Before whose rule's text its request doesn't give it

  Rule: The proposed rewrite of an item that changes one of the factory's rules quotes each rule from main

    @ac-1
    Scenario: The rewrite of an item that asks for the #426 change quotes each rule it changes
      Given item "512" changes how a split parent counts its children as Done
      And the readiness judge fails item "512" on its missing rules section, naming spec sections "§5" and "§6"
      When the readiness check checks item "512"
      Then item "512" has a proposed rewrite
      And that rewrite's rules section has exactly these entries, each with an After:
        | heading | before                                                                                                        |
        | Spec §5 | Split --> Done: every filed child Done                                                                        |
        | Spec §6 | Once every child the factory filed for the parent is Done, the next poll moves the parent from Split to Done. |

    @ac-6
    Scenario: The rewrite of an item that changes what the Green stage does has an entry for spec §6
      Given item "512" changes what the Green stage does in the spec's stage table
      And the readiness judge fails item "512" on its missing rules section, naming spec section "§6"
      When the readiness check checks item "512"
      Then item "512" has a proposed rewrite
      And that rewrite's rules section has exactly these entries, each with an After:
        | heading | before                                             |
        | Spec §6 | Green writes the code until every scenario passes. |

  Rule: A rewrite that fails the check goes back to the coding model once, with the reason, and uses no readiness round

    @ac-2 @ac-3 @ac-4 @ac-7
    Scenario Outline: A rewrite with <fault> goes back, and the owner is offered the corrected one
      Given the readiness judge fails item "512" on its missing rules section, naming spec section "§6"
      And the coding model's first rewrite of item "512" has <fault>
      And the coding model corrects the rewrite of item "512" when it goes back
      When the readiness check checks item "512"
      Then the rewrite of item "512" went back to the coding model once, with a reason that names "<heading>"
      And item "512"'s proposed rewrite is the corrected one
      And exactly one readiness round is recorded for item "512", on the text "dana" wrote

      Examples:
        | fault                                     | heading               |
        | a Before for "Spec §6" that isn't on main | Spec §6               |
        | an entry "Spec §6" with no Before         | Spec §6               |
        | an entry "Spec §6" with no After          | Spec §6               |
        | an entry headed "src/gate/readiness.ts"   | src/gate/readiness.ts |

    @ac-8
    Scenario: A rewrite that names only an issue goes back, because it names nothing it implements
      Given the readiness judge fails item "512" on "The item names the plan task or spec section it implements." because "It names neither"
      And the coding model's first rewrite of item "512" names only an issue, and no plan task or spec section
      And the coding model corrects the rewrite of item "512" when it goes back
      When the readiness check checks item "512"
      Then the rewrite of item "512" went back to the coding model once, with a reason that says the item names nothing it implements
      And item "512"'s proposed rewrite is the corrected one
      And exactly one readiness round is recorded for item "512", on the text "dana" wrote

    @ac-7
    Scenario: A rewrite that still fails after it went back isn't offered to the owner
      Given the readiness judge fails item "512" on its missing rules section, naming spec section "§6"
      And the coding model's first rewrite of item "512" has a Before for "Spec §6" that isn't on main
      And the coding model leaves the rewrite of item "512" as it was when it goes back
      When the readiness check checks item "512"
      Then the rewrite of item "512" went back to the coding model once, with a reason that names "Spec §6"
      And item "512" has no proposed rewrite
      And the board item has a new readiness comment that doesn't say a rewrite is proposed for the owner to accept
