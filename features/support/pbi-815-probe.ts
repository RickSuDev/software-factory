// PBI 815: what a taken-port scenario of PBI 466, PBI 418 or PBI 876 reports, when PBI 815's steps run it nested, to the
// test that runs it. PBI815_PROBE holds the address of that test's recorder. Where it isn't set, as in every other run,
// each report does nothing.
//
// A scenario's stand-in, "the other program" of those feature files, reports:
//   pick  each port it picks for itself, after the pick and before it takes the port. The report waits for the
//         recorder's answer, so the recorder's "another process" can take the port in that gap.
//   took  the port it took, once it holds it.
// The step that starts the program under test reports:
//   offered  each port it offers that program, the first and each one it moves to.
//   runs     the port it counts the program up on.
//   started  once the start has ended, passed or failed, how many times it started the program.
// A stand-in is known by its index among the scenario's stand-ins, 0 for the first, the same on every pick it makes. A
// scenario is known by the object its steps keep their stand-ins on, so one nested run can run several scenarios.
import { randomUUID } from "node:crypto";

export type ProbeEvent =
  | { kind: "pick"; scenario: string; standIn: number; port: number }
  | { kind: "took"; scenario: string; standIn: number; port: number }
  | { kind: "offered"; scenario: string; port: number }
  | { kind: "runs"; scenario: string; port: number }
  | { kind: "started"; scenario: string; count: number };

const ids = new WeakMap<object, string>();

function idOf(owner: object): string {
  let id = ids.get(owner);
  if (!id) {
    id = randomUUID();
    ids.set(owner, id);
  }
  return id;
}

async function send(event: ProbeEvent): Promise<void> {
  const url = process.env.PBI815_PROBE;
  if (!url) return;
  const r = await fetch(url, { method: "POST", body: JSON.stringify(event), headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(30_000) });
  await r.arrayBuffer();
}

export const probe = {
  standInPicked: (owner: object, standIn: number, port: number) => send({ kind: "pick", scenario: idOf(owner), standIn, port }),
  standInTook: (owner: object, standIn: number, port: number) => send({ kind: "took", scenario: idOf(owner), standIn, port }),
  offered: (owner: object, port: number) => send({ kind: "offered", scenario: idOf(owner), port }),
  runs: (owner: object, port: number) => send({ kind: "runs", scenario: idOf(owner), port }),
  started: (owner: object, count: number) => send({ kind: "started", scenario: idOf(owner), count }),
};
