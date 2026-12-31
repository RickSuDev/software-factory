@pbi-1507
Feature: A crashed BDD run ends every BFF it started, and its output says why when it can't tell one is its own
  A BDD run lists each process its scenarios start, such as a BFF, by its process id and the time it started. When
  the run ends, even by crashing, it ends every listed process still running whose start time matches the list, so it
  never ends another process that was since given the same id (#468, #720).
  Today one failed read or write of a start time is enough to leave a BFF running. The run's output then says only
  that the start time couldn't be read, not when that happened or what went wrong.
  With this item, the run tries a failed read or write again, so a passing fault no longer leaves a BFF running. When
  it still can't tell that a process is its own, it leaves it running, and its output says at which point the start
  time was lost and gives the error.
  In these scenarios the test plays the run's part, as #720's do: it lists processes the way a run's scenarios list
  them, then runs the cleanup a run does as it ends. The test makes the reads and writes fail, each with an error whose
  text it knows. "Always fails" means every try fails. "The run's line for a process" is the line of the run's output
  that names that process's id and says it was left running. "On Windows" and "on Linux" mean start times are read the
  way they are on that platform.

  Rule: A process listed without its start time is left running, and its line says so and gives the error

    @ac-1
    Scenario Outline: The start time can't be read when the process is listed, though it can be by the end
      Given a BDD run on <platform> has started a process
      And reading the process's start time always fails while the run lists it
      And the run has listed the process
      And the process's start time can be read again
      When the BDD run ends while the process is still running
      Then the run has left the process running
      And the run's line for the process says its start time was missing when it was listed
      And the run's line for the process gives the error from reading its start time as it was listed

      Examples:
        | platform |
        | Linux    |
        | Windows  |

    @ac-1
    Scenario: The start time can't be read when the process is listed, nor as the run ends
      Given a BDD run on Linux has started a process
      And reading the process's start time always fails while the run lists it
      And the run has listed the process
      And reading the process's start time always fails as the run ends, with a different error
      When the BDD run ends while the process is still running
      Then the run has left the process running
      And the run's line for the process says its start time was missing when it was listed
      And the run's line for the process gives the error from reading its start time as it was listed

  Rule: A process whose start time can't be read as the run ends is left running, and its line says so and gives the error

    @ac-2
    Scenario Outline: The process was listed with its start time, which can't be read as the run ends
      Given a BDD run on <platform> has started a process
      And the run has listed the process with its start time
      And reading the process's start time always fails as the run ends
      When the BDD run ends while the process is still running
      Then the run has left the process running
      And the run's line for the process says its start time couldn't be read as the run ended
      And the run's line for the process gives the error from reading its start time as the run ended

      Examples:
        | platform |
        | Linux    |
        | Windows  |

    @ac-1 @ac-2
    Scenario: Two processes are left running for different reasons, and each one's line gives its own
      Given a BDD run on Linux has started a first and a second process
      And the first process was listed without its start time, because reading it always failed
      And the second process was listed with its start time, and reading it always fails as the run ends
      When the BDD run ends while both processes are still running
      Then the run has left both processes running
      And the run's line for the first process says its start time was missing when it was listed, and gives the first process's error only
      And the run's line for the second process says its start time couldn't be read as the run ended, and gives the second process's error only

  Rule: When a start time can't be written to the run's list, the process's line gives the error from that write

    @ac-3
    Scenario Outline: Writing the start time always fails while the list's folder still exists
      Given a BDD run on Linux has started a process
      And writing the process's start time to the run's list always fails, and leaves <what is left>
      And the run has tried to list the process
      And the folder of the run's list still exists
      When the BDD run ends while the process is still running
      Then the run's line for the process gives the error from writing its start time

      Examples:
        | what is left               |
        | nothing in the list        |
        | an empty entry in the list |

  Rule: A start time that can't be read on the first try when a process is listed is read again

    @ac-4
    Scenario Outline: The first read as the process is listed fails and the next one succeeds, so the run ends the process
      Given a BDD run on <platform> has started a process
      And the first read of the process's start time fails while the run lists it, and the next one succeeds
      And the run has listed the process
      When the BDD run ends while the process is still running
      Then the run has ended the process
      And the run's output names no process it left running

      Examples:
        | platform |
        | Linux    |
        | Windows  |

    @ac-4
    Scenario: One process's start time is read on the next try and another's never is, so the run ends only the first
      Given a BDD run on Linux has started a first and a second process
      And the first read of the first process's start time fails while the run lists it, and the next one succeeds
      And reading the second process's start time always fails while the run lists it
      And the run has listed both processes
      When the BDD run ends while both processes are still running
      Then the run has ended the first process
      And the run has left the second process running

  Rule: A start time that can't be read on the first try as the run ends is read again

    @ac-5
    Scenario Outline: The first read as the run ends fails and the next one succeeds, so the run ends the process
      Given a BDD run on <platform> has started a process
      And the run has listed the process with its start time
      And the first read of the process's start time fails as the run ends, and the next one succeeds
      When the BDD run ends while the process is still running
      Then the run has ended the process
      And the run's output names no process it left running

      Examples:
        | platform |
        | Linux    |
        | Windows  |

  Rule: A start time that can't be written to the run's list on the first try is written again

    @ac-6
    Scenario Outline: The first write fails and the next one succeeds, so the run ends the process
      Given a BDD run on Linux has started a process
      And the first write of the process's start time to the run's list fails and leaves <what is left>, and the next one succeeds
      And the run has listed the process
      When the BDD run ends while the process is still running
      Then the run has ended the process
      And the run's output names no process it left running

      Examples:
        | what is left               |
        | nothing in the list        |
        | an empty entry in the list |
