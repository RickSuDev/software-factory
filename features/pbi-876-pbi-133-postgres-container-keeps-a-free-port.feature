@pbi-876
Feature: The PBI 133 Postgres container starts on a free host port even when another scenario takes its first pick
  PBI 133's scenarios stop and start their own Postgres. Where FACTORY_PG_BIN isn't set, as on CI, the PBI 133
  Before hook starts that Postgres as a Docker container. It picks a free host port, then asks Docker to bind the
  container to that one port, so the container's URL stays the same when a scenario stops and starts it. The suite
  runs in parallel workers (PBI 390). Between the pick and Docker binding the port, another worker's server can
  take the same port. Docker then can't start the container, the Before hook fails, and the PBI 133 scenarios fail
  for a reason unrelated to them. PBI 418 closed the same gap for the BFF's start step, and PBI 466 closed it for
  the egress proxy's start step.
  With this item, when the picked port is taken before the container binds it, the hook starts the container on
  another free host port. The scenario then runs against the container on that port. A scenario that restarts
  Postgres still gets it back on the same URL. The fix adds no skip marker and no retry setting to the PBI 133
  scenarios, so they keep running on every build.
  In these scenarios, "another program" is a server the test starts for itself. It takes a port the hook picked at
  the moment the test chooses, and it records every connection it gets. That lets the test see whether anything
  meant for Postgres reached it instead. The hook starts its container through a stand-in for Docker that acts as
  Docker does with host ports. It refuses to bind a port another program holds. It keeps a container's chosen host
  port across a stop and a start. It gives a container a new port on each start when no host port was chosen. So
  cells and CI both run these scenarios.

  Rule: When another program takes the picked host port before the container binds it, the hook starts the container on another free port, and the scenario runs

    @ac-1
    Scenario: The picked port is taken just before the container binds it, so the container starts on another free port
      Given another program will take the host port the PBI 133 Before hook picks for its Postgres container, after the pick and before the container binds it
      When the PBI 133 Before hook starts its Postgres container
      Then the Before hook passes
      And the Postgres container is running
      And the Postgres container answers on a host port other than the one the other program took

    @ac-1
    Scenario: The first two ports picked are both taken, so the container starts on a third
      Given another program will take each of the first 2 host ports the PBI 133 Before hook picks for its Postgres container, after each pick and before the container binds it
      When the PBI 133 Before hook starts its Postgres container
      Then the Before hook passes
      And the Postgres container is running
      And the Postgres container answers on a host port neither of the other programs took

    @ac-1
    Scenario: After the container moves to another port, the scenario runs against that container and not the other program
      Given another program will take the host port the PBI 133 Before hook picks for its Postgres container, after the pick and before the container binds it
      When the PBI 133 Before hook starts its Postgres container
      And the scenario runs a query on the Postgres URL the hook gives it
      Then the query is answered by the Postgres container the hook started
      And the other program received no connection

    @ac-1
    Scenario: After the container moves to another port, a PBI 133 scenario runs and passes
      Given another program will take the host port the PBI 133 Before hook picks for its Postgres container, after the pick and before the container binds it
      When the PBI 133 scenario "The next query after Postgres ends an idle connection succeeds" runs
      Then that scenario passes
      And the other program received no connection

  Rule: A scenario that restarts Postgres gets it back on the same URL, including after the container moved to another port

    @ac-2
    Scenario: After the container moved to another port, Postgres comes back from a restart on the same URL
      Given another program will take the host port the PBI 133 Before hook picks for its Postgres container, after the pick and before the container binds it
      And the PBI 133 Before hook has started its Postgres container
      When the scenario restarts Postgres
      Then the Postgres URL is the same as before the restart
      And a query on that URL is answered by the Postgres container the hook started
      And the other program received no connection

    @ac-2
    Scenario: After the container moved to another port, Postgres comes back from two restarts in a row on the same URL
      Given another program will take the host port the PBI 133 Before hook picks for its Postgres container, after the pick and before the container binds it
      And the PBI 133 Before hook has started its Postgres container
      When the scenario restarts Postgres
      And the scenario restarts Postgres again
      Then the Postgres URL is the same as before the first restart
      And a query on that URL is answered by the Postgres container the hook started

    @ac-2
    Scenario: After the container moved to another port, a PBI 133 scenario that restarts Postgres runs and passes
      Given another program will take the host port the PBI 133 Before hook picks for its Postgres container, after the pick and before the container binds it
      When the PBI 133 scenario "The next scheduler tick after Postgres restarts succeeds" runs
      Then that scenario passes
      And the other program received no connection

    @ac-2 @regression
    Scenario: When nothing takes the picked port, Postgres comes back from a restart on the same URL, as today
      Given the PBI 133 Before hook has started its Postgres container
      When the scenario restarts Postgres
      Then the Postgres URL is the same as before the restart
      And a query on that URL is answered by the Postgres container the hook started

  Rule: The change keeps the PBI 133 scenarios running on every build, with no skip marker and no retry setting

    @ac-3 @regression
    Scenario: The change adds no tag that leaves PBI 133 scenarios out of a run
      When the PBI 133 feature file is compared with its copy on main
      Then no PBI 133 scenario has gained a tag
      And the PBI 133 feature has gained no tag

    @ac-3 @regression
    Scenario: The change adds no skip to the PBI 133 steps or hooks
      When the PBI 133 step definitions are compared with their copy on main
      Then no line the change added marks a scenario or step as skipped or pending

    @ac-3 @regression
    Scenario: The change adds no retry setting for the PBI 133 scenarios
      When the PBI 133 step definitions, the BDD run script and its settings are compared with their copies on main
      Then no line the change added sets a retry for a scenario or a step
