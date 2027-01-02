@pbi-1581
Feature: A rules section covers a policy file the readiness judge names without its folder
  An item that changes the factory's own rules lists each one in its "Changes the factory's rules" section, and names
  a policy file there by its path, such as `policy/pr-review.md`. The readiness judge sometimes names the same file
  as `pr-review.md` alone. Today the readiness check doesn't see that the two are one file, so it fails the item on
  the Definition of Ready line about the factory's own rules, however well its section is written.
  With this item, a section that covers a policy file also covers that file named without its folder. A policy file
  the section doesn't cover still fails the line.
  The board, the repo and the readiness judge are fakes.

  Background:
    Given item "1581" titled "Stricter reviews" is an issue in the repo "acme/widgets"
    And the repo has a ".factory/dor.md" with these lines:
      | text                                                                                                       |
      | Every acceptance criterion can be tested                                                                   |
      | An item that changes the factory's own rules says so in its section, and waits for the owner to approve it |
    And on main, the policy file "policy/pr-review.md" holds the rule "Every finding names a file and a line."
    And on main, the policy file ".factory/dor.md" holds the rule "The item fits one Sprint."

  Rule: A section that covers policy/pr-review.md covers the rule the judge names as pr-review.md

    Background:
      Given item "1581"'s body has this section:
        """
        ## Changes the factory's rules

        ### policy/pr-review.md
        **Before**
        > Every finding names a file and a line.

        **After**
        > Every finding names a file, a line and what goes wrong there.
        """

    @ac-1
    Scenario: The item passes the rules line and waits only for the owner's approval
      Given the readiness judge passes every line and finds the item changes "pr-review.md"
      When the readiness check checks item "1581"
      Then the readiness check recorded line 2 as passed for item "1581"
      And that line's reason says the engine held each entry to main and found every rule the judge named covered
      And the readiness check's only failed finding for item "1581" is the wait for the owner's approval

    @ac-1
    Scenario: The item passes the rules line even when the judge failed it
      Given the readiness judge passes line 1, fails line 2 because "The section doesn't cover pr-review.md." and finds the item changes "pr-review.md"
      When the readiness check checks item "1581"
      Then the readiness check recorded line 2 as passed for item "1581"
      And that line's reason doesn't say "The section doesn't cover pr-review.md."

  Rule: A section that covers .factory/dor.md covers the rule the judge names as dor.md

    @ac-2
    Scenario: The item passes the rules line and waits only for the owner's approval
      Given item "1581"'s body has this section:
        """
        ## Changes the factory's rules

        ### .factory/dor.md
        **Before**
        > The item fits one Sprint.

        **After**
        > The item fits half a Sprint.
        """
      And the readiness judge passes every line and finds the item changes "dor.md"
      When the readiness check checks item "1581"
      Then the readiness check recorded line 2 as passed for item "1581"
      And that line's reason says the engine held each entry to main and found every rule the judge named covered
      And the readiness check's only failed finding for item "1581" is the wait for the owner's approval

  Rule: A policy file the section doesn't cover still fails the rules line when the judge names it without its folder

    Background:
      Given item "1581"'s body has this section:
        """
        ## Changes the factory's rules

        ### policy/pr-review.md
        **Before**
        > Every finding names a file and a line.

        **After**
        > Every finding names a file, a line and what goes wrong there.
        """

    @ac-3 @regression
    Scenario: The judge names only dor.md, which the section doesn't cover
      Given the readiness judge passes every line and finds the item changes "dor.md"
      When the readiness check checks item "1581"
      Then the readiness check failed item "1581" on line 2
      And that finding names the policy file "dor.md"
      And item "1581" isn't waiting for the owner's approval

    @ac-3
    Scenario: The judge names both files, and the finding asks only for the one the section doesn't cover
      Given the readiness judge passes every line and finds the item changes "pr-review.md" and "dor.md"
      When the readiness check checks item "1581"
      Then the readiness check failed item "1581" on line 2
      And that finding names the policy file "dor.md"
      And that finding doesn't name "pr-review.md"
      And item "1581" isn't waiting for the owner's approval

    @ac-3 @regression
    Scenario: The judge names a file whose name only ends like the covered one
      Given the readiness judge passes every line and finds the item changes "review.md"
      When the readiness check checks item "1581"
      Then the readiness check failed item "1581" on line 2
      And that finding names the policy file "review.md"
      And item "1581" isn't waiting for the owner's approval
