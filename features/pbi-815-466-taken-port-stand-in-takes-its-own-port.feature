@pbi-815
Feature: #466's taken-port scenario takes its own port without a race, so a busy port doesn't fail CI
  #466's scenario "The picked port is taken just before the proxy binds it, so the proxy starts on another free port",
  at `features/pbi-466-egress-proxy-start-keeps-its-port.feature:26`, sets up a stand-in: "another program" that takes
  the port the scenario picks for its egress proxy, after the pick and before the proxy binds it. Today the scenario
  picks a port that is free at that moment, lets it go, and only then has the stand-in open a server on it. The suite
  runs in parallel workers (#390), so in that gap another process can take the same port. The stand-in then can't
  take it, and the scenario fails on its own setup, for a reason that has nothing to do with the egress proxy. On CI
  that turns main red now and then.
  With this item, the stand-in takes a port first, and that port is the one the egress proxy is offered. No gap is
  left in which another process can take the stand-in's port, so a busy port no longer fails the scenario. The
  scenario still checks what it checked before: the egress proxy moves to another free port and answers there.
  The fix lives in the scenarios' own steps and support code: this item changes no file under `src/`.
  "Another process" is one the test starts itself, outside the scenario, that holds a port open. "The port the
  scenario would pick" is the port the scenario's pick for its egress proxy comes back with. "Beside the rest of the
  suite" means the scenario runs as CI runs it, with `npm run bdd:repeat` (#376) while the rest of the suite runs in
  the other cucumber workers.

  Rule: When another process holds the port the scenario would pick, the stand-in takes a port of its own, the egress proxy is offered that port, and the scenario passes

    @ac-1
    Scenario: Another process holds the port the scenario would pick, and the taken-port scenario still passes
      Given another process holds the port #466's scenario would pick for its egress proxy
      When #466's scenario "The picked port is taken just before the proxy binds it, so the proxy starts on another free port" runs
      Then that scenario passes
      And the stand-in held its port before the egress proxy was offered it
      And the first port the egress proxy was offered is the stand-in's port
      And the stand-in's port isn't the one the other process holds

    @ac-1
    Scenario: Another process holds the port the scenario would pick, and the stand-in never reports it couldn't take a port
      Given another process holds the port #466's scenario would pick for its egress proxy
      When #466's scenario "The picked port is taken just before the proxy binds it, so the proxy starts on another free port" runs
      Then that scenario passes
      And the scenario's output doesn't say the other program couldn't take a port
      And the egress proxy the scenario started answered on a port other than the stand-in's port and the other process's port

    @ac-1
    Scenario: Another process holds each of the first two ports the scenario would pick, and the two-stand-in scenario still passes
      Given another process holds each of the first 2 ports #466's scenario would pick for its egress proxy
      When #466's scenario "The first two ports picked are both taken, so the proxy starts on a third" runs
      Then that scenario passes
      And each of the 2 stand-ins held its port before the egress proxy was offered it
      And the first 2 ports the egress proxy was offered are the stand-ins' ports
      And neither stand-in's port is one the other process holds

  Rule: The taken-port scenario passes on every one of 20 runs in a row beside the rest of the suite

    @ac-2
    Scenario: The taken-port scenario passes on each of 20 runs in a row while another process holds the port it would pick
      Given another process holds the port #466's scenario would pick for its egress proxy, in every run
      When the owner runs bdd:repeat 20 times on "The picked port is taken just before the proxy binds it, so the proxy starts on another free port"
      Then the script exits with code 0
      And the script reports that 20 of 20 runs passed
      And the script names no run as failed

    # Not a regression: today a busy port fails the scenario now and then beside the suite, so 20 runs in a row seldom
    # all pass on CI. The scenario above forces the port to be busy; this one guards the scenario as CI runs it.
    @ac-2
    Scenario: The taken-port scenario passes on each of 20 runs in a row beside the rest of the suite, as CI runs it
      When the owner runs bdd:repeat 20 times on "The picked port is taken just before the proxy binds it, so the proxy starts on another free port", beside the rest of the suite
      Then the script exits with code 0
      And the script reports that 20 of 20 runs passed
      And the script names no run as failed

  Rule: This item changes nothing under src/

    # Passes at Red: the criterion asks that the factory's own code stay as it is.
    @ac-3 @regression
    Scenario: The item's diff changes no file under src/
      Given this item's branch
      When its diff against its merge base with main is read, every commit included
      Then it adds, edits, deletes or renames no file under `src/`
