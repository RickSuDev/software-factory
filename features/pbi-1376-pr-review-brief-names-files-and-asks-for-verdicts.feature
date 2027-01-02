@pbi-1376
Feature: The PR reviewer's brief names every changed file and asks for a verdict on each criterion, and its review shows those verdicts
  The PR reviewer is told to read every changed file against every line of the repo's pr-review.md, but nothing in its
  brief names those files, and nothing in its answer shows which lines it judged. So an approval can skip a file or a
  line without anyone seeing it.
  With this item, each round's brief lists the files the PR changes, and asks for a passed or failed verdict on each
  criterion and on each of the factory's own checks, with the files read for it. The review the factory posts shows each
  criterion with its verdict, and names a criterion the reviewer gave no verdict for.
  Every scenario runs the engine against a fake control plane, a fake agent, a fake repo host and a scratch repo, so
  cells run them all. A "round" is one review by the PR reviewer. A "criterion" is a top-level `- [ ]` line of the repo's
  pr-review.md. "The factory's checks" are the ones the brief holds under its own heading after the rubric. A review's
  "summary" is the review's own text on the PR, apart from its line comments.
  These scenarios say what the summary tells its reader, and leave its layout open.

  Background:
    Given a run for item 482 whose scenarios were signed off
    And CI passes on every commit unless a scenario says otherwise
    And the repo's pr-review.md holds these criteria:
      | criterion                                         |
      | The change breaks no behaviour that worked before |
      | Each error the change can meet is handled         |
      | Each new behaviour has a test                     |

  Rule: Each round's brief lists every file path the PR's diff changes at the head under review

    @ac-1
    Scenario: The brief lists the files the PR adds, edits and deletes
      Given the PR's branch makes these changes:
        | change  | path               |
        | adds    | src/vat.ts         |
        | edits   | src/totals.ts      |
        | deletes | src/old-totals.ts  |
        | edits   | docs/totals.md     |
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the list of changed files in the PR reviewer's brief holds each of these paths:
        | path              |
        | src/vat.ts        |
        | src/totals.ts     |
        | src/old-totals.ts |
        | docs/totals.md    |

    @ac-1
    Scenario: A renamed file is listed under its old path and its new one
      Given the PR's branch renames "src/sums.ts" to "src/totals/sums.ts"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the list of changed files in the PR reviewer's brief holds each of these paths:
        | path               |
        | src/sums.ts        |
        | src/totals/sums.ts |

    @ac-1
    Scenario: A path with a space or an accent is listed as it is written
      Given the PR's branch makes these changes:
        | change | path                   |
        | adds   | docs/price list.md     |
        | adds   | docs/résumé-totals.md  |
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the list of changed files in the PR reviewer's brief holds each of these paths:
        | path                  |
        | docs/price list.md    |
        | docs/résumé-totals.md |

    @ac-1
    Scenario: A PR that changes many files has every one of them listed
      Given the PR's branch adds 400 files
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the list of changed files in the PR reviewer's brief holds the path of each of those 400 files

    @ac-1
    Scenario: The next round's list also holds a file the addresser's fix adds
      Given the PR's branch makes these changes:
        | change | path          |
        | edits  | src/totals.ts |
      And the PR reviewer reports a finding "This misses the VAT." on line 12 of "src/totals.ts" on its first review
      And the PR addresser fixes it with a new commit that adds "src/vat-rates.ts"
      And the PR reviewer finds that thread fixed on its second review, with no new finding
      When the cell runs
      Then the list of changed files in the PR reviewer's second brief holds each of these paths:
        | path             |
        | src/totals.ts    |
        | src/vat-rates.ts |
      And the list of changed files in the PR reviewer's first brief doesn't hold "src/vat-rates.ts"

    @ac-1
    Scenario: A file only main changed since the branch started isn't listed as the PR's
      Given the PR's branch makes these changes:
        | change | path          |
        | edits  | src/totals.ts |
      And the scratch repo's main has since gained a commit that changes only "src/login.ts"
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the list of changed files in the PR reviewer's brief holds each of these paths:
        | path          |
        | src/totals.ts |
      And the list of changed files in the PR reviewer's brief doesn't hold "src/login.ts"

  Rule: Each round's brief asks for a passed or failed verdict on every criterion and every factory check, with the files read for it, before the last line

    @ac-2
    Scenario: The brief asks for a verdict on each of the repo's criteria
      Given the PR reviewer finds nothing on its first review
      When the cell runs
      Then the PR reviewer's brief asks for a verdict, passed or failed, on each of the repo's 3 criteria
      And it asks for the files read for each of those verdicts
      And it asks for those verdicts before the last line, APPROVED or OPEN

    @ac-2
    Scenario: The brief asks for a verdict on each of the factory's checks
      Given the PR reviewer finds nothing on its first review
      When the cell runs
      Then the PR reviewer's brief asks for a verdict, passed or failed, on each of the factory's checks it holds
      And it asks for the files read for each of those verdicts
      And it asks for those verdicts before the last line, APPROVED or OPEN

    @ac-2
    Scenario: A later round's brief asks for every verdict again
      Given the PR reviewer reports a finding "This misses the VAT." on line 12 of "src/totals.ts" on its first review
      And the PR addresser fixes it with a new commit
      And the PR reviewer finds that thread fixed on its second review, with no new finding
      When the cell runs
      Then the PR reviewer's second brief asks for a verdict, passed or failed, on each of the repo's 3 criteria
      And the PR reviewer's second brief asks for a verdict, passed or failed, on each of the factory's checks it holds

    @ac-2
    Scenario: Guidance in pr-review.md that isn't a criterion gets no verdict of its own
      Given the repo's pr-review.md also holds the paragraph "Read the docs folder first."
      And under its first criterion the repo's pr-review.md holds the nested line "Check empty and zero totals."
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the PR reviewer's brief asks for a verdict, passed or failed, on each of the repo's 3 criteria
      And it asks for no verdict on "Read the docs folder first."
      And it asks for no verdict on "Check empty and zero totals."

  Rule: An approval's summary lists each criterion with the verdict the reviewer gave it

    @ac-3
    Scenario: An approval shows every criterion as passed
      Given the PR reviewer approves on its first review and gives these verdicts:
        | criterion                                         | verdict |
        | The change breaks no behaviour that worked before | passed  |
        | Each error the change can meet is handled         | passed  |
        | Each new behaviour has a test                     | passed  |
      When the cell runs
      Then the first review's summary lists each of these criteria once, with its verdict:
        | criterion                                         | verdict |
        | The change breaks no behaviour that worked before | passed  |
        | Each error the change can meet is handled         | passed  |
        | Each new behaviour has a test                     | passed  |
      And the first review's summary names no criterion as having no verdict

    @ac-3
    Scenario: An approval after a fix shows that round's verdicts, not the earlier round's
      Given the PR reviewer reports a finding "This misses the VAT." on line 12 of "src/totals.ts" on its first review
      And the PR reviewer's first review gives these verdicts:
        | criterion                                         | verdict |
        | The change breaks no behaviour that worked before | failed  |
        | Each error the change can meet is handled         | passed  |
        | Each new behaviour has a test                     | passed  |
      And the PR addresser fixes it with a new commit
      And the PR reviewer finds that thread fixed on its second review, with no new finding
      And the PR reviewer's second review gives these verdicts:
        | criterion                                         | verdict |
        | The change breaks no behaviour that worked before | passed  |
        | Each error the change can meet is handled         | passed  |
        | Each new behaviour has a test                     | passed  |
      When the cell runs
      Then the second review's summary lists each of these criteria once, with its verdict:
        | criterion                                         | verdict |
        | The change breaks no behaviour that worked before | passed  |
        | Each error the change can meet is handled         | passed  |
        | Each new behaviour has a test                     | passed  |

  Rule: A review's summary names each criterion the reviewer gave no verdict for

    @ac-4
    Scenario: An approval that skips one criterion names it as having no verdict
      Given the PR reviewer approves on its first review and gives these verdicts:
        | criterion                                         | verdict |
        | The change breaks no behaviour that worked before | passed  |
        | Each new behaviour has a test                     | passed  |
      When the cell runs
      Then the first review's summary names "Each error the change can meet is handled" as having no verdict
      And the first review's summary names no other criterion as having no verdict

    @ac-4
    Scenario: A review with a finding that skips one criterion names it too
      Given the PR reviewer reports a finding "This misses the VAT." on line 12 of "src/totals.ts" on its first review
      And the PR reviewer's first review gives these verdicts:
        | criterion                                         | verdict |
        | The change breaks no behaviour that worked before | failed  |
        | Each error the change can meet is handled         | passed  |
      And the PR addresser fixes it with a new commit
      And the PR reviewer finds that thread fixed on its second review, with no new finding
      When the cell runs
      Then the first review's summary names "Each new behaviour has a test" as having no verdict
      And the first review's summary names no other criterion as having no verdict

    @ac-4
    Scenario: An answer that is neither passed nor failed counts as no verdict
      Given the PR reviewer approves on its first review and gives these verdicts:
        | criterion                                         | verdict |
        | The change breaks no behaviour that worked before | passed  |
        | Each error the change can meet is handled         | unsure  |
        | Each new behaviour has a test                     | passed  |
      When the cell runs
      Then the first review's summary names "Each error the change can meet is handled" as having no verdict
      And the first review's summary names no other criterion as having no verdict
