// Step definitions for features/pbi-1597-test-run-leaves-real-board-and-egress-proxy-alone.feature.
//
// The @db scenarios run src/store/migrate-cli.ts as a child process, as Aspire's `migrate` resource runs it locally, on a
// new, empty database (PBI 282's freshDatabase). FACTORY_SOURCES is left out, so migrate reads config/sources.yml from
// the repo it runs in, as under the AppHost. Under FACTORY_FLOAT_PORTS=1 migrate asks the running Keycloak for its
// issuer, so PBI 171's fake Keycloak answers it. The Thens read the boards and repos of config/sources.yml themselves.
//
// The proxy scenarios run the worker's own Docker commands against a stand-in that keeps containers and networks
// (features/support/docker-objects.ts). The real factory's proxy and live cell are set up by ensureEgress and
// dockerLauncher on the pinned ports. The test run's worker side is src/scheduler/cell-docker.ts's cellDocker, given a
// test run's environment. "The test run stops" calls its stop(), which the worker calls as it stops.
//
// Given and When only set up and record, errors included. Every assertion is in a Then, so missing behaviour shows as a
// failed Then.
import { After, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { cellDocker, type CellDocker } from "../../src/scheduler/cell-docker.ts";
import { dockerLauncher, ensureEgress } from "../../src/scheduler/launcher.ts";
import { dockerObjects, type DockerContainer, type DockerObjects } from "../support/docker-objects.ts";
import { ctx as keycloakCtx, fakeKeycloak } from "./pbi-171.steps.ts";
import { freshDatabase } from "./pbi-282.steps.ts";
import { long, ownDb, testDb } from "./pbi-8.steps.ts";

const repo = process.cwd();
const IMAGE = "factory-cell:local";
/** Azurite's connection string as the AppHost gives it, on `port`. */
const blobOn = (port: number) => `DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;AccountKey=KEY;BlobEndpoint=http://127.0.0.1:${port}/devstoreaccount1;`;
/** The cell API's address as a cell is given it, on `port`. */
const cellApiOn = (port: number) => `http://host.docker.internal:${port}`;
/** The real factory's pinned ports. Nothing connects to them here: only the stand-in's commands name them. */
const REAL = { controlUrl: cellApiOn(7401), blob: blobOn(7410) };
/** Where Aspire put the test run's cell API and blob storage. Nothing listens there: only the commands name them. */
const TEST_PORTS = { cellApi: 45871, blob: 45872 };
const TEST = { controlUrl: cellApiOn(TEST_PORTS.cellApi), blob: blobOn(TEST_PORTS.blob) };

type Ctx = {
  migrate?: { status: number | null; stderr: string };
  docker: DockerObjects;
  /** The real factory's proxy and live cell, by id. */
  realProxy?: string;
  liveCell?: string;
  /** The networks there were before the test run's worker set up its proxy. */
  before: Set<string>;
  worker?: CellDocker;
  /** The proxy and the networks the test run set up, as they were just after it did. */
  proxy?: DockerContainer;
  networks: string[];
  /** The test run's cell, by id. */
  cell?: string;
  /** What went wrong in the test run's worker, which the Thens report. */
  error?: unknown;
};

function ctx(world: object): Ctx {
  const w = world as { pbi1597?: Ctx };
  w.pbi1597 ??= { docker: dockerObjects(), before: new Set(), networks: [] };
  return w.pbi1597;
}

After({ tags: "@pbi-1597 and @db", ...long }, async function () {
  const k = keycloakCtx(this);
  if (k.fake) {
    k.fake.closeAllConnections();
    await new Promise<void>((resolve) => k.fake!.close(() => resolve()));
  }
  const own = ownDb(this);
  if (own) {
    await own.pool.end().catch(() => undefined);
    await (await testDb())?.pool.query(`drop database if exists ${own.name} with (force)`);
  }
});

// ---- migrate ----

async function runMigrate(world: object, floatPorts: string | undefined): Promise<void> {
  const db = await freshDatabase(world);
  const k = keycloakCtx(world);
  await fakeKeycloak(k);
  // Only PATH and SystemRoot from this process, so nothing else in the runner's environment changes the outcome.
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "",
    SystemRoot: process.env.SystemRoot ?? "",
    FACTORY_DB_URI: db.url,
    FACTORY_ENV: "local",
    services__keycloak__http__0: k.keycloak!,
    ...(floatPorts === undefined ? {} : { FACTORY_FLOAT_PORTS: floatPorts }),
  };
  // The fake Keycloak runs in this process, so the child runs asynchronously and this event loop keeps serving it.
  ctx(world).migrate = await new Promise((resolve) => {
    const child = spawn(process.execPath, ["src/store/migrate-cli.ts"], { env, cwd: repo, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    const timer = setTimeout(() => child.kill(), 240_000);
    child.on("close", (status) => {
      clearTimeout(timer);
      resolve({ status, stderr });
    });
  });
}

When("migrate finishes on a fresh database, with FACTORY_FLOAT_PORTS set to {string} and this repo's config\\/sources.yml", long, async function (value: string) {
  await runMigrate(this, value);
});

When("migrate finishes on a fresh database, with FACTORY_FLOAT_PORTS not set and this repo's config\\/sources.yml", long, async function () {
  await runMigrate(this, undefined);
});

Then("migrate has succeeded", function () {
  const r = ctx(this).migrate;
  assert.ok(r, "migrate didn't run");
  assert.equal(r.status, 0, `migrate exited ${r.status}: ${r.stderr}`);
});

/** The URLs of the boards and the repos config/sources.yml names. */
function configured(): { boards: string[]; repos: string[] } {
  const sources = parse(readFileSync(join(repo, "config", "sources.yml"), "utf8")) as { repo: string; owner: { type: string; login: string }; projectNumber: number }[];
  assert.ok(sources.length > 0, "config/sources.yml names no board");
  return {
    boards: sources.map((s) => `https://github.com/${s.owner.type === "org" ? "orgs" : "users"}/${s.owner.login}/projects/${s.projectNumber}`),
    repos: sources.map((s) => `https://github.com/${s.repo}`),
  };
}

async function urls(world: object, table: "backlog_source" | "repo"): Promise<string[]> {
  const own = ownDb(world);
  assert.ok(own, "the scenario has no database of its own");
  return (await own.pool.query<{ url: string }>(`select url from ${table}`)).rows.map((r) => r.url);
}

Then("the database holds no board from config\\/sources.yml", async function () {
  const held = await urls(this, "backlog_source");
  assert.deepEqual(configured().boards.filter((u) => held.includes(u)), [], "migrate seeded the real board");
});

Then("the database holds no repo from config\\/sources.yml", async function () {
  const held = await urls(this, "repo");
  assert.deepEqual(configured().repos.filter((u) => held.includes(u)), [], "migrate seeded the real repo");
});

Then("the database holds every board from config\\/sources.yml", async function () {
  const held = await urls(this, "backlog_source");
  assert.deepEqual(configured().boards.filter((u) => !held.includes(u)), [], "migrate left a board out");
});

Then("the database holds every repo from config\\/sources.yml", async function () {
  const held = await urls(this, "repo");
  assert.deepEqual(configured().repos.filter((u) => !held.includes(u)), [], "migrate left a repo out");
});

// ---- the egress proxy ----

const cellEnv = (run: string, controlUrl: string) =>
  ({ RUN_ID: run, ITEM_ID: `item-of-${run}`, GENERATION: "1", RUN_TOKEN: "token", CONTROL_URL: controlUrl, RESUME_FROM: "red" });

Given("the real factory's {string} container is running, with a live cell on the network {string}", async function (proxy: string, network: string) {
  const c = ctx(this);
  const { run, containers, networks } = c.docker;
  await ensureEgress({ image: IMAGE, ...REAL, run });
  c.liveCell = await dockerLauncher({ image: IMAGE, run }).start(cellEnv("real-run", REAL.controlUrl));
  c.realProxy = [...containers.values()].find((x) => x.name === proxy)?.id;
  if (!c.realProxy) throw new Error(`the real factory runs no ${proxy}`);
  if (!containers.get(c.liveCell)?.networks.has(network)) throw new Error(`the real factory's cell isn't on ${network}`);
  c.before = new Set(networks.keys());
});

/** Runs one step of the test run's worker, and keeps its error for the Thens. A step after a failed one doesn't run. */
async function inWorker(c: Ctx, fn: (worker: CellDocker) => Promise<void>): Promise<void> {
  if (c.error !== undefined) return;
  try {
    c.worker ??= cellDocker(
      { FACTORY_ENV: "local", FACTORY_FLOAT_PORTS: "1", CELL_IMAGE: IMAGE, CELL_CONTROL_URL: TEST.controlUrl, FACTORY_BLOB: TEST.blob },
      { image: IMAGE, run: c.docker.run },
    );
    await fn(c.worker);
  } catch (e) {
    c.error = e ?? new Error("the test run's worker failed with no error");
  }
}

When("a test run's worker, whose cell API and blob storage are on other ports, sets up its egress proxy", async function () {
  const c = ctx(this);
  await inWorker(c, (w) => w.egress({ image: IMAGE, ...TEST }));
  // An egress proxy is a container given an allowlist. The running factory's name is never the test run's own.
  c.proxy = [...c.docker.containers.values()].find((x) => x.running && "EGRESS_ALLOW" in x.env && x.id !== c.realProxy && x.name !== "factory-egress");
  c.networks = [...c.docker.networks.keys()].filter((n) => !c.before.has(n));
});

When("the test run's worker starts a cell", async function () {
  const c = ctx(this);
  await inWorker(c, async (w) => void (c.cell = await w.launcher.start(cellEnv("test-run", TEST.controlUrl))));
});

When("the test run stops", async function () {
  await inWorker(ctx(this), (w) => w.stop());
});

When("the test run stops while that cell is still running", async function () {
  await inWorker(ctx(this), (w) => w.stop());
});

function noError(c: Ctx): void {
  assert.equal(c.error, undefined, `the test run's worker failed: ${c.error instanceof Error ? c.error.stack : String(c.error)}`);
}

/** The test run's own proxy, as it was once set up. */
function ownProxy(c: Ctx): DockerContainer {
  noError(c);
  assert.ok(c.proxy, `the test run set up no egress proxy of its own. The containers are ${[...c.docker.containers.values()].map((x) => x.name).join(", ")}`);
  return c.proxy;
}

Then("{string} is still the same running container", function (name: string) {
  const c = ctx(this);
  noError(c);
  const now = [...c.docker.containers.values()].find((x) => x.name === name);
  assert.ok(now, `${name} is gone`);
  assert.equal(now.id, c.realProxy, `${name} was replaced by another container`);
  assert.equal(now.running, true, `${name} isn't running`);
});

/** The live cell runs and is on `network`. */
function liveCellOn(c: Ctx, network: string): void {
  const cell = c.docker.containers.get(c.liveCell!);
  assert.ok(cell?.running, "the live cell isn't running");
  assert.ok(cell.networks.has(network), `the live cell is on ${[...cell.networks].join(", ") || "no network"}`);
}

Then("the live cell is still on the network {string} with {string}", function (network: string, proxy: string) {
  const c = ctx(this);
  liveCellOn(c, network);
  const beside = [...c.docker.containers.values()].find((x) => x.name === proxy);
  assert.ok(beside?.running && beside.networks.has(network), `${proxy} isn't running on ${network}`);
});

Then("a second egress proxy is running, under a name other than {string}", function (name: string) {
  const c = ctx(this);
  const proxy = ownProxy(c);
  assert.notEqual(proxy.name, name);
  assert.equal(c.docker.containers.get(proxy.id)?.running, true, "the test run's proxy isn't running");
});

Then("that proxy lets cells through to the test run's ports", function () {
  const allow = ownProxy(ctx(this)).env.EGRESS_ALLOW!.split(",");
  for (const entry of [`http:host.docker.internal:${TEST_PORTS.cellApi}`, `sas:host.docker.internal:${TEST_PORTS.blob}`]) {
    assert.ok(allow.includes(entry), `the test run's proxy lets through ${allow.join(", ")}, not ${entry}`);
  }
});

/** The test run's own cell network: the internal one its proxy is on. */
function ownNetwork(c: Ctx): string {
  const proxy = ownProxy(c);
  const own = c.networks.filter((n) => proxy.networks.has(n));
  assert.equal(own.length, 1, `the test run's proxy is on ${[...proxy.networks].join(", ")}, and the test run set up ${c.networks.join(", ") || "no network"}`);
  return own[0]!;
}

Then("that proxy is on a cell network other than {string}, and not on {string}", function (other: string, not: string) {
  const c = ctx(this);
  const own = ownNetwork(c);
  assert.notEqual(own, other);
  assert.equal(c.docker.networks.get(own)?.internal, true, `${own} isn't an internal network, so a cell on it could go out without the proxy`);
  assert.ok(!ownProxy(c).networks.has(not), `the test run's proxy is on ${not} too`);
});

Then("the test run's cell is on the same cell network as the test run's proxy, and not on {string}", function (not: string) {
  const c = ctx(this);
  noError(c);
  const cell = c.docker.containers.get(c.cell ?? "none");
  assert.ok(cell?.running, "the test run's cell isn't running");
  assert.ok(!cell.networks.has(not), `the test run's cell is on ${not}`);
  assert.deepEqual([...cell.networks], [ownNetwork(c)]);
});

Then("the test run's cell is told to go out through the test run's proxy, not {string}", function (not: string) {
  const c = ctx(this);
  const cell = c.docker.containers.get(c.cell ?? "none");
  assert.ok(cell, "the test run's cell is gone");
  for (const name of ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"]) {
    const host: string = new URL(cell.env[name] ?? "http://unset").hostname;
    assert.notEqual(host, not, `${name} names ${not}`);
    assert.equal(host, ownProxy(c).name, `${name} is ${cell.env[name]}`);
  }
});

Then("the test run had set up a proxy and a cell network of its own", function () {
  ownNetwork(ctx(this));
});

Then("the test run's proxy and cell network are gone", function () {
  const c = ctx(this);
  const proxy = ownProxy(c);
  assert.ok(!c.docker.containers.has(proxy.id), `the test run's proxy ${proxy.name} is still there`);
  assert.deepEqual(c.networks.filter((n) => c.docker.networks.has(n)), [], "a network the test run set up is still there");
});

Then("the network {string} is still there, with the live cell on it", function (network: string) {
  const c = ctx(this);
  assert.ok(c.docker.networks.has(network), `the network ${network} is gone`);
  liveCellOn(c, network);
});
