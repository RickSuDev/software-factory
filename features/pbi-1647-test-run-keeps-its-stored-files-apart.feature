@pbi-1647
Feature: A test run of the factory keeps its stored files apart from the real factory's
  A test run is a start of the factory with FACTORY_FLOAT_PORTS=1, as the BDD suites start it, often from the
  checkout the real factory runs in. The factory stores its files, such as each run's log, in Azurite, which keeps
  them in a Docker data volume. Before this item, a test run and a real start from one checkout shared that volume.
  A test run has no board, and its worker's log told the reader to add config/sources.yml, which a test run never
  reads.
  With this item a test run's Azurite has a data volume of its own, and its worker's log says that it's a test run
  that takes no item. A real start keeps its volume, with the files in it, and its log line.
  The volume scenarios build the AppHost against a stand-in for Aspire, so they need no Docker and touch no volume.
  Scenarios tagged @db need Postgres, which each test starts for itself. So cells and CI run every scenario here.
  Scenarios tagged @regression check what a real start already does, so they pass before the build.

  Rule: A test run and a real start from the same checkout keep their stored files in different data volumes

    @ac-1
    Scenario: A test run's Azurite data volume isn't the real start's
      Given one checkout of the factory
      When its AppHost is built for a real start and again for a test run
      Then the two builds name different Azurite data volumes

    # A fixed name for every test run would pass the scenario above, and mix the files of test runs in two worktrees.
    @ac-1
    Scenario: Test runs from two checkouts share a volume neither with a real start nor with each other
      Given two checkouts of the factory in different folders
      When the AppHost of each is built for a real start and again for a test run
      Then the four builds name four different Azurite data volumes

  Rule: A real start keeps the data volume it had, so the files already stored are still there

    # The factory has always left this name to Aspire, which makes one for each checkout.
    @ac-2 @regression
    Scenario Outline: A real start's Azurite data volume has the name Aspire gives it, with FACTORY_FLOAT_PORTS <setting>
      Given one checkout of the factory
      When its AppHost is built with FACTORY_FLOAT_PORTS <setting>
      Then its Azurite data volume has the name Aspire gives that checkout's volume by default

      Examples:
        | setting    |
        | not set    |
        | set to "0" |

  Rule: A test run's worker says that it's a test run, and asks for no board

    # Every worker prints the startup line of #1597, which mentions test runs and config/sources.yml. It's no answer to
    # either Then: the first needs a line about this start, and the second looks for advice to add the file.
    @ac-3 @db
    Scenario: The log of a test run's worker says it takes no item, and doesn't say to add a board
      Given a factory database with no board
      When a worker starts on it as a test run
      Then the worker's log says that this start is a test run, so it takes no item
      And the worker's log doesn't say to add config/sources.yml

  Rule: A real start with no board still says how to add one

    # The AppHost hands the worker "0" when the owner's own environment doesn't set FACTORY_FLOAT_PORTS.
    @ac-4 @db @regression
    Scenario Outline: The log of a real start's worker says to add a board, with FACTORY_FLOAT_PORTS <setting>
      Given a factory database with no board
      When a worker starts on it with FACTORY_FLOAT_PORTS <setting>
      Then the worker's log has the line "No backlog source is configured yet, so the factory takes no item. Add config/sources.yml and restart aspire run."

      Examples:
        | setting    |
        | not set    |
        | set to "0" |
