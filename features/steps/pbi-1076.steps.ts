// Step definitions for features/pbi-1076-cells-start-from-local-package-cache.feature.
//
// A cell is two halves here, as in the factory:
// - its container, started by the real `dockerLauncher` with a `run` that records the `docker run` arguments, behind a
//   stand-in for Docker's mounts: a process in the cell writes through the stand-in, which resolves a path under a
//   mount to the volume's folder on the host, refuses a write under a read-only mount with EROFS as Docker does, and
//   puts a write under no mount in the container's own filesystem;
// - its engine, run by PBI 18's harness (runTheCell) in a real temporary clone, with the repo's commands parsed from a
//   real `.factory/config.yml`, a shell that records each command it runs, a log the steps read, and the cache volume's
//   folder on the host where FACTORY_SETUP_CACHE would point. Each cell gets a home folder of its own, outside its
//   clone, which `commands.setup_cache` is relative to as it is to the cell user's home in the factory.
// A volume is a folder under the scenario's root named after the volume. The worker's cache keeper runs with a fake
// main (heads and changed files the scenario sets), an in-memory store, and a fill that writes the package files the
// lockfile names at the fill's commit onto the fill's volume. Fills wait on a gate the steps open, so a cell can start
// while one runs. The fill-container scenario gives the keeper the real `dockerCacheFill` with a recording `run`.
// @ac-2 runs a real `npm ci` against a local registry that counts the package files it serves.
//
// What the log lines must say, as the Thens read them:
//   copied:       names the folder and says "copied" or "copy";
//   empty:        says "empty" and that setup runs "without" the cache;
//   failed copy:  says "cache copy", "fail", the reason, and that setup runs "without" the cache;
//   failed refill (worker log): says "refill", "fail" and the reason.
import { After, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { promisify } from "node:util";
import { sh, type ShResult } from "../../src/cell/engine.ts";
import { parseRepoConfig } from "../../src/config/repo-config.ts";
import { CACHE_VOLUME_PREFIX, CELL_CACHE_MOUNT, dockerCacheFill, dockerLauncher, type CacheFill, type CacheFillJob } from "../../src/scheduler/launcher.ts";
import { setupCacheKeeper, type FilledCache, type SetupCacheKeeper } from "../../src/worker/setup-cache.ts";
import { runTheCell, setUp, type Ctx as CellCtx } from "./pbi-18.steps.ts";

const exec = promisify(execFile);
const REPO = "acme/app";
const OTHER_REPO = "acme/other";
const DEFAULT_SETUP = "echo pbi-1076-setup";
/** The packages each commit's package-lock.json names, as the fake fill installs them. */
const LOCK_AT: Record<string, string[]> = {
  aaa111: ["left-pad"],
  bbb222: ["left-pad", "chalk"],
  ccc333: ["left-pad", "chalk", "kleur"],
};
const pkgFile = (name: string) => `${name}-1.0.0.tgz`;
/**
 * The timeout for a step that starts a cell, runs npm or awaits a fill. A cell start makes real git repos and runs the
 * engine, as PBI 18's "the cell runs" does under the same 60 seconds; cucumber's default of 5 seconds failed these
 * steps on a loaded CI runner while the scenarios passed alone.
 */
const SLOW = { timeout: 60_000 };

type Logged = { seq: number; line: string };
type ShellRun = { seq: number; command: string; cwd: string; folder: string[] | null; endSeq?: number; result?: ShResult };
type Fill = { job: CacheFillJob; startSeq: number; finishedSeq?: number; error?: string };
type Registry = { url: string; served: string[]; tgz: Map<string, Buffer>; server: Server };
type WriteTry = { op: string; error: string | null };

type C = {
  root: string;
  volumes: string;
  seq: number;
  /** The repo's config: undefined `folder` leaves `commands.setup_cache` out. */
  folder: string | undefined;
  setup: string;
  /** The volume the repo's next cell mounts, by name, and the files the worker filled it with. */
  volume: string | null;
  filled: string[];
  copyFails: string | null;
  npm: boolean;
  registry?: Registry;
  /** How many package files the registry had served when the cell started. */
  servedBefore: number;
  /** The cells started, oldest first. */
  cells: { cell: CellCtx; home: string; log: Logged[]; runs: ShellRun[]; dockerArgs: string[] }[];
  roots: string[];
  writes: WriteTry[];
  newFile?: string;
  // The worker's side.
  heads: Map<string, string>;
  changes: Map<string, string[]>;
  store: Map<string, FilledCache>;
  headsAsked: string[];
  fills: Fill[];
  pending: Promise<unknown>[];
  gate: { open: boolean; waiters: (() => void)[] };
  registryDown: boolean;
  workerLog: string[];
  keeper?: SetupCacheKeeper;
  fill?: CacheFill;
  fillDocker: string[][];
  otherVolume?: string;
};

function ctx(world: object): C {
  const w = world as { pbi1076?: C };
  if (!w.pbi1076) {
    const root = mkdtempSync(join(tmpdir(), "pbi1076-"));
    const volumes = join(root, "volumes");
    mkdirSync(volumes);
    w.pbi1076 = {
      root, volumes, seq: 0, folder: undefined, setup: DEFAULT_SETUP, volume: null, filled: [], copyFails: null, npm: false,
      servedBefore: 0, cells: [], roots: [], writes: [], heads: new Map([["main", "aaa111"]]), changes: new Map(), store: new Map(),
      headsAsked: [], fills: [], pending: [], gate: { open: false, waiters: [] }, registryDown: false, workerLog: [], fillDocker: [],
    };
  }
  return w.pbi1076;
}

const volumeName = (repo: string, sha: string) => `${CACHE_VOLUME_PREFIX}${repo.replace("/", "-")}-${sha}`;
const volumeDir = (c: C, name: string) => join(c.volumes, name);

/** Every file under `dir`, relative to it, sorted, or null when `dir` doesn't exist. */
function listing(dir: string): string[] | null {
  if (!existsSync(dir)) return null;
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(relative(dir, p).replace(/\\/g, "/"));
    }
  };
  walk(dir);
  return out.sort();
}

function fillVolume(c: C, name: string, files: string[]): void {
  const dir = volumeDir(c, name);
  mkdirSync(dir, { recursive: true });
  for (const f of files) writeFileSync(join(dir, f), `package file ${f}\n`);
}

function configYaml(c: C): string {
  const commands = [`  test: "true"`, `  lint: "true"`, `  setup: ${JSON.stringify(c.setup)}`];
  if (c.folder !== undefined) commands.push(`  setup_cache: ${JSON.stringify(c.folder)}`);
  return ["bdd:", "  parse: x", "  run: x", "  report: x", "commands:", ...commands, ""].join("\n");
}

// --- The local registry for @ac-2 ---------------------------------------------------------------------------------

async function registry(c: C): Promise<Registry> {
  if (c.registry) return c.registry;
  const tgz = new Map<string, Buffer>();
  const work = join(c.root, "packages");
  mkdirSync(work);
  for (const name of ["left-pad", "chalk"]) {
    const d = join(work, name);
    mkdirSync(d);
    writeFileSync(join(d, "package.json"), JSON.stringify({ name, version: "1.0.0" }));
    const file = (await exec("npm", ["pack", "--silent", "--pack-destination", work], { cwd: d })).stdout.trim().split("\n").at(-1)!;
    tgz.set(name, readFileSync(join(work, file)));
  }
  const served: string[] = [];
  const server = createServer((req, res) => {
    const m = /^\/([^/]+)\/-\//.exec(req.url ?? "");
    if (m && tgz.has(m[1]!)) {
      served.push(m[1]!);
      res.end(tgz.get(m[1]!));
    } else {
      res.statusCode = 404;
      res.end();
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  c.registry = { url: `http://127.0.0.1:${port}/`, served, tgz, server };
  return c.registry;
}

/** The app's package.json, package-lock.json naming left-pad and chalk from the local registry, and its .npmrc. */
function npmProject(c: C, dir: string, home: string): void {
  const r = c.registry!;
  const deps = { "left-pad": "1.0.0", chalk: "1.0.0" };
  const packages: Record<string, unknown> = { "": { name: "app", version: "1.0.0", dependencies: deps } };
  for (const name of Object.keys(deps)) {
    const integrity = `sha512-${createHash("sha512").update(r.tgz.get(name)!).digest("base64")}`;
    packages[`node_modules/${name}`] = { version: "1.0.0", resolved: `${r.url}${name}/-/${pkgFile(name)}`, integrity };
  }
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "app", version: "1.0.0", dependencies: deps }, null, 2));
  writeFileSync(join(dir, "package-lock.json"), JSON.stringify({ name: "app", version: "1.0.0", lockfileVersion: 3, requires: true, packages }, null, 2));
  writeFileSync(join(dir, ".npmrc"), `cache=${join(home, c.folder ?? ".npm-cache")}\nregistry=${r.url}\naudit=false\nfund=false\nupdate-notifier=false\n`);
}

// --- A cell ------------------------------------------------------------------------------------------------------

const CELL_ENV = { RUN_ID: "r1076", ITEM_ID: "1076", GENERATION: "1", RUN_TOKEN: "tok", CONTROL_URL: "http://host.docker.internal", RESUME_FROM: "red" };

async function startCell(world: object, opts: { volume?: string | null } = {}): Promise<C["cells"][number]> {
  const c = ctx(world);
  const volume = opts.volume === undefined ? c.volume : opts.volume;
  // The container: the launcher mounts the repo's cache volume when the repo sets commands.setup_cache and has one.
  let dockerArgs: string[] = [];
  const launcher = dockerLauncher({ image: "factory-cell", run: async (_file, args) => { if (args[0] === "run") dockerArgs = args; return { stdout: "cell-1076\n" }; } });
  if (c.folder !== undefined && volume) await launcher.start({ ...CELL_ENV }, { cacheVolume: volume });
  else await launcher.start({ ...CELL_ENV });

  // The engine, in a fresh clone.
  const cell = setUp(world, "red", true);
  c.roots.push(cell.root);
  // The cache folder lies under the cell's home, outside the clone, so nothing here keeps it out of a commit.
  appendFileSync(join(cell.dir, ".git/info/exclude"), "node_modules/\npackage.json\npackage-lock.json\n.npmrc\n");
  const home = join(cell.root, "home");
  mkdirSync(home, { recursive: true });
  if (c.npm) npmProject(c, cell.dir, home);
  if (c.registry) c.servedBefore = c.registry.served.length;
  const parsed = parseRepoConfig(configYaml(c));
  const log: Logged[] = [];
  const runs: ShellRun[] = [];
  const folder = c.folder ?? ".npm-cache";
  cell.editConfig = (config) => { config.commands = parsed.commands; };
  cell.deps = {
    home,
    ...(volume ? { setupCache: volumeDir(c, volume) } : {}),
    ...(c.copyFails !== null ? { copyCache: async () => { throw new Error(c.copyFails!); } } : {}),
    log: (line: string) => log.push({ seq: ++c.seq, line }),
    shell: async (command: string, cwd: string, limitMs: number, signal?: AbortSignal) => {
      const run: ShellRun = { seq: ++c.seq, command, cwd, folder: command === c.setup ? listing(join(home, folder)) : null };
      runs.push(run);
      run.result = await sh(command, cwd, limitMs, signal);
      run.endSeq = ++c.seq;
      return run.result;
    },
  };
  await runTheCell(world);
  const started = { cell, home, log, runs, dockerArgs };
  c.cells.push(started);
  return started;
}

function lastCell(c: C): C["cells"][number] {
  const cell = c.cells.at(-1);
  assert.ok(cell, "no cell started");
  return cell;
}

function setupRun(c: C, cell = lastCell(c)): ShellRun {
  const run = cell.runs.find((r) => r.command === c.setup);
  assert.ok(run, `the cell never ran commands.setup (${c.setup}); it ran: ${cell.runs.map((r) => r.command).join(" | ") || "nothing"}`);
  return run;
}

const logText = (cell: C["cells"][number]) => cell.log.map((l) => l.line).join("\n") || "(nothing)";

/** The cell's mounts from its `docker run` arguments, as Docker reads `--mount` and `-v`. */
function mounts(args: string[]): { src: string; dst: string; readonly: boolean }[] {
  const out: { src: string; dst: string; readonly: boolean }[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    const value = a.startsWith("--mount=") ? a.slice(8) : a === "--mount" ? args[i + 1] : undefined;
    if (value !== undefined) {
      const kv = new Map(value.split(",").map((p) => { const [k, v] = p.split("="); return [k!.trim(), v ?? "true"] as [string, string]; }));
      const src = kv.get("src") ?? kv.get("source") ?? "";
      const dst = kv.get("dst") ?? kv.get("destination") ?? kv.get("target") ?? "";
      const ro = kv.get("readonly") ?? kv.get("ro");
      out.push({ src, dst, readonly: ro !== undefined && ro !== "false" && ro !== "0" });
      continue;
    }
    const vol = a.startsWith("--volume=") ? a.slice(9) : a === "-v" || a === "--volume" ? args[i + 1] : undefined;
    if (vol !== undefined) {
      const [src, dst, mode] = vol.split(":");
      out.push({ src: src ?? "", dst: dst ?? "", readonly: (mode ?? "").split(",").includes("ro") });
    }
  }
  return out;
}

const cacheMounts = (args: string[]) => mounts(args).filter((m) => m.src.startsWith(CACHE_VOLUME_PREFIX) || m.dst === CELL_CACHE_MOUNT);

/** Where a process in the cell lands writing `path`, as Docker resolves it, and whether the mount is read-only. */
function resolveInCell(c: C, cell: C["cells"][number], path: string): { host: string; readonly: boolean } {
  for (const m of mounts(cell.dockerArgs)) {
    if (path === m.dst || path.startsWith(`${m.dst}/`)) return { host: join(volumeDir(c, m.src), path.slice(m.dst.length)), readonly: m.readonly };
  }
  return { host: join(cell.cell.root, "container-fs", path), readonly: false };
}

function cellOp(c: C, op: string, path: string, act: (host: string) => void): void {
  const cell = lastCell(c);
  try {
    const { host, readonly } = resolveInCell(c, cell, path);
    if (readonly) throw Object.assign(new Error(`EROFS: read-only file system, ${op} '${path}'`), { code: "EROFS" });
    mkdirSync(dirname(host), { recursive: true });
    act(host);
    c.writes.push({ op, error: null });
  } catch (e) {
    c.writes.push({ op, error: (e as Error).message });
  }
}

// --- The worker's cache keeper -------------------------------------------------------------------------------------

function release(c: C): void {
  c.gate.open = true;
  for (const w of c.gate.waiters.splice(0)) w();
}

function fakeFill(c: C): CacheFill {
  return async (job) => {
    const f: Fill = { job, startSeq: ++c.seq };
    c.fills.push(f);
    if (!c.gate.open) await new Promise<void>((r) => c.gate.waiters.push(r));
    if (c.registryDown) {
      f.error = "getaddrinfo ENOTFOUND registry.npmjs.org";
      f.finishedSeq = ++c.seq;
      throw new Error(`npm ci failed: npm error code ENOTFOUND\nnpm error ${f.error}`);
    }
    fillVolume(c, job.volume, (LOCK_AT[job.sha] ?? []).map(pkgFile));
    f.finishedSeq = ++c.seq;
  };
}

function keeper(c: C): SetupCacheKeeper {
  if (c.keeper) return c.keeper;
  const fill = c.fill ?? fakeFill(c);
  c.keeper = setupCacheKeeper({
    repos: async () => [{ repo: REPO, folder: c.folder ?? ".npm-cache", setup: c.setup === DEFAULT_SETUP ? "npm ci" : c.setup }],
    mainHead: async (repo) => { c.headsAsked.push(repo); return c.heads.get("main")!; },
    changedFiles: async (_repo, from, to) => c.changes.get(`${from}..${to}`) ?? [],
    store: { get: async (repo) => c.store.get(repo) ?? null, set: async (repo, filled) => void c.store.set(repo, filled), delete: async (repo) => void c.store.delete(repo) },
    fill: (job) => { const p = fill(job); c.pending.push(p.catch(() => {})); return p; },
    volume: volumeName,
    log: (line) => c.workerLog.push(line),
  });
  return c.keeper;
}

async function poll(c: C): Promise<void> {
  await keeper(c).poll();
  // A fill starts within the poll; give one started without being awaited a turn to begin.
  await new Promise((r) => setImmediate(r));
}

async function settle(c: C): Promise<void> {
  release(c);
  while (c.pending.length) await Promise.all(c.pending.splice(0));
}

After(async function () {
  const c = (this as { pbi1076?: C }).pbi1076;
  if (!c) return;
  release(c);
  await Promise.allSettled(c.pending);
  if (c.registry) await new Promise((r) => c.registry!.server.close(r));
  // PBI 18's After removes the last cell's root; the earlier cells' roots are removed here.
  for (const r of c.roots) rmSync(r, { recursive: true, force: true });
  rmSync(c.root, { recursive: true, force: true });
});

// --- Givens: the repo and its cache ---------------------------------------------------------------------------------

Given("a repo whose config sets {string} to the folder {string}", function (_key: string, folder: string) {
  ctx(this).folder = folder;
});

Given("a repo whose config sets {string} and whose {string} is {string}", function (_key: string, _setupKey: string, setup: string) {
  const c = ctx(this);
  c.folder = ".npm-cache";
  c.setup = setup;
  c.npm = setup.startsWith("npm ");
});

Given("a repo whose config doesn't set {string}", function (_key: string) {
  ctx(this).folder = undefined;
});

Given("the worker's cache for that repo is filled with the package files for {string} and {string}", function (a: string, b: string) {
  const c = ctx(this);
  c.volume = volumeName(REPO, "aaa111");
  c.filled = [pkgFile(a), pkgFile(b)].sort();
  fillVolume(c, c.volume, c.filled);
});

Given("the worker's cache for that repo is filled", function () {
  const c = ctx(this);
  c.volume = volumeName(REPO, "aaa111");
  c.filled = [pkgFile("left-pad"), pkgFile("chalk")].sort();
  fillVolume(c, c.volume, c.filled);
});

Given("the worker's cache for that repo is empty", function () {
  const c = ctx(this);
  c.volume = volumeName(REPO, "empty");
  c.filled = [];
  mkdirSync(volumeDir(c, c.volume), { recursive: true });
});

async function fillNpmCache(c: C, except: string | null): Promise<void> {
  const r = await registry(c);
  c.volume = volumeName(REPO, "aaa111");
  const dir = volumeDir(c, c.volume);
  mkdirSync(dir, { recursive: true });
  for (const name of r.tgz.keys()) {
    if (name === except) continue;
    await exec("npm", ["cache", "add", `${r.url}${name}/-/${pkgFile(name)}`, "--cache", dir, `--registry=${r.url}`], { cwd: c.root });
  }
  c.filled = listing(dir) ?? [];
}

Given("the worker's cache for that repo holds every package file {string} names", SLOW, async function (_lock: string) {
  await fillNpmCache(ctx(this), null);
});

Given("the worker's cache for that repo holds every package file {string} names except {string}", SLOW, async function (_lock: string, except: string) {
  await fillNpmCache(ctx(this), except);
});

Given("the cell reaches the registry through a recorder that counts package file downloads", SLOW, async function () {
  const c = ctx(this);
  await registry(c);
});

Given("copying the cache into the cell fails with {string}", function (reason: string) {
  ctx(this).copyFails = `ENOSPC: ${reason}, write`;
});

Given("copying the cache into the cell fails", function () {
  ctx(this).copyFails = "EIO: i/o error, copyfile";
});

Given("the worker holds a filled cache for a different repo", function () {
  const c = ctx(this);
  c.otherVolume = volumeName(OTHER_REPO, "ddd444");
  fillVolume(c, c.otherVolume, ["other-repo-only-1.0.0.tgz", "other-repo-index-5.json"]);
});

// --- Cells starting ------------------------------------------------------------------------------------------------

When("a cell for that repo starts", SLOW, async function () {
  await startCell(this);
});

When("a cell for the first repo starts", SLOW, async function () {
  await startCell(this);
});

When("a cell for that repo starts and {string} runs in it", SLOW, async function (_setup: string) {
  await startCell(this);
});

Given("a running cell of a repo whose config sets {string}, started from a filled cache", SLOW, async function (_key: string) {
  const c = ctx(this);
  c.folder = ".npm-cache";
  c.volume = volumeName(REPO, "aaa111");
  c.filled = [pkgFile("left-pad"), pkgFile("chalk")].sort();
  fillVolume(c, c.volume, c.filled);
  await startCell(this);
});

Given("a running cell of a repo whose config sets {string} to the folder {string}", SLOW, async function (_key: string, folder: string) {
  const c = ctx(this);
  c.folder = folder;
  c.volume = volumeName(REPO, "aaa111");
  c.filled = [pkgFile("left-pad"), pkgFile("chalk")].sort();
  fillVolume(c, c.volume, c.filled);
  await startCell(this);
});

When("the next cell for that repo starts", SLOW, async function () {
  await startCell(this);
});

// --- @ac-1 ---------------------------------------------------------------------------------------------------------

Then("when {string} began, the cell's {string} folder held the package files for {string} and {string}", function (_setup: string, folder: string, a: string, b: string) {
  const c = ctx(this);
  const held = setupRun(c).folder;
  assert.ok(held, `the cell's ${folder} folder didn't exist when commands.setup began`);
  for (const f of [pkgFile(a), pkgFile(b)]) assert.ok(held.includes(f), `${folder} held ${JSON.stringify(held)} when commands.setup began, without ${f}`);
});

function copiedLine(c: C, folder: string): Logged | undefined {
  return lastCell(c).log.find((l) => /cop(y|ied)/i.test(l.line) && l.line.includes(folder) && !/fail/i.test(l.line));
}

Then("the cell's log shows the cache copied into {string}", function (folder: string) {
  const c = ctx(this);
  assert.ok(copiedLine(c, folder), `the cell's log doesn't show the cache copied into ${folder}:\n${logText(lastCell(c))}`);
});

Then("the copy finished before {string} began", function (_setup: string) {
  const c = ctx(this);
  const line = copiedLine(c, c.folder ?? ".npm-cache");
  assert.ok(line, `the cell's log shows no finished copy:\n${logText(lastCell(c))}`);
  assert.ok(line.seq < setupRun(c).seq, "the copy finished after commands.setup began");
});

// --- @ac-2 ---------------------------------------------------------------------------------------------------------

Then("{string} succeeds", function (command: string) {
  const c = ctx(this);
  const run = setupRun(c);
  assert.equal(run.command, command);
  assert.equal(run.result?.code, 0, `${command} exited ${run.result?.code}:\n${run.result?.all}`);
});

const servedToCell = (c: C) => c.registry!.served.slice(c.servedBefore);

Then("the registry served no package file to the cell", function () {
  const c = ctx(this);
  assert.deepEqual(servedToCell(c), [], `the registry served the cell ${servedToCell(c).map(pkgFile).join(", ")}`);
});

Then("the registry served the cell the package file for {string} and no other", function (name: string) {
  const c = ctx(this);
  assert.deepEqual(servedToCell(c), [name], `the registry served the cell ${JSON.stringify(servedToCell(c).map(pkgFile))}`);
});

// --- @ac-3 ---------------------------------------------------------------------------------------------------------

When("a process in the cell writes a new file onto the cache volume", function () {
  const c = ctx(this);
  c.newFile = "planted-0.0.1.tgz";
  cellOp(c, "open", `${CELL_CACHE_MOUNT}/${c.newFile}`, (host) => writeFileSync(host, "planted\n"));
});

Then("the write fails", function () {
  const c = ctx(this);
  assert.equal(c.writes.length, 1);
  assert.ok(c.writes[0]!.error, "the write onto the cache volume succeeded");
});

Then("the cache volume has no such file", function () {
  const c = ctx(this);
  assert.ok(!existsSync(join(volumeDir(c, c.volume!), c.newFile!)), `the cache volume holds ${c.newFile}`);
});

function tamper(c: C): void {
  cellOp(c, "open", `${CELL_CACHE_MOUNT}/${pkgFile("left-pad")}`, (host) => writeFileSync(host, "tampered\n"));
  cellOp(c, "unlink", `${CELL_CACHE_MOUNT}/${pkgFile("chalk")}`, (host) => unlinkSync(host));
}

When("a process in the cell overwrites one cached package file and deletes another on the cache volume", function () {
  tamper(ctx(this));
});

Then("both writes fail", function () {
  const c = ctx(this);
  assert.equal(c.writes.length, 2);
  for (const w of c.writes) assert.ok(w.error, `the ${w.op} on the cache volume succeeded`);
});

Then("both package files on the cache volume are as the worker filled them", function () {
  const c = ctx(this);
  for (const f of [pkgFile("left-pad"), pkgFile("chalk")]) {
    const p = join(volumeDir(c, c.volume!), f);
    assert.ok(existsSync(p), `${f} is gone from the cache volume`);
    assert.equal(readFileSync(p, "utf8"), `package file ${f}\n`, `${f} on the cache volume changed`);
  }
});

Given("a process in that cell tried to add, change and delete files on the cache volume", function () {
  const c = ctx(this);
  cellOp(c, "open", `${CELL_CACHE_MOUNT}/planted-0.0.1.tgz`, (host) => writeFileSync(host, "planted\n"));
  tamper(c);
});

function nextCellFolder(c: C, folder: string): string[] {
  const held = listing(join(lastCell(c).home, folder));
  assert.ok(held, `the next cell has no ${folder} folder`);
  return held;
}

Then("the next cell's cache folder holds exactly the files the worker filled the cache with", function () {
  const c = ctx(this);
  assert.deepEqual(nextCellFolder(c, c.folder ?? ".npm-cache"), c.filled);
});

Given("a process in that cell wrote the file {string} into its {string} folder", function (file: string, folder: string) {
  const c = ctx(this);
  const dir = join(lastCell(c).home, folder);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, file), "stray\n");
});

Then("the next cell's {string} folder has no file {string}", function (folder: string, file: string) {
  const c = ctx(this);
  // The next cell started from the cache, so its folder is there, and holds the worker's files and nothing the first
  // cell wrote.
  const held = nextCellFolder(c, folder);
  for (const f of c.filled) assert.ok(held.includes(f), `the next cell's ${folder} lacks ${f}, so it didn't start from the cache`);
  assert.ok(!held.includes(file), `the next cell's ${folder} holds ${file}`);
});

// --- @ac-4 ---------------------------------------------------------------------------------------------------------

Then("the cell's log says the cache is empty, so setup runs without it", function () {
  const c = ctx(this);
  const cell = lastCell(c);
  assert.ok(cell.log.some((l) => /empty/i.test(l.line) && /without/i.test(l.line)), `the cell's log doesn't say the cache is empty:\n${logText(cell)}`);
});

Then("the cell's log says the cache copy failed with {string}, so setup runs without it", function (reason: string) {
  const c = ctx(this);
  const cell = lastCell(c);
  assert.ok(cell.log.some((l) => /cache copy/i.test(l.line) && /fail/i.test(l.line) && l.line.includes(reason) && /without/i.test(l.line)),
    `the cell's log doesn't say the cache copy failed with ${reason}:\n${logText(cell)}`);
});

Then("the cell's log names the cache copy as the step that failed", function () {
  const c = ctx(this);
  const cell = lastCell(c);
  assert.ok(cell.log.some((l) => /cache copy/i.test(l.line) && /fail/i.test(l.line)), `the cell's log doesn't name the cache copy as failed:\n${logText(cell)}`);
});

Then('"commands.setup" runs', function () {
  setupRun(ctx(this));
});

Then('"commands.setup" runs in the cell\'s fresh clone', function () {
  const c = ctx(this);
  assert.equal(setupRun(c).cwd, lastCell(c).cell.dir);
});

Then("the cell goes on to its first stage", function () {
  const c = ctx(this);
  const { cell } = lastCell(c);
  const started = cell.calls.filter((x) => x.route === "/stage" && x.body.status === "started");
  assert.ok(started.length > 0, `the cell started no stage: ${String(cell.error ?? "")}`);
  assert.ok(started[0]!.at !== undefined);
});

Then("the cell is not blocked", function () {
  const c = ctx(this);
  const { cell } = lastCell(c);
  assert.equal(cell.error, null, `the cell failed: ${String(cell.error)}`);
  const blocked = cell.calls.find((x) => x.route === "/transition" && x.body.event === "blocked");
  assert.ok(!blocked, `the cell was blocked: ${JSON.stringify(blocked?.body)}`);
});

// --- @ac-6 ---------------------------------------------------------------------------------------------------------

Then("the cell has no cache mount", function () {
  const c = ctx(this);
  const args = lastCell(c).dockerArgs;
  assert.ok(args.length > 0, "the launcher ran no cell");
  assert.deepEqual(mounts(args), [], `the cell mounts ${JSON.stringify(mounts(args))}`);
});

Then("the cell's clone holds no file from the other repo's cache", function () {
  const c = ctx(this);
  const theirs = new Set((listing(volumeDir(c, c.otherVolume!)) ?? []).map((f) => f.split("/").at(-1)!));
  const { cell, home } = lastCell(c);
  const clone = [...(listing(cell.dir) ?? []).filter((f) => !f.startsWith(".git/")), ...(listing(home) ?? [])];
  const leaked = clone.filter((f) => theirs.has(f.split("/").at(-1)!));
  assert.deepEqual(leaked, [], `the clone holds the other repo's ${leaked.join(", ")}`);
});

// --- @ac-5: the worker's fills -------------------------------------------------------------------------------------

Given("a repo whose config sets {string}, with a cache filled from {string} at commit {string}", function (_key: string, _branch: string, sha: string) {
  const c = ctx(this);
  c.folder = ".npm-cache";
  c.heads.set("main", sha);
  c.volume = volumeName(REPO, sha);
  c.filled = (LOCK_AT[sha] ?? []).map(pkgFile).sort();
  fillVolume(c, c.volume, c.filled);
  c.store.set(REPO, { sha, volume: c.volume });
});

Given("{string} moves to commit {string}, which changes {string}", function (branch: string, sha: string, file: string) {
  const c = ctx(this);
  c.changes.set(`${c.heads.get(branch)}..${sha}`, [file]);
  c.heads.set(branch, sha);
});

Given("{string} moves to commit {string}, which changes only {string}", function (branch: string, sha: string, file: string) {
  const c = ctx(this);
  c.changes.set(`${c.heads.get(branch)}..${sha}`, [file]);
  c.heads.set(branch, sha);
});

Given("branch {string} gets a commit that changes {string}", function (branch: string, _file: string) {
  // The keeper reads main alone; the branch's commit is somewhere it never looks.
  ctx(this).heads.set(branch, "fff999");
});

Given("{string} stays at commit {string}", function (branch: string, sha: string) {
  assert.equal(ctx(this).heads.get(branch), sha);
});

Given("the newest commit on {string} is {string}", function (branch: string, sha: string) {
  ctx(this).heads.set(branch, sha);
});

Given("no lockfile has changed on {string} since the worker last polled", function (branch: string) {
  // No change is set between any two commits, so the fill this scenario expects comes from the empty cache alone.
  const c = ctx(this);
  assert.ok(c.heads.has(branch), `${branch} has no newest commit`);
  assert.deepEqual([...c.changes.values()].flat(), [], "a change on main is set, so a fill could come from it");
});

Given("the registry can't be reached", function () {
  ctx(this).registryDown = true;
});

Given("the worker's next poll has begun refilling the cache and the refill hasn't finished", SLOW, async function () {
  await poll(ctx(this));
});

Given("a cell for that repo is running", SLOW, async function () {
  const c = ctx(this);
  c.fill = dockerCacheFill({ image: "factory-cell", run: async (_file, args) => { c.fillDocker.push(args); return { stdout: "" }; } });
  const launched: string[][] = [];
  const launcher = dockerLauncher({ image: "factory-cell", run: async (_file, args) => { if (args[0] === "run") launched.push(args); return { stdout: "cell-1076\n" }; } });
  await launcher.start({ ...CELL_ENV }, { cacheVolume: c.volume! });
  c.cells.push({ cell: undefined as unknown as CellCtx, home: "", log: [], runs: [], dockerArgs: launched.at(-1) ?? [] });
});

When("the worker next polls", SLOW, async function () {
  await poll(ctx(this));
});

When("a cell for that repo starts while that fill hasn't finished", SLOW, async function () {
  await startCell(this);
});

When("the worker next polls and refills the cache", SLOW, async function () {
  const c = ctx(this);
  await poll(c);
  await settle(c);
});

When("the worker next polls and the refill fails", SLOW, async function () {
  const c = ctx(this);
  await poll(c);
  await settle(c);
});

function fillsAt(c: C, sha: string): Fill[] {
  return c.fills.filter((f) => f.job.repo === REPO && f.job.sha === sha);
}

function assertFilledFrom(c: C, sha: string): void {
  const at = fillsAt(c, sha);
  assert.ok(at.length > 0, `the worker started no fill of ${REPO}'s cache at ${sha}; it started ${JSON.stringify(c.fills.map((f) => f.job))}`);
  assert.notEqual(at[0]!.job.volume, c.volume, "the fill writes onto the volume cells mount now");
}

Then("the worker refills that repo's cache from {string} at commit {string}", function (_branch: string, sha: string) {
  assertFilledFrom(ctx(this), sha);
});

Then("the worker fills that repo's cache from {string} at commit {string}", function (_branch: string, sha: string) {
  assertFilledFrom(ctx(this), sha);
});

async function assertHolds(c: C, sha: string): Promise<void> {
  await settle(c);
  const volume = await keeper(c).volumeFor(REPO);
  assert.ok(volume, `${REPO} has no filled cache after the fill`);
  assert.deepEqual(listing(volumeDir(c, volume)), (LOCK_AT[sha] ?? []).map(pkgFile).sort());
}

Then("the refilled cache holds the package files {string} names at commit {string}", SLOW, async function (_lock: string, sha: string) {
  await assertHolds(ctx(this), sha);
});

Then("the filled cache holds the package files {string} names at commit {string}", SLOW, async function (_lock: string, sha: string) {
  await assertHolds(ctx(this), sha);
});

function assertSetupBeforeFill(c: C): void {
  const fill = c.fills.find((f) => f.job.repo === REPO);
  assert.ok(fill, "the worker started no fill, so the cell didn't start while one ran");
  const run = setupRun(c);
  assert.ok(fill.startSeq < run.seq, "the fill started after commands.setup ran");
  assert.ok(fill.finishedSeq === undefined || fill.finishedSeq > run.seq, "commands.setup ran only after the fill finished");
}

Then("the cell runs {string} before the refill finishes", function (_setup: string) {
  assertSetupBeforeFill(ctx(this));
});

Then("the cell runs {string} before the fill finishes", function (_setup: string) {
  assertSetupBeforeFill(ctx(this));
});

Then("the worker doesn't refill that repo's cache", function () {
  const c = ctx(this);
  // A keeper that never looked at main would refill nothing too, so the poll must have read main's head.
  assert.ok(c.headsAsked.includes(REPO), `the worker's poll never read ${REPO}'s main`);
  assert.deepEqual(c.fills.map((f) => f.job), []);
});

// --- @ac-5: the fill's container -----------------------------------------------------------------------------------

const fillRuns = (c: C) => c.fillDocker.filter((a) => a[0] === "run");

Then("{string} for the refill runs in a container of its own, not as a process on the worker's host", function (_setup: string) {
  const c = ctx(this);
  const runs = fillRuns(c);
  assert.ok(runs.length > 0, "the refill started no container");
  assert.ok(runs.some((a) => a.some((x) => x.includes("npm ci"))), `no fill container runs commands.setup: ${JSON.stringify(runs)}`);
});

function limits(args: string[]): Record<string, string | undefined> {
  const at = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  return { cpus: at("--cpus"), memory: at("--memory"), swap: at("--memory-swap"), pids: at("--pids-limit"), network: at("--network") };
}

Then("that container has the same CPU, memory and network limits as a cell", function () {
  const c = ctx(this);
  const run = fillRuns(c)[0];
  assert.ok(run, "the refill started no container");
  const cell = limits(lastCell(c).dockerArgs);
  assert.ok(cell.cpus && cell.memory && cell.network, "the cell's container has no limits to compare with");
  assert.deepEqual(limits(run), cell);
});

Then("that container is the only one that mounts the cache volume for writing", function () {
  const c = ctx(this);
  const fills = fillRuns(c);
  assert.ok(fills.some((a) => cacheMounts(a).some((m) => !m.readonly)), "no fill container mounts a cache volume for writing");
  const cellWritable = c.cells.flatMap((x) => cacheMounts(x.dockerArgs)).filter((m) => !m.readonly);
  assert.deepEqual(cellWritable, [], "a cell mounts a cache volume for writing");
});

Then("the running cell mounts the cache volume read-only", function () {
  const c = ctx(this);
  const m = cacheMounts(c.cells[0]!.dockerArgs);
  assert.ok(m.length > 0, "the running cell has no cache mount");
  for (const x of m) assert.ok(x.readonly, `the running cell mounts ${x.src} for writing`);
  assert.ok(m.some((x) => x.src === c.volume), `the running cell doesn't mount ${c.volume}`);
});

// --- @ac-5: a failed refill ----------------------------------------------------------------------------------------

Then("the cache still holds exactly the package files it was filled with at commit {string}", SLOW, async function (sha: string) {
  const c = ctx(this);
  const volume = await keeper(c).volumeFor(REPO);
  assert.equal(volume, volumeName(REPO, sha), `${REPO}'s cells would mount ${volume}, not the cache filled at ${sha}`);
  assert.deepEqual(listing(volumeDir(c, volume!)), (LOCK_AT[sha] ?? []).map(pkgFile).sort());
});

Then("a cell for that repo that starts next copies that cache into its cache folder before {string} runs", SLOW, async function (_setup: string) {
  const c = ctx(this);
  const volume = await keeper(c).volumeFor(REPO);
  await startCell(this, { volume });
  const held = setupRun(c).folder;
  assert.deepEqual(held, c.filled, `the cell's ${c.folder} held ${JSON.stringify(held)} when commands.setup began`);
});

Then("the worker's log says the refill failed and gives the reason that the registry couldn't be reached", function () {
  const c = ctx(this);
  assert.ok(c.workerLog.some((l) => /refill/i.test(l) && /fail/i.test(l) && l.includes("ENOTFOUND registry.npmjs.org")),
    `the worker's log doesn't say the refill failed because the registry couldn't be reached:\n${c.workerLog.join("\n") || "(nothing)"}`);
});

Then("at the poll after that, the worker tries the refill from {string} at commit {string} again", SLOW, async function (_branch: string, sha: string) {
  const c = ctx(this);
  const before = fillsAt(c, sha).length;
  assert.ok(before > 0, `the worker never tried a refill at ${sha}`);
  await poll(c);
  await settle(c);
  assert.equal(fillsAt(c, sha).length, before + 1, `the poll after the failed refill didn't try ${sha} again`);
});

