@pbi-957
Feature: A pull that changes the AppHost stops the start and asks for aspire run again
  On `main`, `aspire run` pulls the latest `main` before any resource starts. By then the AppHost has already
  loaded `aspire-apphost/apphost.mts` and the start code under `src/apphost/`, so a pulled change to either only
  takes effect on the next start. Today the start warns and carries on, so the resources run on an AppHost that
  is one pull behind.
  With this item, a pull that brings in a change to a file under `aspire-apphost/` or `src/apphost/` stops the
  start before any resource starts. The AppHost's console names each changed AppHost file and says to run
  `aspire run` again. The next `aspire run` loads the pulled AppHost, finds nothing new to pull, and starts the
  resources. A pull that changes nothing in the AppHost, or finds nothing new, starts the resources as today.
  A test run (FACTORY_FLOAT_PORTS=1) still runs no git at all.
  Unless a scenario is tagged @local, these scenarios run the AppHost's start against a fake checkout, fake git,
  fake Docker and fake resources that record the commit they started on, as the PBI 205 scenarios do, so cells and
  CI both run them. The scenario tagged @local needs Docker Desktop, the Aspire CLI and the owner's secrets, so the
  owner runs it and the PR records the run.

  Rule: A pull that changes aspire-apphost/apphost.mts stops the start before any resource starts

    @ac-1
    Scenario: A pulled change to apphost.mts stops the start and asks for aspire run again
      Given the checkout is on branch "main" at commit "aaa111"
      And the remote's "main" is at commit "bbb222", which fast-forwards from "aaa111"
      And commit "bbb222" changes "aspire-apphost/apphost.mts"
      When the AppHost starts
      Then the start stops
      And no resource has started
      And the AppHost's console names "aspire-apphost/apphost.mts"
      And the AppHost's console says to run "aspire run" again

    @ac-1
    Scenario: A stopped start still leaves the checkout at the pulled commit
      Given the checkout is on branch "main" at commit "aaa111"
      And the remote's "main" is at commit "bbb222", which fast-forwards from "aaa111"
      And commit "bbb222" changes "aspire-apphost/apphost.mts"
      When the AppHost starts
      Then the start stops
      And the checkout is at commit "bbb222"
      And no resource has started

    @ac-1
    Scenario: A change to apphost.mts in an earlier commit of the pull still stops the start
      Given the checkout is on branch "main" at commit "aaa111"
      And the remote's "main" is at commit "ccc333", which fast-forwards from "aaa111" through commit "bbb222"
      And commit "bbb222" changes "aspire-apphost/apphost.mts"
      And commit "ccc333" changes "src/worker/poller.ts"
      When the AppHost starts
      Then the start stops
      And no resource has started
      And the AppHost's console names "aspire-apphost/apphost.mts"
      And the AppHost's console says to run "aspire run" again

    @ac-1 @local @serial
    Scenario: On the owner's machine, aspire run that pulls an AppHost change stops before anything starts
      Given the owner's checkout is on branch "main", one merged commit behind the remote's "main"
      And that merged commit changes "aspire-apphost/apphost.mts"
      When the owner starts "aspire run"
      Then no resource shows as starting in the Aspire dashboard
      And the AppHost's console names "aspire-apphost/apphost.mts"
      And the AppHost's console says to run "aspire run" again

  Rule: A pull that changes a file under src/apphost/ stops the start before any resource starts

    @ac-2
    Scenario: A pulled change to the AppHost's start code stops the start and names the file
      Given the checkout is on branch "main" at commit "aaa111"
      And the remote's "main" is at commit "bbb222", which fast-forwards from "aaa111"
      And commit "bbb222" changes "src/apphost/start.ts"
      When the AppHost starts
      Then the start stops
      And no resource has started
      And the AppHost's console names "src/apphost/start.ts"
      And the AppHost's console says to run "aspire run" again

    @ac-2
    Scenario: A pulled change to the cell image's start code stops the start and names the file
      Given the checkout is on branch "main" at commit "aaa111"
      And the remote's "main" is at commit "bbb222", which fast-forwards from "aaa111"
      And commit "bbb222" changes "src/apphost/cell-image.ts" and "src/web/server.ts"
      When the AppHost starts
      Then the start stops
      And no resource has started
      And the AppHost's console names "src/apphost/cell-image.ts"
      And the AppHost's console says to run "aspire run" again

    @ac-2
    Scenario: A pull that changes both apphost.mts and src/apphost/ names both files
      Given the checkout is on branch "main" at commit "aaa111"
      And the remote's "main" is at commit "bbb222", which fast-forwards from "aaa111"
      And commit "bbb222" changes "aspire-apphost/apphost.mts" and "src/apphost/node-start.ts"
      When the AppHost starts
      Then the start stops
      And no resource has started
      And the AppHost's console names "aspire-apphost/apphost.mts"
      And the AppHost's console names "src/apphost/node-start.ts"
      And the AppHost's console says to run "aspire run" again

  Rule: A pull that leaves the AppHost alone starts the resources as today

    @ac-3 @regression
    Scenario: A pull that changes only files outside the AppHost starts the resources on the pulled commit
      Given the checkout is on branch "main" at commit "aaa111"
      And the remote's "main" is at commit "ccc333", which fast-forwards from "aaa111" through commit "bbb222"
      And commit "bbb222" changes "src/worker/poller.ts"
      And commit "ccc333" changes "sop/sop.yml" and "web/src/app.tsx"
      When the AppHost starts
      Then the start did not stop
      And the checkout is at commit "ccc333"
      And migrate started on commit "ccc333"
      And the API started on commit "ccc333"
      And the worker started on commit "ccc333"

    @ac-3 @regression
    Scenario: A pull that changes a file merely named like the AppHost starts the resources
      Given the checkout is on branch "main" at commit "aaa111"
      And the remote's "main" is at commit "bbb222", which fast-forwards from "aaa111"
      And commit "bbb222" changes "docs/apphost.md" and "src/cell/apphost-client.ts"
      When the AppHost starts
      Then the start did not stop
      And the API, the worker and migrate all started on commit "bbb222"

    @ac-4 @regression
    Scenario: A pull that finds nothing new starts the resources
      Given the checkout is on branch "main" at commit "aaa111"
      And the remote's "main" is also at commit "aaa111"
      When the AppHost starts
      Then the start did not stop
      And the checkout is at commit "aaa111"
      And the API, the worker and migrate all started on commit "aaa111"

  Rule: The next aspire run picks up the pulled AppHost and starts the resources

    @ac-5
    Scenario: After a start stopped for an AppHost change, the next start runs the pulled AppHost
      Given the checkout is on branch "main" at commit "aaa111"
      And the remote's "main" is at commit "bbb222", which fast-forwards from "aaa111"
      And commit "bbb222" changes "aspire-apphost/apphost.mts" and "src/apphost/start.ts"
      When the AppHost starts
      Then the start stops
      And no resource has started
      When the owner starts the AppHost again
      Then the second start's pull found nothing new
      And the second start did not stop
      And the second start ran the AppHost code from commit "bbb222"
      And migrate started on commit "bbb222"
      And the API started on commit "bbb222"
      And the worker started on commit "bbb222"

  Rule: A test run runs no git and starts the resources as today

    @ac-6 @regression
    Scenario: A test run on main with a newer remote pulls nothing and starts the resources
      Given the AppHost is started with FACTORY_FLOAT_PORTS set to "1"
      And the checkout is on branch "main" at commit "aaa111"
      And the remote's "main" is at commit "bbb222", which fast-forwards from "aaa111"
      And commit "bbb222" changes "aspire-apphost/apphost.mts"
      When the AppHost starts
      Then the start ran no git
      And the start did not stop
      And the checkout is still at commit "aaa111"
      And the API, the worker and migrate all started on commit "aaa111"
