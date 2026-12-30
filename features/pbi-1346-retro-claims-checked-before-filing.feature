@pbi-1346
Feature: A Retro's claim is checked against the records and the code before the factory files it
  Since #452 a Retro files a retro PBI for each mistake or inefficiency under "What can be improved", or comments on
  an open issue that already covers it. Nobody checks that what the Retro says is true. The Retro reads each record
  cut to a clip, and never sees the code, so it can file a problem that didn't happen or that is already solved.
  With this item, each claim no issue covers is checked by an agent before it is filed. The check gets the record the
  claim cites in full, and can ask up to three times for lookups, such as a text search of the code. A claim that
  holds is filed with the check's evidence. One that is wrong, already done or not shown to hold isn't filed, and the
  item's Run detail page says so.
  A "claim" is one entry under "What can be improved". "The item page" is the item's Run detail page.
  Every scenario runs the factory against a fake board, fake repos, a fake Retro agent and a fake check, on a fake
  clock, so it needs no model and no network.

  Background:
    Given the factory's own repo is "acme/factory"
    And the factory's opt-in label is "factory"
    And a PBI "Checkout redesign", issue 120 in "acme/shop", whose run has these records:
      | stage       | record                       |
      | Specify     | Specify attempt 1 transcript |
      | Green       | Green attempt 1 transcript   |
      | Self Review | Self Review round 1 findings |
    And "acme/factory" and "acme/shop" each already have a `retro` label
    And an operator "octo" is signed in

  Rule: A claim no issue covers is filed once its check answers that it holds, with the check's evidence

    @ac-1
    Scenario: A claim that holds is filed, and the retro PBI says where the evidence is
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the check of "Green broke the lint rule it was told about" answers that it holds, with the evidence "src/lint.ts line 12 still breaks the rule"
      When "Checkout redesign" closes as Done
      Then one retro PBI is filed in "acme/shop"
      And the retro PBI filed in "acme/shop" describes "Green broke the lint rule it was told about"
      And the "Where it came from" section of that retro PBI gives the evidence "src/lint.ts line 12 still breaks the rule"

    @ac-1
    Scenario: A claim about the factory's process is checked before it is filed in the factory's repo
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                          | kind         | stage       | record                       | about   |
        | Self Review re-read files it had already read | inefficiency | Self Review | Self Review round 1 findings | process |
      And the check of "Self Review re-read files it had already read" answers that it holds, with the evidence "The transcript reads src/cart.ts four times"
      When "Checkout redesign" closes as Done
      Then one retro PBI is filed in "acme/factory"
      And the "Where it came from" section of that retro PBI gives the evidence "The transcript reads src/cart.ts four times"

    @ac-1
    Scenario: Each claim of one Retro is filed or dropped on its own check
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
        | Green left a failing test skipped           | mistake | Green | Green attempt 1 transcript | code  |
      And the check of "Green broke the lint rule it was told about" answers that it holds, with the evidence "src/lint.ts line 12 still breaks the rule"
      And the check of "Green left a failing test skipped" answers that it is wrong, with the evidence "No test in the repo is skipped"
      When "Checkout redesign" closes as Done
      Then one retro PBI is filed in "acme/shop"
      And the retro PBI filed in "acme/shop" describes "Green broke the lint rule it was told about"
      And the "Where it came from" section of that retro PBI gives the evidence "src/lint.ts line 12 still breaks the rule"

  Rule: A claim its check finds wrong or already done is dropped, and Run detail shows why

    @ac-2
    Scenario Outline: A claim that <answer> is neither filed nor commented on, and Run detail shows the verdict and evidence
      Given "acme/shop" has an open issue 302 "Self Review misses unused imports" with the label "retro"
      And issue 302 doesn't cover the problem "Green broke the lint rule it was told about"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the check of "Green broke the lint rule it was told about" answers that it <answer>, with the evidence "<evidence>"
      When "Checkout redesign" closes as Done
      And the operator opens the item page of "Checkout redesign"
      Then no retro PBI is filed in "acme/shop"
      And issue 302 in "acme/shop" gets no comment
      And the Retro section shows the claim "Green broke the lint rule it was told about" with the verdict "<verdict>"
      And the Retro section shows the evidence "<evidence>" beside the claim "Green broke the lint rule it was told about"
      And the Retro section links to no PBI

      Examples:
        | answer          | verdict      | evidence                                               |
        | is wrong        | wrong        | The transcript shows Green ran the lint and it passed  |
        | is already done | already done | src/lint.ts has followed the rule since commit c7d8e9f |

  Rule: A claim its check can't tell about isn't filed, and Run detail shows it as not shown to hold

    @ac-3
    Scenario: A claim the check can't tell about is not filed and is shown as not shown to hold
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the check of "Green broke the lint rule it was told about" answers that it can't tell
      When "Checkout redesign" closes as Done
      And the operator opens the item page of "Checkout redesign"
      Then no retro PBI is filed in "acme/shop"
      And the Retro section shows the claim "Green broke the lint rule it was told about" as not shown to hold
      And the Retro section links to no PBI

  Rule: A claim an open issue covers gets its comment as before, with no check

    @ac-4 @regression
    Scenario: A covered claim gets its comment, and nothing is checked or filed
      Given "acme/shop" has an open issue 300 "Green ignores lint rules it was told about" with the label "retro"
      And issue 300 covers the problem "Green broke the lint rule it was told about"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      When "Checkout redesign" closes as Done
      Then issue 300 in "acme/shop" gets one comment
      And that comment describes "Green broke the lint rule it was told about" in the Green stage
      And that comment links back to issue 120 in "acme/shop"
      And no retro PBI is filed in "acme/shop"
      And no check of "Green broke the lint rule it was told about" runs

    @ac-4
    Scenario: Of a covered claim and one no issue covers, only the second is checked
      Given "acme/shop" has an open issue 300 "Green ignores lint rules it was told about" with the label "retro"
      And issue 300 covers the problem "Green broke the lint rule it was told about"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
        | Green left a failing test skipped           | mistake | Green | Green attempt 1 transcript | code  |
      And the check of "Green left a failing test skipped" answers that it holds, with the evidence "src/cart.test.ts line 40 skips a test"
      When "Checkout redesign" closes as Done
      Then issue 300 in "acme/shop" gets one comment
      And no check of "Green broke the lint rule it was told about" runs
      And "Green left a failing test skipped" is checked once
      And one retro PBI is filed in "acme/shop"

  Rule: The check's request holds the record the claim cites in full, however long it is

    @ac-5
    Scenario: Findings longer than the Retro's clip reach the check whole
      Given the record "Self Review round 1 findings" is 5000 characters long, which is longer than the Retro's clip, and ends "LAST FINDING"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                 | kind    | stage       | record                       | about |
        | Self Review let a lint break through | mistake | Self Review | Self Review round 1 findings | code  |
      And the check of "Self Review let a lint break through" answers that it holds, with the evidence "The findings never name the lint break"
      When "Checkout redesign" closes as Done
      Then the first request of the check of "Self Review let a lint break through" holds the claim "Self Review let a lint break through"
      And that request holds the whole text of the record "Self Review round 1 findings", up to "LAST FINDING"

    @ac-5
    Scenario: An attempt's last message longer than the Retro's clip reaches the check whole
      Given the last message in the record "Green attempt 1 transcript" is 5000 characters long, which is longer than the Retro's clip, and ends "LAST WORDS"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the check of "Green broke the lint rule it was told about" answers that it holds, with the evidence "src/lint.ts line 12 still breaks the rule"
      When "Checkout redesign" closes as Done
      Then the first request of the check of "Green broke the lint rule it was told about" holds the claim "Green broke the lint rule it was told about"
      And that request holds the whole text of that last message, up to "LAST WORDS"

  Rule: A text search the check asks for is answered from the default branch's newest commit

    @ac-6
    Scenario: Each matching line is given with its path and line number
      Given the newest commit on the default branch of "acme/shop" holds these lines:
        | path         | line | text                   |
        | src/cart.ts  | 3    | const skipLint = true; |
        | src/lint.ts  | 12   | if (skipLint) return;  |
        | src/total.ts | 7    | return net + vat;      |
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the check of "Green broke the lint rule it was told about" first asks for a text search for "skipLint", then answers that it holds
      When "Checkout redesign" closes as Done
      Then the next request of that check gives exactly these matches:
        | path        | line | text                   |
        | src/cart.ts | 3    | const skipLint = true; |
        | src/lint.ts | 12   | if (skipLint) return;  |

    @ac-6
    Scenario: A line only an older commit or another branch holds isn't given
      Given the newest commit on the default branch of "acme/shop" holds these lines:
        | path         | line | text                   |
        | src/cart.ts  | 3    | const skipLint = true; |
        | src/lint.ts  | 12   | if (skipLint) return;  |
        | src/total.ts | 7    | return net + vat;      |
      And an older commit on the default branch of "acme/shop" held "skipLint" in "src/old.ts", which the newest commit doesn't
      And another branch of "acme/shop" holds "skipLint" in "src/draft.ts"
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the check of "Green broke the lint rule it was told about" first asks for a text search for "skipLint", then answers that it holds
      When "Checkout redesign" closes as Done
      Then the next request of that check gives exactly these matches:
        | path        | line | text                   |
        | src/cart.ts | 3    | const skipLint = true; |
        | src/lint.ts | 12   | if (skipLint) return;  |

    @ac-6
    Scenario: A search that matches nothing says so
      Given the newest commit on the default branch of "acme/shop" holds these lines:
        | path         | line | text                   |
        | src/cart.ts  | 3    | const skipLint = true; |
        | src/lint.ts  | 12   | if (skipLint) return;  |
        | src/total.ts | 7    | return net + vat;      |
      And the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the check of "Green broke the lint rule it was told about" first asks for a text search for "noSuchWord", then answers that it is wrong
      When "Checkout redesign" closes as Done
      Then the next request of that check says that the search for "noSuchWord" matched nothing

  Rule: A check gets lookups three times, and one that asks for more counts as can't tell

    @ac-7
    Scenario: A check that asks for lookups a fourth time counts as can't tell
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the check of "Green broke the lint rule it was told about" asks for a text search in every reply
      When "Checkout redesign" closes as Done
      And the operator opens the item page of "Checkout redesign"
      Then the check of "Green broke the lint rule it was told about" was given the results of 3 lookups and sent nothing after its fourth reply
      And no retro PBI is filed in "acme/shop"
      And the Retro section shows the claim "Green broke the lint rule it was told about" as not shown to hold

    @ac-7
    Scenario: A check that answers after its third lookup has its answer taken
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the check of "Green broke the lint rule it was told about" asks for a text search in its first 3 replies, then answers that it holds, with the evidence "src/lint.ts line 12 still breaks the rule"
      When "Checkout redesign" closes as Done
      Then the check of "Green broke the lint rule it was told about" was given the results of 3 lookups and sent nothing after its fourth reply
      And one retro PBI is filed in "acme/shop"
      And the "Where it came from" section of that retro PBI gives the evidence "src/lint.ts line 12 still breaks the rule"

  Rule: A check call that fails leaves its claim neither filed nor dropped, to be tried again with the Retro's backoff

    @ac-8
    Scenario: A claim whose check call fails is neither filed nor dropped, and its filing waits out the backoff
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the first call of the check of "Green broke the lint rule it was told about" fails
      When "Checkout redesign" closes as Done
      And the operator opens the item page of "Checkout redesign"
      Then no retro PBI is filed in "acme/shop"
      And the Retro section shows the claim "Green broke the lint rule it was told about" with no verdict
      And the Retro's filing is due again after the Retro's backoff for one failed try

    @ac-8
    Scenario: A claim whose check call failed is checked again at the next try, and filed when it holds
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the first call of the check of "Green broke the lint rule it was told about" fails
      And the second call of the check of "Green broke the lint rule it was told about" answers that it holds, with the evidence "src/lint.ts line 12 still breaks the rule"
      When "Checkout redesign" closes as Done
      Then no retro PBI is filed in "acme/shop"
      When the time comes to try the Retro's filing again
      Then one retro PBI is filed in "acme/shop"
      And the "Where it came from" section of that retro PBI gives the evidence "src/lint.ts line 12 still breaks the rule"

    @ac-8
    Scenario: A failed check call doesn't hold up the Retro's other claims
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
        | Green left a failing test skipped           | mistake | Green | Green attempt 1 transcript | code  |
      And the first call of the check of "Green broke the lint rule it was told about" fails
      And the check of "Green left a failing test skipped" answers that it holds, with the evidence "src/cart.test.ts line 40 skips a test"
      When "Checkout redesign" closes as Done
      Then one retro PBI is filed in "acme/shop"
      And the retro PBI filed in "acme/shop" describes "Green left a failing test skipped"
      And the Retro's filing is due again after the Retro's backoff for one failed try

  Rule: A claim already checked and dropped isn't checked again when the filing runs again

    @ac-9
    Scenario: A dropped claim isn't checked again when another claim's filing is tried again
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                          | kind         | stage       | record                       | about   |
        | Green broke the lint rule it was told about   | mistake      | Green       | Green attempt 1 transcript   | code    |
        | Self Review re-read files it had already read | inefficiency | Self Review | Self Review round 1 findings | process |
      And the check of "Green broke the lint rule it was told about" answers that it is wrong, with the evidence "The transcript shows Green ran the lint and it passed"
      And the check of "Self Review re-read files it had already read" answers that it holds, with the evidence "The transcript reads src/cart.ts four times"
      And "acme/factory" refuses the first retro PBI the factory tries to file there
      When "Checkout redesign" closes as Done
      And the time comes to try the Retro's filing again
      And the operator opens the item page of "Checkout redesign"
      Then one retro PBI is filed in "acme/factory"
      And "Green broke the lint rule it was told about" is checked once
      And no retro PBI is filed in "acme/shop"
      And the Retro section shows the claim "Green broke the lint rule it was told about" with the verdict "wrong"

    @ac-9
    Scenario: A Retro whose only claim was dropped is handled a second time without a check
      Given the Retro agent replies with a Retro whose improvements are:
        | text                                        | kind    | stage | record                     | about |
        | Green broke the lint rule it was told about | mistake | Green | Green attempt 1 transcript | code  |
      And the check of "Green broke the lint rule it was told about" answers that it is already done, with the evidence "src/lint.ts has followed the rule since commit c7d8e9f"
      When "Checkout redesign" closes as Done
      And the factory handles the Retro of "Checkout redesign" a second time
      Then "Green broke the lint rule it was told about" is checked once
      And no retro PBI is filed in "acme/shop"

  Rule: The worker says as it starts that a Retro's claims are checked before they're filed

    @ac-10
    Scenario: The worker prints one start line saying a Retro's claims are checked before they're filed
      Given the worker's environment sets every setting it needs
      When the worker starts
      Then the worker's output since it started has exactly one line saying a Retro's claims are checked before they're filed
