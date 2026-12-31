@pbi-1560
Feature: What the factory posts on GitHub mentions a user only when the factory means to
  The factory's texts hold tags such as `@ac-1` and `@pbi-7`. GitHub reads each one outside code as a mention, so it
  links and notifies whoever has that login. With this item, the factory puts such a name in a code span before it
  posts the text, which GitHub shows as written and notifies no one about. Names already in code or in a hidden
  comment, email addresses and URLs stay as they were.
  "Bare" means outside a code span, a fenced block and an HTML comment.
  The factory posts through its own GitHub adapter to a stand-in for GitHub, which keeps every text exactly as it was
  sent. The posted text may open with the factory's own hidden marker line, which these scenarios leave out.

  Rule: A review's summary holds each criterion's tag in a code span

    @ac-1
    Scenario: A summary with a line that starts with a criterion's tag
      When the factory posts a PR review with this summary:
        """
        Two criteria were checked.

        @ac-1: the total includes VAT.
        @ac-2: a zero total reads "0.00".
        """
      Then the review's summary on the stand-in GitHub is:
        """
        Two criteria were checked.

        `@ac-1`: the total includes VAT.
        `@ac-2`: a zero total reads "0.00".
        """

    @ac-1
    Scenario: A summary the factory edits after posting it
      Given the factory posted a PR review with the summary "Checked so far: nothing."
      When the factory edits that review's summary to "@ac-1: the total includes VAT."
      Then the review's summary on the stand-in GitHub is:
        """
        `@ac-1`: the total includes VAT.
        """

  Rule: Every kind of text the factory posts holds a bare tag in a code span

    @ac-2
    Scenario Outline: A tag in <kind>
      When the factory posts "This follows @pbi-7, which came first." as <kind>
      Then the text of <kind> on the stand-in GitHub is:
        """
        This follows `@pbi-7`, which came first.
        """

      Examples:
        | kind                       |
        | an issue comment           |
        | a PR comment               |
        | a thread reply             |
        | a review comment on a line |
        | a new PR's description     |
        | an open PR's description   |
        | a new issue's body         |

    @ac-2
    Scenario Outline: A tag <place>
      When the factory posts this text as an issue comment:
        """
        <text>
        """
      Then the text of an issue comment on the stand-in GitHub is:
        """
        <posted>
        """

      Examples:
        | place               | text                 | posted                   |
        | on its own          | @pbi-7               | `@pbi-7`                 |
        | in brackets         | It waits (@pbi-7).   | It waits (`@pbi-7`).     |
        | in a list item      | - @pbi-7 is done     | - `@pbi-7` is done       |
        | that is there twice | @pbi-7 blocks @pbi-7 | `@pbi-7` blocks `@pbi-7` |
        | beside another tag  | @pbi-7 @ac-1         | `@pbi-7` `@ac-1`         |

    @ac-2
    Scenario: The review's summary still links a finding whose text holds a tag
      Given the PR reviewer reports one finding on a line of the PR's diff, whose text is "This breaks @pbi-7."
      When the factory posts the round's review and links its findings
      Then the finding's comment on the stand-in GitHub reads "This breaks `@pbi-7`."
      And the review's summary on the stand-in GitHub links to that comment's page

  Rule: A tag already in code or in an HTML comment is posted as it was
    Each text also holds a bare `@ac-2`, which shows that the factory made the rest of the text safe.

    @ac-3
    Scenario: A tag in a code span
      When the factory posts this text as an issue comment:
        """
        `@ac-1` passed, ``a `b` for @ac-1`` too, and @ac-2 didn't.
        """
      Then the text of an issue comment on the stand-in GitHub is:
        """
        `@ac-1` passed, ``a `b` for @ac-1`` too, and `@ac-2` didn't.
        """

    @ac-3
    Scenario Outline: A tag in a block fenced with <fence>
      When the factory posts a text as an issue comment that holds the line "@ac-1" in a block fenced with <fence>, then the line "@ac-2 is next."
      Then the fenced block on the stand-in GitHub is as it was in the text
      And the last line of the issue comment on the stand-in GitHub is "`@ac-2` is next."

      Examples:
        | fence           |
        | three backticks |
        | four backticks  |
        | three tildes    |

    @ac-3
    Scenario: A tag in an HTML comment
      When the factory posts this text as an issue comment:
        """
        <!-- checked: @ac-1
        and @ac-1 again -->
        @ac-2 is next.
        """
      Then the text of an issue comment on the stand-in GitHub is:
        """
        <!-- checked: @ac-1
        and @ac-1 again -->
        `@ac-2` is next.
        """

  Rule: Email addresses and URLs are posted as they were
    Each text also holds a bare `@ac-2`, which shows that the factory made the rest of the text safe.

    @ac-4
    Scenario Outline: A text with <what>
      When the factory posts this text as an issue comment:
        """
        See <address> for @ac-2.
        """
      Then the text of an issue comment on the stand-in GitHub is:
        """
        See <address> for `@ac-2`.
        """

      Examples:
        | what                           | address                                            |
        | an email address               | pat@example.com                                    |
        | an email address in brackets   | <pat@example.com>                                  |
        | a URL with an @ in its path    | https://www.npmjs.com/package/@types/node          |
        | a URL with an @ in its query   | https://example.com/search?q=@octo                 |
        | a Markdown link to such a URL  | [the package](https://example.com/package/@octo/a) |

  Rule: A person's words that the factory quotes mention no one

    @ac-5
    Scenario: The factory's comment quotes an answer that names someone
      Given an item waits for an answer to the factory's question
      And "pat" may answer the factory
      When "pat" gives this answer on the item's issue:
        """
        Use the old limit.
        Ask @someone about the rest.
        """
      And the worker posts the comment that announces the answer
      Then that comment on the stand-in GitHub quotes "Use the old limit."
      And that comment on the stand-in GitHub quotes "Ask `@someone` about the rest."
      And that comment on the stand-in GitHub holds no bare "@someone"

  Rule: The factory's answer to a person who may not approve still mentions that person

    @ac-6 @regression
    Scenario Outline: A person who may not approve replies with an approval on <waiting>
      Given an item waits for the Product Owner's answer on <waiting>
      And "sam" isn't a product owner
      When "sam" replies "/approve" on the item's issue
      Then the factory's answer on the stand-in GitHub holds a bare "@sam"
      And the factory's answer says only a product owner can do that

      Examples:
        | waiting                  |
        | its scenarios            |
        | a feature change request |

  Rule: A mention a person wrote in an issue's body stays when the factory edits another part

    @ac-7 @regression
    Scenario: The owner accepts a rewrite of another part of the issue's body
      Given a person wrote an issue whose "Notes" section says "Ask @someone before the release."
      And the factory proposed a rewrite that changes only the issue's "Why" section
      When the owner accepts the rewrite
      Then the issue's "Why" section on the stand-in GitHub is the rewritten one
      And the issue's "Notes" section on the stand-in GitHub still says "Ask @someone before the release."

  Rule: A text that is already safe doesn't change when it goes through the step again

    @ac-8
    Scenario: The factory posts a text again as it stands on GitHub
      Given the factory posted this text as an issue comment:
        """
        <!-- checked: @ac-3 -->
        @ac-1: ask pat@example.com, or see https://example.com/@octo.

        > @someone said `@ac-2` holds.
        """
      When the factory posts that comment's text, as it stands on the stand-in GitHub, as a PR comment
      Then both comments on the stand-in GitHub read:
        """
        <!-- checked: @ac-3 -->
        `@ac-1`: ask pat@example.com, or see https://example.com/@octo.

        > `@someone` said `@ac-2` holds.
        """
