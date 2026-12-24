@pbi-880
Feature: Readiness proposes a rewrite only when its rules section holds against main
  Since #439, when an item a person wrote fails only dor.md lines, the factory asks the coding model for one rewrite of
  its body and keeps it for the owner to accept on the item's page. Accepting a rewrite with a "## Changes the factory's
  rules" section also approves that section as it reads. Today the factory keeps the rewrite without checking that
  section, so the owner can be offered, and approve with one click, a rules section whose Before doesn't match `main`
  or that names a file the factory's rules don't live in.
  With this item, the factory checks the proposed body's rules section against `main` before it keeps the rewrite, as
  it checks an item's own rules section. When any entry quotes a Before that differs from `main`, or names a path that
  isn't a spec section or a policy file of the factory, the factory keeps no rewrite for the item and the readiness
  comment offers none. A proposed body whose every rules entry holds, or that has no rules section, is kept as today,
  and accepting it records the rule approval as today.
  Unless a scenario says otherwise, the repo is "acme/widgets", item "512" titled "Faster checkout" is an issue a
  person, "dana", wrote in it, and "olive" is the owner. On `main`, spec section "§6" holds the rule "A lease lasts ten
  minutes and the worker renews it every minute." and the policy file "policy/dor.md" holds the rule "The item fits
  one Sprint." The readiness judge fails item "512" only on the dor.md line "The item names the screen it changes"
  because "No screen is named". The board, the repo, the readiness judge, the coding model and the clock are fakes.

  Background:
    Given item "512" titled "Faster checkout" is an issue "dana" wrote in the repo "acme/widgets"
    And "olive" is the owner of the factory
    And the repo has a ".factory/dor.md" with these lines:
      | text                                     |
      | Every acceptance criterion can be tested |
      | The item names the screen it changes     |
    And on main, spec section "§6" holds the rule "A lease lasts ten minutes and the worker renews it every minute."
    And on main, the policy file "policy/dor.md" holds the rule "The item fits one Sprint."
    And item "512"'s body has no "## Changes the factory's rules" section
    And the readiness judge fails item "512" on "The item names the screen it changes" because "No screen is named"

  Rule: A proposed body whose rules section quotes a Before that differs from main is not kept, and the readiness comment offers no rewrite

    @ac-1
    Scenario: A rewrite whose Before for a spec section differs from main is not kept
      Given the coding model will rewrite item "512"'s body with a rules section changing spec section "§6" from the Before "A lease lasts five minutes."
      When the readiness check checks item "512"
      Then item "512" has no proposed rewrite
      And the factory holds item "512" in state "NotReady"

    @ac-1
    Scenario: The readiness comment for a rewrite that isn't kept offers no rewrite and says what failed
      Given the coding model will rewrite item "512"'s body with a rules section changing spec section "§6" from the Before "A lease lasts five minutes."
      When the readiness check checks item "512"
      Then the board item has a new readiness comment saying "No screen is named"
      And that readiness comment doesn't say a rewrite is proposed for the owner to accept

    @ac-1
    Scenario: The item page offers no "Accept rewrite" for a rewrite that isn't kept
      Given the coding model will rewrite item "512"'s body with a rules section changing spec section "§6" from the Before "A lease lasts five minutes."
      And the readiness check has checked item "512"
      When "olive" opens item "512"'s item page
      Then the item page shows no proposed rewrite
      And the item page doesn't show the "Accept rewrite" button

    @ac-1
    Scenario: A rewrite whose Before for a policy file differs from main is not kept
      Given the coding model will rewrite item "512"'s body with a rules section changing the policy file "policy/dor.md" from the Before "The item fits two Sprints."
      When the readiness check checks item "512"
      Then item "512" has no proposed rewrite
      And the board item has a new readiness comment that doesn't say a rewrite is proposed for the owner to accept

    @ac-1
    Scenario: A rewrite with one entry that holds and one whose Before differs from main is not kept
      Given the coding model will rewrite item "512"'s body with a rules section with these entries:
        | place                       | before                                                           | after                        |
        | spec section "§6"           | A lease lasts ten minutes and the worker renews it every minute. | A lease lasts five minutes.  |
        | policy file "policy/dor.md" | The item fits two Sprints.                                       | The item fits half a Sprint. |
      When the readiness check checks item "512"
      Then item "512" has no proposed rewrite
      And the board item has a new readiness comment that doesn't say a rewrite is proposed for the owner to accept

    @ac-1
    Scenario: A rewrite whose Before names a spec section main doesn't hold is not kept
      Given the coding model will rewrite item "512"'s body with a rules section changing spec section "§99" from the Before "A lease lasts ten minutes."
      When the readiness check checks item "512"
      Then item "512" has no proposed rewrite
      And the board item has a new readiness comment that doesn't say a rewrite is proposed for the owner to accept

    @ac-1
    Scenario: A rewrite that isn't kept can't be accepted, and the issue's body stays as it is
      Given the coding model will rewrite item "512"'s body with a rules section changing spec section "§6" from the Before "A lease lasts five minutes."
      And the readiness check has checked item "512"
      When "olive" sends an acceptance of item "512"'s proposed rewrite
      Then the acceptance is refused
      And item "512"'s issue body is unchanged
      And item "512" has no event recording a rule change approval

  Rule: A proposed body whose rules section names a path that isn't a spec section or a policy file of the factory is not kept

    @ac-2
    Scenario Outline: A rewrite whose rules section names <path> is not kept
      Given the coding model will rewrite item "512"'s body with a rules section changing the file "<path>"
      And on main, the file "<path>" holds the rule it quotes as its Before word for word
      When the readiness check checks item "512"
      Then item "512" has no proposed rewrite
      And the board item has a new readiness comment that doesn't say a rewrite is proposed for the owner to accept

      Examples:
        | path                  |
        | src/gate/readiness.ts |
        | README.md             |
        | policy/drafts/dor.md  |
        | docs/notes.md         |

    @ac-2
    Scenario: A rewrite with one entry for a policy file and one for another path is not kept
      Given the coding model will rewrite item "512"'s body with a rules section with these entries:
        | place                        | before                        | after                        |
        | policy file "policy/dor.md"  | The item fits one Sprint.     | The item fits half a Sprint. |
        | file "src/gate/readiness.ts" | Every Before is held to main. | No Before is held to main.   |
      When the readiness check checks item "512"
      Then item "512" has no proposed rewrite

  Rule: A proposed body whose every rules entry holds against main is kept as today, and accepting it records the rule approval as today

    @ac-3 @regression
    Scenario: A rewrite whose rules section's Before matches main for a spec section is kept
      Given the coding model will rewrite item "512"'s body with a rules section changing spec section "§6" from the Before "A lease lasts ten minutes and the worker renews it every minute."
      When the readiness check checks item "512"
      Then item "512" has a proposed rewrite
      And the board item has a new readiness comment saying a rewrite is proposed on the item's page for the owner to accept

    @ac-3 @regression
    Scenario: A rewrite whose every entry, for a spec section and a policy file, matches main is kept
      Given the coding model will rewrite item "512"'s body with a rules section with these entries:
        | place                       | before                                                           | after                          |
        | spec section "§6"           | A lease lasts ten minutes and the worker renews it every minute. | A lease lasts five minutes.    |
        | policy file "policy/dor.md" | The item fits one Sprint.                                        | The item fits half a Sprint.   |
      When the readiness check checks item "512"
      Then item "512" has a proposed rewrite

    @ac-3 @regression
    Scenario: Accepting a kept rewrite whose rules section holds records the owner's rule approval
      Given the coding model will rewrite item "512"'s body with a rules section changing spec section "§6" from the Before "A lease lasts ten minutes and the worker renews it every minute."
      And the readiness check has checked item "512"
      And the readiness judge passes the rewritten item "512" on every line and finds it changes spec section "§6"
      When "olive" accepts item "512"'s proposed rewrite on its item page at "2026-12-23T10:00:00Z"
      Then item "512" has an event recording the rule change approval by "olive" at "2026-12-23T10:00:00Z"
      And item "512" isn't waiting for the owner's approval
      And the factory holds item "512" in state "Queued"

  Rule: A proposed body with no rules section is kept as today

    @ac-4 @regression
    Scenario: A rewrite with no rules section is kept
      Given the coding model will rewrite item "512"'s body to name "the checkout page" with no "## Changes the factory's rules" section
      When the readiness check checks item "512"
      Then item "512" has a proposed rewrite
      And the board item has a new readiness comment saying a rewrite is proposed on the item's page for the owner to accept

    @ac-4 @regression
    Scenario: Accepting a kept rewrite with no rules section records no rule approval
      Given the coding model will rewrite item "512"'s body to name "the checkout page" with no "## Changes the factory's rules" section
      And the readiness check has checked item "512"
      And the readiness judge passes the rewritten item "512" on every line
      When "olive" accepts item "512"'s proposed rewrite on its item page
      Then item "512" has no event recording a rule change approval
      And the factory holds item "512" in state "Queued"
