// A reporter for `node --test` (#652): one line of JSON for each test that ended, with the message of what it threw.
type Ended = { name: string; skip?: string | boolean; todo?: string | boolean; details: { type?: string; error?: Error } };
type Event = { type: string; data: unknown };

export default async function* results(events: AsyncIterable<Event>): AsyncGenerator<string> {
  for await (const { type, data } of events) {
    if (type !== "test:pass" && type !== "test:fail") continue;
    const { name, skip, todo, details } = data as Ended;
    if (details.type === "suite") continue;
    // node:test wraps what a test threw in an error of its own, as its cause.
    const thrown = details.error?.cause ?? details.error;
    yield `${JSON.stringify({
      name, passed: type === "test:pass", skipped: Boolean(skip) || Boolean(todo),
      message: thrown instanceof Error ? thrown.message : String(thrown ?? ""),
    })}\n`;
  }
}
