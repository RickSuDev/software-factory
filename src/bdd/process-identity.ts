// What tells this process apart from every other process on the machine, its own earlier ones included (#649): its
// process id with its start time. A temp directory the suite's worker threads share is named with it, not with the
// process id alone. Process ids come round again, so a directory named for the id alone can be one an earlier process
// left behind, such as one killed while it held a nested-run slot (features/support/nested-runs.ts), and the process
// that gets that id again would take its leftovers for its own.
//
// Every thread of the process works the identity out for itself, so it must come out the same in each. The start time
// is therefore always one the operating system reports, never one a thread computes from its own clock: a value like
// Date.now() - uptime can land either side of a second boundary, and two threads would then name different
// directories, splitting the nested-run slots between them.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

/**
 * `<pid>-<start>`, the same in every thread of the process. Start is the process's start time in clock ticks since
 * boot from /proc; where there's no /proc (macOS), it's the start time `ps` reports, in seconds since the epoch. Where
 * neither can be read, the identity is the bare process id, which every thread still shares.
 */
export function processIdentity(pid = process.pid, procRoot = "/proc"): string {
  try {
    const stat = readFileSync(`${procRoot}/${pid}/stat`, "utf8");
    const start = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
    if (start) return `${pid}-${start}`;
  } catch {
    // no /proc here
  }
  const ps = spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", env: { ...process.env, LC_ALL: "C", TZ: "UTC" } });
  const started = ps.status === 0 ? Date.parse(ps.stdout.trim()) : NaN;
  if (Number.isFinite(started)) return `${pid}-${Math.floor(started / 1000)}`;
  return String(pid);
}
