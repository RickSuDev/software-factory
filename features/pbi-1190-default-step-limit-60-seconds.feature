@pbi-1190
Feature: A step that sets no time limit gets 60 seconds, so a busy test machine doesn't turn main red
  Cucumber ends any step that runs longer than its time limit, and a step that sets no limit of its own gets
  cucumber's default of 5 seconds. On a busy test machine, a step that starts a worker or a nested run can take
  longer than 5 seconds even though nothing is wrong, so cucumber ends it, the scenario fails and main turns red.
  With this item, the suite's support files set cucumber's default step limit to 60 seconds. A step that sets its
  own limit keeps it. A step that never ends still fails, after 60 seconds, and says that it timed out.

  The scenarios that run steps share one separate cucumber run, started once, over a small stand-in feature with
  the suite's own support files loaded. That stand-in feature holds four stand-in scenarios, in this order:
    - a step with no limit of its own that takes 8 seconds
    - a step with its own limit of 2 seconds that never ends
    - a step with no limit of its own that never ends
    - a step that passes at once
  Each scenario below checks the result of one or more of them. The separate run has its timers sped up 10 times,
  set before cucumber loads, so its 60 seconds pass in 6 real ones. Every time the scenarios name is in seconds
  of that run's clock, so no scenario waits for 5 or 60 real seconds.

  Rule: The suite's default step limit is 60 seconds

    @ac-1
    Scenario: With the suite's support files loaded, cucumber's default step limit is 60 seconds
      Given the suite's support files are loaded
      When cucumber's default step limit is read
      Then it is 60 seconds

  Rule: A step that sets no limit of its own may run up to 60 seconds without being ended

    @ac-2
    Scenario: A step with no limit of its own that takes 8 seconds passes
      Given the separate run of the four stand-in scenarios has run
      When the result of the stand-in step with no limit of its own that takes 8 seconds is read
      Then the step passes
      And the run doesn't say that the step timed out

  Rule: A step that sets its own limit keeps it, whatever the suite's default

    @ac-3 @regression
    Scenario: A step with its own limit of 2 seconds that never ends fails once that limit has passed
      Given the separate run of the four stand-in scenarios has run
      When the result of the stand-in step with its own limit of 2 seconds that never ends is read
      Then the step fails and says that it timed out after 2 seconds

  Rule: A step that never ends and sets no limit of its own fails after 60 seconds, saying it timed out

    @ac-4
    Scenario: A step that never ends fails after 60 seconds, and the scenario after it still passes
      Given the separate run of the four stand-in scenarios has run
      When the results of the stand-in step with no limit of its own that never ends and of the scenario after it are read
      Then the step that never ends fails and says that it timed out after 60 seconds
      And the scenario after it, whose step passes at once, passes
