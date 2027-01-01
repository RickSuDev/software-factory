@pbi-1637
Feature: The PR addresser judges each comment by the item's scope, answers every one, and asks a person when it's stuck
  Today the PR addresser is told to fix a comment that is right and to reply to one that isn't. It isn't told how to
  tell, what a reply has to show, or what to do with a comment that keeps coming back. A thread it fixes closes with no
  reply, so the reviewer has to find the commit.
  With this item, the addresser holds each comment against the item's issue, then traces the problem it names at the
  branch's head, and then fixes it, declines it or asks for a person. Every thread it works gets a reply: a fixed one
  names its commit once CI has passed, a declined one gives the evidence, and one that needs a person says what blocks
  it, stays open and takes the item to Needs input.
  The "account" of a fix is the addresser's own words on what changed. An "answer" is a reply the factory posted in a
  thread. "octo" is a trusted person, and "factory[bot]" is the login the factory posts under.
  Every scenario runs the cell engine against a fake control plane, a fake agent, a fake repo host and a fake CI, or
  reads the instructions a cell loads, so it needs no model and no network.

  Rule: The addresser is told to judge each comment by the item's issue, then by tracing it, and to fix, decline or ask a person

    @ac-1
    Scenario: The brief gives the two checks in order, and the three outcomes
      Given a run for item 482 that resumes at address
      And PR 57 is still open
      And the branch merges the base with no conflict
      And "octo" is an allowlisted user
      And CI passes on every commit unless a scenario says otherwise
      And "octo"'s unresolved thread "Why not use the tax table?" on line 12 of "src/totals.ts" on PR 57 sent the item back to address
      When the cell builds the PR addresser's brief
      Then the brief tells the addresser to hold each comment against the item's issue first
      And the brief tells the addresser to trace the problem at the branch's head next, before it changes any code
      And the brief gives exactly these outcomes for a comment:
        | outcome      | when                                                                                   |
        | fix          | the comment is inside the item and its claim holds                                     |
        | decline      | the comment falls outside the item, or its claim doesn't hold                          |
        | ask a person | the factory has answered the thread twice and it came back, or no fix passes its tests |

    @ac-1
    Scenario Outline: The <source> tells the addresser to <instruction>
      When a cell loads the PR addresser's <source>
      Then the <source> tells the addresser to <instruction>

      Examples:
        | source     | instruction                                                                                                             |
        | brief      | treat a comment as a claim to check, whoever wrote it                                                                   |
        | brief      | make the smallest change that removes the problem, with one commit for each comment                                     |
        | brief      | change nothing for a comment it declines                                                                                |
        | brief      | decline with the line of the issue the comment falls outside, or the file, line and commit that show the claim is wrong |
        | brief      | judge each point of a comment that makes several, and answer them all in one reply                                      |
        | brief      | say what changed for each thread it fixes                                                                               |
        | brief      | say what blocks a comment it leaves for a person                                                                        |
        | brief      | make every issue, PR, commit and file a reply names a link                                                              |
        | agent file | hold each comment against the item's issue first                                                                        |
        | agent file | trace the problem at the branch's head before it changes any code                                                       |
        | agent file | treat a comment as a claim to check, whoever wrote it                                                                   |
        | agent file | make the smallest change that removes the problem, with one commit for each comment                                     |
        | agent file | decline a comment that falls outside the item or whose claim doesn't hold, with the evidence                            |
        | agent file | ask a person when the factory has answered the thread twice and it came back, or no fix passes its tests                |
        | agent file | judge each point of a comment that makes several, and answer them all in one reply                                      |

  Rule: A thread fixed by a commit gets a reply that links the commit and says what changed, once CI has passed, and is then resolved

    Background:
      Given a run for item 482 that resumes at address
      And PR 57 is still open
      And the branch merges the base with no conflict
      And "octo" is an allowlisted user
      And "octo"'s unresolved thread "Why not use the tax table?" on line 12 of "src/totals.ts" on PR 57 sent the item back to address
      And the PR reviewer finds nothing on its first review

    @ac-2
    Scenario: The reviewer sees in the thread which commit fixed it and what changed
      Given CI passes on every commit unless a scenario says otherwise
      And the PR addresser fixes the thread "Why not use the tax table?" with a new commit, with the account "Totals now read the rate from the tax table."
      When the cell runs
      Then the factory posted 1 reply in the thread "Why not use the tax table?"
      And that reply opens with "✅ Fixed in"
      And that reply links the addresser's commit on GitHub
      And that reply holds "Totals now read the rate from the tax table."
      And the factory posted that reply only after CI passed on the addresser's commit
      And the factory resolved the thread "Why not use the tax table?" after posting that reply
      And the item moves to InReview

    @ac-2
    Scenario: Two threads fixed by two commits each get a reply that links their own commit
      Given CI passes on every commit unless a scenario says otherwise
      And "octo"'s unresolved thread "Name the retry limit." on line 30 of "src/retry.ts" is also on PR 57
      And the PR addresser fixes each of these threads with a commit of its own:
        | thread                     | account                                      |
        | Why not use the tax table? | Totals now read the rate from the tax table. |
        | Name the retry limit.      | The limit is now called maxRetries.          |
      When the cell runs
      Then the factory's replies open with "✅ Fixed in", and each links only its own thread's commit and holds its account:
        | thread                     | account                                      |
        | Why not use the tax table? | Totals now read the rate from the tax table. |
        | Name the retry limit.      | The limit is now called maxRetries.          |
      And the factory resolved the thread "Why not use the tax table?"
      And the factory resolved the thread "Name the retry limit."

    @ac-2
    Scenario: When the factory rewords the commit's message before the push, the reply links the commit GitHub has
      Given CI passes on every commit unless a scenario says otherwise
      And the PR addresser fixes the thread "Why not use the tax table?" with a commit whose message holds "[skip ci]", with the account "Totals now read the rate from the tax table."
      When the cell runs
      Then the factory posted 1 reply in the thread "Why not use the tax table?"
      And that reply opens with "✅ Fixed in"
      And the commit that reply links is on PR 57's branch on GitHub

    @ac-2
    Scenario: A fix CI fails on gets no reply, and the later fix CI passes on does
      Given the PR addresser's first fix of the thread "Why not use the tax table?" is a commit CI fails on
      And the PR addresser's second attempt fixes the thread with another commit, with the account "Totals now read the rate, and refunds keep their sign."
      And CI passes on that second commit
      When the cell runs
      Then the factory posted 1 reply in the thread "Why not use the tax table?"
      And that reply opens with "✅ Fixed in"
      And that reply links the second commit on GitHub
      And that reply holds "Totals now read the rate, and refunds keep their sign."
      And the factory posted that reply only after CI passed on the second commit

  Rule: When the claim ends while CI still runs on the fix, the claim that reads CI's pass posts the reply

    @ac-2
    Scenario: The next claim posts the reply and resolves the thread without the PR addresser running again
      Given a run for item 482 whose PR is in review
      And a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And the PR addresser fixed that thread with the commit "f1x0001", with the account "Totals now read the rate from the tax table."
      And address pushed the commit "f1x0001" and ended its claim while CI on it was still running
      And the factory had posted no reply in that thread when that claim ended
      And CI has since passed on "f1x0001"
      And the PR reviewer finds nothing on its first review
      When the next claim's cell runs from address
      Then in the next claim the PR addresser ran 0 times
      And the factory posted 1 reply in the thread "Why not use the tax table?"
      And that reply opens with "✅ Fixed in"
      And that reply links the commit "f1x0001" on GitHub
      And that reply holds "Totals now read the rate from the tax table."
      And the factory resolved the thread "Why not use the tax table?" after posting that reply

  Rule: A thread marked fixed with no account of what changed goes back to the addresser in the same attempt

    Background:
      Given a run for item 482 that resumes at address
      And PR 57 is still open
      And the branch merges the base with no conflict
      And "octo" is an allowlisted user
      And CI passes on every commit unless a scenario says otherwise
      And "octo"'s unresolved thread "Why not use the tax table?" on line 12 of "src/totals.ts" on PR 57 sent the item back to address
      And the PR reviewer finds nothing on its first review

    @ac-3
    Scenario Outline: With <account>, the addresser is asked for it, and the thread is then answered
      Given the PR addresser first marks the thread "Why not use the tax table?" fixed by a new commit, with <account>
      And handed the thread back, the PR addresser gives the account "Totals now read the rate from the tax table."
      When the cell runs
      Then the PR addresser ran 2 times in address's first attempt
      And the PR addresser's second brief names the thread "Why not use the tax table?" and says its account of what changed is missing
      And address ran 1 attempt
      And the factory posted 1 reply in the thread "Why not use the tax table?"
      And that reply opens with "✅ Fixed in"
      And that reply holds "Totals now read the rate from the tax table."
      And the factory resolved the thread "Why not use the tax table?"

      Examples:
        | account         |
        | no account      |
        | a blank account |

    @ac-3
    Scenario: Of two fixed threads, only the one with no account is handed back
      Given "octo"'s unresolved thread "Name the retry limit." on line 30 of "src/retry.ts" is also on PR 57
      And the PR addresser first fixes both threads, with the account "The limit is now called maxRetries." for "Name the retry limit." and no account for "Why not use the tax table?"
      And handed the thread back, the PR addresser gives the account "Totals now read the rate from the tax table."
      When the cell runs
      Then the PR addresser's second brief names the thread "Why not use the tax table?" and says its account of what changed is missing
      And the PR addresser's second brief doesn't say the account for "Name the retry limit." is missing
      And the factory resolved the thread "Why not use the tax table?"
      And the factory resolved the thread "Name the retry limit."

    @ac-3
    Scenario: A thread whose account never comes isn't resolved
      Given the PR addresser marks the thread "Why not use the tax table?" fixed by a new commit and gives no account however often it's asked
      When the cell runs
      Then the PR addresser's second brief names the thread "Why not use the tax table?" and says its account of what changed is missing
      And the factory posted no reply that opens with "✅ Fixed in"
      And the factory didn't resolve the thread "Why not use the tax table?"
      And the item never moved to InReview

    @ac-3
    Scenario: A fix to the PR's description needs an account too, and its reply names no commit
      Given the PR addresser first fixes the thread "Why not use the tax table?" by a new summary for PR 57's description, with no commit and no account
      And handed the thread back, the PR addresser gives the account "The description now says why the flat rate stays."
      When the cell runs
      Then the PR addresser's second brief names the thread "Why not use the tax table?" and says its account of what changed is missing
      And the factory posted 1 reply in the thread "Why not use the tax table?"
      And that reply holds "The description now says why the flat rate stays."
      And that reply links no commit
      And the factory resolved the thread "Why not use the tax table?" after posting that reply

  Rule: A declined comment gets a reply that opens with "Not changing this.", and its thread is resolved

    Background:
      Given a run for item 482 that resumes at address
      And PR 57 is still open
      And the branch merges the base with no conflict
      And "octo" is an allowlisted user
      And CI passes on every commit unless a scenario says otherwise
      And "octo"'s unresolved thread "Why not use the tax table?" on line 12 of "src/totals.ts" on PR 57 sent the item back to address
      And the PR reviewer finds nothing on its first review

    @ac-4
    Scenario: The reviewer reads that nothing changes, and the evidence for it
      Given the PR addresser declines the thread "Why not use the tax table?" with the evidence "The issue leaves the tax table out of scope."
      When the cell runs
      Then the factory posted 1 reply in the thread "Why not use the tax table?"
      And that reply opens with "Not changing this."
      And that reply holds "The issue leaves the tax table out of scope."
      And the factory resolved the thread "Why not use the tax table?" after posting that reply
      And the item moves to InReview

    @ac-4
    Scenario: The opening stands once, whether or not the addresser wrote it itself
      Given "octo"'s unresolved thread "Name the retry limit." on line 30 of "src/retry.ts" is also on PR 57
      And the PR addresser declines both threads, writing "Not changing this." itself only for "Name the retry limit."
      When the cell runs
      Then the factory's reply in each of these threads opens with "Not changing this." and holds it once:
        | thread                     |
        | Why not use the tax table? |
        | Name the retry limit.      |

    @ac-4
    Scenario: One comment is declined and the other fixed, and each gets its own kind of reply
      Given "octo"'s unresolved thread "Name the retry limit." on line 30 of "src/retry.ts" is also on PR 57
      And the PR addresser declines the thread "Why not use the tax table?" and fixes the thread "Name the retry limit." with a new commit
      When the cell runs
      Then the factory's reply in the thread "Why not use the tax table?" opens with "Not changing this."
      And the factory's reply in the thread "Name the retry limit." opens with "✅ Fixed in"
      And the factory resolved the thread "Why not use the tax table?"
      And the factory resolved the thread "Name the retry limit."

  Rule: A thread that comes back after two of the factory's answers stays open and goes to a person

    Background:
      Given a run for item 482 that resumes at address
      And PR 57 is still open
      And the branch merges the base with no conflict
      And the repo's trusted bot is "factory[bot]"
      And "octo" is an allowlisted user
      And CI passes on every commit unless a scenario says otherwise

    @ac-5
    Scenario: The third time a thread comes back, a person is asked, even if the addresser would fix it again
      Given "octo"'s unresolved thread on line 12 of "src/totals.ts" on PR 57 holds these comments, oldest first:
        | author       | comment                                         |
        | octo         | Why not use the tax table?                      |
        | factory[bot] | Now uses the tax table.                         |
        | octo         | Not fixed, the total still skips the tax table. |
        | factory[bot] | The export now uses it too.                     |
        | octo         | Still wrong for refunds.                        |
      And the PR addresser would mark that thread fixed if it was given it
      When the cell runs
      Then the factory didn't resolve the thread "Why not use the tax table?"
      And the factory's newest reply in the thread "Why not use the tax table?" opens with "### 🟥 Needs a human."
      And the item moves to NeedsInput, with a question that names the thread for "Why not use the tax table?"
      And the question says the factory has already answered that thread twice
      And the item never moved to InReview

    @ac-5
    Scenario: A thread that comes back after one answer is still the addresser's to fix
      Given "octo"'s unresolved thread on line 12 of "src/totals.ts" on PR 57 holds these comments, oldest first:
        | author       | comment                                         |
        | octo         | Why not use the tax table?                      |
        | factory[bot] | Now uses the tax table.                         |
        | octo         | Not fixed, the total still skips the tax table. |
      And the PR addresser fixes the thread "Why not use the tax table?" with a new commit, with the account "The export total reads the table too."
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the factory's newest reply in the thread "Why not use the tax table?" opens with "✅ Fixed in"
      And the factory resolved the thread "Why not use the tax table?"
      And the item doesn't move to NeedsInput

    @ac-5
    Scenario: Once the owner has answered the question, the addresser works the thread with that answer
      Given "octo"'s unresolved thread on line 12 of "src/totals.ts" on PR 57 holds these comments, oldest first:
        | author       | comment                                                                  |
        | octo         | Why not use the tax table?                                               |
        | factory[bot] | Now uses the tax table.                                                  |
        | octo         | Not fixed, the total still skips the tax table.                          |
        | factory[bot] | The export now uses it too.                                              |
        | octo         | Still wrong for refunds.                                                 |
        | factory[bot] | ### 🟥 Needs a human. The factory has answered this thread twice already. |
      And the owner answered the question about that thread with "Refunds use the rate of the original sale."
      And the PR addresser fixes the thread "Why not use the tax table?" with a new commit, with the account "Refunds now use the original sale's rate."
      And the PR reviewer finds nothing on its first review
      When the cell runs
      Then the PR addresser's first brief holds "Refunds use the rate of the original sale."
      And the factory's newest reply in the thread "Why not use the tax table?" opens with "✅ Fixed in"
      And the factory resolved the thread "Why not use the tax table?"
      And the item doesn't move to NeedsInput

  Rule: A comment the addresser leaves for a person stays open with the reason, and the item goes to Needs input once the others are dealt with

    Background:
      Given a run for item 482 that resumes at address
      And PR 57 is still open
      And the branch merges the base with no conflict
      And "octo" is an allowlisted user
      And CI passes on every commit unless a scenario says otherwise
      And "octo"'s unresolved thread "Why not use the tax table?" on line 12 of "src/totals.ts" on PR 57 sent the item back to address

    @ac-6
    Scenario: One comment is fixed, and the other waits for a person
      Given "octo"'s unresolved thread "Name the retry limit." on line 30 of "src/retry.ts" is also on PR 57
      And the PR addresser fixes the thread "Name the retry limit." with a new commit, with the account "The limit is now called maxRetries."
      And the PR addresser leaves the thread "Why not use the tax table?" for a person, because "Every fix fails the refund tests."
      When the cell runs
      Then the factory's reply in the thread "Name the retry limit." opens with "✅ Fixed in"
      And the factory resolved the thread "Name the retry limit."
      And the factory's reply in the thread "Why not use the tax table?" opens with "### 🟥 Needs a human."
      And the factory's reply in the thread "Why not use the tax table?" holds "Every fix fails the refund tests."
      And the factory didn't resolve the thread "Why not use the tax table?"
      And the item moves to NeedsInput, with a question that names the thread for "Why not use the tax table?"
      And the question holds "Every fix fails the refund tests."
      And the question doesn't name the thread for "Name the retry limit."
      And the item moved to NeedsInput only after the factory resolved the thread "Name the retry limit."
      And the item never moved to InReview

    @ac-6
    Scenario: The only comment waits for a person, with no commit to push
      Given the PR addresser leaves the thread "Why not use the tax table?" for a person, because "Every fix fails the refund tests."
      When the cell runs
      Then the factory's reply in the thread "Why not use the tax table?" opens with "### 🟥 Needs a human."
      And the factory didn't resolve the thread "Why not use the tax table?"
      And the item moves to NeedsInput, with a question that names the thread for "Why not use the tax table?"
      And the item never moved to InReview

    @ac-6
    Scenario: Two comments that both wait for a person are named in one question
      Given "octo"'s unresolved thread "Name the retry limit." on line 30 of "src/retry.ts" is also on PR 57
      And the PR addresser leaves these threads for a person:
        | thread                     | reason                                        |
        | Why not use the tax table? | Every fix fails the refund tests.             |
        | Name the retry limit.      | The new name breaks the public settings file. |
      When the cell runs
      Then the item moves to NeedsInput with 1 question, which names each of those threads and its reason
      And the factory didn't resolve the thread "Why not use the tax table?"
      And the factory didn't resolve the thread "Name the retry limit."

  Rule: A comment left for a person isn't lost when the claim ends while CI still runs on another comment's fix

    @ac-6
    Scenario: The next claim resolves the fixed thread and asks about the other
      Given a run for item 482 whose PR is in review
      And a trusted person's thread "Why not use the tax table?" on line 12 of "src/totals.ts" sent the item back to address
      And a trusted person's thread "Name the retry limit." on line 30 of "src/retry.ts" is also open on the PR
      And the PR addresser fixed the thread "Name the retry limit." with the commit "f1x0001", and left "Why not use the tax table?" for a person, because "Every fix fails the refund tests."
      And address pushed the commit "f1x0001" and ended its claim while CI on it was still running
      And CI has since passed on "f1x0001"
      When the next claim's cell runs from address
      Then in the next claim the PR addresser ran 0 times
      And the factory resolved the thread "Name the retry limit."
      And the factory posted exactly 1 reply that opens with "### 🟥 Needs a human." in the thread "Why not use the tax table?"
      And the factory didn't resolve the thread "Why not use the tax table?"
      And the item moves to NeedsInput, with a question that names the thread for "Why not use the tax table?"
      And the item never moved to InReview
