// A `node --test` reporter for #1636's scenarios: one line of JSON for each test that ended, with why it failed, so a
// step reads a failure's own message and not the test's title.
type Failure = { message?: string; cause?: unknown };
type Event = { type: string; data: { name: string; skip?: unknown; todo?: unknown; details?: { error?: Failure } } };

/** A test that ended, as the steps read it. */
export type Ended = { name: string; passed: boolean; leftOut: boolean; message: string };

/** An error's message and its causes'. The runner wraps what a test threw as its own error's cause. */
function messages(error: unknown): string {
  if (typeof error !== "object" || error === null) return error === undefined ? "" : String(error);
  const { message, cause } = error as Failure;
  return [message ?? "", messages(cause)].filter(Boolean).join("\n");
}

export default async function* reporter(source: AsyncIterable<Event>): AsyncGenerator<string> {
  for await (const { type, data } of source) {
    if (type !== "test:pass" && type !== "test:fail") continue;
    const ended: Ended = {
      name: data.name,
      passed: type === "test:pass",
      leftOut: Boolean(data.skip) || Boolean(data.todo),
      message: messages(data.details?.error),
    };
    yield `${JSON.stringify(ended)}\n`;
  }
}
