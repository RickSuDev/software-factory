@pbi-1190
Feature: A step that sets no time limit gets 60 seconds, so a busy test machine doesn't turn main red
  Cucumber ends any step that runs longer than its time limit, and a step that sets no limit of its own gets
  cucumber's default of 5 seconds. On a busy test machine, a step that starts a worker or a nested run can take
  longer than 5 seconds even though nothing is wrong, so cucumber ends it, the scenario fails and main turns red.
  With this item, the suite's support files set cucumber's default step limit to 60 seconds. A step that sets its
  own limit keeps it. A step that never ends still fails, after 60 seconds, and says that it timed out.
  The scenarios that run steps start a separate cucumber run over a small stand-in feature, with the suite's own
  support files loaded. Each stand-in step waits for as long as the scenario says, or never ends.

  Rule: The suite's default step limit is 60 seconds

    @ac-1
    Scenario: With the suite's support files loaded, cucumber's default step limit is 60 seconds
      Given the suite's support files are loaded
      When cucumber's default step limit is read
      Then it is 60 seconds

    @ac-1
    Scenario: The suite's default step limit is no longer cucumber's own 5 seconds
      Given the suite's support files are loaded
      When cucumber's default step limit is read
      Then it is not 5 seconds

  Rule: A step that sets no limit of its own may run up to 60 seconds without being ended

    @ac-2
    Scenario: A step with no limit of its own that takes 8 seconds passes
      Given a stand-in step that sets no limit of its own and takes 8 seconds
      When the run with the suite's support files runs that step
      Then the step passes
      And the run doesn't say that the step timed out

    @ac-2
    Scenario: A step with no limit of its own that takes 50 seconds passes
      Given a stand-in step that sets no limit of its own and takes 50 seconds
      When the run with the suite's support files runs that step
      Then the step passes
      And the run doesn't say that the step timed out

    @ac-2
    Scenario: A step with no limit of its own that takes 4 seconds still passes
      Given a stand-in step that sets no limit of its own and takes 4 seconds
      And a second stand-in step that sets no limit of its own and takes 8 seconds
      When the run with the suite's support files runs both steps
      Then both steps pass

  Rule: A step that sets its own limit keeps it, whatever the suite's default

    @ac-3
    Scenario: A step whose own limit is shorter than the default is still ended at its own limit
      Given a stand-in step that sets its own limit of 3 seconds and takes 6 seconds
      And a second stand-in step that sets no limit of its own and takes 8 seconds
      When the run with the suite's support files runs both steps
      Then the step with its own limit fails and says that it timed out after 3 seconds
      And the step with no limit of its own passes

    @ac-3 @regression
    Scenario: A step with its own short limit still fails once that limit has passed
      Given a stand-in step that sets its own limit of 2 seconds and never ends
      When the run with the suite's support files runs that step
      Then the step fails and says that it timed out after 2 seconds

  Rule: A step that never ends and sets no limit of its own fails after 60 seconds, saying it timed out

    @ac-4
    Scenario: A step that never ends fails once 60 seconds have passed
      Given a stand-in step that sets no limit of its own and never ends
      When the run with the suite's support files runs that step
      Then the step fails and says that it timed out after 60 seconds
      And the step was not ended before 60 seconds had passed

    @ac-4
    Scenario: A step that never ends doesn't stop the run, and the next scenario still runs
      Given a stand-in step that sets no limit of its own and never ends
      And a second stand-in scenario whose step passes at once
      When the run with the suite's support files runs both scenarios
      Then the step that never ends fails and says that it timed out after 60 seconds
      And the second scenario passes
      And the run ends
