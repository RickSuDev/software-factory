// PBI 636: the background runs a cell's agents start, and what an attempt hears when it asks to read one's output.
//
// An attempt reads only the runs it started itself: the output so far while a run is still going, and, once it has
// ended, everything it printed to stdout and stderr with how it ended, its exit code or the cell stopping it at its time
// limit. A request for a run another attempt or another cell started is denied, and the attempt's transcript gets a line
// naming the request and the command it was for.
import { fenced } from "../core/fence.ts";

/** Who started a run, or asks to read one: a cell, by its own name, and one attempt of one stage in it. */
export type Owner = { cell: string; stageId: string; attempt: number };

/** How a run ended: its exit code, and the limit in minutes when the cell stopped it at its time limit. */
export type RunEnd = { code: number; stoppedAtMinutes?: number };

/** What an attempt's request to read a background run's output gets. `text` is what its agent hears. */
export type BackgroundRead =
  | {
    denied: false;
    command: string;
    /** Everything the run has printed so far, stdout and stderr, in the order it printed them. */
    output: string;
    running: boolean;
    /** The run's exit code once it has ended, or null while it runs. */
    exitCode: number | null;
    /** The limit in minutes the cell stopped the run at, or null when it ended by itself or is still running. */
    stoppedAtMinutes: number | null;
    text: string;
  }
  | {
    denied: true;
    /** The command of the run the request was for, when the cell knows it. */
    command: string | null;
    reason: string;
    text: string;
  };

/**
 * One line of an attempt's transcript for one request to read a background run, as JSON:
 * `{"type":"background_output","command":"npm test","denied":true,"reason":"..."}`. An allowed request's line has
 * `denied: false` and no reason.
 */
export type BackgroundOutputEntry = { type: "background_output"; command: string | null; denied: boolean; reason?: string };

/** The name of the agent's tool that reads a background run's output, as the agent sees it. */
export const BACKGROUND_OUTPUT_TOOL = "mcp__factory__background_output";

/** Why a request for a run the reader didn't start is denied, which is also what its agent is told. */
export const NOT_YOURS = "You can only read the output of background processes your own attempt started. That run belongs to another attempt or another cell.";
const UNKNOWN = (id: string) => `The cell started no background run with the id \`${id}\`. You can only read the output of background processes your own attempt started, by the id the cell gave you when it took the run.`;

type Run = { owner: Owner; command: string; output: string; end: RunEnd | null };

const sameOwner = (a: Owner, b: Owner) => a.cell === b.cell && a.stageId === b.stageId && a.attempt === b.attempt;
const ownerKey = (o: Owner) => JSON.stringify([o.cell, o.stageId, o.attempt]);

/** What the agent hears for a read it may make. */
function readText(r: Run): string {
  const out = r.output.replace(/\s+$/, "");
  if (!r.end) {
    return out
      ? `\`${r.command}\` is still running. What it has printed so far, stdout and stderr in the order it printed them:\n\n${fenced(out)}\n\nAsk again for the rest, or carry on with other work: the cell also tells you how it ended once it has.`
      : `\`${r.command}\` is still running and has printed nothing yet. Ask again later, or carry on with other work: the cell also tells you how it ended once it has.`;
  }
  const how = r.end.stoppedAtMinutes !== undefined
    ? `the cell stopped \`${r.command}\` at its time limit of ${r.end.stoppedAtMinutes} minute${r.end.stoppedAtMinutes === 1 ? "" : "s"}, so it neither passed nor failed, and it exited ${r.end.code}`
    : `\`${r.command}\` has ended: it exited ${r.end.code}. That is the whole command's exit status, which can be its last step's rather than the suite's`;
  const body = out ? `Its whole output, stdout and stderr in the order it printed them:\n\n${fenced(out)}`
    : "It printed nothing to the cell. If the command sent its output to a file, read that file.";
  return `${how[0]!.toUpperCase()}${how.slice(1)}.\n\n${body}`;
}

/** The cell's background runs, across its attempts. */
export class BackgroundRuns {
  private readonly runs = new Map<string, Run>();
  private readonly lines = new Map<string, string[]>();
  private next = 1;

  /** A run `owner` started, with `command`. Gives back the run's id, which a request to read the run names. */
  start(owner: Owner, command: string): string {
    const id = `bg-${this.next++}`;
    this.runs.set(id, { owner: { ...owner }, command, output: "", end: null });
    return id;
  }

  /** What a run printed, to stdout or to stderr, as it printed it. Both go to one output, in the order printed. */
  write(id: string, _stream: "stdout" | "stderr", chunk: string): void {
    const r = this.runs.get(id);
    if (r) r.output += chunk;
  }

  /** A run has ended. A run ends once: a later end changes nothing. */
  end(id: string, end: RunEnd): void {
    const r = this.runs.get(id);
    if (r && !r.end) r.end = { ...end };
  }

  /** `reader`'s request to read the output of the run `id`. */
  read(reader: Owner, id: string): BackgroundRead {
    const r = this.runs.get(id);
    let answer: BackgroundRead;
    if (!r || !sameOwner(r.owner, reader)) {
      const reason = r ? NOT_YOURS : UNKNOWN(id);
      answer = { denied: true, command: r?.command ?? null, reason,
        text: `The cell denied your request to read ${r ? "that background run's" : "a background run's"} output. ${reason}` };
    } else {
      answer = { denied: false, command: r.command, output: r.output, running: r.end === null, exitCode: r.end?.code ?? null,
        stoppedAtMinutes: r.end?.stoppedAtMinutes ?? null, text: readText(r) };
    }
    const entry: BackgroundOutputEntry = { type: "background_output", command: answer.command, denied: answer.denied,
      ...(answer.denied ? { reason: answer.reason } : {}) };
    const k = ownerKey(reader);
    this.lines.set(k, [...(this.lines.get(k) ?? []), JSON.stringify(entry)]);
    return answer;
  }

  /** The transcript lines `reader`'s requests to read background runs wrote, one per request, in order. */
  transcript(reader: Owner): string[] {
    return [...(this.lines.get(ownerKey(reader)) ?? [])];
  }
}
