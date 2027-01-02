@pbi-1575
Feature: The worker says at startup that cells record the steps they run after a stage's agent finishes
  The line is the live evidence that the running factory holds this item's change.

  Rule: The worker prints one start line about the steps cells record

    @ac-11
    Scenario: The worker prints one line at startup saying cells record the steps they run after a stage's agent finishes
      Given the worker's environment sets every setting it needs
      When the worker starts
      Then the worker's output since it started has exactly one line saying cells record the steps they run after a stage's agent finishes
