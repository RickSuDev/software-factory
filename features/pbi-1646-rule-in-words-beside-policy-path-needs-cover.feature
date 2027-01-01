@pbi-1646
Feature: A rule named in words beside a policy file's full path needs cover of its own
  The readiness judge lists the factory rules it finds an item changes, and the item's "Changes the factory's rules"
  section has to cover each of them. One entry of that list may name a policy file by its full path and another rule
  in words, as in "policy/pr-review.md and the state machine". Today the gate reads only the path from such an entry,
  so a section that covers the file passes the rules line, and nobody is told the item changes the state machine too.
  With this item, the rule named in words needs cover of its own. An entry that names only policy files is read as
  it is today.
  The board, the repo and the readiness judge are fakes.

  Background:
    Given item "1646" titled "Stricter reviews" is an issue in the repo "acme/widgets"
    And the repo has a ".factory/dor.md" with these lines:
      | text                                                                                                       |
      | Every acceptance criterion can be tested                                                                   |
      | An item that changes the factory's own rules says so in its section, and waits for the owner to approve it |
    And on main, the policy file "policy/pr-review.md" holds the rule "A review reads the whole diff."
    And on main, the policy file "policy/dor.md" holds the rule "The item fits one Sprint."
    And item "1646"'s body has this section:
      """
      ## Changes the factory's rules

      ### policy/pr-review.md
      **Before**
      > A review reads the whole diff.

      **After**
      > A review reads the whole diff and every file it touches.
      """

  Rule: A rule the judge names in words beside a policy file's path fails the rules line when the section doesn't cover it

    @ac-1
    Scenario: The state machine joined to a covered policy file by "and" fails the rules line
      Given the readiness judge passes every line and its one rules entry is "policy/pr-review.md and the state machine"
      When the readiness check checks item "1646"
      Then the readiness check failed item "1646" on line 2
      And that finding names the rule "the state machine"
      And item "1646" isn't waiting for the owner's approval

    @ac-2
    Scenario: The state machine listed after a covered policy file and a comma fails the rules line the same way
      Given the readiness judge passes every line and its one rules entry is "policy/pr-review.md, the state machine"
      When the readiness check checks item "1646"
      Then the readiness check failed item "1646" on line 2
      And that finding names the rule "the state machine"
      And item "1646" isn't waiting for the owner's approval

  Rule: An entry that names only policy files the section covers still passes the rules line

    @ac-3 @regression
    Scenario: A covered policy file's path on its own passes the rules line
      Given the readiness judge passes every line and its one rules entry is "policy/pr-review.md"
      When the readiness check checks item "1646"
      Then the readiness check recorded line 2 as passed for item "1646"
      And item "1646" is waiting for the owner's approval

    @ac-4 @regression
    Scenario: Two covered policy files joined by "and" in one entry pass the rules line
      Given item "1646"'s body has this section:
        """
        ## Changes the factory's rules

        ### policy/pr-review.md
        **Before**
        > A review reads the whole diff.

        **After**
        > A review reads the whole diff and every file it touches.

        ### policy/dor.md
        **Before**
        > The item fits one Sprint.

        **After**
        > The item fits half a Sprint.
        """
      And the readiness judge passes every line and its one rules entry is "policy/pr-review.md and policy/dor.md"
      When the readiness check checks item "1646"
      Then the readiness check recorded line 2 as passed for item "1646"
      And item "1646" is waiting for the owner's approval
