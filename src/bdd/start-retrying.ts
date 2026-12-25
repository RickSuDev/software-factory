// Starting a test step's server on a port the step picked, and on another when that one is taken (PBI 1198). A step
// picks a free port and then starts its server on it. In between, another program can take the port, and the
// server's start fails with EADDRINUSE. startRetrying then picks another port and starts it there, 5 ports at most,
// and when every one was taken it fails saying the port was in use. Any other failure fails at once with its own
// reason. src/bdd/start-on-port.ts does the same for a server a scenario runs as a child process and watches by its
// output. This one is for a start that resolves once the server listens, or rejects with why it couldn't.

/** At most this many ports per server start. */
export const TRIES = 5;

/** Whether an error says the server couldn't listen because its port was taken. */
export const portTaken = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === "EADDRINUSE";

export type StartRetryingOptions<T> = {
  /** What the failure calls the server, such as "the API". */
  name: string;
  /** Picks the port for the next try. The try is 1 for the first port. */
  pick: (attempt: number) => Promise<number>;
  /** Starts the server on `port`. Rejects with code EADDRINUSE when the port is taken. */
  start: (port: number, attempt: number) => Promise<T>;
  /** How many ports to try before giving up. TRIES unless set. */
  tries?: number;
};

/** Starts the server, moving to another picked port each time its port is taken, and gives back where it started. */
export async function startRetrying<T>(o: StartRetryingOptions<T>): Promise<{ value: T; port: number }> {
  const tries = o.tries ?? TRIES;
  const taken: number[] = [];
  let last: unknown;
  for (let attempt = 1; attempt <= tries; attempt++) {
    const port = await o.pick(attempt);
    try {
      return { value: await o.start(port, attempt), port };
    } catch (e) {
      if (!portTaken(e)) throw e;
      taken.push(port);
      last = e;
    }
  }
  const why = String((last as Error)?.message ?? last);
  throw Object.assign(
    new Error(`${o.name} couldn't start: its port was in use on each of the ${tries} ports it tried (${taken.join(", ")}). The last said: ${why}`),
    { code: "EADDRINUSE", cause: last },
  );
}
