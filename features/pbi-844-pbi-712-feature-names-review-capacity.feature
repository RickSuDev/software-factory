@pbi-844
Feature: #712's feature file names review capacity on the factory's open PRs, not the waiting-count brake #711 replaced, so its scenarios say what they set up
  #712's feature file, `features/pbi-712-start-now-over-wip-limit.feature`, says a Start now item isn't held back by
  "the brake that holds new work back while the waiting count is at review_capacity". #711 replaced that brake.
  Since #711, review capacity counts the factory's own open PRs, and an unanswered sign-off or question isn't counted.
  The file still names the old brake in its description, in a rule name and in scenario names. Its setup steps no
  longer say what they set up. The step "items wait on a person: unanswered sign-offs, unanswered questions or PRs in
  review" really creates that many open factory PRs, and neither a sign-off nor a question. A scenario named for the
  waiting count at review capacity sets up an unanswered question, an unanswered sign-off and one PR in review, which
  is one open factory PR, not three.
  With this item, the file reads as it does in commit 03e4d797. Review capacity on the factory's open PRs takes the
  old brake's place in the file's description, rule names, scenario names and setup steps. Each setup step's text
  says what it sets up, and every #712 scenario passes.
  The "setup steps" of a scenario are its Background steps and its Given steps, with And steps that follow a Given
  counted as Given. An "open factory PR" is #711's: a pull request the factory opened for an item's run that hasn't
  merged or closed. The review capacity in #712's scenarios is 3. Scenarios that run #712's scenarios need Postgres,
  which each test starts for itself, as #712's own do. Commit 03e4d797 is the source of the file's new text when
  building, but it isn't on main, so no scenario reads it: the scenarios check the file's wording instead.
  These scenarios run on main and on every later branch, so none of them starts a nested test run. The suite that
  runs them also runs #712's own scenarios, so whether those pass is checked in the same run. Today every step of
  #712's scenarios already matches exactly one step definition, so the scenario that checks only that carries the
  regression tag and passes before the build.

  Rule: Review capacity on the factory's open PRs replaces the waiting-count brake in the file's description, rule names, scenario names and setup steps

    @ac-1
    Scenario Outline: The file's <part> no longer name the waiting count or the people items wait on
      When the owner reads the <part> of "features/pbi-712-start-now-over-wip-limit.feature"
      Then none of them says "waiting count" or "waiting-count"
      And none of them says "wait on a person" or "waiting on a person"

      Examples:
        | part                                               |
        | description                                        |
        | rule names                                         |
        | scenario names, with each outline's examples filled in |
        | setup steps, with each outline's examples filled in    |

    @ac-1
    Scenario: The file's description says review capacity counts the factory's open PRs
      When the owner reads the description of "features/pbi-712-start-now-over-wip-limit.feature"
      Then it says review capacity counts the factory's open PRs
      And it says a Start now item is claimed even when the factory's open PRs are at review capacity

    @ac-1
    Scenario: One rule name says review capacity on the factory's open PRs doesn't hold a Start now item back
      When the owner reads the rule names of "features/pbi-712-start-now-over-wip-limit.feature"
      Then one rule name says review capacity on the factory's open PRs doesn't hold a Start now item back

    @ac-1
    Scenario: Each scenario named for review capacity names the factory's open PRs
      When the owner reads the scenario names of "features/pbi-712-start-now-over-wip-limit.feature"
      Then every scenario name that says "review capacity" also says "open PRs" or "open factory PRs"
      And at least one scenario name says "review capacity"

  Rule: Each setup step's text says what it sets up

    @ac-2
    Scenario: The step about items waiting on a person no longer creates open factory PRs
      When the step "3 items wait on a person: unanswered sign-offs, unanswered questions or PRs in review" is matched against the suite's step definitions in the same process
      Then no step definition matches it

    @ac-2
    Scenario: Every setup step of #712's scenarios that leaves open factory PRs says so in its text, with how many
      When each setup step of #712's scenarios runs by itself on an empty factory
      Then every step that leaves open factory PRs names open factory PRs in its text
      And the number of open factory PRs it leaves is the number its text gives, or one when its text names a single item

    @ac-2
    Scenario: Each #712 scenario named for review capacity sets up at least as many open factory PRs as the review capacity
      When the setup steps of each #712 scenario whose name says "review capacity" run on an empty factory
      Then each such scenario leaves at least 3 open factory PRs before its first When
      And each such scenario's name says how its open factory PRs stand against review capacity, at it or over it

  Rule: Every #712 scenario passes

    @ac-3 @regression
    Scenario: Every step of #712's scenarios matches exactly one step definition
      When each step of "features/pbi-712-start-now-over-wip-limit.feature", with each outline's examples filled in, is matched against the suite's step definitions in the same process
      Then every step matches exactly one step definition
