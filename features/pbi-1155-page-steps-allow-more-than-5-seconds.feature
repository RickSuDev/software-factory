@pbi-1155
Feature: Steps that open a dashboard page allow more than 5 seconds, so a busy test machine doesn't fail a scenario
  Many scenarios open a dashboard page: Floor, or an item's Run detail. The step asks the API for the
  page's data and draws the page from the answer. Today none of these steps sets a time limit of its
  own, so each gets the test runner's default of 5 seconds. On a busy test machine the API can take
  longer than that to answer, and a scenario that is otherwise right fails with a time-out.
  With this item, each step that opens a page sets its own time limit, longer than 5 seconds. A slow
  answer is waited for, and the page opens. A page that answers with an error still fails the step as
  soon as the answer arrives, with the status and the answer, as it does today.
  The scenarios run the page steps against an API whose answer is held back for a set time, under the
  same time limits the test runner applies to the steps in a real run. The step files are read as
  they are in the repo.

  Rule: A page step waits for a slow answer and opens the page

    @ac-1
    Scenario: The item's page opens when the API takes 8 seconds to answer
      Given item "A" is on the board
      And the API takes 8 seconds to answer item "A"'s page
      When the step `the operator opens item "A"'s page` runs under the test runner's time limits
      Then the step passes
      And item "A"'s page is opened
      And the step waited for the API's answer

    @ac-1
    Scenario: The item's page opens when the API answers just past the old 5 second limit
      Given item "A" is on the board
      And the API takes 6 seconds to answer item "A"'s page
      When the step `the operator opens item "A"'s page` runs under the test runner's time limits
      Then the step passes
      And item "A"'s page is opened

    @ac-1
    Scenario: A viewer's item page opens when the API takes 8 seconds to answer
      Given item "A" is on the board
      And the API takes 8 seconds to answer item "A"'s page
      When the step `"vera", a viewer, opens item "A"'s page` runs under the test runner's time limits
      Then the step passes
      And item "A"'s page is opened as "vera" sees it

  Rule: Every step that opens a page sets a time limit of its own, longer than 5 seconds

    @ac-2
    Scenario: Each step that opens a page through fetchPage or openItem sets its own limit over 5 seconds
      Given the step files under "features/steps"
      When each step that calls `fetchPage` or `openItem` is read
      Then at least one such step is found
      And each such step sets a time limit of its own
      And each such step's time limit is longer than 5 seconds

    @ac-2
    Scenario: A step that opens a page through a helper in its own file also sets its own limit over 5 seconds
      Given the step files under "features/steps"
      When each step that opens a page through a helper that calls `fetchPage` or `openItem` is read
      Then each such step sets a time limit of its own
      And each such step's time limit is longer than 5 seconds

    @ac-2
    Scenario: The page steps' limit is their own, not a raised default for every step
      Given the step files under "features/steps"
      When the test runner's settings and support files are read
      Then the default time limit for a step is still 5 seconds
      And the steps that open a page each name their own time limit

  Rule: A page that answers with an error fails the step at once, with the status and the answer

    @ac-3 @regression
    Scenario: An item's page that answers with an error fails the step at once, giving the status and the answer
      Given item "A" is on the board
      And the API answers item "A"'s page at once with status 500 and the answer "the store is down"
      When the step `the operator opens item "A"'s page` runs under the test runner's time limits
      Then the step fails within 1 second
      And the failure gives the status 500
      And the failure gives the answer "the store is down"
      And the failure is not a time-out

    @ac-3 @regression
    Scenario: A viewer refused an item's page fails the step at once, giving the status and the answer
      Given item "A" is on the board
      And the API answers item "A"'s page at once with status 403 and the answer "not allowed"
      When the step `"vera", a viewer, opens item "A"'s page` runs under the test runner's time limits
      Then the step fails within 1 second
      And the failure gives the status 403
      And the failure gives the answer "not allowed"

    @ac-3
    Scenario: An error answer that comes after 6 seconds fails the step with the status and the answer, not a time-out
      Given item "A" is on the board
      And the API answers item "A"'s page after 6 seconds with status 503 and the answer "try again later"
      When the step `the operator opens item "A"'s page` runs under the test runner's time limits
      Then the step fails within 1 second of the answer
      And the failure gives the status 503
      And the failure gives the answer "try again later"
      And the failure is not a time-out
