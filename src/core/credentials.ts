// #1052: credentials taken out of text the factory hands on, such as a stored transcript's commands in the Retro's
// prompt, and the retro PBIs and comments it files in a repo that may be public.

/** What a removed credential reads as. */
export const REMOVED = "[removed]";

/**
 * The shapes of credential an agent's commands can hold, each with what it becomes: REMOVED, after the shape's only group
 * when it has one. A credential's whole value goes, so the text must be read before it's clipped: a token cut in half no
 * longer matches.
 */
const SHAPES: [RegExp, string][] = [
  // GitHub's tokens: installation, OAuth, user-to-server, personal and refresh, and fine-grained personal tokens. An
  // installation token may be stateless, ghs_<app id>_<JWT>, so the value takes `_`, `.` and `-` as well.
  [/\bgh[pousr]_[A-Za-z0-9._-]{20,}/g, REMOVED],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, REMOVED],
  // Anthropic's API keys.
  [/\bsk-ant-[A-Za-z0-9_-]{10,}/g, REMOVED],
  // A run credential, <uuid>.<generation>.<64 hex>, and a bare run token, 64 hex.
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.\d+\.[0-9a-f]{64}\b/gi, REMOVED],
  [/\b[0-9a-f]{64}\b/gi, REMOVED],
  // An Azure storage connection string's key.
  [/\b(AccountKey=)[^;\s"']+/gi, `$1${REMOVED}`],
  // An Authorization header's value, whatever its scheme.
  [/\b(Authorization:\s*(?:Bearer|Basic|token)\s+)[^\s"']+/gi, `$1${REMOVED}`],
  [/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/g, `$1${REMOVED}`],
  // A password in a URL: scheme://user:password@host. Either part may hold an `@` of its own, since a URL's reader takes
  // the last one before the path as the host's start. Only the scheme's last character is looked at, since matching the
  // whole scheme scans a long run of dotted words to its end again from every word.
  // #1803: a text still arriving can end inside a password after an `@` of its own, so its start is already REMOVED when
  // the rest comes. That rest, up to a later `@`, goes too.
  [/(?<=[a-z0-9+.-]:\/\/)(?:[^\s/:]*:|\[removed\]@)[^\s/]+(?=@)/gi, REMOVED],
];

/** `text` with each credential it holds replaced by REMOVED. */
export function removeCredentials(text: string): string {
  return SHAPES.reduce((t, [shape, as]) => t.replace(shape, as), text);
}

const JSON_ESCAPE = /\\(?:u([0-9a-fA-F]{4})|(["\\/bfnrt]))/g;
const ESCAPED: Record<string, string> = { b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };

/** The most levels of JSON in JSON that are read. Each doubles a run of backslashes, so no real text comes near it. */
const MAX_LEVELS = 16;

/** A text read from another, and where each of its characters starts in that other one, with its end as the last entry. */
type Reading = { text: string; starts: number[] };

/** `reading` with one level of JSON escapes read, or undefined when it holds none. */
function readLevel({ text, starts }: Reading): Reading | undefined {
  const parts: string[] = [];
  const at: number[] = [];
  let from = 0;
  const keepTo = (end: number) => {
    parts.push(text.slice(from, end));
    for (let i = from; i < end; i++) at.push(starts[i]);
  };
  for (const m of text.matchAll(JSON_ESCAPE)) {
    keepTo(m.index);
    parts.push(m[1] ? String.fromCharCode(parseInt(m[1], 16)) : ESCAPED[m[2]] ?? m[2]);
    at.push(starts[m.index]);
    from = m.index + m[0].length;
  }
  if (from === 0) return undefined;
  keepTo(text.length);
  at.push(starts[text.length]);
  return { text: parts.join(""), starts: at };
}

/**
 * Where `text` holds a credential, as it's written and as it reads after each level of JSON escapes: each place's start
 * and end, in order, with those that overlap joined into one.
 */
function credentialSpans(text: string): [number, number][] {
  const spans: [number, number][] = [];
  let reading: Reading | undefined = { text, starts: Array.from({ length: text.length + 1 }, (_, i) => i) };
  for (let level = 0; reading && level <= MAX_LEVELS; level++) {
    for (const [shape] of SHAPES) {
      for (const m of reading.text.matchAll(shape)) {
        spans.push([reading.starts[m.index + (m[1]?.length ?? 0)], reading.starts[m.index + m[0].length]]);
      }
    }
    reading = readLevel(reading);
  }
  spans.sort((a, b) => a[0] - b[0]);
  const joined: [number, number][] = [];
  for (const [start, end] of spans) {
    const last = joined.at(-1);
    if (last && start < last[1]) last[1] = Math.max(last[1], end);
    else joined.push([start, end]);
  }
  return joined;
}

/** `text` with each of `spans` replaced by REMOVED. */
function withoutSpans(text: string, spans: [number, number][]): string {
  let out = "";
  let done = 0;
  for (const [start, end] of spans) {
    out += text.slice(done, start) + REMOVED;
    done = end;
  }
  return out + text.slice(done);
}

/**
 * #1817: `text`, which holds JSON as it was written, with each credential replaced by REMOVED and all else kept as is.
 * The shapes are matched against the text as written and as it reads after each level of escapes, and what any reading
 * shows as a credential goes. One reading isn't enough: `\\n` may be a line break in nested JSON, which ends a URL and
 * lets a token start, or a backslash and an `n`, as in the user name `CORP\nick`.
 */
export function removeCredentialsFromJson(text: string): string {
  return withoutSpans(text, credentialSpans(text));
}

/** What may follow a credential at the end of a text still arriving: nothing, or an escape whose last part is to come. */
const UNFINISHED = /^(?:\\+(?:u[0-9a-fA-F]{0,3})?)?$/;

/**
 * #1803: removeCredentialsFromJson for a text still arriving. A credential that reaches the text's very end stays, since
 * the rest of it may come next, and wouldn't be recognised once its start had gone.
 */
export function removeEndedCredentials(text: string): string {
  const spans = credentialSpans(text);
  const last = spans.at(-1);
  if (last && UNFINISHED.test(text.slice(last[1]))) spans.pop();
  return withoutSpans(text, spans);
}
