@pbi-1610
Feature: The commit the factory makes when it merges a PR mentions no GitHub user by accident
  GitHub reads a name such as `@local` in a commit message as a mention, so it links and notifies whoever has that
  login. A cell already keeps such names out of the commits it pushes, but the squash commit on the default branch takes
  its first line from the PR's title, or from the commit's subject when the PR has only one commit, and either can
  still hold one. With this item, the factory sends its own first line when it would otherwise hold a bare mention, as
  it already does for a skip-CI marker such as "[skip ci]". A PR with neither is merged with the message GitHub writes.
  "Bare" means outside backticks. An email address is not a mention.
  Every scenario runs the poller against a fake GitHub, which builds a squash commit's message as GitHub does.

  Background:
    Given the factory holds an item in state "InReview" whose open run has PR 57 in "acme/widgets"
    And PR 57 is ready for the factory to merge

  Rule: A bare mention in the PR's title doesn't reach the squash commit's first line

    @ac-1
    Scenario Outline: A PR whose title holds a bare mention <place>
      Given PR 57's title is "<title>"
      And PR 57's commits have the messages "Add order scenarios" and "Make order tests pass"
      When the poller runs once
      Then the factory has merged PR 57 with a squash merge
      And the squash commit's first line holds no bare mention
      And the squash commit's first line still holds "<kept>"
      And the squash commit's first line ends with "(#57)"

      Examples:
        | place                   | title                                | kept                  |
        | in the middle           | Orders tagged @local stay off CI     | stay off CI           |
        | at the start            | @local orders stay off CI            | orders stay off CI    |
        | at the end              | Keep these orders off CI: @local     | Keep these orders off |
        | in brackets             | Keep orders off CI (@local)          | Keep orders off CI    |
        | beside another          | Run @local and @smoke orders apart   | orders apart          |
        | beside one in backticks | Run `@local` and @smoke orders apart | orders apart          |

  Rule: A bare mention in the subject of a PR's only commit doesn't reach the squash commit's first line

    @ac-2
    Scenario: A PR with one commit whose subject holds a bare mention
      Given PR 57's title is "Keep local orders off CI"
      And PR 57's only commit has the message "Orders tagged @local stay off CI"
      When the poller runs once
      Then the factory has merged PR 57 with a squash merge
      And the squash commit's first line holds no bare mention
      And the squash commit's first line still holds "stay off CI"
      And the squash commit's first line ends with "(#57)"

    @ac-2
    Scenario: A PR whose title and only commit's subject both hold a bare mention
      Given PR 57's title is "Orders tagged @local stay off CI"
      And PR 57's only commit has the message "Orders tagged @local stay off CI"
      When the poller runs once
      Then the factory has merged PR 57 with a squash merge
      And the squash commit's first line holds no bare mention

    @ac-2
    Scenario: A PR with one commit whose subject holds a bare mention and a skip-CI marker
      Given PR 57's title is "Keep local orders off CI"
      And PR 57's only commit has the message "Orders tagged @local stay off CI [skip ci]"
      When the poller runs once
      Then the factory has merged PR 57 with a squash merge
      And the squash commit's first line holds no bare mention

  Rule: GitHub writes the squash message of a PR with no mention and no skip-CI marker, as today

    @ac-3 @regression
    Scenario: A PR with several commits, none with a mention or a marker
      Given PR 57's title is "Keep local orders off CI"
      And PR 57's commits have the messages "Add order scenarios" and "Make order tests pass"
      When the poller runs once
      Then the factory has merged PR 57 with a squash merge
      And the factory sent no commit message with the merge

    @ac-3 @regression
    Scenario: A PR with one commit that has no mention and no marker
      Given PR 57's title is "Keep local orders off CI"
      And PR 57's only commit has the message "Make order tests pass"
      When the poller runs once
      Then the factory has merged PR 57 with a squash merge
      And the factory sent no commit message with the merge

    @ac-3 @regression
    Scenario: An email address in the title and in a commit is no mention
      Given PR 57's title is "Send order mail from orders@example.com"
      And PR 57's commits have the messages "Add order scenarios" and "Send mail from orders@example.com"
      When the poller runs once
      Then the factory has merged PR 57 with a squash merge
      And the factory sent no commit message with the merge

  Rule: A title with a skip-CI marker and a bare mention loses both

    @ac-4
    Scenario Outline: A PR whose title holds "<marker>" and a bare mention
      Given PR 57's title is "<title>"
      And PR 57's commits have the messages "Add order scenarios" and "Make order tests pass"
      When the poller runs once
      Then the factory has merged PR 57 with a squash merge
      And the squash commit's first line holds no bare mention
      And the squash commit's first line holds no skip-CI marker
      And the squash commit's first line ends with "(#57)"

      Examples:
        | marker    | title                                     |
        | [skip ci] | Say what [skip ci] does for @local orders |
        | [NO CI]   | Orders tagged @local stay off CI [NO CI]  |
