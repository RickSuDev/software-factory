@pbi-536
Feature: The item page flags test files a Green attempt changed outside the item's own tests
  Green's job is to make the item's own red scenarios pass. When a Green attempt also changes another item's tests,
  that is either a needed fix, which should be explained, or scope creep, which should be caught. Today the record
  shows neither, so a reviewer has to read the whole transcript to find out.
  With this item, each Green attempt on the item page that changed such files gets a warning badge and an
  "Out-of-scope test changes" list.
  "Item page" means the item's Run detail page. A "test file" is a file named `*.test.ts`, or any file under a
  `steps/` directory. A test file is "out of scope" when the Green attempt added, modified or deleted it and no Red
  attempt of the item created or modified it. An entry is "explained" when the attempt's final message holds the
  file's whole path, and "not explained" when it doesn't.
  Every scenario uses a scratch repo and a fake agent, so it needs no model and no network.

  Background:
    Given a PBI "Checkout redesign", tracked as issue 412 of "acme/shop", whose Red stage created "features/steps/pbi-412.steps.ts" and modified "src/cart/total.test.ts"

  Rule: A Green attempt lists each test file it changed that the item's Red stage did not create or modify

    @ac-1
    Scenario: A modified unit test that Red did not touch is listed as modified
      Given Green attempt 1 modified "src/api/main.test.ts"
      When the item page of "Checkout redesign" is shown
      Then the Out-of-scope test changes list of Green attempt 1 holds exactly:
        | path                 | change   |
        | src/api/main.test.ts | modified |

    @ac-1
    Scenario Outline: Each kind of change to a test file is listed with its change type
      Given Green attempt 1 <change> "<path>"
      When the item page of "Checkout redesign" is shown
      Then the Out-of-scope test changes list of Green attempt 1 holds exactly:
        | path   | change   |
        | <path> | <change> |

      Examples:
        | change   | path                            |
        | added    | src/api/refunds.test.ts         |
        | deleted  | src/api/main.test.ts            |
        | added    | features/steps/helpers.ts       |
        | modified | steps/pbi-281/sign-in.steps.ts  |
        | deleted  | features/steps/pbi-281.steps.ts |

    @ac-1
    Scenario: A renamed test file is listed as one file deleted and one added
      Given Green attempt 1 renamed "src/api/main.test.ts" to "src/api/server.test.ts"
      When the item page of "Checkout redesign" is shown
      Then the Out-of-scope test changes list of Green attempt 1 holds exactly:
        | path                   | change  |
        | src/api/main.test.ts   | deleted |
        | src/api/server.test.ts | added   |

    @ac-1
    Scenario: Each Green attempt lists only the files it changed itself
      Given Green attempt 1 modified "src/api/main.test.ts"
      And Green attempt 2 modified "steps/pbi-281/sign-in.steps.ts"
      When the item page of "Checkout redesign" is shown
      Then the Out-of-scope test changes list of Green attempt 1 holds exactly:
        | path                 | change   |
        | src/api/main.test.ts | modified |
      And the Out-of-scope test changes list of Green attempt 2 holds exactly:
        | path                           | change   |
        | steps/pbi-281/sign-in.steps.ts | modified |

    @ac-1
    Scenario: A Green attempt that failed still lists its out-of-scope test files
      Given Green attempt 1 modified "src/api/main.test.ts" and then failed
      When the item page of "Checkout redesign" is shown
      Then the Out-of-scope test changes list of Green attempt 1 holds exactly:
        | path                 | change   |
        | src/api/main.test.ts | modified |

    @ac-1
    Scenario: Test files that came in from the default branch are not the attempt's changes
      Given the factory merged the default branch, which had modified "steps/pbi-281/sign-in.steps.ts", into the item's branch just before Green attempt 1
      And Green attempt 1 modified "src/api/main.test.ts"
      When the item page of "Checkout redesign" is shown
      Then the Out-of-scope test changes list of Green attempt 1 holds exactly:
        | path                 | change   |
        | src/api/main.test.ts | modified |

  Rule: An entry for a file another item owns links to that item

    @ac-2
    Scenario Outline: A file with another item's number in its path links to that item
      Given Green attempt 1 modified "<path>"
      When the item page of "Checkout redesign" is shown
      Then the entry for "<path>" under Green attempt 1 links "PBI #281" to "https://github.com/acme/shop/issues/281"

      Examples:
        | path                                    |
        | steps/pbi-281/sign-in.steps.ts          |
        | features/steps/pbi-281/sign-in.steps.ts |
        | features/steps/pbi-281.steps.ts         |

    @ac-2
    Scenario Outline: A file no other item owns is listed with no link to an item
      Given Green attempt 1 added "<path>"
      When the item page of "Checkout redesign" is shown
      Then the Out-of-scope test changes list of Green attempt 1 holds exactly:
        | path   | change |
        | <path> | added  |
      And the entry for "<path>" under Green attempt 1 links to no PBI

      Examples:
        | path                                    |
        | src/api/refunds.test.ts                 |
        | features/steps/pbi-412-refunds.steps.ts |

  Rule: A Green attempt that changed only the item's own tests shows no list and no badge

    @ac-3
    Scenario: Only the attempt that left the item's own tests is flagged
      Given Green attempt 1 modified "features/steps/pbi-412.steps.ts" and "src/cart/total.test.ts"
      And Green attempt 2 modified "src/api/main.test.ts"
      When the item page of "Checkout redesign" is shown
      Then Green attempt 2 shows an Out-of-scope test changes list and a warning badge
      But Green attempt 1 shows no Out-of-scope test changes list and no warning badge

    @ac-3
    Scenario: The item's own tests stay off the list of an attempt that also changed another item's test
      Given Green attempt 1 modified "features/steps/pbi-412.steps.ts" and "src/api/main.test.ts"
      When the item page of "Checkout redesign" is shown
      Then the Out-of-scope test changes list of Green attempt 1 holds exactly:
        | path                 | change   |
        | src/api/main.test.ts | modified |

    @ac-3
    Scenario: A test file any of the item's Red attempts touched is in scope
      Given the item's Red stage had a second attempt, which modified "src/cart/discount.test.ts"
      And Green attempt 1 modified "src/cart/total.test.ts", "src/cart/discount.test.ts" and "src/api/main.test.ts"
      When the item page of "Checkout redesign" is shown
      Then the Out-of-scope test changes list of Green attempt 1 holds exactly:
        | path                 | change   |
        | src/api/main.test.ts | modified |

  Rule: A Green attempt with at least one out-of-scope test file shows a warning badge

    @ac-4
    Scenario Outline: The badge shows however many out-of-scope test files there are
      Given Green attempt 1 modified <files>
      When the item page of "Checkout redesign" is shown
      Then Green attempt 1 shows one warning badge

      Examples:
        | files                                                       |
        | "src/api/main.test.ts"                                      |
        | "src/api/main.test.ts" and "steps/pbi-281/sign-in.steps.ts" |

    @ac-4
    Scenario: The badge stays when the attempt explained every out-of-scope test file
      Given Green attempt 1 modified "src/api/main.test.ts"
      And the final message of Green attempt 1 is "I updated src/api/main.test.ts, since the route it calls has a new name."
      When the item page of "Checkout redesign" is shown
      Then Green attempt 1 shows one warning badge

  Rule: Each entry says whether the attempt's final message explains the file

    @ac-5
    Scenario Outline: A file whose whole path is not in the final message is marked as not explained
      Given Green attempt 1 modified "src/api/main.test.ts"
      And the final message of Green attempt 1 is "<message>"
      When the item page of "Checkout redesign" is shown
      Then the entry for "src/api/main.test.ts" under Green attempt 1 is marked as not explained

      Examples:
        | message                                |
        | Every scenario of the item passes now. |
        | I also updated main.test.ts.           |

    @ac-5
    Scenario: A path named only in an earlier message does not count as explained
      Given Green attempt 1 modified "src/api/main.test.ts"
      And Green attempt 1 said "I will change src/api/main.test.ts next." before its final message
      And the final message of Green attempt 1 is "Every scenario of the item passes now."
      When the item page of "Checkout redesign" is shown
      Then the entry for "src/api/main.test.ts" under Green attempt 1 is marked as not explained

    @ac-5
    Scenario: An attempt that ended with no final message explains nothing
      Given Green attempt 1 modified "src/api/main.test.ts"
      And Green attempt 1 ended with no final message
      When the item page of "Checkout redesign" is shown
      Then the entry for "src/api/main.test.ts" under Green attempt 1 is marked as not explained

    @ac-6
    Scenario: A file whose path is in the final message is marked as explained
      Given Green attempt 1 modified "src/api/main.test.ts"
      And the final message of Green attempt 1 is "I updated src/api/main.test.ts, since the route it calls has a new name."
      When the item page of "Checkout redesign" is shown
      Then the entry for "src/api/main.test.ts" under Green attempt 1 is marked as explained

    @ac-5 @ac-6
    Scenario: Each file in one attempt is marked on its own
      Given Green attempt 1 modified "src/api/main.test.ts" and "steps/pbi-281/sign-in.steps.ts"
      And the final message of Green attempt 1 is "I updated src/api/main.test.ts, since the route it calls has a new name."
      When the item page of "Checkout redesign" is shown
      Then the entry for "src/api/main.test.ts" under Green attempt 1 is marked as explained
      And the entry for "steps/pbi-281/sign-in.steps.ts" under Green attempt 1 is marked as not explained

  Rule: Files that are not test files never appear in the list

    @ac-7
    Scenario: An attempt that changed only source files is not flagged
      Given Green attempt 1 modified "src/api/main.ts" and "src/cart/total.ts"
      And Green attempt 2 modified "src/api/main.test.ts"
      When the item page of "Checkout redesign" is shown
      Then Green attempt 2 shows an Out-of-scope test changes list and a warning badge
      But Green attempt 1 shows no Out-of-scope test changes list and no warning badge

    @ac-7
    Scenario Outline: A file that is not a test file stays off the list of a flagged attempt
      Given Green attempt 1 modified "<path>" and "src/api/main.test.ts"
      When the item page of "Checkout redesign" is shown
      Then the Out-of-scope test changes list of Green attempt 1 holds exactly:
        | path                 | change   |
        | src/api/main.test.ts | modified |

      Examples:
        | path                  |
        | src/api/main.ts       |
        | src/checkout/steps.ts |
        | src/latest.ts         |
        | docs/testing.md       |
