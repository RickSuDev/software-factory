// PBI 636: the background runs a cell's agents start, and what an attempt hears when it asks to read one's output.
//
// An attempt reads only the runs it started itself: the output so far while a run is still going, and, once it has
// ended, everything it printed to stdout and stderr with how it ended, its exit code or the cell stopping it at its time
// limit. A request for a run another attempt or another cell started is denied, and the attempt's transcript gets a line
// naming the request and the command it was for.
//
// #522: a run that sends its output to a file has that file read as it ends, so the attempt's handoff holds what it wrote
// there (src/cell/green-handoff.ts), or says the cell couldn't find or read it.
import { statSync } from "node:fs";
import { open, readFile, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { reportScenarios, type ReportScenarios } from "../bdd/messages.ts";
import { fenced } from "../core/fence.ts";
import { quotedBody, SHELL_CALL } from "../core/pipefail.ts";

/** Who started a run, or asks to read one: a cell, by its own name, and one attempt of one stage in it. */
export type Owner = { cell: string; stageId: string; attempt: number };

/** How a run ended: its exit code, and the limit in minutes when the cell stopped it at its time limit. */
export type RunEnd = {
  code: number; stoppedAtMinutes?: number;
  /** #522: true when the cell stopped the run before it ended by itself, at its time limit or with the attempt. */
  cutOff?: boolean;
  /** #522: what the run wrote to the files its command names. */
  written?: string[];
  /** #522: a line for each file its command names that the cell couldn't find or read. */
  unread?: string[];
  /** #522: the scenarios of the `bdd.report` it wrote, or null when it wrote none. */
  report?: ReportScenarios | null;
};

/**
 * #522: a run as an attempt's handoff reads it: all it wrote, to its files and to the cell, what of that the cell
 * couldn't read, the scenarios of the report it wrote, and whether the cell stopped it.
 */
export type KeptRun = { command: string; output: string; unread: string[]; report: ReportScenarios | null; cutOff: boolean };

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
    /** The command of the run the request was for, when this cell started it; null for an id it never gave out. */
    command: string | null;
    reason: string;
    text: string;
  };

/**
 * One line of an attempt's transcript for one request to read a background run, as JSON:
 * `{"type":"background_output","id":"bg-2","command":"npm test","denied":true,"reason":"..."}`. `id` is the run the
 * request named; `command` is that run's command when this cell started it, and null for an id it never gave out, such
 * as another cell's run. An allowed request's line has `denied: false` and no reason.
 */
export type BackgroundOutputEntry = { type: "background_output"; id: string; command: string | null; denied: boolean; reason?: string };

/** The name of the agent's tool that reads a background run's output, as the agent sees it. */
export const BACKGROUND_OUTPUT_TOOL = "mcp__factory__background_output";

/** Why a request for a run the reader didn't start is denied, which is also what its agent is told. */
export const NOT_YOURS = "You can only read the output of background processes your own attempt started. That run belongs to another attempt or another cell.";
const UNKNOWN = (id: string) => `The cell started no background run with the id \`${id}\`. You can only read the output of background processes your own attempt started, by the id the cell gave you when it took the run.`;

/** `beside` holds the runs that were going at some time while this one was. */
type Run = { owner: Owner; command: string; output: string; end: RunEnd | null; beside: Set<Run> };
/** #522: an output that holds cucumber-js's line of totals, so its run may have written the report. */
const RAN_SCENARIOS = /^\s*\d+ scenarios? \(/m;

const sameOwner = (a: Owner, b: Owner) => a.cell === b.cell && a.stageId === b.stageId && a.attempt === b.attempt;
const ownerKey = (o: Owner) => JSON.stringify([o.cell, o.stageId, o.attempt]);

/**
 * The most characters of a run's output one read gives its agent. Claude Code doesn't hand a tool result much larger
 * than this to the model: it saves it to a file and gives the model a preview or an error with no exit code. A real
 * suite prints far more (this repo's `npm test` about 560,000 characters), so a read gives a part, and says how to
 * read the rest with `offset`.
 */
export const MAX_READ_CHARS = 20_000;

const plural = (n: number, one: string) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;

/**
 * Which part of `out` a read gives: from `offset` when the agent named one, otherwise the end of the output, at most
 * MAX_READ_CHARS characters either way, with what the agent is told about the rest.
 */
function part(out: string, offset: number | undefined): { shown: string; note: string } {
  const total = out.length;
  const again = (n: number) => `call the tool again with \`offset: ${n}\``;
  if (offset !== undefined) {
    const from = Math.min(offset, total);
    if (from >= total) return { shown: "", note: `It has printed ${plural(total, "character")} in all, and nothing from character ${offset.toLocaleString("en-US")} on.` };
    const to = Math.min(total, from + MAX_READ_CHARS);
    const rest = to < total ? ` For the next part, ${again(to)}.` : ` That is the end of what it has printed so far: to read only what it prints after this, ${again(to)}.`;
    return { shown: out.slice(from, to), note: `Characters ${from.toLocaleString("en-US")} to ${to.toLocaleString("en-US")} of the ${plural(total, "character")} it has printed.${rest}` };
  }
  if (total <= MAX_READ_CHARS) {
    return { shown: out, note: total ? `That is all ${plural(total, "character")} of it: to read only what it prints after this, ${again(total)}.` : "" };
  }
  const from = total - MAX_READ_CHARS;
  return { shown: out.slice(from), note: `It has printed ${plural(total, "character")}, too many for one answer, so this is the last ${plural(MAX_READ_CHARS, "character")}. To read an earlier part, ${again(0)} for the start, or another character offset; each answer gives up to ${plural(MAX_READ_CHARS, "character")}. To read only what it prints after this, ${again(total)}.` };
}

/** What the agent hears for a read it may make: how the run stands first, then its output, or the part asked for. */
function readText(r: Run, offset: number | undefined): string {
  const { shown, note } = part(r.output, offset);
  const out = offset === undefined ? shown.replace(/\s+$/, "") : shown;
  const tail = note ? `\n\n${note}` : "";
  if (!r.end) {
    if (!r.output) return `\`${r.command}\` is still running and has printed nothing yet. Ask again later, or carry on with other work: the cell also tells you how it ended once it has.`;
    return `\`${r.command}\` is still running. What it has printed, stdout and stderr in the order it printed them:\n\n${fenced(out)}${tail}\n\nAsk again for more, or carry on with other work: the cell also tells you how it ended once it has.`;
  }
  const how = r.end.stoppedAtMinutes !== undefined
    ? `the cell stopped \`${r.command}\` at its time limit of ${r.end.stoppedAtMinutes} minute${r.end.stoppedAtMinutes === 1 ? "" : "s"}, so it neither passed nor failed, and it exited ${r.end.code}`
    : `\`${r.command}\` has ended: it exited ${r.end.code}. That is the whole command's exit status, which can be its last step's rather than the suite's`;
  const body = !r.output ? "It printed nothing to the cell. If the command sent its output to a file, read that file."
    : `Its output, stdout and stderr in the order it printed them:\n\n${fenced(out)}${tail}`;
  return `${how[0]!.toUpperCase()}${how.slice(1)}.\n\n${body}`;
}

/** #522: a file a command sends its output to, and whether the command adds to what the file held. */
export type OutputFile = { path: string; append: boolean };
/** #522: the files a command sends its output to, and the names of those only the shell can work out, as the command gives them. */
export type Outputs = { files: OutputFile[]; unnamed: string[] };
/** #522: what a run wrote to its files, and a line for each file the cell couldn't find or read, saying why. */
export type Written = { written: string[]; unread: string[] };

const QUOTED = String.raw`"(?:\\[^]|[^"\\])*"|'[^']*'`;
const WORD = String.raw`(?:${QUOTED}|\\[^]|[^\s;|&<>()"'\x60\\])+`;
/** The words after a command on its line, without a descriptor's number before a redirect, such as the 2 of `2>&1`. */
const ARGS = String.raw`(?:[ \t]+(?!\d+[<>])${WORD})*`;
const ASSIGN = String.raw`[A-Za-z_]\w*\+?=(?:${WORD})?`;
/** Where a command can start. */
const START = String.raw`(?<=(?:^|[;&|({\n]|\b(?:then|do|else)\s)\s*)`;
/**
 * In order: a comment, a shell run with `-c`, a `cd`, a `tee`, variables set, a redirect, a subshell's start or end, and
 * a quoted or escaped part, which is matched so nothing in it is.
 */
const OUTPUTS = new RegExp([
  String.raw`(?<=^|\s)#[^\n]*`,
  String.raw`(?<=^|[\s;&|(])(?<shell>${SHELL_CALL.source})`,
  String.raw`${START}cd(?![^\s;&|)])(?<cd>${ARGS})`,
  String.raw`${START}tee(?![^\s;&|)])(?<tee>${ARGS})`,
  String.raw`${START}(?:export[ \t]+)?(?<set>${ASSIGN}(?:[ \t]+${ASSIGN})*)`,
  String.raw`(?:&|\d+)?(?<to>>>?)(?:\||&(?!\s*[\d-]))?(?![&(])[ \t]*(?<file>${WORD})?`,
  String.raw`(?<paren>[()])`,
  String.raw`\\[^]|${QUOTED}`,
].join("|"), "g");
const words = (s: string) => s.match(new RegExp(WORD, "g")) ?? [];

/** Where a command is and the variables it has set. Null is one the cell can't work out. */
type Scope = { at: string | null; vars: Map<string, string | null> };

/**
 * #522: the files `command`, started in `cwd` with `env`, sends its output to, by a redirect or through `tee`, each
 * once. It follows `cd`, variables set to plain values, subshells and `bash -c`. A name it can't work out, as one from
 * a glob or a command's output, is in `unnamed`.
 */
export function outputFiles(command: string, cwd: string, env: Record<string, string | undefined>): Outputs {
  const files = new Map<string, OutputFile>();
  const unnamed = new Set<string>();
  const scan = (text: string, scope: Scope) => {
    const outer: Scope[] = [];
    /** A word as the shell expands it, or null when only the shell can. */
    const expand = (word: string): string | null => {
      let unknown = false;
      const variables = (s: string, escaped: RegExp) => s.replace(/\\([^])|\$(?:(\w+)|\{(\w+)(?::?-([^{}$`]*))?\})|[$`]/g, (all, esc?: string, a?: string, b?: string, or?: string) => {
        if (esc !== undefined) return escaped.test(esc) ? esc : all;
        const name = a ?? b;
        if (name === undefined) return unknown = true, "";
        const value = scope.vars.has(name) ? scope.vars.get(name) : name === "PWD" ? scope.at : env[name] ?? or;
        return value ?? (unknown = true, "");
      });
      const out = word.replace(/^~(?=\/|$)/, () => env.HOME ?? homedir()).replace(/'([^']*)'|"((?:\\[^]|[^"\\])*)"|(?:\\[^]|[^'"\\])+/g, (bare: string, single?: string, double?: string) => {
        if (single !== undefined) return single;
        if (double !== undefined) return variables(double, /["\\$`]/);
        if (/[*?[]/.test(bare.replace(/\\[^]/g, ""))) unknown = true;
        return variables(bare, /[^]/);
      });
      return unknown ? null : out;
    };
    const within = (word: string): string | null => {
      const path = expand(word);
      return !path || (scope.at === null && !isAbsolute(path)) ? null : resolve(scope.at ?? "/", path);
    };
    const add = (word: string, append: boolean, next: string) => {
      // A command's output in the name, `$(mktemp)`, comes after the word.
      const rest = /^(?:\([^()]*\)|`[^`]*`)[^\s;|&<>()]*/.exec(next)?.[0] ?? "";
      const path = rest ? null : within(word);
      if (path === null) unnamed.add(word + rest);
      else if (!files.has(path)) files.set(path, { path, append });
    };
    for (const m of text.matchAll(OUTPUTS)) {
      const g = m.groups!;
      const next = text.slice(m.index + m[0].length);
      if (g.shell) {
        SHELL_CALL.lastIndex = m.index;
        const quoted = SHELL_CALL.exec(text)![2]!;
        // In double quotes this shell puts its variables in. In single quotes the other shell has only the exported ones.
        scan(quotedBody(quoted), { at: scope.at, vars: new Map([...scope.vars].map(([k, v]) => [k, quoted.startsWith('"') ? v : null])) });
      } else if (g.cd !== undefined) {
        const to = words(g.cd).filter((w) => !/^-./.test(w))[0];
        scope.at = to === undefined ? env.HOME ?? homedir() : to === "-" || /^[(`]/.test(next) ? null : within(to);
      } else if (g.tee !== undefined) {
        const args = words(g.tee);
        const named = args.filter((w) => !w.startsWith("-"));
        for (const [i, w] of named.entries()) add(w, args.some((x) => /^-(?:\w*a|-append$)/.test(x)), i === named.length - 1 ? next : "");
      } else if (g.set) {
        const given = g.set.match(new RegExp(ASSIGN, "g"))!;
        for (const [i, one] of given.entries()) {
          const [, name, plus, value] = /^(\w+)(\+?)=([^]*)$/.exec(one)!;
          const open = i === given.length - 1 && /^[(`]/.test(next);
          // One set for a single command, as in `OUT=x npm test`, isn't the shell's own.
          if (open || plus) scope.vars.set(name!, null);
          else if (/^[ \t]*(?:[;&|)\n]|$)/.test(next)) scope.vars.set(name!, expand(value!));
        }
      } else if (g.to) add(g.file ?? "", g.to === ">>", next);
      else if (g.paren === "(") outer.push({ at: scope.at, vars: new Map(scope.vars) });
      else if (g.paren === ")") scope = outer.pop() ?? scope;
    }
  };
  scan(command.replace(/\\\n/g, ""), { at: cwd, vars: new Map() });
  return { files: [...files.values()], unnamed: [...unnamed] };
}

/** The most of a file the cell reads, from its end, as much as it holds of a command's own output. */
const MAX_FILE = 64 * 1024 * 1024;
/** The largest Cucumber Messages report the cell reads. A cut one can't be read, since its scenarios' names come first. */
const MAX_REPORT = 256 * 1024 * 1024;

type Mark = { ino: number; size: number; mtimeMs: number };
/** How a file stands, or null when there's none the cell can look at. */
function markOf(path: string): Mark | null {
  try {
    const { ino, size, mtimeMs } = statSync(path);
    return { ino, size, mtimeMs };
  } catch {
    return null;
  }
}
const unchanged = (was: Mark | null, now: Mark) => was !== null && was.ino === now.ino && was.size === now.size && was.mtimeMs === now.mtimeMs;

/**
 * #522: marks how the files stand before a run starts, and answers a function that reads what the run wrote to each:
 * nothing of a file it left alone, which may hold an earlier run's output, and only what it added to one it appends to.
 * Only an ordinary file is read, never a device, which could hold the read for good, or the kernel's own files. Each
 * file it read nothing or only a part of, but for one under /dev, has a line in `unread`.
 */
export function watchFiles({ files, unnamed }: Outputs): () => Promise<Written> {
  const before = files.map((f) => markOf(f.path));
  return async () => {
    const written: string[] = [];
    const unread = unnamed.map((name) => `${name || "a file"}: only the shell can work out its name`);
    for (const [i, f] of files.entries()) {
      if (f.path.startsWith("/dev/")) continue;
      try {
        const path = await realpath(f.path);
        if (/^\/(?:dev|proc|sys)\//.test(path) || !statSync(path).isFile()) {
          unread.push(`${f.path}: it isn't an ordinary file`);
          continue;
        }
        const file = await open(path, "r");
        try {
          const now = await file.stat();
          const was = before[i]!;
          if (unchanged(was, now)) {
            unread.push(`${f.path}: the run hadn't changed it`);
            continue;
          }
          const start = was && was.ino === now.ino && f.append && now.size >= was.size ? was.size : 0;
          const from = Math.max(start, now.size - MAX_FILE);
          if (from > start) unread.push(`${f.path}: the first ${(from - start).toLocaleString("en-US")} bytes of it, which is too large to read whole`);
          const buffer = Buffer.alloc(now.size - from);
          const { bytesRead } = await file.read(buffer, 0, buffer.length, from);
          written.push(buffer.toString("utf8", 0, bytesRead));
        } finally {
          await file.close();
        }
      } catch (e) {
        const code = (e as { code?: unknown }).code;
        if (code !== "ENOENT") console.error(`reading ${f.path}, which a background run writes, failed:`, e);
        unread.push(code === "ENOENT" ? `${f.path}: there was no such file when the run ended` : `${f.path}: reading it failed${typeof code === "string" ? ` with ${code}` : ""}`);
      }
    }
    return { written, unread };
  };
}

/**
 * #522: marks how `bdd.report` stands before a run starts, and answers a function that reads its scenarios once the run
 * has ended, or null when the run left it alone or it can't be read.
 */
export function watchReport(path: string): () => Promise<ReportScenarios | null> {
  const before = markOf(path);
  return async () => {
    const now = markOf(path);
    if (!now || unchanged(before, now)) return null;
    try {
      if (now.size > MAX_REPORT) throw new Error(`it holds ${now.size} bytes, over the ${MAX_REPORT} the cell reads`);
      return reportScenarios(await readFile(path, "utf8"));
    } catch (e) {
      console.error(`reading the scenarios of ${path}, which a background run wrote, failed:`, e);
      return null;
    }
  };
}

/** All a run wrote: its files, then what it printed to the cell, without a part another holds already, as `tee` gives. */
function allOf(r: Run): string {
  const parts = [...(r.end?.written ?? []), r.output].filter((p) => p.trim());
  return parts.filter((p, i) => !parts.some((q, j) => j !== i && q.includes(p.trim()) && (q.length > p.length || j < i)))
    .map((p, i, all) => (i < all.length - 1 && !p.endsWith("\n") ? `${p}\n` : p)).join("");
}

/** The cell's background runs, across its attempts. */
export class BackgroundRuns {
  private readonly runs = new Map<string, Run>();
  private readonly lines = new Map<string, string[]>();
  private next = 1;

  /** A run `owner` started, with `command`. Gives back the run's id, which a request to read the run names. */
  start(owner: Owner, command: string): string {
    const id = `bg-${this.next++}`;
    const run: Run = { owner: { ...owner }, command, output: "", end: null, beside: new Set([...this.runs.values()].filter((r) => !r.end)) };
    for (const r of run.beside) r.beside.add(run);
    this.runs.set(id, run);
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

  /**
   * `reader`'s request to read the output of the run `id`: from character `offset` of its output when given, otherwise
   * the end of it. The answer's `text` holds at most MAX_READ_CHARS characters of output; its `output` is all of it.
   */
  read(reader: Owner, id: string, offset?: number): BackgroundRead {
    const r = this.runs.get(id);
    let answer: BackgroundRead;
    if (!r || !sameOwner(r.owner, reader)) {
      const reason = r ? NOT_YOURS : UNKNOWN(id);
      answer = { denied: true, command: r?.command ?? null, reason,
        text: `The cell denied your request to read ${r ? "that background run's" : "a background run's"} output. ${reason}` };
    } else {
      answer = { denied: false, command: r.command, output: r.output, running: r.end === null, exitCode: r.end?.code ?? null,
        stoppedAtMinutes: r.end?.stoppedAtMinutes ?? null, text: readText(r, offset) };
    }
    const entry: BackgroundOutputEntry = { type: "background_output", id, command: answer.command, denied: answer.denied,
      ...(answer.denied ? { reason: answer.reason } : {}) };
    const k = ownerKey(reader);
    this.lines.set(k, [...(this.lines.get(k) ?? []), JSON.stringify(entry)]);
    return answer;
  }

  /**
   * #522: the runs `owner` started, in order, for its handoff. One that never ended counts as cut off. Two that ran
   * scenarios at once wrote one report between them, so neither has it as its own.
   */
  kept(owner: Owner): KeptRun[] {
    return [...this.runs.values()].filter((r) => sameOwner(r.owner, owner))
      .map((r) => ({ command: r.command, output: allOf(r), unread: r.end?.unread ?? [],
        report: [...r.beside].some((b) => RAN_SCENARIOS.test(allOf(b))) ? null : r.end?.report ?? null, cutOff: !r.end || r.end.cutOff === true }));
  }

  /** The transcript lines `reader`'s requests to read background runs wrote, one per request, in order. */
  transcript(reader: Owner): string[] {
    return [...(this.lines.get(ownerKey(reader)) ?? [])];
  }
}
