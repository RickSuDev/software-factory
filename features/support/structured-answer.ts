// #1714: a fake agent that answers as the real runAgent does when its call asks for a structured answer: the text it
// ends with is the answer's summary, and the other two fields hold nothing. One that gives its own `answer`, and one
// whose call failed, keep what they gave.
export function answers<A, R>(agent: (a: A) => Promise<R>): (a: A) => Promise<R> {
  return async (a) => {
    const r = await agent(a) as R & { ok?: boolean; text?: string; answer?: unknown };
    if (!(a as { answerSchema?: unknown }).answerSchema || !r || "answer" in r) return r;
    return { ...r, answer: r.ok === false ? null : { summary: r.text ?? "", couldNotReadResults: null, question: null } };
  };
}
