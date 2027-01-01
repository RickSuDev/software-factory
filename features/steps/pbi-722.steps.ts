// Step definitions for features/pbi-722-header-menu-links-every-page.feature.
//
// What these steps drive:
//   web/src/App.tsx        the app, with the header every page has, rendered at a page's address (renderApp).
//   web/src/routes.ts      routeOf, which says which page an address opens.
//   web/src/api.ts         each page's own read of the factory, through the real shell.
//   web/src/pages/*.tsx    the pages, rendered from what those reads gave.
// PBI 279's stubbed fetch answers the reads from fixture data, and its parser reads what react-dom/server rendered.
// Rendering to a string runs no effects, so the app at an address shows the header over "Reading the ...". Going to a
// page therefore renders both that and the page itself, drawn from its read.
//
// Clicking a link takes its href from the header and goes there, as the browser does with a plain link. A link that's
// missing, or a page that doesn't open, is recorded, so a When never fails on it and the Then after it does.
import { Given, Then, When, type DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readActivity, readConfiguration, readFloor, readItem, readPhase0, readTranscript, type ConfigurationData } from "../../web/src/api.ts";
import { PATHS, routeOf, runPath, transcriptPath } from "../../web/src/routes.ts";
import { renderApp, renderPage } from "../support/split-services.ts";
import { addStage, addWaiting, all, ctx as spa, itemOf, named, parse, shell, text, type El } from "./pbi-279.steps.ts";
import { long } from "./pbi-8.steps.ts";

const ITEM = "#722 Add search";
const TRANSCRIPT = "transcripts/pbi-722/green-1.jsonl";
const CONFIGURATION: ConfigurationData = { runtime: [], env: [], canOperate: false };

type PageName = "Floor" | "Run detail" | "a stage attempt's transcript" | "Activity" | "the Phase 0 report" | "Configuration" | "an address that has no page";
const PAGE = "(Floor|Run detail|a stage attempt's transcript|Activity|the Phase 0 report|Configuration|an address that has no page)";

/** Each page's route, what the app says while it reads the page, and the drawn page's heading. */
const PAGES: Record<PageName, { route: string; first: string; heading: string | null }> = {
  Floor: { route: "floor", first: "Reading the floor…", heading: "Floor" },
  "Run detail": { route: "item", first: "Reading the item…", heading: ITEM },
  "a stage attempt's transcript": { route: "transcript", first: "Reading the transcript…", heading: "Transcript of green attempt 1" },
  Activity: { route: "activity", first: "Reading the activity log…", heading: "Activity" },
  "the Phase 0 report": { route: "phase0", first: "Reading the Phase 0 report…", heading: "Phase 0 report" },
  Configuration: { route: "configuration", first: "Reading the configuration…", heading: "Configuration" },
  "an address that has no page": { route: "none", first: "No such page", heading: null },
};

type Opened = { path: string; app: El; page: El | null };
type Ctx = { opened?: Opened; error?: string };

function ctx(world: object): Ctx {
  return ((world as { pbi722?: Ctx }).pbi722 ??= {});
}

function addressOf(world: object, page: PageName): string {
  const { id } = named(spa(world), ITEM);
  switch (page) {
    case "Floor": return PATHS.floor;
    case "Run detail": return runPath(id);
    case "a stage attempt's transcript": return transcriptPath(id, "green", 1);
    case "Activity": return PATHS.activity;
    case "the Phase 0 report": return PATHS.phase0;
    case "Configuration": return PATHS.configuration;
    case "an address that has no page": return "/no-such-page";
  }
}

/** The page at `path`, drawn from its own read of the factory, or null at an address with no page. */
async function draw(world: object, path: string): Promise<string | null> {
  const call = await shell(spa(world));
  const r = routeOf(path);
  switch (r.page) {
    case "floor": return renderPage("floor", await readFloor(call));
    case "item": return renderPage("item", await readItem(call, r.id));
    case "transcript": return renderPage("transcript", await readTranscript(call, r.id, r.stage, r.attempt));
    case "activity": return renderPage("activity", await readActivity(call));
    case "phase0": return renderPage("phase0", await readPhase0(call));
    case "configuration": return renderPage("configuration", await readConfiguration(call));
    case "none": return null;
  }
}

/** Opens `path`, recording why when it doesn't open. */
async function go(world: object, path: string): Promise<void> {
  const c = ctx(world);
  c.opened = undefined;
  c.error = undefined;
  try {
    const app = parse(await renderApp(path));
    const page = await draw(world, path);
    c.opened = { path, app, page: page === null ? null : parse(page) };
  } catch (e) {
    c.error = `${path} didn't open: ${e instanceof Error ? e.stack ?? e.message : String(e)}`;
  }
}

/** What opened, checked to be the page `name`. */
function openedAs(world: object, name: PageName): Opened {
  const o = openedPage(world);
  const want = PAGES[name];
  assert.equal(routeOf(o.path).page, want.route, `${o.path} isn't the address of ${name}`);
  const main = text(only(o.app, "main"));
  assert.ok(main.includes(want.first), `the app at ${o.path} doesn't show ${name}: "${main}"`);
  if (want.heading !== null) assert.equal(text(only(o.page!, "h1")), want.heading, `the page at ${o.path} isn't ${name}`);
  return o;
}

function openedPage(world: object): Opened {
  const c = ctx(world);
  assert.ok(c.opened, c.error ?? "no page was opened");
  return c.opened;
}

function only(root: El, tag: string): El {
  const found = all(root).filter((e) => e.tag === tag);
  assert.equal(found.length, 1, `the page has ${found.length} <${tag}> elements`);
  return found[0];
}

const linksIn = (root: El) => all(root).filter((e) => e.tag === "a");
/** The header's menu: the one <nav> in the app's <header>. */
const menu = (o: Opened) => only(only(o.app, "header"), "nav");

/** Every run of text under `root` in reading order, a link's whole text being one run. */
function runs(root: El): { text: string; link: boolean }[] {
  return root.children.flatMap((k) => {
    if (typeof k !== "string" && k.tag !== "a") return runs(k);
    const t = text(k);
    return t || typeof k !== "string" ? [{ text: t, link: typeof k !== "string" }] : [];
  });
}

Given("the owner is signed in to a dashboard that has an item with a finished stage attempt", long, async function () {
  const c = spa(this);
  itemOf(c, ITEM).linkBlobs = true;
  addStage(this, ITEM, { stage_id: "green", attempt: 1, status: "passed", transcript_ref: TRANSCRIPT });
  // PBI 279's stub answers the other pages' reads.
  c.fetchHook = (method, path) => {
    if (method !== "GET") return undefined;
    if (path === "/bff/v1/configuration") return Response.json(CONFIGURATION);
    if (path === `/bff/v1/blobs/${TRANSCRIPT}`) return new Response("");
    return undefined;
  };
  const call = await shell(c);
  // The shell doesn't throw on a 401 or 403: it sends the browser to sign in, or shows the no-access page.
  assert.deepEqual(c.shown, [{ kind: "app" }], "the owner isn't signed in to the dashboard");
  const { stages } = await readItem(call, named(c, ITEM).id);
  const stage = stages.find((s) => s.stage_id === "green" && s.attempt === 1);
  assert.ok(stage?.ended_at, `the dashboard has no finished stage attempt for ${ITEM}`);
});

Given(/^(\d+) items wait on a person, and (\d+) factory PRs are open against a review capacity of (\d+)$/, function (waiting: string, open: string, capacity: string) {
  const c = spa(this);
  for (let i = 0; i < Number(waiting); i++) addWaiting(c, named(c, `#${70 + i} Waiting ${i + 1}`), { state: "SignOff", why: "sign-off" });
  assert.equal(c.floor.waitingCount, Number(waiting));
  c.floor.openPrs = Number(open);
  c.floor.capacity = Number(capacity);
});

Given(new RegExp(`^the owner is on ${PAGE}$`), long, async function (page: PageName) {
  await go(this, addressOf(this, page));
  openedAs(this, page);
});

When(new RegExp(`^the owner goes to ${PAGE}$`), long, async function (page: PageName) {
  await go(this, addressOf(this, page));
  // Which page opened is checked here, so a Then about its header can't read another page's.
  openedAs(this, page);
});

When("the owner clicks {string} in the header menu", long, async function (name: string) {
  const c = ctx(this);
  const links = linksIn(menu(openedPage(this)));
  const link = links.find((e) => text(e) === name);
  if (link) return go(this, link.attrs.href ?? "");
  c.opened = undefined;
  c.error = `the header menu has no "${name}" link to click: it has ${JSON.stringify(links.map(text))}`;
});

Then("the header menu shows exactly these links, next to each other and in this order:", function (t: DataTable) {
  const want = t.raw().map(([name]) => name);
  const shown = runs(menu(openedPage(this)));
  assert.deepEqual(shown.filter((r) => r.link).map((r) => r.text), want, "the header menu's links");
  const first = shown.findIndex((r) => r.link);
  assert.deepEqual(shown.slice(first, first + want.length).map((r) => r.text), want, "something stands between the header menu's links");
});

Then(new RegExp(`^the page that opens is ${PAGE}$`), function (page: PageName) {
  openedAs(this, page);
});

/** Floor's waiting line: the one paragraph that gives the count of what waits. */
function waitingLine(world: object): El {
  const lines = all(openedAs(world, "Floor").page!).filter((e) => e.tag === "p" && /\b\d+ waiting\./.test(text(e)));
  assert.equal(lines.length, 1, `Floor has ${lines.length} waiting lines: ${JSON.stringify(lines.map(text))}`);
  return lines[0];
}

Then("Floor's waiting line reads exactly {string}", function (line: string) {
  assert.equal(text(waitingLine(this)), line);
});

Then("Floor's waiting line holds no link", function () {
  assert.deepEqual(linksIn(waitingLine(this)).map(text), [], "Floor's waiting line has links");
  // Nor did the links only move out of the line to elsewhere on Floor, below the header.
  const moved = linksIn(openedPage(this).page!).filter((e) => [PATHS.activity, PATHS.phase0, PATHS.configuration].some((p) => p === e.attrs.href));
  assert.deepEqual(moved.map(text), [], "Floor still links to the menu's pages");
});
