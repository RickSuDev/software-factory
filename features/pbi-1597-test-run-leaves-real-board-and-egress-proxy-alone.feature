@pbi-1597
Feature: A test run of the factory leaves the real board and the running factory's egress proxy alone
  A test run is a start of the factory with FACTORY_FLOAT_PORTS=1, as the BDD suites start it, often on the
  machine the real factory runs on. Today its migrate seeds the real board and repo from config/sources.yml,
  so its worker can take the real board's items. Its worker also replaces the real factory's egress proxy,
  factory-egress, with one that lets cells through to the test run's ports, which cuts off every live cell.
  With this item a test run seeds no board and no repo from config/sources.yml. It sets up an egress proxy and
  a cell network under names of its own, and removes both when it stops. A real start works as it does today.
  Scenarios tagged @db need Postgres, which each test starts for itself. The proxy scenarios run the worker's
  own Docker commands against a stand-in for Docker that keeps containers and networks as Docker does, so
  cells and CI run them, and none of them touches the machine's real factory-egress.

  Rule: A test run's migrate seeds no board and no repo from config/sources.yml

    @ac-1 @db
    Scenario: A test run's fresh database holds neither the real board nor the real repo
      When migrate finishes on a fresh database, with FACTORY_FLOAT_PORTS set to "1" and this repo's config/sources.yml
      Then migrate has succeeded
      And the database holds no board from config/sources.yml
      And the database holds no repo from config/sources.yml

  Rule: A real start's migrate seeds the board and the repo from config/sources.yml, as today

    @ac-2 @db @regression
    Scenario: A real start's fresh database holds the board and the repo
      When migrate finishes on a fresh database, with FACTORY_FLOAT_PORTS not set and this repo's config/sources.yml
      Then migrate has succeeded
      And the database holds every board from config/sources.yml
      And the database holds every repo from config/sources.yml

    # The AppHost hands migrate "0" when the owner's own environment doesn't set FACTORY_FLOAT_PORTS.
    @ac-2 @db @regression
    Scenario: A real start through the AppHost, which hands migrate "0", holds the board and the repo too
      When migrate finishes on a fresh database, with FACTORY_FLOAT_PORTS set to "0" and this repo's config/sources.yml
      Then migrate has succeeded
      And the database holds every board from config/sources.yml
      And the database holds every repo from config/sources.yml

  Rule: A test run's worker sets up its own proxy on its own network, beside the running factory's

    @ac-3
    Scenario: The running factory's proxy and its live cell stay as they were
      Given the real factory's "factory-egress" container is running, with a live cell on the network "factory-cells"
      When a test run's worker, whose cell API and blob storage are on other ports, sets up its egress proxy
      Then "factory-egress" is still the same running container
      And the live cell is still on the network "factory-cells" with "factory-egress"

    @ac-3
    Scenario: The test run's proxy has another name and another network
      Given the real factory's "factory-egress" container is running, with a live cell on the network "factory-cells"
      When a test run's worker, whose cell API and blob storage are on other ports, sets up its egress proxy
      Then a second egress proxy is running, under a name other than "factory-egress"
      And that proxy lets cells through to the test run's ports
      And that proxy is on a cell network other than "factory-cells", and not on "factory-cells"

    @ac-3
    Scenario: A cell the test run starts goes out through the test run's proxy
      Given the real factory's "factory-egress" container is running, with a live cell on the network "factory-cells"
      When a test run's worker, whose cell API and blob storage are on other ports, sets up its egress proxy
      And the test run's worker starts a cell
      Then the test run's cell is on the same cell network as the test run's proxy, and not on "factory-cells"
      And the test run's cell is told to go out through the test run's proxy, not "factory-egress"

  Rule: A test run that stops takes its own proxy and network with it, and nothing else

    @ac-4
    Scenario: Stopping a test run removes its proxy and network and leaves the running factory's
      Given the real factory's "factory-egress" container is running, with a live cell on the network "factory-cells"
      When a test run's worker, whose cell API and blob storage are on other ports, sets up its egress proxy
      And the test run stops
      Then the test run had set up a proxy and a cell network of its own
      And the test run's proxy and cell network are gone
      And "factory-egress" is still the same running container
      And the network "factory-cells" is still there, with the live cell on it

    # Docker refuses to remove a network while a container is still on it.
    @ac-4
    Scenario: A test run that stops while its own cell is running still removes its proxy and network
      Given the real factory's "factory-egress" container is running, with a live cell on the network "factory-cells"
      When a test run's worker, whose cell API and blob storage are on other ports, sets up its egress proxy
      And the test run's worker starts a cell
      And the test run stops while that cell is still running
      Then the test run had set up a proxy and a cell network of its own
      And the test run's proxy and cell network are gone
      And "factory-egress" is still the same running container
      And the network "factory-cells" is still there, with the live cell on it
