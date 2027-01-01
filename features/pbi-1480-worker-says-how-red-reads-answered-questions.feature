@pbi-1480
Feature: The worker says at startup that a question Red's agent answers itself doesn't go to the owner
  A Red attempt that ends with a question its agent answers itself is rare, so a merge can wait days for one. The
  worker prints a line about this reading as it starts, which shows the running factory has the change.

  Rule: The worker says at startup how Red reads a question its agent answers itself

    @ac-1
    Scenario: One of the worker's start lines says so and ends with this item's number
      When the worker starts
      Then exactly one line it prints as it starts says that a question Red's agent answers itself right after asking it doesn't go to the owner
      And that line ends with "(#1480)"
