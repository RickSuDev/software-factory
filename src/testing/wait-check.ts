// The code check for #1211: reads a source file and reports each way it waits for something real other than through
// the shared wait helper for at least LEAST_LIMIT_MS of real time.
//
// - "gives-up-early": the file gives up on a real-time wait after less than 60 seconds: it calls a wait helper with a
//   limit under 60 seconds, loops until a deadline under 60 seconds away (such as Date.now() + 10_000), or races the
//   wait against a sleep or timer of under 60 seconds. A limit counted in a worker's own fake time, such as waitFor()'s
//   `fake` option, is not giving up.
// - "own-helper": the file defines its own wait helper, a function that checks something again and again until it
//   holds or a limit passes.
// - "waits-without-helper": the file waits for something real other than through the shared wait helper, which it
//   imports from a module path ending in `testing/wait.ts`.

export type WaitFinding = { kind: "gives-up-early" | "own-helper" | "waits-without-helper"; line: number; text: string };

/** What the check finds in the file at `path`; none for a file that waits only through the shared helper. */
export function checkWaits(path: string): WaitFinding[] {
  void path;
  throw new Error("checkWaits is not implemented yet");
}
