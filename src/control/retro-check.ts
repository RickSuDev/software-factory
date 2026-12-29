// #1346: the check of a Retro's claim. A claim is one entry under "What can be improved". The Retro reads each record
// cut to a clip and never sees the code, so a claim no issue covers is checked by an agent of its own before the filing
// (src/control/retro-filing.ts) makes it a retro PBI.
//
// Each request to the check is one agent call. Its prompt holds the claim, the whole text of the record the claim cites,
// and what every lookup the check asked for before found. The reply is one JSON object, in one of two shapes:
// - {"verdict": "holds" | "wrong" | "already done" | "can't tell", "evidence": "..."} is the check's answer.
// - {"lookups": [{"search": "..."}]} asks for a text search of the code. The next request gives each matching line on
//   a line of its own as "<path>:<line number>: <line>", or says `The search for "..." matched nothing`.
//
// So far this file holds only the shapes.
import type { AgentArgs, AgentResult } from "../agent/run.ts";
import type { RetroImprovement } from "./retro.ts";

/** What a check answers about its claim. */
export type CheckVerdict = "holds" | "wrong" | "already done" | "can't tell";

/** One thing a check asks to look up: `search` is a text to find in the code, as it is written. */
export type CheckLookup = { search: string };

/** A check's reply, as the JSON object it is asked for. */
export type CheckReply = { verdict: CheckVerdict; evidence: string } | { lookups: CheckLookup[] };

/** The agent that checks `claim`, called once for each request. */
export type CheckAgent = (a: AgentArgs, claim: RetroImprovement) => Promise<AgentResult>;

/** The code a check's lookups are answered from. */
export interface CheckCode {
  /** The sha of the newest commit on `repo`'s default branch. */
  newestCommit(repo: string): Promise<string>;
  /** Every text file of `repo` as the commit `sha` holds it. */
  files(repo: string, sha: string): Promise<{ path: string; text: string }[]>;
}
