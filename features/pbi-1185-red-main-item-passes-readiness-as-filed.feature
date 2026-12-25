@pbi-1185 @db
Feature: A red main's item passes readiness as the factory files it, so the factory can start on the fix by itself
  When a merge breaks main, the factory files a bug item for it (PBI 255) and claims it ahead of everything else.
  Today that item's acceptance criteria ask each failed check, and in a second criterion its failing tests, to pass
  "on every run". The Definition of Ready asks that every criterion can become a Given/When/Then scenario a test can
  check, and "on every run" can't be checked by one test run, so the readiness judge fails the very item the factory
  has to fix first, and main stays red until a person rewrites it.
  With this item, the factory files one criterion for each failed check, written as Given/When/Then. When the check's
  log names failing tests, the criterion names each of them. When it names none, the criterion names the check and
  the merge commit. No criterion says "on every run". The readiness gate knows the body it filed: while the item's
  body is still that body, the item passes readiness and the judge isn't asked. Once a person edits the body, the
  judge reads the item like any other.
  In every scenario, GitHub, the board, CI and the judge are fakes. The repo is "acme/widgets" and its main branch is
  "main". Every scenario needs Postgres, which each test starts for itself, so cells and CI both run them.

  Background:
    Given the factory holds item 482 in state "Accepted" after its PR 57 merged into "main" as commit "m3rg001"
    And commit "m3rg001"'s first parent on "main" is commit "p4r3nt1"
    And CI passed every check on commit "p4r3nt1"

  Rule: Each failed check whose log names tests gets one Given/When/Then criterion that names every one of those tests

    @ac-1
    Scenario: A check whose log names two tests gets one criterion, in Given/When/Then form, that names both
      Given CI failed the check "test" on commit "m3rg001", with the URL "https://github.com/acme/widgets/runs/901"
      And the log of the check "test" on commit "m3rg001" names the failing tests "parses the config" and "reads the board"
      When the factory reads CI on commit "m3rg001"
      Then the factory has filed exactly one bug item
      And the bug item has exactly one acceptance criterion for the check "test"
      And that criterion reads as Given, When and Then
      And that criterion names the test "parses the config"
      And that criterion names the test "reads the board"

    @ac-1
    Scenario: Each of two failed checks gets its own single criterion naming only its own tests
      Given CI ran these checks on commit "m3rg001":
        | check | result  | url                                      |
        | test  | failure | https://github.com/acme/widgets/runs/901 |
        | bdd   | failure | https://github.com/acme/widgets/runs/902 |
        | lint  | success | https://github.com/acme/widgets/runs/903 |
      And the log of the check "test" on commit "m3rg001" names the failing tests "parses the config" and "reads the board"
      And the log of the check "bdd" on commit "m3rg001" names the failing test "a red merge files a bug item"
      When the factory reads CI on commit "m3rg001"
      Then the bug item has exactly 2 acceptance criteria
      And the bug item's criterion for the check "test" names the tests "parses the config" and "reads the board"
      And the bug item's criterion for the check "bdd" names the test "a red merge files a bug item"
      And the bug item's criterion for the check "bdd" names neither "parses the config" nor "reads the board"
      And no acceptance criterion of the bug item names the check "lint"

    @ac-1
    Scenario: A check whose log names more tests than an item lists still gets just one criterion
      Given CI failed the check "test" on commit "m3rg001", with the URL "https://github.com/acme/widgets/runs/901"
      And the log of the check "test" on commit "m3rg001" names 25 failing tests
      When the factory reads CI on commit "m3rg001"
      Then the bug item has exactly one acceptance criterion for the check "test"
      And that criterion reads as Given, When and Then
      And that criterion names the first 20 of those tests and says 5 more failed

  Rule: A failed check whose log names no test gets a criterion that names the check and the merge commit

    @ac-2
    Scenario: A check whose log names no test gets a criterion naming the check and the commit
      Given CI failed the check "build" on commit "m3rg001", with the URL "https://github.com/acme/widgets/runs/904"
      And the log of the check "build" on commit "m3rg001" names no failing test
      When the factory reads CI on commit "m3rg001"
      Then the bug item has exactly one acceptance criterion for the check "build"
      And that criterion names the check "build"
      And that criterion names the commit "m3rg001"
      And that criterion reads as Given, When and Then

    @ac-2
    Scenario: One check names tests and another names none, and each gets the criterion its log calls for
      Given CI ran these checks on commit "m3rg001":
        | check | result  | url                                      |
        | test  | failure | https://github.com/acme/widgets/runs/901 |
        | build | failure | https://github.com/acme/widgets/runs/904 |
      And the log of the check "test" on commit "m3rg001" names the failing test "parses the config"
      And the log of the check "build" on commit "m3rg001" names no failing test
      When the factory reads CI on commit "m3rg001"
      Then the bug item has exactly 2 acceptance criteria
      And the bug item's criterion for the check "build" names the check "build" and the commit "m3rg001"
      And the bug item's criterion for the check "test" names the test "parses the config"

  Rule: No criterion of an item the factory files for a red main says "on every run"

    @ac-3
    Scenario Outline: The bug item's criteria never say "on every run", whatever its failed checks' logs name
      Given CI failed the check "<check>" on commit "m3rg001", with the URL "https://github.com/acme/widgets/runs/901"
      And the log of the check "<check>" on commit "m3rg001" names <tests>
      When the factory reads CI on commit "m3rg001"
      Then the factory has filed exactly one bug item
      And no acceptance criterion in the bug item's body says "on every run"

      Examples:
        | check | tests                                                       |
        | test  | the failing tests "parses the config" and "reads the board" |
        | test  | the failing test "parses the config"                        |
        | build | no failing test                                             |
        | test  | 25 failing tests                                            |

    @ac-3
    Scenario: A bug item for several failed checks has no criterion that says "on every run"
      Given CI ran these checks on commit "m3rg001":
        | check | result  | url                                      |
        | test  | failure | https://github.com/acme/widgets/runs/901 |
        | bdd   | failure | https://github.com/acme/widgets/runs/902 |
        | build | failure | https://github.com/acme/widgets/runs/904 |
      And the log of the check "test" on commit "m3rg001" names the failing tests "parses the config" and "reads the board"
      And the log of the check "build" on commit "m3rg001" names no failing test
      When the factory reads CI on commit "m3rg001"
      Then no acceptance criterion in the bug item's body says "on every run"

  Rule: A red main's item whose body is still the one the factory filed passes readiness without the judge

    @ac-4
    Scenario: The bug item as filed passes readiness and the judge isn't asked
      Given CI failed the check "test" on commit "m3rg001", with the URL "https://github.com/acme/widgets/runs/901"
      And the log of the check "test" on commit "m3rg001" names the failing tests "parses the config" and "reads the board"
      And the factory has read CI on commit "m3rg001" and filed its bug item
      And a judge that fails every line
      When the readiness gate checks the bug item
      Then the bug item is ready
      And the judge was not asked about the bug item

    @ac-4
    Scenario: A bug item filed for a check whose log names no test also passes readiness without the judge
      Given CI failed the check "build" on commit "m3rg001", with the URL "https://github.com/acme/widgets/runs/904"
      And the log of the check "build" on commit "m3rg001" names no failing test
      And the factory has read CI on commit "m3rg001" and filed its bug item
      And a judge that fails every line
      When the readiness gate checks the bug item
      Then the bug item is ready
      And the judge was not asked about the bug item

    @ac-4
    Scenario: The factory can claim the unchanged bug item with no person acting on it
      Given CI failed the check "test" on commit "m3rg001", with the URL "https://github.com/acme/widgets/runs/901"
      And the log of the check "test" on commit "m3rg001" names the failing test "parses the config"
      And the factory has read CI on commit "m3rg001" and filed its bug item
      And a judge that fails every line
      When the readiness gate checks the bug item
      Then the bug item has no readiness comment asking a person to change it
      And the bug item is the next item the factory claims

    @ac-4 @regression
    Scenario: An item a person filed with the same body as a red main's item is still read by the judge
      Given a person files an item whose body is word for word the body of a bug item the factory filed for a red main
      And a judge that fails every line
      When the readiness gate checks the person's item
      Then the judge was asked about the person's item
      And the person's item is not ready

  Rule: Once a person edits a red main's item, the judge reads it like any other item

    @ac-5 @regression
    Scenario: A bug item whose body a person edited is read by the judge
      Given CI failed the check "test" on commit "m3rg001", with the URL "https://github.com/acme/widgets/runs/901"
      And the log of the check "test" on commit "m3rg001" names the failing test "parses the config"
      And the factory has read CI on commit "m3rg001" and filed its bug item
      And a person has edited the bug item's body to add the line "Also check the config loader."
      And a judge that passes every line
      When the readiness gate checks the bug item
      Then the judge was asked about the bug item
      And the bug item is ready

    @ac-5 @regression
    Scenario: An edited bug item the judge fails is not ready, as any other item would be
      Given CI failed the check "test" on commit "m3rg001", with the URL "https://github.com/acme/widgets/runs/901"
      And the log of the check "test" on commit "m3rg001" names the failing test "parses the config"
      And the factory has read CI on commit "m3rg001" and filed its bug item
      And a person has edited the bug item's body to add the line "On every run, the suite passes."
      And a judge that fails line 1 because "a criterion can't be checked by one test run"
      When the readiness gate checks the bug item
      Then the judge was asked about the bug item
      And the bug item is not ready
      And the bug item has one comment, which quotes the failed line word for word
