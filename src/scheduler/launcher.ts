// Starts and stops cells (plan Task 13): Docker locally, Container Apps jobs in Azure. A cell's env is the six
// Run contract 5 variables, the two model variables, and locally the egress variables. Nothing else, so the
// control plane's own secrets never reach a cell by name or by value.
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import type { JobExecutionTemplate } from "@azure/arm-appcontainers";
import { cellModelEnv } from "../control/model-gateway.ts";
import { removeCredentialsFromJson, removeEndedCredentials } from "../core/credentials.ts";
import { SETUP_CACHE_ENV } from "../cell/setup-cache.ts";

/** How a cell's container ended (PBI 719): its exit code, and what it printed, stdout and stderr together, oldest first. */
export type CellExit = { code: number; output: string };

/** PBI 1076: what a cell is started with beside its env. */
export type CellStart = {
  /**
   * The volume holding the repo's filled package cache, which the cell mounts read-only at CELL_CACHE_MOUNT. Left out,
   * as for a repo that doesn't set `commands.setup_cache` or whose cache is still empty, the cell has no cache mount.
   */
  cacheVolume?: string;
};

export interface Launcher {
  start(env: Record<string, string>, opts?: CellStart): Promise<string>;
  stop(executionName: string): Promise<void>;
  /**
   * PBI 719: how the cell named `executionName` ended, or null while it still runs or when the launcher can't tell.
   * The sweep reads it when it closes the attempts of a cell whose lease ran out.
   */
  exited?(executionName: string): Promise<CellExit | null>;
  /**
   * PBI 719: forgets how every cell ended but those named in `keep`, the cells of InProgress items, whose exits the
   * sweep may still read, and starts watching any kept cell it isn't watching yet, such as one started before a restart.
   */
  tidy?(keep: string[]): Promise<void>;
  /**
   * PBI 739: true once the cell has exited, so the stall check fails its attempt without waiting out the stall timeout.
   * A launcher without it leaves an exited cell's attempt to the timeout.
   */
  hasExited?(executionName: string): Promise<boolean>;
  /**
   * PBI 719: true while the launcher's watch on the cell may still read how it ended, so `exited` may yet answer. False
   * once the watch is over, with or without an exit, or when nothing watches the cell. The stall check waits for an
   * exited cell's exit only while this is true.
   */
  watching?(executionName: string): Promise<boolean>;
}

/** Runs a program and resolves with its stdout, and its stderr when it has one. It rejects as `execFile` does, with `stderr` on the error. */
export type Run = (file: string, args: string[]) => Promise<{ stdout: string; stderr?: string }>;
const execFileAsync = promisify(execFile);
export const defaultRun: Run = (file, args) => execFileAsync(file, args);

/** #1597: a Run that kills a command still running after `ms`, and rejects saying so. */
export function timedRun(ms: number): Run {
  return async (file, args) => {
    try {
      // SIGKILL, since a command that catches SIGTERM could go on waiting.
      return await execFileAsync(file, args, { timeout: ms, killSignal: "SIGKILL" });
    } catch (e) {
      if (!(e as { killed?: boolean }).killed) throw e;
      throw new Error(`\`${[file, ...args].join(" ")}\` didn't answer within ${ms / 1000} seconds`, { cause: e });
    }
  };
}

export const CELL_NETWORK = "factory-cells";
export const EGRESS = "factory-egress";
/** #1597: the names of a cell network and of the egress proxy on it, which its cells go out through. */
export type CellNet = { network: string; proxy: string };
/** The running factory's own. A test run has others (src/scheduler/cell-docker.ts). */
export const FACTORY_NET: CellNet = { network: CELL_NETWORK, proxy: EGRESS };
const LABEL = "factory.egress.config";
/** Every cell carries this label, so the worker's cap watch (src/worker/cell-caps.ts) reads only cells' events. */
export const CELL_LABEL = "factory.cell";
/**
 * PBI 519: each local cell's caps, the same for every cell, fresh or resumed. A full `npm run bdd` alone peaked at
 * 2,607 MiB anon at 2 BDD workers by #548's measurement, and 4 workers didn't fit 4 GiB, so the cell image sets
 * BDD_WORKERS=2 (cell/Dockerfile). The memory cap is 6 GiB, not Azure's 4 GiB (infra/main.bicep): at Red and Green the
 * stage's agent and the test runs it starts sit beside the gate's suite, and under 4 GiB the kernel killed #614's Red
 * three times and #550's once. Three cells at 6 GiB fit the local Docker VM. Swap is capped at the memory cap, so a
 * cell can't swap past it. The process cap leaves room for the suite's worker threads, its Postgres servers and nested runs.
 * PBI 548: each cell also gets 2 CPUs, a cell's CPUs in Azure, so one cell's suite can't take the Docker VM's CPUs from
 * the cells beside it. A Docker that refuses either limit fails the start; no cell starts without them.
 */
export const CELL_CAPS = { cpus: 2, memory: "6g", pids: 4096 } as const;
const capArgs = ["--cpus", String(CELL_CAPS.cpus), "--memory", CELL_CAPS.memory, "--memory-swap", CELL_CAPS.memory, "--pids-limit", String(CELL_CAPS.pids)];

/** PBI 1076: where a cell mounts its repo's cache volume, read-only, and where a fill container mounts it for writing. */
export const CELL_CACHE_MOUNT = "/factory-cache";
/** PBI 1076: every cache volume's name starts with this. */
export const CACHE_VOLUME_PREFIX = "factory-cache-";

/** PBI 1076: the label every fill container carries, so it's told apart from a cell (it doesn't carry CELL_LABEL). */
export const CACHE_FILL_LABEL = "factory.cache-fill";

/**
 * PBI 1076: the label a fill sets on the volume it writes to, as it creates it. Docker creates a missing volume empty for
 * a cell that mounts it, with no label, so a recorded volume without it, or not on the host, holds no filled cache.
 */
export const CACHE_FILLED_LABEL = "factory.cache-filled";

/**
 * PBI 1076: the name of the volume `repo`'s cache filled from commit `sha` is kept in. Docker allows letters, digits,
 * `_`, `.` and `-` in a volume's name, so any other character in the repo's name becomes `-`.
 */
export function cacheVolume(repo: string, sha: string): string {
  return `${CACHE_VOLUME_PREFIX}${`${repo}-${sha}`.replace(/[^A-Za-z0-9_.-]/g, "-")}`;
}

/**
 * PBI 1076: one fill of a repo's cache: `commands.setup` at `sha`, run so its cache lands on the fresh volume `volume`.
 * `minutes` is the repo's `command_timeout_minutes`, the limit its cells give the same command.
 */
export type CacheFillJob = { repo: string; sha: string; setup: string; folder: string; volume: string; minutes?: number };
/** Resolves once the fill's container exited 0, and rejects with its reason otherwise. */
export type CacheFill = (job: CacheFillJob) => Promise<void>;

/**
 * PBI 1076: the fewest minutes a fill's `commands.setup` may run before the container stops it, whatever limit the job gives.
 * It's well above the 41 minutes #1076 measured `npm ci` taking on a slow connection: a fill stopped short starts from
 * an empty cache again at the next poll, so it would never finish while the connection stays slow.
 */
export const CACHE_FILL_MINUTES = 120;
/** PBI 1076: the most minutes a fill's clone may take, so a clone that hangs can't hold the repo's fills for good. */
export const CACHE_CLONE_MINUTES = 15;
/** How many of a failed fill's last output lines its reason keeps. */
const FILL_REASON_LINES = 20;

/**
 * PBI 1076: what a fill container runs, under `sh`: it clones the repo at the job's commit under a time limit, runs
 * `commands.setup` in the clone under the job's, and copies the folder under the home folder that
 * `commands.setup_cache` names onto the cache volume. A setup that leaves no such folder fails the fill, since the cells
 * would get nothing from it. As in a cell (Run contract 11), setup gets no token: the clone reads GH_TOKEN through a
 * credential helper given on the command line, so it never lands in .git/config, and GH_TOKEN is unset before setup.
 */
export const FILL_SCRIPT = [
  "set -eu",
  `timeout ${CACHE_CLONE_MINUTES * 60} git -c credential.helper= -c 'credential.helper=!f() { [ -n "\${GH_TOKEN:-}" ] || exit 0; echo username=x-access-token; echo "password=$GH_TOKEN"; }; f' clone --quiet --no-checkout "https://github.com/\${FILL_REPO}.git" /tmp/fill`,
  "unset GH_TOKEN",
  "cd /tmp/fill",
  'git checkout --quiet "$FILL_SHA"',
  'timeout "$FILL_SECONDS" sh -c "$FILL_SETUP"',
  'if [ ! -d "$HOME/$FILL_FOLDER" ]; then echo "commands.setup left no $HOME/$FILL_FOLDER folder to fill the cache from" >&2; exit 1; fi',
  `cp -a "$HOME/$FILL_FOLDER"/. ${CELL_CACHE_MOUNT}/`,
].join("\n");

/**
 * PBI 1076: runs a fill in a container of its own, on the cells' network under CELL_CAPS as a cell is, and the only
 * container that mounts a cache volume for writing. `token`, when given, is a GitHub token the container clones the
 * repo with, one that can only read: a fill never pushes. It reaches `docker run` through the environment `run` is given, never its arguments, so no process list
 * shows it. The fill's reason for failing is the last lines its container printed, never the `docker run` line.
 */
export function dockerCacheFill(cfg: {
  image: string;
  /** Runs `docker` with `args`, with `env` added to its environment. */
  run?: (file: string, args: string[], env?: Record<string, string>) => Promise<{ stdout: string; stderr?: string }>;
  token?: (repo: string) => Promise<string>;
  /** The cell network it runs on and the proxy it goes out through. FACTORY_NET by default. */
  net?: CellNet;
}): CacheFill {
  const net = cfg.net ?? FACTORY_NET;
  const run = cfg.run ?? ((file, args, env) => execFileAsync(file, args, { maxBuffer: 64 * 1024 * 1024, env: { ...process.env, ...env } }));
  return async (job) => {
    const token = cfg.token ? await cfg.token(job.repo) : null;
    // The larger of the repo's limit and CACHE_FILL_MINUTES: a fill holds no cell, and every repo's config gives a
    // limit (15 minutes when it leaves command_timeout_minutes out), often one shorter than a slow npm ci.
    const minutes = Math.max(job.minutes ?? 0, CACHE_FILL_MINUTES);
    const vars = { ...egressEnv(net), FILL_REPO: job.repo, FILL_SHA: job.sha, FILL_SETUP: job.setup, FILL_FOLDER: job.folder, FILL_SECONDS: String(Math.round(minutes * 60)) };
    try {
      await run("docker", [
        "run", "--rm", "--network", net.network, "--label", `${CACHE_FILL_LABEL}=1`, ...capArgs,
        "--mount", `type=volume,src=${job.volume},dst=${CELL_CACHE_MOUNT},volume-label=${CACHE_FILLED_LABEL}=1`,
        ...Object.entries(vars).flatMap(([k, v]) => ["-e", `${k}=${v}`]),
        // A bare `-e NAME` passes the variable from docker's own environment.
        ...(token ? ["-e", "GH_TOKEN"] : []),
        "--entrypoint", "sh", cfg.image, "-c", FILL_SCRIPT,
      ], token ? { GH_TOKEN: token } : {});
    } catch (e) {
      const said = String((e as { stderr?: unknown }).stderr ?? "").trim();
      let reason = said ? said.split("\n").slice(-FILL_REASON_LINES).join("\n") : `docker run exited with ${String((e as { code?: unknown }).code ?? "an error")}`;
      if (token) reason = reason.split(token).join("***");
      throw new Error(reason);
    }
  };
}
const cellVars = ["RUN_ID", "ITEM_ID", "GENERATION", "RUN_TOKEN", "CONTROL_URL", "RESUME_FROM"];

// Both cases of each proxy variable, because curl, and so git, reads http_proxy only in lower case.
const egressEnv = (net: CellNet): Record<string, string> => {
  const proxy = `http://${net.proxy}:3128`;
  return {
    HTTPS_PROXY: proxy,
    https_proxy: proxy,
    HTTP_PROXY: proxy,
    http_proxy: proxy,
    // A test's fetch to its own server on loopback stays in the container. Through the proxy it hangs (PBI 96's run).
    NO_PROXY: "127.0.0.1,localhost",
    no_proxy: "127.0.0.1,localhost",
    NODE_USE_ENV_PROXY: "1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    ENABLE_CLAUDEAI_MCP_SERVERS: "false",
  };
};

/** The six cell variables plus the gateway and the run's stand-in token. Any missing or extra name throws. */
function cellEnv(env: Record<string, string>): Record<string, string> {
  const extra = Object.keys(env).filter((k) => !cellVars.includes(k));
  if (extra.length) throw new Error(`cell env may not carry ${extra.join(", ")}`);
  for (const k of cellVars) if (!env[k]) throw new Error(`cell env is missing ${k}`);
  const credential = `${env.RUN_ID}.${env.GENERATION}.${env.RUN_TOKEN}`;
  return { ...env, ...cellModelEnv({ gatewayUrl: `${env.CONTROL_URL}/internal/model`, credential }) };
}

export const stderrOf = (e: unknown) => String((e as { stderr?: unknown }).stderr ?? (e as Error).message ?? e);

/**
 * PBI 719: the lines `docker logs --timestamps` printed on stdout and on stderr, merged oldest first by their
 * timestamps, which Docker prints at a fixed width, with the timestamps taken off.
 */
export function mergeLogs(stdout: string, stderr: string): string {
  const lines = (text: string) => text.split("\n").filter((l) => l !== "").map((l) => {
    const space = l.indexOf(" ");
    return space < 0 ? { at: l, text: "" } : { at: l.slice(0, space), text: l.slice(space + 1) };
  });
  // Array.prototype.sort is stable, so lines with the same timestamp keep their stream's order.
  const all = [...lines(stdout), ...lines(stderr)].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  return all.map((l) => `${l.text}\n`).join("");
}

/** How many of a cell's last lines a watch keeps per stream (PBI 719), as many as a closed attempt's message holds. */
const TAIL_LINES = 100;
/** The most characters a watch keeps of one line, the last ones, so a cell printing with no newline can't grow it. */
const TAIL_LINE_CHARS = 32_000;

/** How far into a line its `docker logs --timestamps` prefix may end. Docker's RFC 3339 timestamps run to 35 characters. */
const STAMP_CHARS = 64;

/** A timestamp as `docker logs --timestamps` prints it, with the space after it. */
const STAMP = /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{9}(?:Z|[+-]\d\d:\d\d) /g;
const WHOLE_STAMP = new RegExp(`^${STAMP.source}$`);
const STAMPS = ["2026-01-01T00:00:00.000000000Z ", "2026-01-01T00:00:00.000000000+00:00 "];

/** How many bytes of a line Docker keeps in one piece. */
const DOCKER_PIECE_BYTES = 16_384;

/**
 * #1803: reads one line as it arrives, and gives it back without the timestamps Docker put inside it. Docker keeps a line
 * over 16 KiB in pieces of that size and prints a timestamp before each one, where it would split a credential in two. So
 * only a timestamp that follows a full piece is Docker's. Any other is text the cell printed, and stays.
 */
function lineWithoutInnerStamps(): (text: string) => string {
  let begun = false;
  // The bytes since Docker's last timestamp. A byte that isn't valid UTF-8 arrives as U+FFFD, which counts as three, so
  // the count can be too high but never too low.
  let bytes = 0;
  let inexact = false;
  const count = (text: string) => {
    bytes += Buffer.byteLength(text);
    inexact ||= text.includes("\uFFFD");
  };
  return (text) => {
    let out = "";
    let from = 0;
    for (const m of text.matchAll(STAMP)) {
      const before = text.slice(from, m.index);
      count(before);
      out += before;
      from = m.index + m[0].length;
      if (!begun && m.index === 0) out += m[0];
      else if (bytes < DOCKER_PIECE_BYTES) {
        count(m[0]);
        out += m[0];
      } else if (!inexact) bytes = 0;
      // With an inexact count this one may be the cell's own, with Docker's still to come, so the count isn't started
      // again and each later timestamp in the line goes too.
    }
    count(text.slice(from));
    begun ||= text !== "";
    return out + text.slice(from);
  };
}

/** How many of the last characters of `line` may be the start of a timestamp whose rest is still to come. */
function startedStamp(line: string): number {
  for (let n = Math.min(line.length, STAMPS[1]!.length - 1); n > 0; n--) {
    const end = line.slice(-n);
    if (STAMPS.some((s) => n < s.length && WHOLE_STAMP.test(end + s.slice(n)))) return n;
  }
  return 0;
}

/**
 * A line cut to the last TAIL_LINE_CHARS characters of its text, keeping the timestamp prefix before its first space,
 * so mergeLogs still sorts it by its timestamp and keeps all its text's last characters. #1803: `remove` takes the
 * credentials out before the cut, so the cut leaves no half token.
 */
function clipLine(line: string, remove: (text: string) => string): string {
  if (line.length <= TAIL_LINE_CHARS) return line;
  const l = remove(line);
  const space = l.slice(0, STAMP_CHARS).indexOf(" ");
  if (space < 0) return l.slice(-TAIL_LINE_CHARS);
  return l.slice(0, space + 1) + l.slice(space + 1).slice(-TAIL_LINE_CHARS);
}

/** The last TAIL_LINES whole lines of a stream fed in chunks, and the line still being printed. */
function lineTail() {
  const lines: string[] = [];
  let partial = "";
  // The start of a timestamp whose rest is still to come, set aside so a credential before it still counts as unfinished.
  let held = "";
  let read = lineWithoutInnerStamps();
  return {
    push(chunk: string) {
      const parts = (held + chunk).split("\n");
      const rest = parts.pop()!;
      for (const part of parts) {
        lines.push(clipLine(partial + read(part), removeCredentialsFromJson));
        if (lines.length > TAIL_LINES) lines.shift();
        partial = "";
        read = lineWithoutInnerStamps();
      }
      const end = rest.length - startedStamp(rest);
      held = rest.slice(end);
      partial = clipLine(partial + read(rest.slice(0, end)), removeEndedCredentials);
    },
    text: () => lines.map((l) => `${l}\n`).join("") + (partial + held ? `${partial}${held}\n` : ""),
  };
}

/** Runs `docker` with `args` until it exits, handing each chunk of its stdout and stderr to `onOut` and `onErr`. */
export type Follow = (args: string[], onOut: (chunk: string) => void, onErr: (chunk: string) => void) => Promise<void>;

const spawnFollow: Follow = (args, onOut, onErr) =>
  new Promise((resolve, reject) => {
    const child = spawn("docker", args, { stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.setEncoding("utf8").on("data", onOut);
    child.stderr.setEncoding("utf8").on("data", onErr);
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`docker ${args[0]} exited with ${code}`))));
  });

/**
 * PBI 719: follows the cell `id` until it exits, with `docker logs --follow` and `docker wait`, and resolves with its
 * exit code and its last lines from both streams, oldest first. Docker removes the cell under `--rm` once it exits, so
 * only a watch started while it runs can tell. Null when Docker can't wait on it, such as once it's gone. Logs that
 * fail leave the output empty but keep the code.
 */
export async function watchCell(id: string, run: Run = defaultRun, follow: Follow = spawnFollow): Promise<CellExit | null> {
  const out = lineTail();
  const err = lineTail();
  const logs = follow(["logs", "--follow", "--timestamps", "--tail", String(TAIL_LINES), id], out.push, err.push).catch(() => {});
  let code: number;
  try {
    code = Number((await run("docker", ["wait", id])).stdout.trim());
  } catch {
    await logs;
    return null;
  }
  await logs;
  if (!Number.isInteger(code)) return null;
  const output = mergeLogs(out.text(), err.text()).split("\n").slice(0, -1).slice(-TAIL_LINES).map((l) => `${l}\n`).join("");
  return { code, output };
}

/**
 * Phase 0a. `image` is CELL_IMAGE. Each cell runs on the internal network, reaching out only through factory-egress,
 * under CELL_CAPS, and Docker removes its container under `--rm` once it exits. With `watch`, such as `watchCell`, the
 * launcher watches each cell it starts, and keeps how it ended for `exited` until `tidy` forgets it (PBI 719). `net` is
 * the network and the proxy instead of FACTORY_NET, as a test run's are (#1597).
 */
export function dockerLauncher(cfg: { image: string; run?: Run; watch?: (id: string) => Promise<CellExit | null>; net?: CellNet }): Launcher {
  const net = cfg.net ?? FACTORY_NET;
  const run = cfg.run ?? defaultRun;
  const watching = new Set<string>();
  const exits = new Map<string, CellExit>();
  // The cells whose watch hasn't ended yet. A watch's exit is kept before the cell leaves this set.
  const pending = new Set<string>();
  const watch = (id: string) => {
    if (!cfg.watch || watching.has(id)) return;
    watching.add(id);
    pending.add(id);
    cfg.watch(id).then(
      (exit) => {
        if (exit && watching.has(id)) exits.set(id, exit);
        pending.delete(id);
      },
      () => pending.delete(id),
    );
  };
  return {
    async start(env, opts) {
      // PBI 1076: a cell of a repo with a filled cache mounts its volume read-only, and is told where.
      const cache = opts?.cacheVolume
        ? { mount: ["--mount", `type=volume,src=${opts.cacheVolume},dst=${CELL_CACHE_MOUNT},readonly`], env: { [SETUP_CACHE_ENV]: CELL_CACHE_MOUNT } }
        : { mount: [], env: {} };
      const vars = Object.entries({ ...cellEnv(env), ...egressEnv(net), ...cache.env }).flatMap(([k, v]) => ["-e", `${k}=${v}`]);
      const id = (await run("docker", ["run", "-d", "--rm", "--network", net.network, "--label", `${CELL_LABEL}=1`, ...capArgs, ...cache.mount, ...vars, cfg.image])).stdout.trim();
      watch(id);
      return id;
    },
    async stop(id) {
      try {
        await run("docker", ["stop", id]);
      } catch (e) {
        // A cell that already exited was removed by --rm, so it's stopped already.
        if (!/no such container/i.test(stderrOf(e))) throw e;
      }
    },
    async exited(id) {
      return exits.get(id) ?? null;
    },
    async watching(id) {
      return pending.has(id);
    },
    async tidy(keep) {
      for (const id of watching) {
        if (keep.includes(id)) continue;
        watching.delete(id);
        pending.delete(id);
        exits.delete(id);
      }
      for (const id of keep) watch(id);
    },
    async hasExited(id) {
      try {
        return (await run("docker", ["inspect", "-f", "{{.State.Running}}", id])).stdout.trim() !== "true";
      } catch (e) {
        // --rm removes a cell once it exits.
        if (/no such (container|object)/i.test(stderrOf(e))) return true;
        throw e;
      }
    },
  };
}

type Poller<T> = { pollUntilDone(): Promise<T> };
/** The two calls the launcher makes on `ContainerAppsAPIClient.jobs`. A real client satisfies it. */
export type JobsClient = {
  jobs: {
    beginStart(resourceGroup: string, job: string, options: { template: JobExecutionTemplate }): Promise<Poller<{ name?: string }>>;
    beginStopExecution(resourceGroup: string, job: string, execution: string): Promise<Poller<unknown>>;
  };
};

/** Phase 0b. Each cell is one execution of the manual-trigger job, and its name is the execution's name. */
export function containerAppsLauncher(cfg: { client: JobsClient; resourceGroup: string; job: string; image: string }): Launcher {
  const { jobs } = cfg.client;
  return {
    async start(env) {
      const vars = Object.entries(cellEnv(env)).map(([name, value]) => ({ name, value }));
      const poller = await jobs.beginStart(cfg.resourceGroup, cfg.job, { template: { containers: [{ name: "cell", image: cfg.image, env: vars }] } });
      const { name } = await poller.pollUntilDone();
      if (!name) throw new Error(`job ${cfg.job} started an execution with no name`);
      return name;
    },
    async stop(name) {
      await (await jobs.beginStopExecution(cfg.resourceGroup, cfg.job, name)).pollUntilDone();
    },
  };
}

/** For tests: records what was started and stopped, and names each start `cell-<n>`. */
export function fakeLauncher(): Launcher & { started: Record<string, string>[]; stopped: string[] } {
  const started: Record<string, string>[] = [];
  const stopped: string[] = [];
  return {
    started,
    stopped,
    async start(env) {
      started.push({ ...env });
      return `cell-${started.length}`;
    },
    async stop(name) {
      stopped.push(name);
    },
  };
}

/** The BFF's port, where the dashboard is, and the API's, which cells never reach. egress-proxy.mjs refuses them too. */
const REFUSED_PORTS = ["7400", "7402"];

const proxyScript = readFileSync(new URL("./egress-proxy.mjs", import.meta.url), "utf8");

/**
 * What the proxy admits, as `kind:host:port` (see egress-proxy.mjs): tunnels to GitHub and npm on 443, plain HTTP to
 * the cell API, and SAS-signed plain HTTP to Azurite, each on its pinned port. A cell API address on 7400 or 7402,
 * the BFF's port or the API's, throws.
 */
export function egressAllow(cfg: { controlUrl: string; blob: string }): string[] {
  const controlPort = new URL(cfg.controlUrl).port;
  if (REFUSED_PORTS.includes(controlPort)) {
    throw new Error(`refusing to let cells through to port ${controlPort}: CELL_CONTROL_URL must name the cell API on 7401, not the BFF on 7400 or the API on 7402`);
  }
  const endpoint = /(?:^|;)\s*BlobEndpoint=([^;]+)/i.exec(cfg.blob)?.[1];
  const blobPort = endpoint ? new URL(endpoint).port : "";
  if (!controlPort || !blobPort) throw new Error("the control plane and Azurite need explicit ports for the egress allowlist");
  return ["tls:github.com:443", "tls:api.github.com:443", "tls:registry.npmjs.org:443", `http:host.docker.internal:${controlPort}`, `sas:host.docker.internal:${blobPort}`];
}

/**
 * Local boot step: the internal network `factory-cells` and the `factory-egress` proxy on it and on the default
 * bridge. `image` is CELL_IMAGE, which has Node; `controlUrl` is CELL_CONTROL_URL and `blob` is FACTORY_BLOB.
 * A running proxy whose label matches this configuration stays, so live cells keep their connections. `net` names
 * another network and proxy to set up instead, as a test run's are (#1597).
 */
export async function ensureEgress(cfg: { image: string; controlUrl: string; blob: string; run?: Run; net?: CellNet }): Promise<void> {
  const net = cfg.net ?? FACTORY_NET;
  const run = cfg.run ?? defaultRun;
  // Before any docker command, so an address on a refused port starts nothing.
  const allow = egressAllow(cfg).join(",");
  try {
    await run("docker", ["network", "create", "--internal", net.network]);
  } catch (e) {
    if (!stderrOf(e).includes("already exists")) throw e;
  }
  const label = createHash("sha256").update(JSON.stringify({ image: cfg.image, allow, proxyScript })).digest("hex");
  let current: string | null = null;
  try {
    current = (await run("docker", ["inspect", "--format", `{{.State.Running}} {{index .Config.Labels "${LABEL}"}}`, net.proxy])).stdout.trim();
  } catch (e) {
    if (!/no such (object|container)/i.test(stderrOf(e))) throw e;
  }
  if (current === `true ${label}`) return;
  if (current !== null) await run("docker", ["rm", "-f", net.proxy]);
  await run("docker", [
    "run", "-d", "--name", net.proxy, "--restart", "unless-stopped", "--label", `${LABEL}=${label}`,
    "--network", "bridge", "--network", net.network, "-e", `EGRESS_ALLOW=${allow}`,
    "--entrypoint", "node", cfg.image, "--input-type=module", "-e", proxyScript,
  ]);
}
