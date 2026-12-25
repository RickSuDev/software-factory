// Each scenario on the shared test database starts from a new factory database's settings (#1248), whatever the
// scenario before it changed, and whether it passed or failed. PBI 8's testDb hands its database to
// src/bdd/factory-settings.ts as it starts, and this Before hook puts the wip_policy row back to how it was then. It runs
// before every step file's Before hooks and each scenario's Background, since the suite loads features/support before
// features/steps, so a scenario's own settings hold on top. The file is named to sort after started-workers.ts and
// scenario-processes.ts, so their Before hooks have stopped what an earlier scenario left running, such as a worker
// whose scheduler sets the current WIP, before this one puts the row back. Before the shared test database starts it does nothing: a
// database that just started already holds a new database's settings.
import { Before } from "@cucumber/cucumber";
import { sharedTestDbSettings } from "../../src/bdd/factory-settings.ts";

Before({ timeout: 30_000 }, async function () {
  await sharedTestDbSettings.reset();
});
