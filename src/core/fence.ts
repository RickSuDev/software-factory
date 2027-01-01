/**
 * `data` in a Markdown code fence longer than any backtick run inside it, so nothing in the data can close the fence
 * and pass as prompt. For any untrusted text a model must read as data: an item's body, an agent's diff.
 */
export function fenced(data: string, lang = ""): string {
  const fence = "`".repeat(Math.max(3, ...[...data.matchAll(/`+/g)].map((x) => x[0].length + 1)));
  return `${fence}${lang}\n${data}\n${fence}`;
}

/**
 * One line of text, such as a test's name or a path, as GitHub shows it without acting on it: in a code span, so an `@name` in it mentions no one and a `#12`
 * links nothing. The span's fence is one backtick longer than any run of backticks in the text.
 */
export function codeSpan(text: string): string {
  const fence = "`".repeat(Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length)) + 1);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}
