@pbi-857
Feature: The readiness gate holds an item's rules section only to the places a rule change can name
  An item's "Changes the factory's rules" section can name only a section of the spec or a policy file of the
  factory: a Markdown file directly under `policy/` or `.factory/`. The readiness judge names each factory rule it
  finds the item changes, and today the gate holds the section to every name the judge gives. A judge that reads an
  item as changing `sop/default.yml` names that file, the section can never cover it, and the item fails the rules
  line however well its section is written. Item #824 failed this way: its section quoted spec §6 word for word, and
  the judge also named `sop/default.yml`.
  With this item, the gate drops from the judge's names every path a rule change can't name, so the section is held
  only to spec sections and policy files. A spec section or a policy file the judge names is still one the section
  has to cover.
  The board, the repo and the readiness judge are fakes.

  Rule: Of the rules the judge names, the gate keeps only spec sections and policy files of the factory

    @ac-1
    Scenario: A judge that names sop/default.yml and §6 holds the section to §6 alone
      Given a readiness judge reply whose rules name "sop/default.yml" and "§6"
      When the readiness gate reads that reply
      Then the rules the gate holds the section to are "§6" alone

    @ac-1
    Scenario: The non-policy path is dropped whichever order the judge names it in
      Given a readiness judge reply whose rules name "§6" and "sop/default.yml"
      When the readiness gate reads that reply
      Then the rules the gate holds the section to are "§6" alone

    @ac-1
    Scenario: A non-policy path quoted as code is dropped as well
      Given a readiness judge reply whose rules name "`sop/default.yml`" and "spec §6"
      When the readiness gate reads that reply
      Then the rules the gate holds the section to are "§6" alone

    @ac-1
    Scenario: A judge that names only files a rule change can't name leaves no rule to hold the section to
      Given a readiness judge reply whose rules name "sop/default.yml" and "src/gate/readiness.ts"
      When the readiness gate reads that reply
      Then the gate holds the section to no rule

    @ac-1
    Scenario: A Markdown file outside policy/ and .factory/ isn't a rule the section has to cover
      Given a readiness judge reply whose rules name "docs/superpowers/plans/2026-11-05-phase-0-walking-skeleton.md" and "§6"
      When the readiness gate reads that reply
      Then the rules the gate holds the section to are "§6" alone

  Rule: An item whose section covers every spec section the judge names passes the rules line, even when the judge also names a non-policy file

    Background:
      Given item "824" titled "Shorter leases" is an issue in the repo "acme/widgets"
      And the repo has a ".factory/dor.md" with these lines:
        | text                                                                                                       |
        | Every acceptance criterion can be tested                                                                   |
        | An item that changes the factory's own rules says so in its section, and waits for the owner to approve it |
      And on main, spec section "§6" holds the rule "A lease lasts ten minutes and the worker renews it every minute."
      And item "824"'s body has this section:
        """
        ## Changes the factory's rules

        ### Spec §6
        **Before**
        > A lease lasts ten minutes and the worker renews it every minute.

        **After**
        > A lease lasts five minutes and the worker renews it every thirty seconds.
        """

    @ac-2
    Scenario: The rules line passes and the item waits only for the owner's approval of its §6 change
      Given the readiness judge passes every line and finds the item changes "sop/default.yml" and spec section "§6"
      When the readiness check checks item "824"
      Then the readiness check recorded line 2 as passed for item "824"
      And the factory holds item "824" in state "NotReady"
      And item "824" is waiting for the owner's approval of its change to spec section "§6"
      And the readiness check's only failed finding for item "824" is the wait for the owner's approval
      And the board item has a new readiness comment that opens "It passed every readiness check, and it changes the factory's own rules"
      And that comment doesn't say "sop/default.yml"

    @ac-2
    Scenario: A judge that fails the rules line for sop/default.yml no longer fails the item
      Given the readiness judge passes line 1, fails line 2 because "The item changes sop/default.yml, which its section doesn't cover." and finds the item changes "sop/default.yml" and spec section "§6"
      When the readiness check checks item "824"
      Then the readiness check recorded line 2 as passed for item "824"
      And item "824" is waiting for the owner's approval of its change to spec section "§6"
      And the readiness check's only failed finding for item "824" is the wait for the owner's approval

    @ac-2
    Scenario: Once the owner approves the §6 change, the item goes on to Queued
      Given item "824" is waiting for the owner's approval of its change to spec section "§6"
      And the readiness judge passes every line and finds the item changes "sop/default.yml" and spec section "§6"
      When the owner approves the rule change on item "824"'s item page
      And the poller runs once
      Then the readiness check recorded line 2 as passed for item "824"
      And the factory holds item "824" in state "Queued"
      And item "824" isn't waiting for the owner's approval

    @ac-2
    Scenario: A spec section the judge names beside sop/default.yml that the section misses still fails the rules line
      Given the readiness judge passes every line and finds the item changes "sop/default.yml" and spec sections "§5" and "§6"
      When the readiness check checks item "824"
      Then the readiness check failed item "824" on line 2
      And that finding names spec section "§5"
      And that finding doesn't name "sop/default.yml"
      And item "824" isn't waiting for the owner's approval

  Rule: A policy file the judge names is still a rule the section has to cover

    @ac-3 @regression
    Scenario: A judge that names .factory/dor.md keeps it as a rule to hold the section to
      Given a readiness judge reply whose rules name ".factory/dor.md" and "§6"
      When the readiness gate reads that reply
      Then the rules the gate holds the section to are ".factory/dor.md" and "§6"

    @ac-3 @regression
    Scenario: A judge that names policy/pr-review.md keeps it as a rule to hold the section to
      Given a readiness judge reply whose rules name "policy/pr-review.md"
      When the readiness gate reads that reply
      Then the rules the gate holds the section to are "policy/pr-review.md" alone

    @ac-3 @regression
    Scenario: A section that doesn't cover a policy file the judge names fails the rules line, and the finding names the file
      Given item "857" titled "Stricter reviews" is an issue in the repo "acme/widgets"
      And the repo has a ".factory/dor.md" with these lines:
        | text                                                                                                       |
        | Every acceptance criterion can be tested                                                                   |
        | An item that changes the factory's own rules says so in its section, and waits for the owner to approve it |
      And on main, spec section "§6" holds the rule "A lease lasts ten minutes and the worker renews it every minute."
      And item "857"'s rules section changes spec section "§6" with a Before that matches main word for word and an After
      And the readiness judge passes every line and finds the item changes spec section "§6" and the policy file "policy/pr-review.md"
      When the readiness check checks item "857"
      Then the readiness check failed item "857" on line 2
      And that finding names the policy file "policy/pr-review.md"
      And item "857" isn't waiting for the owner's approval
