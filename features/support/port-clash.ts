// Starting a test step's server on a free port, and the "other program" PBI 1198's scenarios use to take that port in
// the gap between the pick and the listen (features/pbi-1198-server-start-steps-move-off-a-taken-port.feature).
//
// A step that starts a server picks a free port and then starts the server on it. In between, another program can
// take the port. startOnFreePort is the one way the named steps start their server: PBI 284's "the API starts from
// src/api/main.ts", PBI 223's orchestrator API and cell API services, PBI 224's orchestrator API, PBI 468's test's
// own BFF and PBI 829's practice scenarios' BFFs. When the server's start fails because the port is taken
// (EADDRINUSE), it picks another free port and starts it there, 5 ports at most, and the step's message then says the
// port was in use. Any other failure fails at once with its own reason.
//
// The scenario's plan, kept on its world, says which picks the other program takes and on which try a server fails
// for another reason. Each pick is recorded, so a scenario can count them. The other program is an HTTP server of the
// test's own on every address of the picked port. It records each request it gets and answers 503 with the header
// x-port-taker, so a request meant for the server that reaches it instead shows.
import { createServer, type Server } from "node:http";
import { freePort } from "../../src/bdd/ports.ts";
import { startRetrying } from "../../src/bdd/start-retrying.ts";

export type ClashPlan = {
  /** How many of the server's first picks the other program takes, Infinity for every one. */
  take: number;
  /** The try (1 for the first port) on which the server fails for a reason other than a taken port. */
  failOnTry?: number;
};

export type PortClash = {
  /** The plan for each server, by its name in the scenario. */
  plans: Map<string, ClashPlan>;
  /** Every port picked for a server, in order. */
  picks: { server: string; instance: string; port: number; attempt: number }[];
  /** The ports the other program took. */
  taken: number[];
  takers: Server[];
  /** Every request the other program received. */
  received: { port: number; method: string; path: string }[];
  /** The ports each server started on, by its name. */
  started: Map<string, number[]>;
  /** The reason a planned failure gives. */
  reason: string;
  /** Whether the step under test ran, and what it failed with. */
  stepRan: boolean;
  stepError?: unknown;
};

export function portClash(world: object): PortClash {
  const w = world as { portClash?: PortClash };
  w.portClash ??= {
    plans: new Map(), picks: [], taken: [], takers: [], received: [], started: new Map(),
    reason: "its database refused the connection, as the test arranged",
    stepRan: false,
  };
  return w.portClash;
}

/** Whether the scenario planned anything for a server's port, so a step that starts one is under PBI 1198's test. */
export const clashPlanned = (world: object): boolean => !!(world as { portClash?: PortClash }).portClash?.plans.size;

/** Runs the step under test, keeping what it failed with for the scenario's Then steps rather than failing the When. */
export async function asStep(world: object, step: () => Promise<void>): Promise<void> {
  const c = portClash(world);
  c.stepRan = true;
  try {
    await step();
  } catch (e) {
    c.stepError = e;
  }
}

/** The other program: a server of the test's own that takes `port` on every address and records what reaches it. */
export async function takePort(world: object, port: number): Promise<void> {
  const c = portClash(world);
  const server = createServer((req, res) => {
    c.received.push({ port, method: req.method ?? "", path: req.url ?? "/" });
    req.resume();
    res.writeHead(503, { "content-type": "text/plain", "x-port-taker": "1" }).end("another program holds this port\n");
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen({ port, exclusive: true }, () => {
      server.off("error", reject);
      resolve();
    });
  });
  c.takers.push(server);
  c.taken.push(port);
}

/** Closes every server the other program opened. */
export async function releaseTaken(world: object): Promise<void> {
  const c = (world as { portClash?: PortClash }).portClash;
  if (!c) return;
  for (const s of c.takers) {
    s.closeAllConnections();
    await new Promise((resolve) => s.close(resolve));
  }
  c.takers = [];
}

/** Records the pick, then does what the plan asks between the pick and the listen. */
async function picked(world: object, server: string, instance: string, port: number, attempt: number): Promise<void> {
  const c = portClash(world);
  c.picks.push({ server, instance, port, attempt });
  const plan = c.plans.get(server);
  if (!plan) return;
  if (plan.failOnTry === attempt) throw new Error(`${server} couldn't start on port ${port}: ${c.reason}`);
  if (attempt <= plan.take) await takePort(world, port);
}

/**
 * Starts `server` with `start` on a free port: `first` when the step picked it already (as apiPort does), else one
 * freePort picks. When the port is taken, it starts it on another free port, TRIES ports at most
 * (src/bdd/start-retrying.ts). Answers what `start` answered and the port it started on.
 */
export async function startOnFreePort<T>(
  world: object, server: string, start: (port: number) => Promise<T>, opts: { first?: number; instance?: string } = {},
): Promise<{ value: T; port: number }> {
  const instance = opts.instance ?? server;
  const r = await startRetrying({
    name: server === instance ? server : `${server} for ${instance}`,
    pick: async (attempt) => (attempt === 1 && opts.first !== undefined ? opts.first : await freePort()),
    start: async (port, attempt) => {
      await picked(world, server, instance, port, attempt);
      return start(port);
    },
  });
  const c = portClash(world);
  c.started.set(server, [...(c.started.get(server) ?? []), r.port]);
  return r;
}

/**
 * Waits until the child process `child` prints `line`, as a server it runs says it listens. Rejects when it exits
 * first, with what it printed, and with code EADDRINUSE when it says its port was taken.
 */
export function childListens(child: import("node:child_process").ChildProcess, line: string, what: string, ms = 30_000): Promise<void> {
  const out: string[] = [];
  return new Promise((resolve, reject) => {
    const done = () => {
      clearTimeout(timer);
      child.stdout?.off("data", seen);
      child.stderr?.off("data", seen);
      child.off("exit", exited);
    };
    const seen = (b: Buffer) => {
      out.push(b.toString());
      if (out.join("").includes(line)) {
        done();
        resolve();
      }
    };
    const exited = (code: number | null, signal: string | null) => {
      done();
      const text = out.join("");
      const e = new Error(`${what} exited with code ${code}, signal ${signal}, before it said "${line}":\n${text}`);
      reject(text.includes("EADDRINUSE") ? Object.assign(e, { code: "EADDRINUSE" }) : e);
    };
    const timer = setTimeout(() => {
      done();
      reject(new Error(`${what} didn't say "${line}" within ${ms} ms:\n${out.join("")}`));
    }, ms);
    child.stdout?.on("data", seen);
    child.stderr?.on("data", seen);
    child.once("exit", exited);
  });
}

/** What the step under test failed with, or undefined when it passed or didn't run: PBI 284's API start keeps its own. */
export function stepFailure(world: object): unknown {
  const c = portClash(world);
  if (c.stepError !== undefined) return c.stepError;
  const api = (world as { pbi284?: { started: boolean; startError?: unknown } }).pbi284;
  return api?.started ? api.startError : undefined;
}

/** "the step passes" under PBI 1198's test: the step under test ran and didn't fail. */
export function clashStepPassed(world: object): void {
  const c = portClash(world);
  const api = (world as { pbi284?: { started: boolean } }).pbi284;
  if (!c.stepRan && !api?.started) throw new Error("the step under test didn't run");
  const e = stepFailure(world);
  if (e !== undefined) throw new Error(`the step failed: ${(e as Error)?.message ?? String(e)}`);
}
