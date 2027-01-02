@pbi-411
Feature: The decisions endpoint answers a feature change request, and Run detail sends the Product Owner's decision there
  A stage that runs after sign-off can ask to change a locked feature file, and the item then waits in
  FeatureChangeRequest for the Product Owner. The API's decisions endpoint, /v1/items/{id}/decisions, takes
  the sign-off and the answers to questions, but today it says an item in FeatureChangeRequest isn't waiting
  for a decision. With this item the same endpoint answers the request. An approve decision commits the
  proposed feature files to the item's branch, moves the lock to that commit and puts the item back in the
  queue at the stage that asked, as a /approve comment does. A changes decision keeps the lock and hands its
  text to that stage as a finding. Only the Product Owner may send either. Run detail in the SPA already
  shows the Product Owner the two buttons and the note box. With this item they send to this endpoint.
  In each scenario, item 482's feature file "features/pbi-482-orders.feature" was locked at sign-off, and
  at the lock commit it holds the step "Then the order is refused". The green stage asked to change that
  step to "Then the order is held for review", unless a scenario names another stage, and item 482 waits in
  FeatureChangeRequest. "pia" is the Product Owner. The board, the repo and the agents are fakes.
  "Posts an approve decision" means posting {"kind": "approve"} to item 482's decisions endpoint, and
  "posts a changes decision" means posting {"kind": "changes"} there, with "text" when a scenario gives one.

  Rule: An approve decision commits the proposed files, moves the lock to that commit and queues the item at the stage that asked

    @ac-1
    Scenario: The Product Owner's approve decision commits the proposed file and moves the lock to that commit
      When "pia" posts an approve decision on item 482
      Then the decision is accepted
      And the item's branch has exactly one new commit
      And at that commit "features/pbi-482-orders.feature" holds the step "Then the order is held for review"
      And the lock of item 482 is that commit
      And the feature change request on item 482 is recorded as approved by "pia"

    @ac-1
    Scenario Outline: After an approve decision, an item whose <stage> stage asked is Queued at <stage>
      Given the feature change request on item 482 was asked by the <stage> stage
      When "pia" posts an approve decision on item 482
      Then item 482 goes back to Queued at the <stage> stage

      Examples:
        | stage       |
        | red         |
        | green       |
        | self-review |
        | open-pr     |
        | address     |

    @ac-1
    Scenario: A request for several feature files commits every proposed file in one commit
      Given item 482's feature files "features/pbi-482-orders.feature" and "features/pbi-482-refunds.feature" were locked at sign-off
      And the green stage asked to change both files
      When "pia" posts an approve decision on item 482
      Then the item's branch has exactly one new commit
      And at that commit both files hold the versions the green stage proposed
      And the lock of item 482 is that commit

    @ac-1
    Scenario: A second approve decision is told the item isn't waiting, and commits nothing more
      When "pia" posts an approve decision on item 482
      And "pia" posts an approve decision on item 482
      Then the second decision is answered that the item isn't waiting for it
      And the item's branch has exactly one new commit
      And the lock of item 482 is that commit

  Rule: A changes decision keeps the lock and queues the item at the stage that asked, with the note in its findings

    @ac-2
    Scenario: The Product Owner's changes decision keeps the lock and adds no commit
      When "pia" posts a changes decision with the text "keep the four checks" on item 482
      Then the decision is accepted
      And the feature change request on item 482 is recorded as turned down by "pia"
      And the lock of item 482 is still the sign-off commit
      And the item's branch has no new commit

    @ac-2
    Scenario Outline: After a changes decision, an item whose <stage> stage asked is Queued at <stage> with the note
      Given the feature change request on item 482 was asked by the <stage> stage
      When "pia" posts a changes decision with the text "keep the four checks" on item 482
      Then item 482 goes back to Queued at the <stage> stage
      And the <stage> stage's findings hold the note "keep the four checks"

      Examples:
        | stage       |
        | red         |
        | green       |
        | self-review |
        | open-pr     |
        | address     |

    @ac-2
    Scenario: A note over several lines reaches the findings whole
      When "pia" posts a changes decision on item 482 with this text:
        """
        Empty orders stay refused.
        Show the reason on the refusal.
        """
      Then the green stage's findings hold the note's lines "Empty orders stay refused." and "Show the reason on the refusal.", in that order

    @ac-2
    Scenario: A changes decision with no text still turns the request down
      When "pia" posts a changes decision with no text on item 482
      Then the decision is accepted
      And the feature change request on item 482 is recorded as turned down by "pia"
      And the lock of item 482 is still the sign-off commit
      And item 482 goes back to Queued at the green stage

  Rule: Anyone who isn't the Product Owner is answered 403, and nothing changes

    @ac-3
    Scenario Outline: An approve decision from <who>, <role>, changes nothing, and the Product Owner's later one applies
      Given "<who>" is <role> who isn't the Product Owner
      When "<who>" posts an approve decision on item 482
      Then the decision is answered 403
      And item 482 is still in FeatureChangeRequest
      And the lock of item 482 is still the sign-off commit
      And the item's branch has no new commit
      When "pia" posts an approve decision on item 482
      Then the decision is accepted
      And the item's branch has exactly one new commit
      And the feature change request on item 482 is recorded as approved by "pia"

      Examples:
        | who  | role        |
        | olga | an owner    |
        | otto | an operator |
        | vera | a viewer    |

    @ac-3
    Scenario Outline: A changes decision from <who>, <role>, changes nothing, and the Product Owner's later one applies
      Given "<who>" is <role> who isn't the Product Owner
      When "<who>" posts a changes decision with the text "drop the four checks" on item 482
      Then the decision is answered 403
      And item 482 is still in FeatureChangeRequest
      And the lock of item 482 is still the sign-off commit
      And the item's branch has no new commit
      When "pia" posts a changes decision with the text "keep the four checks" on item 482
      Then the decision is accepted
      And the feature change request on item 482 is recorded as turned down by "pia"
      And the green stage's findings hold the note "keep the four checks"
      And the green stage's findings don't hold the note "drop the four checks"

      Examples:
        | who  | role        |
        | olga | an owner    |
        | otto | an operator |
        | vera | a viewer    |

  Rule: Run detail offers the Product Owner alone both decisions with a note box, and sends them to the decisions endpoint

    @ac-4
    Scenario: The Product Owner approves the change on Run detail
      Given "pia" is signed in
      When "pia" opens item 482's page
      Then the page shows the "Approve the change" button and the "Ask for changes" button
      And the page shows a box for a note for the factory
      When "pia" presses "Approve the change" on item 482's page
      Then the page sends an approve decision to item 482's decisions endpoint
      And the feature change request on item 482 is recorded as approved by "pia"
      And the lock of item 482 moves to a new commit

    @ac-4
    Scenario: The Product Owner asks for changes with a note on Run detail
      Given "pia" is signed in
      When "pia" writes the note "keep the four checks" and presses "Ask for changes" on item 482's page
      Then the page sends a changes decision with the text "keep the four checks" to item 482's decisions endpoint
      And the feature change request on item 482 is recorded as turned down by "pia"
      And the lock of item 482 is still the sign-off commit
      And the green stage's findings hold the note "keep the four checks"

    @ac-4
    Scenario Outline: <who>, <role> who isn't the Product Owner, sees neither control, while the Product Owner's still send
      Given "<who>" is <role> who isn't the Product Owner
      And "<who>" is signed in
      When "<who>" opens item 482's page
      Then the page shows the change to "features/pbi-482-orders.feature"
      And the page doesn't show the "Approve the change" button
      And the page doesn't show the "Ask for changes" button
      And the page shows no box for a note for the factory
      When "pia" presses "Approve the change" on item 482's page
      Then the page sends an approve decision to item 482's decisions endpoint

      Examples:
        | who  | role        |
        | olga | an owner    |
        | otto | an operator |
        | vera | a viewer    |
