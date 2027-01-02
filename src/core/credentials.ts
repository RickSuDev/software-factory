// #1052: credentials taken out of text the factory hands on, such as a stored transcript's commands in the Retro's
// prompt, and the retro PBIs and comments it files in a repo that may be public.

/** What a removed credential reads as. */
export const REMOVED = "[removed]";

/**
 * The shapes of credential an agent's commands can hold, each with what it becomes. A credential's whole value goes, so
 * the text must be read before it's clipped: a token cut in half no longer matches.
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
  [/(?<=[a-z0-9+.-]:\/\/)[^\s/:]*:[^\s/]+@/gi, `${REMOVED}@`],
];

/** `text` with each credential it holds replaced by REMOVED. */
export function removeCredentials(text: string): string {
  return SHAPES.reduce((t, [shape, as]) => t.replace(shape, as), text);
}

/** A JSON escape at any depth of nesting, or a run of backslashes that starts none, or else one UTF-16 unit. */
const JSON_UNIT = /\\+(?:u[0-9a-fA-F]{4}|["/bfnrt])?|[^]/g;
const ESCAPED: Record<string, string> = { b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };

/** The one character a JSON_UNIT match stands for. */
function readUnit(unit: string): string {
  if (unit[0] !== "\\") return unit;
  const escape = unit.replace(/^\\+/, "");
  if (escape.length === 5) return String.fromCharCode(parseInt(escape.slice(1), 16));
  return ESCAPED[escape] ?? (escape || "\\");
}

/**
 * #1817: `text`, which holds JSON as it was written, with each credential replaced by REMOVED and all else kept as is.
 * The shapes are matched against what the escapes stand for: in the raw text, a token after a line break stands against
 * the `n` of `\n`, where no shape's `\b` matches.
 */
export function removeCredentialsFromJson(text: string): string {
  return SHAPES.reduce((t, [shape, as]) => {
    // Each unit reads as one character, so a match's place in `read` is its place in `units`.
    const units = t.match(JSON_UNIT) ?? [];
    const read = units.map(readUnit).join("");
    const out: string[] = [];
    let from = 0;
    for (const m of read.matchAll(shape)) {
      // A shape's only group is the lead its replacement keeps as `$1`.
      out.push(units.slice(from, m.index + (m[1]?.length ?? 0)).join(""), as.replace("$1", ""));
      from = m.index + m[0].length;
    }
    return out.length === 0 ? t : out.join("") + units.slice(from).join("");
  }, text);
}
