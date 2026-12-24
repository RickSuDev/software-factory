// #1106: the answers GitHub gave to plain reads, each with its ETag, so a read of the same URL on the same token asks
// again with `If-None-Match` and a 304, which doesn't count against the API limit, is answered from what's remembered.
// Only a GET is asked again: a POST, PUT, PATCH or DELETE, and GraphQL, which is a POST, go out as the caller sent them
// and are never remembered. An answer is keyed by the request's Authorization header (hashed, so no token is held) and
// its URL, so an answer remembered for one installation or token is never sent, nor its ETag, for another.
import { createHash } from "node:crypto";

/** At most this many answers are remembered; reading a new URL past it drops the answer used longest ago. */
export const ETAG_ANSWERS = 500;

/** The worker prints this as it starts (src/worker/start-lines/1106.ts). */
export const ETAG_LINE = `GitHub reads ask again with the last answer's ETag: up to ${ETAG_ANSWERS} answers remembered, one per token and URL, a 304 answered from the remembered one`;

type Answer = { etag: string; status: number; statusText: string; headers: [string, string][]; body: ArrayBuffer };

/** The remembered answers, keyed by token and URL. One serves every GitHub client the factory builds. */
export type EtagCache = {
  readonly max: number;
  size(): number;
  /** The answer remembered under `key`, now counted as used most recently. */
  get(key: string): Answer | undefined;
  /** Remember `answer` under `key`, dropping the answer used longest ago past `max`. */
  set(key: string, answer: Answer): void;
};

export function etagCache(max: number = ETAG_ANSWERS): EtagCache {
  // A Map keeps insertion order, so deleting and setting a key on use keeps the one used longest ago first.
  const answers = new Map<string, Answer>();
  return {
    max,
    size: () => answers.size,
    get(key) {
      const a = answers.get(key);
      if (a) {
        answers.delete(key);
        answers.set(key, a);
      }
      return a;
    },
    set(key, answer) {
      answers.delete(key);
      answers.set(key, answer);
      while (answers.size > max) answers.delete(answers.keys().next().value!);
    },
  };
}

function requestParts(input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) {
  const req = input instanceof Request ? input : null;
  const url = req ? req.url : String(input);
  const method = (init?.method ?? req?.method ?? "GET").toUpperCase();
  const headers = new Headers(req?.headers);
  new Headers(init?.headers).forEach((v, k) => headers.set(k, v));
  return { url, method, headers };
}

const keyOf = (auth: string, url: string) => `${createHash("sha256").update(auth).digest("hex")} ${url}`;

function fromAnswer(a: Answer, url: string): Response {
  const res = new Response(a.body.slice(0), { status: a.status, statusText: a.statusText, headers: a.headers });
  Object.defineProperty(res, "url", { value: url });
  return res;
}

/** `fetch`, but asking again with the remembered ETag on a plain read, and answering a 304 from the remembered answer. */
export function etagFetch(cache: EtagCache, base: typeof fetch = fetch): typeof fetch {
  const wrapped = async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const { url, method, headers } = requestParts(input, init);
    // A read the caller already asks conditionally is theirs to answer.
    if (method !== "GET" || headers.has("if-none-match")) return base(input, init);
    const key = keyOf(headers.get("authorization") ?? "", url);
    const known = cache.get(key);
    if (known) headers.set("if-none-match", known.etag);
    const res = await base(input, { ...init, method, headers });
    // A 304 to a read that sent no remembered ETag passes through as GitHub sent it: it is never filled with an answer
    // remembered for another token or URL.
    if (res.status === 304 && known) return fromAnswer(known, res.url || url);
    const etag = res.headers.get("etag");
    if (res.status !== 200 || !etag) return res;
    const body = await res.arrayBuffer();
    const answer: Answer = { etag, status: res.status, statusText: res.statusText, headers: [...res.headers], body };
    cache.set(key, answer);
    return fromAnswer(answer, res.url || url);
  };
  return wrapped as typeof fetch;
}
