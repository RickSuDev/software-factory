// #1560: GitHub reads an `@name` outside code as a mention, so it links and notifies whoever has that login, and the
// factory's texts are full of tags such as `@ac-1` and `@pbi-7`. Every text the factory posts goes through safeMentions
// in the GitHub adapters' client (src/adapters/github/safe-posts.ts), which puts each such name in a code span. A commit
// message has no code spans, so plainMentions takes the `@` off instead, in the commits a cell pushes (src/cell/git.ts).
//
// safeMentions reads just enough of GitHub's Markdown to tell where a name already stands in code, an HTML comment, a
// URL or an email address. Where it can't be sure two parts belong to one paragraph, it takes them as two, since the
// worst that does is show a code mark too many, while the other way round could leave a name bare.

/** A login, or an org's team or npm scope with the name after it: `ac-1`, `acme/core-team`, `types/node`. */
const NAME = String.raw`[A-Za-z0-9](?:[\w-]*[A-Za-z0-9-])?(?:\/[A-Za-z0-9](?:[\w.-]*[A-Za-z0-9])?)?`;
const URL_TEXT = String.raw`(?<![A-Za-z0-9+.-])(?:[A-Za-z][A-Za-z0-9+.-]{0,30}:\/\/|www\.)[^\s<>|\`]*`;
const ATTRIBUTE = String.raw`\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>\`]+))?`;

/** The parts of a paragraph that matter here, in the order they're tried at each place. */
const PART = new RegExp([
  String.raw`(?<skip>\\[!-\/:-?[-\`{-~]`, // an escaped mark, but `\@`, which still shows as an @
  String.raw`<!--[\s\S]*?-->`,
  String.raw`<(?<el>code|pre)\b[^<>]*>[\s\S]*?<\/\k<el>>`,
  String.raw`<\/?[A-Za-z][A-Za-z0-9-]*(?:${ATTRIBUTE})*\s*\/?>`,
  String.raw`<[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*>`,
  String.raw`${URL_TEXT})`,
  String.raw`(?<target>\]\((?:<[^<>\n]*>|[^\s()<>]*(?:\([^\s()]*\)[^\s()<>]*)*)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\))`,
  "(?<ticks>`+)",
  String.raw`\\?@(?<name>${NAME})`,
].join("|"), "g");

/**
 * Whether the `@` at `at` in `text` belongs to a word or an email address, so GitHub reads no mention there. `since` is
 * where the last name put in a code span ends. That name is no part of the word, since a code mark will stand after it.
 */
function inWord(text: string, at: number, sign = at, since = 0): boolean {
  const before = text.slice(Math.max(since, at - 8), at);
  return /[\p{L}\p{N}]$/u.test(before)
    || (/[\p{L}\p{N}][_%+-]+$/u.test(before) && /^@[\w-]+(?:\.[\w-]+)+/.test(text.slice(sign, sign + 260)));
}

/** Where the code span that a run of `length` backticks opens ends, `from` the run's end, or -1 when none closes it. */
function spanEnd(text: string, from: number, length: number): number {
  const run = /`+/g;
  run.lastIndex = from;
  for (let m = run.exec(text); m; m = run.exec(text)) if (m[0].length === length) return run.lastIndex;
  return -1;
}

/**
 * One paragraph, list item, heading or part of an HTML block, with each bare name in a code span. In an HTML block
 * backticks and link brackets are plain characters, so neither keeps a name from being bare.
 */
function safeParagraph(text: string, html: boolean, keep: Set<string>): string {
  if (!text.includes("@")) return text;
  const found: { from: number; to: number; name: string }[] = [];
  /** Lengths of runs that nothing closed, which no later run of that length can close either. */
  const open = new Set<number>();
  PART.lastIndex = 0;
  for (let m = PART.exec(text); m; m = PART.exec(text)) {
    const { target, ticks, name } = m.groups!;
    if (html && (ticks || target)) {
      if (target) PART.lastIndex = m.index + 2;
    } else if (ticks) {
      const end = open.has(ticks.length) ? -1 : spanEnd(text, PART.lastIndex, ticks.length);
      if (end < 0) open.add(ticks.length);
      else PART.lastIndex = end;
    } else if (target) {
      // Without a `[` before it, it's no link, so what's in the brackets is text.
      if (!text.slice(0, m.index).includes("[")) PART.lastIndex = m.index + 2;
    } else if (name && !inWord(text, m.index, PART.lastIndex - name.length - 1, found.at(-1)?.to) && !keep.has(name.toLowerCase())) {
      found.push({ from: m.index, to: PART.lastIndex, name });
    }
  }
  let out = "";
  let at = 0;
  for (const { from, to, name } of found) {
    // Backticks would pair up with a stray one or run into one beside them, and mean nothing in an HTML block.
    const element = html || open.size > 0 || text[from - 1] === "`" || text[to] === "`" || (at === from && at > 0);
    out += text.slice(at, from) + (element ? `<code>@${name}</code>` : `\`@${name}\``);
    at = to;
  }
  return out + text.slice(at);
}

/** The quote and list marks a line opens with. */
const MARKS = /^(?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t]))[ \t]?)*/;
const QUOTE = /[ \t]*>[ \t]?/g;
const FENCE = /^(`{3,}(?=[^`]*$)|~{3,})/;
/** A tag that opens an HTML block, which runs to the next blank line and in which GitHub reads no Markdown. */
const HTML_BLOCK = /^<\/?(?:address|article|aside|blockquote|body|caption|center|col|colgroup|dd|details|dialog|div|dl|dt|figcaption|figure|footer|form|h[1-6]|header|hr|html|iframe|legend|li|main|nav|ol|p|section|summary|table|tbody|td|tfoot|th|thead|tr|ul)(?:[\s/>]|$)/i;
/** Any other tag alone on its line opens one too, where it doesn't go on with a paragraph. */
const LONE_TAG = new RegExp(String.raw`^<(?!(?:pre|script|style|textarea)\b)(?:[a-z][a-z0-9-]*(?:${ATTRIBUTE})*\s*\/?|\/[a-z][a-z0-9-]*\s*)>$`, "i");

const indentOf = (line: string) => /^[ \t]*/.exec(line)![0].length;

/**
 * `text` with each name GitHub would read as a mention in a code span, as `@ac-1`. One already in a code span, a fenced
 * block or an HTML comment stays as it was, and so do email addresses and URLs, so a text that went through it once comes
 * back unchanged. A login in `mentions` is one the factory means to mention, so it stays bare.
 */
export function safeMentions(text: string, mentions: string[] = []): string {
  if (!text.includes("@")) return text;
  const keep = new Set(mentions.map((l) => l.toLowerCase()));
  const lines = text.split(/(?<=\n)/);
  let out = "";
  let paragraph = "";
  // The HTML block around the line: how many quotes hold it, and the column of the list item that does, 0 for none.
  let html: { quotes: number; column: number } | null = null;
  const flush = () => { out += safeParagraph(paragraph, html !== null, keep); paragraph = ""; };
  let fence: { mark: string; quotes: number; column: number } | null = null;
  let comment = false;
  let quotes = 0;
  // The column the text of the list item around the line starts at, 0 outside a list.
  let column = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (fence) {
      const marks = new RegExp(`^(?:[ \\t]*>[ \\t]?){0,${fence.quotes}}`).exec(line)![0];
      const rest = line.slice(marks.length);
      const blank = rest.trim() === "";
      // The block ends with the quote or the list item that holds it, even with no closing fence.
      if ((marks.match(/>/g)?.length ?? 0) >= fence.quotes && (blank || indentOf(rest) >= fence.column)) {
        out += line;
        const end = rest.trim();
        if (indentOf(rest) <= fence.column + 3 && end.length >= fence.mark.length && end === fence.mark[0]!.repeat(end.length)) fence = null;
        continue;
      }
      fence = null;
    }
    let from = 0;
    if (!comment) {
      const marks = MARKS.exec(line)![0];
      const rest = line.slice(marks.length);
      const body = rest.trim();
      const depth = marks.match(/>/g)?.length ?? 0;
      // Quote, list and fence marks are plain text in an HTML block, which else ends only with the quote or list item
      // that holds it. A tab counts as the most columns it can take, so the block isn't ended too early.
      if (html && (depth < html.quotes || /^[ \t]*/.exec(line)![0].replace(/\t/g, "    ").length < html.column)) { flush(); html = null; }
      // In the block, a line of only a list mark or one more quote mark isn't blank.
      if (body === "" && !(html && (depth > html.quotes || /[^\s>]/.test(marks)))) {
        flush();
        html = null;
        out += line;
        continue;
      }
      if (html && !body.startsWith("<!--")) { paragraph += line; continue; }
      const own = marks.replace(QUOTE, "");
      const listed = own.trim() !== "";
      const at = own.length + indentOf(rest);
      const inBlock = at <= (listed ? own.length : column) + 3;
      const within = listed || at >= column;
      if (!html) {
        column = listed ? at : Math.min(column, at);
        if (depth !== quotes) flush();
        quotes = depth;
      }
      const mark = inBlock && !html ? FENCE.exec(body)?.[1] : undefined;
      if (mark) {
        flush();
        fence = { mark, quotes: depth, column };
        out += line;
        continue;
      }
      if ((inBlock || html) && body.startsWith("<!--")) {
        flush();
        comment = true;
        from = line.indexOf("<!--") + 4;
      } else {
        const heading = /^#{1,6}[ \t]/.test(body);
        if (listed || heading || body.startsWith("|")) flush();
        if (HTML_BLOCK.test(body) || (paragraph === "" && LONE_TAG.test(body))) {
          flush();
          // Where it isn't clear which list item or quote mark holds the block, it's taken to run to the blank line.
          html = { quotes: depth, column: within && depth === 0 ? column : 0 };
        }
        paragraph += line;
        if (heading) flush();
        continue;
      }
    }
    // An HTML comment that opens a line runs to its end over blank lines, and the rest of its last line is HTML too.
    const end = line.indexOf("-->", from);
    if (end < 0) { out += line; continue; }
    comment = false;
    out += line.slice(0, end + 3) + safeParagraph(line.slice(end + 3), true, keep);
  }
  flush();
  return out;
}

const COMMIT_PART = new RegExp(`${URL_TEXT}|@+(${NAME})`, "g");

/**
 * A commit message with the `@` off each name GitHub would read as a mention, so "@ac-1" reads "ac-1". Email addresses,
 * URLs and `Co-Authored-By` lines stay as they were.
 */
export function plainMentions(message: string): string {
  if (!message.includes("@")) return message;
  return message.split("\n").map((line) => /^\s*co-authored-by:/i.test(line) ? line
    : line.replace(COMMIT_PART, (all: string, name: string | undefined, at: number) => name === undefined || inWord(line, at) ? all : name)).join("\n");
}
