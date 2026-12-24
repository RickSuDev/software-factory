// #1106: the answers GitHub gave to plain reads, each with its ETag, so a read of the same URL on the same token asks
// again with `If-None-Match` and a 304, which doesn't count against the API limit, is answered from what's remembered.
// Stub: nothing is remembered yet, and etagFetch passes every request through unchanged.

/** At most this many answers are remembered; reading a new URL past it drops the answer used longest ago. */
export const ETAG_ANSWERS = 500;

/** The remembered answers, keyed by token and URL. One serves every GitHub client the factory builds. */
export type EtagCache = { readonly max: number; size(): number };

export function etagCache(max: number = ETAG_ANSWERS): EtagCache {
  return { max, size: () => 0 };
}

/** `fetch`, but asking again with the remembered ETag on a plain read, and answering a 304 from the remembered answer. */
export function etagFetch(_cache: EtagCache, base: typeof fetch = fetch): typeof fetch {
  return base;
}
