// What a function logs with console.error itself, as opposed to what anything else in the same process logs while it
// runs (#1194). A scenario step that fails on errors logged during a scheduler tick caught every console.error in the
// test process, so a leftover timer from an earlier scenario, logging on its own, failed the step at random. Here an
// error counts only when it's logged in the function's own async context: its awaits, and the timers and promises it
// starts. A timer started before the function, from elsewhere, keeps the context it was made in and isn't counted.
import { AsyncLocalStorage } from "node:async_hooks";

const own = new AsyncLocalStorage<string[]>();

const line = (args: unknown[]) => args.map((a) => (a instanceof Error ? a.stack ?? a.message : String(a))).join(" ");

/** Runs `fn`, passing every console.error on as before, and returns the errors `fn` itself logged. */
export async function ownErrors<T>(fn: () => Promise<T>): Promise<{ result: T; errors: string[] }> {
  const errors: string[] = [];
  const logError = console.error;
  console.error = (...args: unknown[]) => {
    const mine = own.getStore();
    if (mine === errors) errors.push(line(args));
    logError(...args);
  };
  try {
    const result = await own.run(errors, fn);
    return { result, errors };
  } finally {
    console.error = logError;
  }
}
