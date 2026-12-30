@pbi-1487
Feature: A log line counts as Live evidence only when it's the item's own numbered start line
  A PR body's "Live evidence" section can name a log line, which the factory waits for in the worker's output once the
  PR merges. Today any code file that holds the text is enough for the check (#1139). So a body can name a line that
  another process prints, or that the worker prints only on a rare event, and the merged item waits for it for days.
  The worker prints each line in the folder `src/worker/start-lines/` as it starts (#1083). With this item, in a repo
  that has that folder, a log line passes only when the item's own file there holds it and it ends with the item's
  issue number. For item 77 that is the file `src/worker/start-lines/77.ts` and the ending `(#77)`. A repo with no
  such folder, and a section that names an API route, are checked as before.
  An "ordinary code file" is a code file outside that folder that isn't a test. The scenarios run the cell engine
  against a fake control plane, a fake agent, a fake repo, a fake repo host and a fake CI, so they need no model and no
  network. The last one starts the worker and reads what it prints. Unless a scenario says otherwise, the judge passes
  every Definition of Done line and CI passes on every commit.

  Rule: A log line passes when the item's own start line file holds it and it ends with the item's number

    Background:
      Given a run for item 77 that has passed Green and Self-review
      And the run's item is issue #77
      And the repo's Definition of Done has a line requiring the PR body's "Live evidence" section
      And every other Definition of Done line passes
      And the repo has the start lines folder, which holds another item's start line

    @ac-1 @regression
    Scenario: The item's own start line passes, and the judge reads it
      Given the branch's file "src/worker/start-lines/77.ts" holds the line "orders: batches are saved together (#77)"
      And Open PR's agent writes a PR body whose "Live evidence" section is:
        """
        The worker prints, as it starts:

        `orders: batches are saved together (#77)`
        """
      When Open PR checks the Definition of Done
      Then the "Live evidence" line passes
      And the judge is asked about the "Live evidence" line
      And the judge's prompt holds "the worker log line `orders: batches are saved together (#77)` in the worker's output since it started"

    @ac-1 @regression
    Scenario: The judge can still fail the item's own start line
      Given the branch's file "src/worker/start-lines/77.ts" holds the line "orders: batches are saved together (#77)"
      And the judge answers "failed" for the "Live evidence" line, with the reason "the line says nothing about this change"
      And Open PR's agent writes a PR body whose "Live evidence" section is:
        """
        `orders: batches are saved together (#77)`
        """
      When Open PR checks the Definition of Done
      Then the "Live evidence" line fails
      And its finding holds the reason "the line says nothing about this change"

    @ac-6 @regression
    Scenario: A start line with a value in it passes when the body fills the value in
      Given the branch's file "src/worker/start-lines/77.ts" gives its line as the template string "orders: each batch holds ${size} orders (#77)"
      And Open PR's agent writes a PR body whose "Live evidence" section is:
        """
        `orders: each batch holds 50 orders (#77)`
        """
      When Open PR checks the Definition of Done
      Then the "Live evidence" line passes

  Rule: Any other log line fails, and the finding says what the item's own start line must be

    Background:
      Given a run for item 77 that has passed Green and Self-review
      And the run's item is issue #77
      And the repo's Definition of Done has a line requiring the PR body's "Live evidence" section
      And every other Definition of Done line passes
      And the repo has the start lines folder, which holds another item's start line

    @ac-2
    Scenario Outline: A line only an ordinary code file prints fails without asking the judge, <with or without the number>
      Given only an ordinary code file on the branch prints the line "<line>"
      And Open PR's agent writes a PR body whose "Live evidence" section is:
        """
        `<line>`
        """
      When Open PR checks the Definition of Done
      Then the "Live evidence" line fails
      And the judge isn't asked about the "Live evidence" line
      And its finding names the start line file "src/worker/start-lines/77.ts"
      And its finding names the ending "(#77)"

      Examples:
        | with or without the number | line                           |
        | without the item's number  | orders: saved in batches       |
        | with the item's number     | orders: saved in batches (#77) |

    @ac-3
    Scenario Outline: A line in the item's own start line file fails when it <has the wrong ending>
      Given the branch's file "src/worker/start-lines/77.ts" holds the line "<line>"
      And Open PR's agent writes a PR body whose "Live evidence" section is:
        """
        `<line>`
        """
      When Open PR checks the Definition of Done
      Then the "Live evidence" line fails
      And its finding says the log line must end with "(#77)"

      Examples:
        | has the wrong ending            | line                                     |
        | has no number                   | orders: batches are saved together       |
        | ends with another item's number | orders: batches are saved together (#12) |
        | holds the number before its end | orders: batches (#77) are saved together |

    @ac-4
    Scenario Outline: A line only another item's start line file holds fails when it ends with <a number>
      Given only the start line file of item 12 on the branch holds the line "<line>"
      And Open PR's agent writes a PR body whose "Live evidence" section is:
        """
        `<line>`
        """
      When Open PR checks the Definition of Done
      Then the "Live evidence" line fails

      Examples:
        | a number           | line                            |
        | that item's number | orders: invoices are sent (#12) |
        | this item's number | orders: invoices are sent (#77) |

    @ac-5
    Scenario: A start line file that takes its text from another module fails
      Given another module on the branch holds the text "orders: batches are saved together (#77)"
      And the branch's file "src/worker/start-lines/77.ts" takes its line from that module
      And Open PR's agent writes a PR body whose "Live evidence" section is:
        """
        `orders: batches are saved together (#77)`
        """
      When Open PR checks the Definition of Done
      Then the "Live evidence" line fails
      And its finding says the file "src/worker/start-lines/77.ts" must hold the line's text itself

  Rule: When the branch has no start line of the item's own, the first such failure sends the item back to Green

    Background:
      Given a run for item 77 that has passed Green and Self-review
      And the run's item is issue #77
      And the repo's Definition of Done has a line requiring the PR body's "Live evidence" section
      And every Definition of Done line about the branch passes on every commit
      And Open PR has 1 retry
      And the repo has the start lines folder, which holds another item's start line

    @ac-7
    Scenario: The item goes back to Green with the finding
      Given only an ordinary code file on the branch prints the line "orders: saved in batches"
      And Open PR's agent writes a body whose Live evidence names the log line "orders: saved in batches"
      When the cell runs
      Then the first attempt after Open PR attempt 1 is a Green attempt
      And the owner is asked no question before that Green attempt
      And Green's brief says the factory looked for the log line "orders: saved in batches"
      And Green's brief names "src/worker/start-lines/77.ts" and the ending "(#77)"

    @ac-7
    Scenario: The same failure a second time stays at Open PR
      Given only an ordinary code file on the branch prints the line "orders: saved in batches"
      And Open PR's agent writes a body whose Live evidence names the log line "orders: saved in batches" every time
      And Green's agent commits a change that prints no new line when it is sent back
      When the cell runs
      Then the item is sent back to Green for its live evidence exactly once
      And the first attempt after Open PR's first failure since Green is at Open PR

    @ac-7
    Scenario: The body is written again instead when the branch already has the item's own start line
      Given the branch's file "src/worker/start-lines/77.ts" holds the line "orders: batches are saved together (#77)"
      And only an ordinary code file on the branch prints the line "orders: saved in batches"
      And Open PR's agent writes a body whose Live evidence names the log line "orders: saved in batches"
      When the cell runs
      Then the first attempt after Open PR attempt 1 is Open PR attempt 2
      And no Green attempt runs

    @ac-8
    Scenario: A line Green names that only an ordinary code file prints isn't passed on as one the branch prints
      Given only an ordinary code file on the branch prints the line "orders: batch size is 50"
      And no file on the branch prints the line "orders: saved in batches"
      And Open PR's agent writes a body whose Live evidence names the log line "orders: saved in batches"
      And Green's agent makes no commit when it is sent back and names the line "orders: batch size is 50"
      When the cell runs
      Then Open PR runs again after that Green attempt
      And Open PR's first brief after Green doesn't name the line "orders: batch size is 50" as one the branch already prints

  Rule: A new PR summary written for a review comment meets the same check

    Background:
      Given a run for item 77 whose PR 57 is open at commit "c0ffee1"
      And the run's item is issue #77
      And the repo's Definition of Done has a line asking for a "Live evidence" section in the PR body
      And the repo has the start lines folder, which holds another item's start line
      And the branch's file "src/worker/start-lines/77.ts" holds the line "orders: batches are saved together (#77)"
      And only an ordinary code file on the branch prints the line "orders: saved in batches"
      And the factory last wrote PR 57's description with this summary:
        """
        ## Problem

        Orders over 100 items time out.

        ## Live evidence

        `orders: batches are saved together (#77)`
        """
      And CI passes on every commit

    @ac-9
    Scenario Outline: A summary that names another log line fails the check at <stage>
      Given a review comment on PR 57 asks at <stage> for a change to the PR's description
      And the PR addresser writes this new summary each time it's asked, and makes no commit:
        """
        ## Problem

        Orders over 100 items time out. Each batch now holds 50 orders.

        ## Live evidence

        `orders: saved in batches`
        """
      When the cell runs
      Then the PR addresser's second brief names the "Live evidence" line as a finding
      And the PR addresser's second brief names the start line file "src/worker/start-lines/77.ts"
      And PR 57's description never held "Each batch now holds 50 orders."

      Examples:
        | stage     |
        | address   |
        | PR review |

    @ac-9 @regression
    Scenario Outline: A summary that names the item's own start line passes the check at <stage>
      Given a review comment on PR 57 asks at <stage> for a change to the PR's description
      And the PR addresser writes this new summary each time it's asked, and makes no commit:
        """
        ## Problem

        Orders over 100 items time out. Each batch now holds 50 orders.

        ## Live evidence

        `orders: batches are saved together (#77)`
        """
      When the cell runs
      Then PR 57's description holds "Each batch now holds 50 orders."

      Examples:
        | stage     |
        | address   |
        | PR review |

  Rule: A section that names an API route is checked as before

    Background:
      Given a run for item 77 that has passed Green and Self-review
      And the run's item is issue #77
      And the repo's Definition of Done has a line requiring the PR body's "Live evidence" section
      And every other Definition of Done line passes
      And the repo has the start lines folder, which holds another item's start line

    @ac-10 @regression
    Scenario: A route and what its answer holds pass with no start line of the item's own
      Given Open PR's agent writes a PR body whose "Live evidence" section is:
        """
        `GET /v1/floor` answers with a body that holds `startNowFrom`.
        """
      When Open PR checks the Definition of Done
      Then the judge is asked about the "Live evidence" line
      And the "Live evidence" line passes

    @ac-10 @regression
    Scenario: A route whose answer holds a placeholder still fails
      Given Open PR's agent writes a PR body whose "Live evidence" section is:
        """
        `GET /v1/floor` answers with a body that holds `startNowFrom: <id>`.
        """
      When Open PR checks the Definition of Done
      Then the "Live evidence" line fails
      And its finding names the placeholder "<id>"

  Rule: A repo with no start lines folder needs no start line file and no number

    Background:
      Given a run for item 77 that has passed Green and Self-review
      And the run's item is issue #77
      And the repo's Definition of Done has a line requiring the PR body's "Live evidence" section
      And every other Definition of Done line passes
      And the repo has no start lines folder

    @ac-11 @regression
    Scenario: A log line an ordinary code file prints passes without an issue number
      Given only an ordinary code file on the branch prints the line "orders: saved in batches"
      And Open PR's agent writes a PR body whose "Live evidence" section is:
        """
        `orders: saved in batches`
        """
      When Open PR checks the Definition of Done
      Then the "Live evidence" line passes

    @ac-11 @regression
    Scenario: A log line only a unit test holds still fails
      Given the only file on the branch that holds the line "orders: saved in batches" is a unit test
      And Open PR's agent writes a PR body whose "Live evidence" section is:
        """
        `orders: saved in batches`
        """
      When Open PR checks the Definition of Done
      Then the "Live evidence" line fails

  Rule: Green and Open PR are told which file and ending a log line needs before they start

    @ac-12
    Scenario Outline: The first brief at <stage> names the item's start line file and the ending
      Given a run for item 77 that is about to start <stage>
      And the run's item is issue #77
      And the repo's Definition of Done has a line requiring the PR body's "Live evidence" section
      And the repo has the start lines folder, which holds another item's start line
      When the cell runs
      Then the first brief at <stage> says a log line used as Live evidence goes in "src/worker/start-lines/77.ts" and ends with "(#77)"

      Examples:
        | stage   |
        | Green   |
        | Open PR |

  Rule: The worker says at startup which log lines count as Live evidence

    @ac-13
    Scenario: One of the worker's start lines says so and ends with this item's number
      When the worker starts
      Then exactly one line it prints as it starts says that a log line counts as Live evidence only when it's the item's own numbered start line
      And that line ends with "(#1487)"
