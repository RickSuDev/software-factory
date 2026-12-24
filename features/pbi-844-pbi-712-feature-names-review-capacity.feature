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
  which each test starts for itself, as #712's own do.
  Today's #712 scenarios already pass, so the one scenario that checks only that is tagged @regression and passes
  before the build.

  Rule: #712's feature file reads as it does in commit 03e4d797

    @ac-1
    Scenario: The file on the branch matches commit 03e4d797's copy word for word
      Given the copy of "features/pbi-712-start-now-over-wip-limit.feature" that commit 03e4d797 holds
      When the owner reads "features/pbi-712-start-now-over-wip-limit.feature" on the branch
      Then it matches that copy word for word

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
      Given a scenario whose only setup step is "3 items wait on a person: unanswered sign-offs, unanswered questions or PRs in review"
      When that scenario runs against the suite's step definitions
      Then either no step definition matches that step, or the scenario ends with no open factory PR
      And no step definition in the suite that matches that step creates an open factory PR

    @ac-2
    Scenario: Every setup step of #712's scenarios that leaves open factory PRs says so in its text, with how many
      When each setup step of #712's scenarios runs by itself on an empty factory
      Then every step that leaves open factory PRs names open factory PRs in its text
      And the number of open factory PRs it leaves is the number its text gives, or one when its text names a single item

    @ac-2
    Scenario: No setup step of #712's scenarios says it sets up open factory PRs and leaves a different number
      When each setup step of #712's scenarios runs by itself on an empty factory
      Then every step whose text names open factory PRs leaves as many open factory PRs as its text gives

    @ac-2
    Scenario: A setup step that says an item waits on an unanswered question or sign-off leaves no open factory PR
      When each setup step of #712's scenarios that says an item waits for an unanswered question or sign-off runs by itself on an empty factory
      Then it leaves no open factory PR
      And the item it names is waiting for the unanswered question or sign-off its text gives

    @ac-2
    Scenario: Each #712 scenario named for review capacity sets up at least as many open factory PRs as the review capacity
      When the setup steps of each #712 scenario whose name says "review capacity" run on an empty factory
      Then each such scenario leaves at least 3 open factory PRs before its first When
      And each such scenario's name says how its open factory PRs stand against review capacity, at it or over it

  Rule: Every #712 scenario passes

    @ac-3 @regression
    Scenario: Every scenario in #712's feature file passes
      When the suite runs "features/pbi-712-start-now-over-wip-limit.feature"
      Then every scenario in it passes
      And no step in it is undefined, pending or matched by more than one step definition

    @ac-3
    Scenario: Every scenario in #712's feature file, as commit 03e4d797 holds it, passes
      Given the copy of "features/pbi-712-start-now-over-wip-limit.feature" that commit 03e4d797 holds
      When the suite runs that copy
      Then every scenario in it passes
      And no step in it is undefined, pending or matched by more than one step definition
      And it runs as many scenarios as that copy holds, with each outline's examples counted
