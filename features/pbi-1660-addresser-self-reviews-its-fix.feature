@pbi-1660
Feature: The PR addresser reviews the new code in its own fix before it goes back to CI and PR review
  A first build gets a self-review before its PR opens. Code the PR addresser adds later goes straight to CI and the PR
  reviewer, so a fault in it costs at least one more review round and one more wait on CI.
  With this item, the PR addresser's brief tells it to review its own diff before it ends, to correct what it finds, and
  to report what it reviewed in "self-review lines". A self-review line is a line of its last message that starts with
  "SELF-REVIEW:". The attempt's recorded message, which Run detail shows, holds those lines. When the addresser
  committed a change and gave no such line, the recorded message says it reported no self-review, and nothing else about
  the attempt changes.
  Two stages brief the PR addresser. "Address" answers the comments of people the repo trusts, and "PR review" answers
  the findings of the factory's own PR reviewer, in rounds. The PR addresser ends its last message at address with the
  line "ADDRESS DONE". The "branch tip last pushed" is the newest commit the item's branch on GitHub holds.
  Every scenario but the last runs the cell engine against a fake control plane, a fake agent and a fake repo host. The
  last one starts the worker and reads what it prints.

  Rule: Address's brief tells the PR addresser to review its own diff before it ends

    Background:
      Given a run for item 482 that resumes at address
      And PR 57 is still open
      And the branch merges the base with no conflict
      And "octo" is an allowlisted user
      And CI passes on every commit unless a scenario says otherwise
      And the PR reviewer finds nothing on its first review
      And "octo"'s unresolved thread "A total of -0.5 is shown as 0." on line 12 of "src/totals.ts" on PR 57 sent the item back to address

    @ac-1
    Scenario: A trusted person's finding comes with the instruction to review the diff of the fix
      Given the PR addresser fixes that thread with a new commit
      When the cell runs
      Then the PR addresser's first brief holds "A total of -0.5 is shown as 0." among its review comments
      And the PR addresser's first brief tells it to review its own diff before it ends
      And the PR addresser's first brief says that diff runs from the branch tip last pushed to its new commit

    @ac-1
    Scenario: After an unfinished attempt, the next brief counts the commits that attempt left as part of the diff
      Given the PR addresser's first attempt commits a change and ends without the line "ADDRESS DONE"
      And the PR addresser's second attempt fixes that thread with a new commit
      When the cell runs
      Then the PR addresser's second brief tells it to review its own diff before it ends
      And the PR addresser's second brief says that diff runs from the branch tip last pushed to its new commit
      And the PR addresser's second brief says that diff includes commits an unfinished attempt left

    @ac-1
    Scenario: A fix handed back for a failed Definition of Done line comes with the instruction again
      Given the PR addresser fixes that thread with a new commit that fails a Definition of Done line naming no CI check
      And given the failed line, the PR addresser commits a fix that passes it
      When the cell runs
      Then the PR addresser's second brief names the failed Definition of Done line as a finding
      And the PR addresser's second brief tells it to review its own diff before it ends

    @ac-3
    Scenario: The brief names what to check for each behaviour the diff adds or alters
      Given the PR addresser fixes that thread with a new commit
      When the cell runs
      Then the PR addresser's first brief tells it to check each of these, for each behaviour its diff adds or alters:
        | check                                                   |
        | empty values                                            |
        | repeated values                                         |
        | values that are already present                         |
        | input with other content before the part the code reads |
        | input with other content after the part the code reads  |
        | that each caller passes any new value through           |
        | that a test covers each caller's passing of a new value |
        | that a test fails when the behaviour is wrong           |

    @ac-4
    Scenario: The brief asks for corrections to be committed, and for one report line per behaviour
      Given the PR addresser fixes that thread with a new commit
      When the cell runs
      Then the PR addresser's first brief tells it to correct what its self-review finds and commit that before it ends
      And the PR addresser's first brief tells it to report one line "SELF-REVIEW: <behaviour>: <test file and test name>" for each new or altered behaviour
      And the PR addresser's first brief tells it to report "SELF-REVIEW: none" when its diff adds or alters no behaviour

    @ac-4
    Scenario: The report goes before the completion line, which stays last
      Given the PR addresser fixes that thread with a new commit
      When the cell runs
      Then the PR addresser's first brief tells it to write its self-review lines before the line "ADDRESS DONE"
      And the PR addresser's first brief tells it to end its last message with the line "ADDRESS DONE"

  Rule: PR review's brief holds the same self-review instructions as address's brief

    @ac-2
    Scenario: A finding of the factory's reviewer comes with the instructions address gives, word for word
      Given a run for item 482 that resumes at address
      And PR 57 is still open
      And the branch merges the base with no conflict
      And "octo" is an allowlisted user
      And CI passes on every commit unless a scenario says otherwise
      And "octo"'s unresolved thread "A total of -0.5 is shown as 0." on line 12 of "src/totals.ts" on PR 57 sent the item back to address
      And the PR addresser fixes that thread with a new commit
      And the PR reviewer then reports a finding "An empty retry limit crashes." on line 30 of "src/retry.ts" on its first review
      And the PR addresser fixes the reviewer's finding with a new commit
      And the PR reviewer finds that thread fixed on its second review, with no new finding
      When the cell runs
      Then the PR addresser's first brief, at address, tells it to review its own diff before it ends
      And the PR addresser's second brief, at PR review, holds "An empty retry limit crashes." among its review comments
      And the PR addresser's second brief holds the same self-review instructions as its first, word for word

    @ac-2
    Scenario: A later round's finding comes with the same instructions as the first round's
      Given a run for item 482 whose scenarios were signed off and whose PR is open
      And CI passes on every commit unless a scenario says otherwise
      And the PR reviewer reports a finding "A total of -0.5 is shown as 0." on line 12 of "src/totals.ts" on its first review
      And the PR addresser fixes it with a new commit
      And the PR reviewer reports a finding "An empty retry limit crashes." on line 30 of "src/retry.ts" on its second review, and finds the first one fixed
      And the PR addresser then fixes it with a new commit
      And the PR reviewer finds that thread fixed on its third review, with no new finding
      When the cell runs from the PR review
      Then the PR addresser's first brief tells it to review its own diff before it ends
      And the PR addresser's second brief holds the same self-review instructions as its first, word for word

  Rule: At address, the attempt's recorded message holds the self-review lines, or says there were none for a committed change

    Background:
      Given a run for item 482 that resumes at address
      And PR 57 is still open
      And the branch merges the base with no conflict
      And "octo" is an allowlisted user
      And CI passes on every commit unless a scenario says otherwise
      And the PR reviewer finds nothing on its first review
      And "octo"'s unresolved thread "A total of -0.5 is shown as 0." on line 12 of "src/totals.ts" on PR 57 sent the item back to address

    @ac-5 @ac-8 @regression
    Scenario: Self-review lines followed by the completion line are recorded, and the attempt is read as finished
      Given the PR addresser fixes that thread with a new commit, and its last message is:
        """
        Negative totals now keep their sign.

        SELF-REVIEW: a negative total keeps its sign: src/totals.test.ts "keeps the sign"
        SELF-REVIEW: an empty list totals 0: src/totals.test.ts "totals an empty list"
        ADDRESS DONE
        """
      When the cell runs
      Then the recorded message of address's first attempt holds each of these lines:
        | line                                                                              |
        | SELF-REVIEW: a negative total keeps its sign: src/totals.test.ts "keeps the sign" |
        | SELF-REVIEW: an empty list totals 0: src/totals.test.ts "totals an empty list"    |
      And the recorded message of address's first attempt doesn't say the PR addresser reported no self-review
      And address's first attempt is recorded as finished
      And address's first attempt is recorded as passed
      And the item moves to InReview

    @ac-5 @ac-8 @regression
    Scenario: A report that the diff altered no behaviour is recorded, and isn't taken for a missing one
      Given the PR addresser fixes that thread with a new commit, and its last message is:
        """
        Renamed the variable.

        SELF-REVIEW: none
        ADDRESS DONE
        """
      When the cell runs
      Then the recorded message of address's first attempt holds the line "SELF-REVIEW: none"
      And the recorded message of address's first attempt doesn't say the PR addresser reported no self-review
      And address's first attempt is recorded as finished
      And address's first attempt is recorded as passed

    @ac-5
    Scenario: The lines of a fix and of the further fix a failed Definition of Done line asked for are all recorded
      Given the PR addresser fixes that thread with a new commit that fails a Definition of Done line naming no CI check, and reports "SELF-REVIEW: a negative total keeps its sign: src/totals.test.ts keeps the sign"
      And given the failed line, the PR addresser commits a fix that passes it, and reports "SELF-REVIEW: an empty list totals 0: src/totals.test.ts totals an empty list"
      When the cell runs
      Then the recorded message of address's first attempt holds each of these lines:
        | line                                                                            |
        | SELF-REVIEW: a negative total keeps its sign: src/totals.test.ts keeps the sign |
        | SELF-REVIEW: an empty list totals 0: src/totals.test.ts totals an empty list    |

    @ac-5 @regression
    Scenario: Self-review lines don't stand in for the completion line, and are still recorded
      Given the PR addresser's first attempt commits a change, and its last message is:
        """
        SELF-REVIEW: a negative total keeps its sign: src/totals.test.ts keeps the sign
        """
      And the PR addresser's second attempt fixes that thread with a new commit
      When the cell runs
      Then the recorded message of address's first attempt holds the line "SELF-REVIEW: a negative total keeps its sign: src/totals.test.ts keeps the sign"
      And address's first attempt is recorded as not finished
      And address's first attempt is recorded as failed

    @ac-6
    Scenario: A committed change with no self-review line is noted, and the attempt passes as it would with one
      Given the PR addresser fixes that thread with a new commit, and its last message is:
        """
        Negative totals now keep their sign.
        ADDRESS DONE
        """
      When the cell runs
      Then the recorded message of address's first attempt says the PR addresser reported no self-review
      And address's first attempt is recorded as finished
      And address's first attempt is recorded as passed
      And address ran 1 attempt
      And the PR addresser's commit was pushed
      And the thread "A total of -0.5 is shown as 0." is resolved
      And the item moves to InReview

    @ac-7
    Scenario: A reply with no commit isn't noted as missing a self-review
      Given the PR addresser only replies "The report rounds on purpose." on that thread, and its last message is:
        """
        Replied on the thread.
        ADDRESS DONE
        """
      When the cell runs
      Then the PR addresser's first brief tells it to review its own diff before it ends
      And the recorded message of address's first attempt says nothing about a missing self-review
      And address's first attempt is recorded as passed

    @ac-7
    Scenario: The factory's own merge of the base doesn't count as a change the PR addresser committed
      Given the base has a new commit, which the factory merges into the branch before the PR addresser runs
      And the PR addresser only replies "The report rounds on purpose." on that thread, and its last message is:
        """
        Replied on the thread.
        ADDRESS DONE
        """
      When the cell runs
      Then the PR addresser's first brief tells it to review its own diff before it ends
      And the recorded message of address's first attempt says nothing about a missing self-review

  Rule: At PR review, the attempt's recorded message holds every round's self-review lines, or says there were none for a committed change

    Background:
      Given a run for item 482 whose scenarios were signed off and whose PR is open
      And CI passes on every commit unless a scenario says otherwise
      And the PR reviewer reports a finding "A total of -0.5 is shown as 0." on line 12 of "src/totals.ts" on its first review

    @ac-5
    Scenario: The self-review lines of a fix are recorded
      Given the PR addresser fixes it with a new commit, and its last message is:
        """
        SELF-REVIEW: a negative total keeps its sign: src/totals.test.ts "keeps the sign"
        SELF-REVIEW: an empty list totals 0: src/totals.test.ts "totals an empty list"
        ADDRESS DONE
        """
      And the PR reviewer finds that thread fixed on its second review, with no new finding
      When the cell runs from the PR review
      Then the recorded message of pr-review's first attempt holds each of these lines:
        | line                                                                              |
        | SELF-REVIEW: a negative total keeps its sign: src/totals.test.ts "keeps the sign" |
        | SELF-REVIEW: an empty list totals 0: src/totals.test.ts "totals an empty list"    |
      And the recorded message of pr-review's first attempt doesn't say the PR addresser reported no self-review
      And pr-review's first attempt is recorded as passed
      And the item moves to InReview

    @ac-5
    Scenario: Two rounds' self-review lines are both recorded
      Given the PR addresser fixes it with a new commit, and reports "SELF-REVIEW: a negative total keeps its sign: src/totals.test.ts keeps the sign"
      And the PR reviewer reports a finding "An empty retry limit crashes." on line 30 of "src/retry.ts" on its second review, and finds the first one fixed
      And the PR addresser then fixes it with a new commit, and reports "SELF-REVIEW: an empty retry limit means no retry: src/retry.test.ts takes an empty limit"
      And the PR reviewer finds that thread fixed on its third review, with no new finding
      When the cell runs from the PR review
      Then the recorded message of pr-review's first attempt holds each of these lines:
        | line                                                                                     |
        | SELF-REVIEW: a negative total keeps its sign: src/totals.test.ts keeps the sign          |
        | SELF-REVIEW: an empty retry limit means no retry: src/retry.test.ts takes an empty limit |

    @ac-6
    Scenario: A committed change with no self-review line is noted, and the attempt passes as it would with one
      Given the PR addresser fixes it with a new commit, and its last message holds no self-review line
      And the PR reviewer finds that thread fixed on its second review, with no new finding
      When the cell runs from the PR review
      Then the recorded message of pr-review's first attempt says the PR addresser reported no self-review
      And pr-review's first attempt is recorded as passed
      And the PR reviewer ran 2 times
      And the PR addresser ran 1 time
      And the item moves to InReview

    @ac-6
    Scenario: One round's report doesn't hide that a later round's change had none
      Given the PR addresser fixes it with a new commit, and reports "SELF-REVIEW: a negative total keeps its sign: src/totals.test.ts keeps the sign"
      And the PR reviewer reports a finding "An empty retry limit crashes." on line 30 of "src/retry.ts" on its second review, and finds the first one fixed
      And the PR addresser then fixes it with a new commit, and its last message holds no self-review line
      And the PR reviewer finds that thread fixed on its third review, with no new finding
      When the cell runs from the PR review
      Then the recorded message of pr-review's first attempt holds the line "SELF-REVIEW: a negative total keeps its sign: src/totals.test.ts keeps the sign"
      And the recorded message of pr-review's first attempt says the PR addresser reported no self-review
      And pr-review's first attempt is recorded as passed

    @ac-7
    Scenario: A round that only replies isn't noted as missing a self-review
      Given the PR addresser only replies "The report rounds on purpose." on that thread, and its last message holds no self-review line
      And the PR reviewer accepts that reply on its second review, with no new finding
      When the cell runs from the PR review
      Then the PR addresser's first brief tells it to review its own diff before it ends
      And the recorded message of pr-review's first attempt says nothing about a missing self-review
      And pr-review's first attempt is recorded as passed

  Rule: The worker says as it starts that the PR addresser is asked to self-review its fix

    @ac-1
    Scenario: One of the worker's start lines says so and ends with this item's number
      When the worker starts
      Then exactly one line it prints as it starts says that the PR addresser is asked to self-review the new code in its fix
      And that line ends with "(#1660)"
