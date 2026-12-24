@pbi-1132
Feature: A commit message that quotes GitHub's skip-CI marker no longer stops CI on the branch or on main
  GitHub skips every workflow run for a push whose head commit's message holds one of its skip markers:
  "[skip ci]", "[ci skip]", "[no ci]", "[skip actions]" or "[actions skip]", in any case, or a
  "skip-checks: true" trailer. Today a stage's agent that only quotes a marker in a commit message, say
  to describe this very behaviour, stops CI on the item's branch, and the factory's squash merge carries
  the marker into main's commit, so CI never runs there either.
  With this item, the cell takes the markers out of the messages of the commits it is about to push,
  keeping each commit's files and the rest of its message as they were. A bracketed marker loses its
  brackets, so "[skip ci]" reads "skip ci"; a "skip-checks" trailer is dropped. Commits already on
  GitHub's copy of the branch are never rewritten, so the push stays a fast-forward; that includes
  commits of main that the claim took in by merging origin/main. Since a rewritten commit has a new SHA,
  the cell reads CI on the commit it actually pushed. When a PR the factory merges has a commit whose
  message holds a marker, or a title that holds one, the factory sends its own squash commit subject or
  message: the PR's title and each commit's message, with no marker. A PR with no marker in its title or
  in any commit's message is merged with no commit message of the factory's own, as today.
  The push scenarios run the cell engine against a fake control plane and agent and a real git repo
  standing in for GitHub; item 482's branch on GitHub already holds the commit "Add order scenarios".
  The merge scenarios run the poller against a fake GitHub.

  Rule: A bracketed marker in a commit the cell pushes loses its brackets, and the commit's files stay as they were

    @ac-1
    Scenario: Green's commit that quotes "[skip ci]" reaches GitHub without the marker
      Given a run for item 482 that resumes at green
      And green's agent commits with the message "The scratch commit carries [skip ci]"
      When the cell pushes green's work
      Then the newest commit on the branch on GitHub reads "The scratch commit carries skip ci"
      And the files of that commit are exactly the files green's agent committed

    @ac-1
    Scenario: A marker in the body of the message, below its subject line, is taken out too
      Given a run for item 482 that resumes at green
      And green's agent commits with the subject "Make order tests pass" and the body "The scratch commit carries [skip ci]"
      When the cell pushes green's work
      Then the newest commit on the branch on GitHub has the subject "Make order tests pass"
      And its body reads "The scratch commit carries skip ci"
      And the files of that commit are exactly the files green's agent committed

    @ac-1
    Scenario: Every commit of one push loses its marker, not only the newest
      Given a run for item 482 that resumes at green
      And green's agent commits "Add order totals [skip ci]" and then "Tidy order totals [skip ci]"
      When the cell pushes green's work
      Then the branch on GitHub holds the commits "Add order totals skip ci" and "Tidy order totals skip ci", in that order
      And no commit on the branch on GitHub holds a marker
      And the files at the branch's tip on GitHub are exactly the files green's agent left

    @ac-1
    Scenario: A marker in a commit another stage makes is taken out as well
      Given a run for item 482 that resumes at red
      And red's agent commits with the message "Add failing order tests [skip ci]"
      When the cell pushes red's work
      Then the newest commit on the branch on GitHub reads "Add failing order tests skip ci"

    @ac-1
    Scenario: The cell reads CI on the commit it pushed
      Given CI runs green's gate
      And a run for item 482 that resumes at green
      And green's agent commits with the message "Make order tests pass [skip ci]"
      When the cell pushes green's work
      Then the newest commit on the branch on GitHub reads "Make order tests pass skip ci"
      And the commit the cell asks CI about is the newest commit on the branch on GitHub

  Rule: Each of GitHub's other markers, in lower or upper case, is taken out of a commit the cell pushes

    @ac-2
    Scenario Outline: A commit whose message holds "<marker>" reaches GitHub with no marker
      Given a run for item 482 that resumes at green
      And green's agent commits with the message "Make order tests pass <marker>"
      When the cell pushes green's work
      Then the newest commit on the branch on GitHub holds no marker
      And its message still reads "Make order tests pass" apart from the marker's words
      And the files of that commit are exactly the files green's agent committed

      Examples:
        | marker         |
        | [ci skip]      |
        | [no ci]        |
        | [skip actions] |
        | [actions skip] |
        | [CI SKIP]      |
        | [NO CI]        |
        | [SKIP ACTIONS] |
        | [ACTIONS SKIP] |
        | [SKIP CI]      |
        | [Skip Ci]      |

    @ac-2
    Scenario: A message holding two different markers loses both
      Given a run for item 482 that resumes at green
      And green's agent commits with the message "Make order tests pass [no ci] [ACTIONS SKIP]"
      When the cell pushes green's work
      Then the newest commit on the branch on GitHub holds no marker

  Rule: A skip-checks trailer is dropped from a commit the cell pushes, and the other trailers stay

    @ac-3
    Scenario: A "skip-checks: true" trailer after "Refs #482" is dropped and "Refs #482" stays
      Given a run for item 482 that resumes at green
      And green's agent commits with a message whose last lines are "Refs #482" and then "skip-checks: true"
      When the cell pushes green's work
      Then the newest commit on the branch on GitHub holds the line "Refs #482"
      And that commit has no "skip-checks" trailer
      And the files of that commit are exactly the files green's agent committed

    @ac-3
    Scenario Outline: The trailer written as "<trailer>" is dropped too
      Given a run for item 482 that resumes at green
      And green's agent commits with a message whose last lines are "Refs #482" and then "<trailer>"
      When the cell pushes green's work
      Then the newest commit on the branch on GitHub holds the line "Refs #482"
      And that commit has no "skip-checks" trailer

      Examples:
        | trailer           |
        | skip-checks:true  |
        | Skip-Checks: true |
        | skip-checks: TRUE |

  Rule: A commit already on GitHub's copy of the branch is never rewritten, so the push only adds commits

    @ac-4
    Scenario: An earlier commit on GitHub that holds a marker keeps its SHA when the cell pushes another
      Given item 482's branch on GitHub also holds the commit "Add failing order tests [skip ci]"
      And a run for item 482 that resumes at green
      And green's agent commits with the message "Make order tests pass [skip ci]"
      When the cell pushes green's work
      Then the green stage's push is a fast-forward
      And the commit "Add failing order tests [skip ci]" on GitHub keeps its SHA
      And the newest commit on the branch on GitHub reads "Make order tests pass skip ci"

    @ac-4
    Scenario: An earlier commit on GitHub with a skip-checks trailer keeps its SHA when the cell pushes another
      Given item 482's branch on GitHub also holds a commit whose last line is "skip-checks: true"
      And a run for item 482 that resumes at green
      And green's agent commits with a message whose last lines are "Refs #482" and then "skip-checks: true"
      When the cell pushes green's work
      Then the green stage's push is a fast-forward
      And the earlier commit with the "skip-checks" trailer keeps its SHA
      And the newest commit on the branch on GitHub has no "skip-checks" trailer

    @ac-4
    Scenario: main's commits taken in by the claim's merge keep their SHAs
      Given origin/main holds the commit "Add refund rules [skip ci]" that item 482's branch doesn't
      And a run for item 482 that resumes at green
      And the claim merges origin/main into the branch
      And green's agent commits with the message "Make order tests pass [skip ci]"
      When the cell pushes green's work
      Then "Add refund rules [skip ci]" is on the branch on GitHub with the SHA it has on main
      And the merge commit on the branch on GitHub still has both its parents
      And the newest commit on the branch on GitHub reads "Make order tests pass skip ci"

  Rule: The factory's squash merge of a PR whose title or commits hold a marker sends a commit message with no marker

    @ac-5
    Scenario: A PR with a "[skip ci]" commit is merged with a message that holds every commit's message and no marker
      Given the factory holds an item in state "InReview" whose open run has PR 57 in "acme/widgets"
      And PR 57 is ready for the factory to merge
      And PR 57's commits have the messages "Add order scenarios" and "Make order tests pass [skip ci]"
      When the poller runs once
      Then the factory has merged PR 57 with a squash merge
      And the merge commit's message holds no marker
      And the merge commit's message holds "Add order scenarios"
      And the merge commit's message holds "Make order tests pass"

    @ac-5
    Scenario Outline: A PR with a commit holding "<marker>" is merged with a message that holds no marker
      Given the factory holds an item in state "InReview" whose open run has PR 57 in "acme/widgets"
      And PR 57 is ready for the factory to merge
      And PR 57's commits have the messages "Add order scenarios" and "Make order tests pass <marker>"
      When the poller runs once
      Then the factory has merged PR 57 with a squash merge
      And the merge commit's message holds no marker
      And the merge commit's message holds "Add order scenarios"

      Examples:
        | marker         |
        | [ci skip]      |
        | [NO CI]        |
        | [skip actions] |
        | [Actions Skip] |

    @ac-5
    Scenario: A PR with a commit ending in a skip-checks trailer is merged with no such trailer
      Given the factory holds an item in state "InReview" whose open run has PR 57 in "acme/widgets"
      And PR 57 is ready for the factory to merge
      And one of PR 57's commits has a message whose last lines are "Refs #482" and then "skip-checks: true"
      When the poller runs once
      Then the factory has merged PR 57 with a squash merge
      And the merge commit's message has no "skip-checks" trailer
      And the merge commit's message holds "Refs #482"

    @ac-5
    Scenario: A marker in the PR's title doesn't reach main
      Given the factory holds an item in state "InReview" whose open run has PR 57 in "acme/widgets"
      And PR 57 is ready for the factory to merge
      And PR 57's title is "Say what [skip ci] does"
      And PR 57's commits have the messages "Add order scenarios" and "Make order tests pass"
      When the poller runs once
      Then the factory has merged PR 57 with a squash merge
      And the merge commit's whole message, its subject included, holds no marker

  Rule: The factory merges a PR with no marker in its title or any commit's message with no commit message of its own, as today

    @ac-6 @regression
    Scenario: A PR whose commits hold no marker is merged without a commit message from the factory
      Given the factory holds an item in state "InReview" whose open run has PR 57 in "acme/widgets"
      And PR 57 is ready for the factory to merge
      And PR 57's commits have the messages "Add order scenarios" and "Make order tests pass"
      When the poller runs once
      Then the factory has merged PR 57 with a squash merge
      And the factory sent no commit message with the merge

    @ac-6 @regression
    Scenario: A PR whose commit says "skip ci" without brackets is merged without a commit message from the factory
      Given the factory holds an item in state "InReview" whose open run has PR 57 in "acme/widgets"
      And PR 57 is ready for the factory to merge
      And PR 57's commits have the messages "Add order scenarios" and "The scratch commit carries skip ci"
      When the poller runs once
      Then the factory has merged PR 57 with a squash merge
      And the factory sent no commit message with the merge
