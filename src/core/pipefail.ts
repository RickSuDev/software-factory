// PBI 827: the exit status of an agent's test run is the suite's own, even when its output is piped through a filter.

/** #827's live evidence, printed once as the worker starts: the change acts only when an agent runs a test command. */
export const TEST_RUN_LINE = "worker: an agent's test run reports the suite's own exit status through a pipe, with FACTORY_PG_BIN and BDD_WORKERS in its environment (#827)";

/**
 * A shell run with `-c` and the quoted string it runs, its options before: `bash -lc "..."`, `/bin/sh -c '...'`,
 * `bash -o pipefail -c "..."`, `bash -euo pipefail -c "..."`, `bash +O extglob --noprofile -c "..."`, `bash --rcfile x -c "..."`. An option is a cluster
 * such as `-l` or `+e`, one ending in `o` or `O`, such as `-o`, `+O` or `-euo`, with the option name it takes, a long option such as `--login`, or
 * `--rcfile` or `--init-file` with the file it takes. Group 1 is the shell's program, group 2 its quoted string.
 * #841: the quoted string may follow a `--` that ends the shell's options, `bash -c -- "..."`, and may be quoted as
 * `$'...'`, whose backslash escapes, `\'` among them, the shell reads as ANSI-C escapes (`quotedBody`).
 */
export const SHELL_CALL = /((?:[^\s'";&|()]*\/)?(?:ba|z|da|k)?sh)\s+(?:(?:[-+][A-Za-z]*[oO]\s+[^\s'";&|()-][^\s'";&|()]*|--(?:rcfile|init-file)\s+[^\s'";&|()]+|--[A-Za-z][A-Za-z-]*|[-+][A-Za-z]+)\s+)*?-[A-Za-z]*c[A-Za-z]*\s+(?:--\s+)?("(?:\\.|[^"\\])*"|'[^']*'|\$'(?:\\.|[^'\\])*')/y;
const DOUBLE_QUOTED = /"(?:\\.|[^"\\])*"?/y;
/** #841: a `SHELL_CALL` quoted string's opening quote, `"`, `'` or `$'`. */
const openingQuote = (q: string) => (q.startsWith("$") ? "$'" : q[0]!);

const ANSI_C: Record<string, string> = { n: "\n", t: "\t", r: "\r", a: "\x07", b: "\b", e: "\x1b", E: "\x1b", f: "\f", v: "\v" };

/**
 * #841: the command a `SHELL_CALL` quoted string holds, as the shell reads it: a double-quoted string with `\"`, `\\`,
 * `\$` and `` \` `` unescaped, a single-quoted one as it is, and a `$'...'` one with its ANSI-C escapes, such as `\'`,
 * `\\` and `\n`, read. An escape it doesn't know, such as an octal or hex one, stays as it is.
 */
export function quotedBody(q: string): string {
  if (q.startsWith("'")) return q.slice(1, -1);
  if (q.startsWith('"')) return q.slice(1, -1).replace(/\\(["\\$`])/g, "$1");
  return q.slice(2, -1).replace(/\\(.)/gs, (all, c: string) => ("'\"\\?".includes(c) ? c : ANSI_C[c] ?? all));
}
/** A shell that takes `-o pipefail`. `sh` and `dash` may not, and stop on an option they lack. */
const HAS_PIPEFAIL = /(?:^|\/)(?:ba|z|k)sh$/;
/** The long options at the start of a call's options. bash takes a long option only before the short ones. */
const LEADING_LONG_OPTIONS = /^(?:\s+(?:--(?:rcfile|init-file)\s+[^\s'";&|()]+|--[A-Za-z][A-Za-z-]*))*/;

/**
 * PBI 827: a command with `-o pipefail` put after the program, and any long options, of each `bash -c`, `zsh -c` or `ksh -c` call in it, outside
 * quotes, and of each such call inside the quoted string one runs, unless that string is a `$'...'` one with an escape in it (#841). The option stays in the command: it is not exported,
 * so a bash that the suite itself starts runs as it does in the gate and CI.
 */
export function withShellPipefail(command: string): string {
  let out = "";
  let i = 0;
  while (i < command.length) {
    const ch = command[i]!;
    if (i === 0 || /[\s;&|(]/.test(command[i - 1]!)) {
      SHELL_CALL.lastIndex = i;
      const m = SHELL_CALL.exec(command);
      if (m) {
        // Taken before the call inside, which moves SHELL_CALL's lastIndex.
        const end = SHELL_CALL.lastIndex;
        const program = m[1]!;
        const q = m[2]!;
        const head = m[0].slice(program.length, m[0].length - q.length);
        // `-o pipefail` holds no quote, `$` or backslash, so it goes into either kind of quoted string as it is.
        // After the call's long options, since bash rejects a long option that follows a short one: `bash --noprofile -o pipefail -c`.
        const longs = HAS_PIPEFAIL.test(program) ? LEADING_LONG_OPTIONS.exec(head)![0] : head;
        const options = longs === head ? head : `${longs} -o pipefail${head.slice(longs.length)}`;
        const open = openingQuote(q);
        const body = q.slice(open.length, -1);
        // #841: this walk reads the text as written, so in `$'...'` it can't see a quote an escape writes, such as `\'` or
        // `\x27`, and would take the text inside it for commands. A `$'...'` body that holds an escape stays as it is.
        out += program + options + open + (open === "$'" && body.includes("\\") ? body : withShellPipefail(body)) + q[q.length - 1];
        i = end;
        continue;
      }
    }
    let end = i + 1;
    if (ch === "'") { const j = command.indexOf("'", i + 1); end = j < 0 ? command.length : j + 1; }
    else if (ch === '"') { DOUBLE_QUOTED.lastIndex = i; DOUBLE_QUOTED.exec(command); end = DOUBLE_QUOTED.lastIndex; }
    else if (ch === "\\") end = i + 2;
    out += command.slice(i, end);
    i = end;
  }
  return out;
}

/**
 * PBI 827: a test run's command as bash runs it with `pipefail` set, so its exit status is the suite's own when the suite
 * fails, even when a filter later in the pipe, such as `grep`, exits 0. A `bash -c` call inside it gets `-o pipefail` in
 * its own options (`withShellPipefail`). Nothing exports the option through SHELLOPTS, so it doesn't reach the processes
 * the suite starts. `sh` (dash, in the cell) has no `pipefail`, so this needs bash. A shell without the option runs the
 * command as it would have, since `command set` doesn't stop it on an option it lacks.
 */
export const pipefailed = (command: string) => `command set -o pipefail 2>/dev/null; ${withShellPipefail(command)}`;

/** PBI 827: `pipefailed(command)` as one `bash -c` command line, for a shell that may not be bash, such as the engine's `sh`. */
export const inBashPipefail = (command: string) => `bash -c '${pipefailed(command).replace(/'/g, `'\\''`)}'`;
