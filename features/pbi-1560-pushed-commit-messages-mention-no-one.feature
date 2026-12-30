@pbi-1560
Feature: The commit messages a cell pushes mention no GitHub user by accident
  GitHub reads a tag such as `@ac-1` in a commit message as a mention too, and a commit message has no code spans to
  put it in. So before a cell pushes, it takes the `@` off each such tag in the messages of the commits it is about to
  push. A commit GitHub already has is never rewritten, and neither is one that came in with a merge of the default
  branch.
  Every scenario pushes from a scratch repo to a scratch git remote that stands in for GitHub.

  Background:
    Given a scratch repo with a run's branch, and a scratch remote that holds the branch's first commit

  Rule: A new commit's message loses the @ of a tag, and its Co-Authored-By line stays

    @ac-9
    Scenario: A message with a tag in its text and a Co-Authored-By line
      Given a new commit on the run's branch that changes "src/totals.ts", with this message:
        """
        Add VAT to the total

        This covers @ac-1 and nothing else.

        Co-Authored-By: Pat Doe <pat@example.com>
        """
      When the cell pushes the scratch run's branch
      Then the message of the newest commit on the scratch remote's branch is:
        """
        Add VAT to the total

        This covers ac-1 and nothing else.

        Co-Authored-By: Pat Doe <pat@example.com>
        """
      And that commit holds the same files and the same author as the commit the cell started from

    @ac-9
    Scenario: A tag in the message's first line
      Given a new commit on the run's branch with the message "specify(@pbi-7): scenarios for @ac-1"
      When the cell pushes the scratch run's branch
      Then the message of the newest commit on the scratch remote's branch is:
        """
        specify(pbi-7): scenarios for ac-1
        """

    @ac-9
    Scenario: Several new commits
      Given these new commits on the run's branch, oldest first:
        | message              |
        | Cover @ac-1          |
        | Tidy the totals      |
        | Cover @ac-2 and more |
      When the cell pushes the scratch run's branch
      Then the scratch remote's branch gained commits with these messages, oldest first:
        | message             |
        | Cover ac-1          |
        | Tidy the totals     |
        | Cover ac-2 and more |

  Rule: Only the run's own commits that GitHub doesn't have yet get a new message

    @ac-9
    Scenario: A commit already on GitHub keeps its message and its id
      Given the scratch remote's branch already holds a commit with the message "Cover @ac-1"
      And a new commit on the run's branch with the message "Cover @ac-2"
      When the cell pushes the scratch run's branch
      Then the message of the newest commit on the scratch remote's branch is:
        """
        Cover ac-2
        """
      And the commit with the message "Cover @ac-1" is still on the scratch remote's branch, with the same id

    @ac-9
    Scenario: A commit that came in with a merge of the default branch keeps its message and its id
      Given the scratch remote's default branch holds a commit with the message "Cover @ac-5" that the run's branch doesn't hold
      And the run's branch merged the default branch
      And a new commit on the run's branch with the message "Cover @ac-2"
      When the cell pushes the scratch run's branch
      Then the message of the newest commit on the scratch remote's branch is:
        """
        Cover ac-2
        """
      And the commit with the message "Cover @ac-5" is on the scratch remote's branch, with the same id it has on the default branch
