// #1052: credentials taken out of text the factory hands on, such as a stored transcript's commands in the Retro's
// prompt, and the retro PBIs and comments it files in a repo that may be public.

/** What a removed credential reads as. */
export const REMOVED = "[removed]";

/**
 * Where a credential may start: at a word's start, or right after a JSON escape. In JSON text a line break before a token
 * reads as `\n`, which leaves the token against an `n`, where `\b` alone doesn't match (#1803).
 */
const START = String.raw`(?:\b|(?<=\\(?:[bfnrt]|u[0-9a-fA-F]{4})))`;
/** A shape whose match begins at START. */
const from = (shape: RegExp) => new RegExp(START + shape.source, shape.flags);

/**
 * The shapes of credential an agent's commands can hold, each with what it becomes. A credential's whole value goes, so
 * the text must be read before it's clipped: a token cut in half no longer matches.
 */
const SHAPES: [RegExp, string][] = [
  // GitHub's tokens: installation, OAuth, user-to-server, personal and refresh, and fine-grained personal tokens. An
  // installation token may be stateless, ghs_<app id>_<JWT>, so the value takes `_`, `.` and `-` as well.
  [from(/gh[pousr]_[A-Za-z0-9._-]{20,}/g), REMOVED],
  [from(/github_pat_[A-Za-z0-9_]{20,}/g), REMOVED],
  // Anthropic's API keys.
  [from(/sk-ant-[A-Za-z0-9_-]{10,}/g), REMOVED],
  // A run credential, <uuid>.<generation>.<64 hex>, and a bare run token, 64 hex.
  [from(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.\d+\.[0-9a-f]{64}\b/gi), REMOVED],
  [from(/[0-9a-f]{64}\b/gi), REMOVED],
  // An Azure storage connection string's key.
  [from(/(AccountKey=)[^;\s"']+/gi), `$1${REMOVED}`],
  // An Authorization header's value, whatever its scheme.
  [from(/(Authorization:\s*(?:Bearer|Basic|token)\s+)[^\s"']+/gi), `$1${REMOVED}`],
  [from(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/g), `$1${REMOVED}`],
  // A password in a URL: scheme://user:password@host. Either part may hold an `@` of its own, since a URL's reader takes
  // the last one before the path as the host's start. Only the scheme's last character is looked at, since matching the
  // whole scheme scans a long run of dotted words to its end again from every word. JSON may write each slash as `\/`.
  // #1803: a text still arriving can end inside a password after an `@` of its own, so its start is already REMOVED when
  // the rest comes. That rest, up to a later `@`, goes too.
  [/(?<=[a-z0-9+.-]:(?:\\?\/){2})(?:[^\s/:]*:|\[removed\]@)[^\s/]+@/gi, `${REMOVED}@`],
];

/** `text` with each credential it holds replaced by REMOVED. */
export function removeCredentials(text: string): string {
  return SHAPES.reduce((t, [shape, as]) => t.replace(shape, as), text);
}

/**
 * #1803: removeCredentials for a text still arriving. A credential that reaches the text's very end stays, since the
 * rest of it may come next, and wouldn't be recognised once its start had gone.
 */
export function removeEndedCredentials(text: string): string {
  return SHAPES.reduce((t, [shape, as]) => t.replace(shape, (match: string, ...rest: unknown[]) => {
    // `rest` is the shape's group, when it has one, then the match's offset and the whole text.
    const at = rest.at(-2) as number;
    return at + match.length === t.length ? match : as.replace("$1", () => String(rest[0]));
  }), text);
}
