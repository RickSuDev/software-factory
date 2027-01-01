// #1560: GitHub reads an `@name` outside code as a mention, so it links and notifies whoever has that login, and the
// factory's texts are full of tags such as `@ac-1` and `@pbi-7`. Every text the factory posts goes through safeMentions
// in the GitHub adapters' client (src/adapters/github/safe-posts.ts), which puts each such name in a code span. A commit
// message has no code spans, so plainMentions takes the `@` off instead, in the commits a cell pushes (src/cell/git.ts)
// and in the squash commit the poller merges a PR with (#1610, src/core/skip-ci.ts).
//
// safeMentions reads just enough of GitHub's Markdown to tell where a name already stands in code, an HTML comment, a
// URL or an email address. That takes knowing where a paragraph, a table cell and a fenced block end, since a code span
// never runs past the first two, and a name after the third is bare again.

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
 * Whether the `@` at `at` in `text` belongs to a word or an email address, so GitHub reads no mention there. Only an
 * ASCII letter or digit makes a word of it by itself. After any other letter, as in `请问@octo`, a name is a mention
 * unless a dotted domain follows, as in `josé@example.com`. An App's address has `[bot]` before its `@`, as in
 * `1+dependabot[bot]@users.noreply.github.com`. `since` is where the last name put in a code span ends. That name is no
 * part of the word, since a code mark will stand after it.
 */
function inWord(text: string, at: number, sign = at, since = 0): boolean {
  const before = text.slice(Math.max(since, at - 8), at);
  return /[A-Za-z0-9]$/.test(before)
    || (/(?:[\p{L}\p{M}\p{N}][_%+-]*|\[bot\])$/u.test(before) && /^@[\w-]+(?:\.[\w-]+)+/.test(text.slice(sign, sign + 260)));
}

/** Where the code span that a run of `length` backticks opens ends, `from` the run's end, or -1 when none closes it. */
function spanEnd(text: string, from: number, length: number): number {
  const run = /`+/g;
  run.lastIndex = from;
  for (let m = run.exec(text); m; m = run.exec(text)) if (m[0].length === length) return run.lastIndex;
  return -1;
}

/**
 * One paragraph, heading, table cell or part of an HTML block, with each bare name in a code span. In an HTML block
 * backticks and link brackets are plain characters, so neither keeps a name from being bare.
 */
function safeParagraph(text: string, html: boolean, keep: Set<string>, seen: string[]): string {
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
    seen.push(name);
    // Backticks would pair up with a stray one or run into one beside them, and mean nothing in an HTML block.
    const element = html || open.size > 0 || text[from - 1] === "`" || text[to] === "`" || (at === from && at > 0);
    out += text.slice(at, from) + (element ? `<code>@${name}</code>` : `\`@${name}\``);
    at = to;
  }
  return out + text.slice(at);
}

/** `line` with each tab as the spaces up to the next multiple of four columns, as Markdown counts it. */
function expandTabs(line: string): string {
  if (!line.includes("\t")) return line;
  let out = "";
  for (const part of line.split(/(\t)/)) out += part === "\t" ? " ".repeat(4 - out.length % 4) : part;
  return out;
}

/** The quote and list marks a line opens with. */
const MARKS = /^(?: *(?:>|(?:[-*+]|\d{1,9}[.)])(?= )) ?)*/;
const MARK = / *(?:>|([-*+]|\d{1,9}[.)])(?=\s|$))/y;
const FENCE = /^(`{3,}(?=[^`]*$)|~{3,})/;
/** A line across the page, and the line that makes a heading of the paragraph above it. */
const RULE = /^(?:(?:- *){3,}|(?:\* *){3,}|(?:_ *){3,})$/;
const UNDERLINE = /^(?:=+|-+)$/;
/** The row under a table's header. Without a `|` or a `:` it would make a heading of the line above it instead. */
const DELIMITERS = /^(?=.*[|:])\|? *:?-+:? *(?:\| *:?-+:? *)*\|?$/;
/** A tag that opens an HTML block, which runs to the next blank line and in which GitHub reads no Markdown. */
const HTML_BLOCK = /^<\/?(?:address|article|aside|blockquote|body|caption|center|col|colgroup|dd|details|dialog|div|dl|dt|figcaption|figure|footer|form|h[1-6]|header|hr|html|iframe|legend|li|main|nav|ol|p|section|summary|table|tbody|td|tfoot|th|thead|tr|ul)(?:[\s/>]|$)/i;
/** Any other tag alone on its line opens one too, where it doesn't go on with a paragraph. */
const LONE_TAG = new RegExp(String.raw`^<(?!(?:pre|script|style|textarea)\b)(?:[a-z][a-z0-9-]*(?:${ATTRIBUTE})*\s*\/?|\/[a-z][a-z0-9-]*\s*)>$`, "i");

/** A tag that opens an HTML block which runs over blank lines, to the line that holds one of the tags in RAW_END. */
const RAW_BLOCK = /^<(?:pre|script|style|textarea)(?:[\s>]|$)/i;
const RAW_END = /<\/(?:pre|script|style|textarea)>/i;

const indentOf = (line: string) => /^ */.exec(line)![0].length;

/** Where each `|` that splits a table row into cells stands in `row`. One after a `\` splits nothing, in code too. */
const splitsOf = (row: string) => [...row.matchAll(/\\[!-\/:-@[-`{-~]|\|/g)].filter((m) => m[0] === "|").map((m) => m.index);

/** How many cells a table row holds. The `|` it may start and end with add none. */
function cellCount(row: string): number {
  const splits = splitsOf(row);
  return splits.length + 1 - (splits[0] === 0 ? 1 : 0) - (splits.length > 1 && splits.at(-1) === row.length - 1 ? 1 : 0);
}

/**
 * The quotes and list items that hold a line: for each quote depth from 0, the columns the text of the list items there
 * starts at, outermost first, counted from the quote's own text.
 */
type Holders = number[][];

/**
 * Reads the quote and list marks of `line`, its tabs expanded, after a line in `holders`. `open` says whether a paragraph
 * is open there, which some list marks can't interrupt.
 */
function readMarks(line: string, holders: Holders, open: boolean) {
  const now = holders.map((c) => [...c]);
  let level = 0;
  /** Where the text of the innermost quote starts, and where the text after the marks read so far does. */
  let start = 0;
  let pos = 0;
  /** Whether the line is outside a quote or list item that held the last one, and whether it opens a new one. */
  let left = false;
  let opened = false;
  let listed = false;
  let empty = false;
  // Leaves the list items whose text starts right of `column`, and gives the column of the innermost one still open.
  const within = (column: number): number => {
    const items = now[level]!;
    while (items.length && items.at(-1)! > column) { items.pop(); left = true; now.length = level + 1; }
    return items.at(-1) ?? 0;
  };
  // Only the end of a line that holds nothing but one kind of mark can be a rule.
  const last = line.trimEnd().at(-1) ?? "";
  let ruleFrom = line.length;
  while (ruleFrom > 0 && (line[ruleFrom - 1] === last || /\s/.test(line[ruleFrom - 1]!))) ruleFrom--;
  while (!empty) {
    MARK.lastIndex = pos;
    const m = MARK.exec(line);
    if (!m) break;
    const lead = pos + indentOf(m[0]) - start;
    const end = pos + m[0].length;
    if (lead > within(lead) + 3) break;
    if (m[1] === undefined) {
      pos = start = end + (line[end] === " " ? 1 : 0);
      level++;
      if (!now[level]) { now[level] = []; opened = true; }
      continue;
    }
    if (pos >= ruleFrom && RULE.test(line.slice(pos).trim())) break;
    const rest = line.slice(end);
    const blank = rest.trim() === "";
    // Only an item with text, numbered 1 if it has a number, can interrupt a paragraph.
    if (open && !left && !opened && level === holders.length - 1 && (blank || (/\d/.test(m[1]) && parseInt(m[1], 10) !== 1))) break;
    const gap = indentOf(rest);
    // Text five or more spaces after the mark is indented code, and the item's text starts one space after the mark.
    const column = end - start + (blank || gap > 4 ? 1 : gap);
    now.length = level + 1;
    now[level]!.push(column);
    opened = listed = true;
    empty = blank;
    pos = start + column;
  }
  const at = pos + indentOf(line.slice(pos)) - start;
  const column = empty ? now[level]!.at(-1)! : within(at);
  if (level < now.length - 1) { left = true; now.length = level + 1; }
  // Four or more columns in, no block but an indented one starts.
  return { holders: now, left, opened, listed, empty, level, column, inBlock: at <= column + 3, body: line.slice(pos).trim() };
}

/** The quotes and the list item that hold a block: how many quotes, and the column of the item's text, 0 for none. */
type Holder = { quotes: number; column: number };

/** `line`, its tabs expanded, without the quote marks of `holder`, or null when it's outside the quotes or list item. */
function restIn(line: string, holder: Holder): string | null {
  const marks = new RegExp(`^(?: *> ?){0,${holder.quotes}}`).exec(line)![0];
  const rest = line.slice(marks.length);
  const inside = (marks.match(/>/g)?.length ?? 0) >= holder.quotes && (rest.trim() === "" || indentOf(rest) >= holder.column);
  return inside ? rest : null;
}

/** `text` made safe as safeMentions says, with each name put in code added to `seen`. */
function rewrite(text: string, keep: Set<string>, seen: string[]): string {
  const lines = text.split(/(?<=\n)/);
  let out = "";
  let paragraph = "";
  // The block around the line: an HTML one that ends at a blank line, one that a RAW_BLOCK tag opened, or a fenced one.
  let html: Holder | null = null;
  let raw: Holder | null = null;
  let fence: Holder & { mark: string } | null = null;
  let comment = false;
  let table = false;
  let holders: Holders = [[]];
  /** Whether the last line was a list mark alone. A blank line after it ends its item. */
  let emptyItem = false;
  const flush = () => { out += safeParagraph(paragraph, html !== null || raw !== null, keep, seen); paragraph = ""; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const flat = expandTabs(line);
    if (fence) {
      const rest = restIn(flat, fence);
      // The block ends with the quote or the list item that holds it, even with no closing fence.
      if (rest !== null) {
        out += line;
        const end = rest.trim();
        if (indentOf(rest) <= fence.column + 3 && end.length >= fence.mark.length && end === fence.mark[0]!.repeat(end.length)) fence = null;
        continue;
      }
      fence = null;
    }
    if (raw) {
      const rest = restIn(flat, raw);
      if (rest !== null) paragraph += line;
      if (rest === null || RAW_END.test(rest)) { flush(); raw = null; }
      if (rest !== null) continue;
    }
    let from = 0;
    if (!comment) {
      if (html) {
        const marks = MARKS.exec(flat)![0];
        const body = flat.slice(marks.length).trim();
        const depth = marks.match(/>/g)?.length ?? 0;
        // Quote, list and fence marks are plain text in an HTML block, which else ends only with the quote or list item
        // that holds it. In the block, a line of only a list mark or one more quote mark isn't blank.
        const blank = body === "" && depth <= html.quotes && !/[^\s>]/.test(marks);
        if (blank || depth < html.quotes || indentOf(flat) < html.column) {
          flush();
          html = null;
        } else if (!body.startsWith("<!--")) {
          paragraph += line;
          continue;
        }
      }
      if (/^[\s>]*$/.test(flat)) {
        flush();
        table = false;
        out += line;
        if (emptyItem) holders.at(-1)!.pop();
        emptyItem = false;
        holders.length = Math.min(holders.length, (flat.match(/>/g)?.length ?? 0) + 1);
        continue;
      }
      if (html) {
        flush();
        comment = true;
      } else {
        const now = readMarks(flat, holders, paragraph !== "");
        const { body, inBlock } = now;
        const mark = inBlock ? FENCE.exec(body)?.[1] : undefined;
        const heading = inBlock && /^#{1,6}(?:\s|$)/.test(body);
        const rule = inBlock && RULE.test(body);
        const block = inBlock && HTML_BLOCK.test(body);
        const rawBlock = inBlock && RAW_BLOCK.test(body);
        comment = inBlock && body.startsWith("<!--");
        const starts = now.opened || mark !== undefined || heading || rule || block || rawBlock || comment;
        // A paragraph goes on in a line that leaves its quote or list item and starts nothing new.
        if (paragraph !== "" && now.left && !starts) { paragraph += line; continue; }
        if (now.left || starts) { flush(); table = false; }
        holders = now.holders;
        emptyItem = now.empty;
        if (now.empty) { out += line; continue; }
        if (mark) {
          fence = { mark, quotes: now.level, column: now.column };
          out += line;
          continue;
        }
        if (rawBlock) {
          raw = { quotes: now.level, column: now.column };
          paragraph = line;
          if (RAW_END.test(body)) { flush(); raw = null; }
          continue;
        }
        if (!comment) {
          if (block || (inBlock && paragraph === "" && !table && LONE_TAG.test(body))) {
            // In a quote, where it isn't clear which list item holds the block, it's taken to run to the blank line.
            html = { quotes: now.level, column: now.level === 0 ? now.column : 0 };
            paragraph = line;
            continue;
          }
          if (!table && inBlock && /^[\s>|:-]+$/.test(lines[i + 1] ?? "")) {
            const next = readMarks(expandTabs(lines[i + 1]!), holders, true);
            if (!next.left && !next.opened && next.inBlock && DELIMITERS.test(next.body) && cellCount(next.body) === cellCount(body)) {
              flush();
              table = true;
            }
          }
          if (table) {
            // GitHub splits a row into its cells before it reads any code span, so none runs from one cell to the next.
            let at = 0;
            for (const to of [...splitsOf(line), line.length]) {
              out += safeParagraph(line.slice(at, to), false, keep, seen);
              at = to;
            }
            continue;
          }
          // With no paragraph to go on with, a line this far in is indented code, and no code span runs out of it.
          const indented = paragraph === "" && !inBlock;
          paragraph += line;
          if (indented || heading || rule || (inBlock && UNDERLINE.test(body))) flush();
          continue;
        }
      }
      from = line.indexOf("<!--") + 4;
    }
    // An HTML comment that opens a line runs to its end over blank lines, and the rest of its last line is HTML too.
    const end = line.indexOf("-->", from);
    if (end < 0) { out += line; continue; }
    comment = false;
    out += line.slice(0, end + 3) + safeParagraph(line.slice(end + 3), true, keep, seen);
  }
  flush();
  return out;
}

/**
 * `text` with each name GitHub would read as a mention in a code span, as `@ac-1`. One already in a code span, a fenced
 * block or an HTML comment stays as it was, and so do email addresses and URLs, so a text that went through it once comes
 * back unchanged. A login in `mentions` is one the factory means to mention, so it stays bare.
 */
export function safeMentions(text: string, mentions: string[] = []): string {
  return text.includes("@") ? rewrite(text, new Set(mentions.map((l) => l.toLowerCase())), []) : text;
}

/** The names `text` mentions: those safeMentions would put in code. */
export function mentionsIn(text: string): string[] {
  const seen: string[] = [];
  if (text.includes("@")) rewrite(text, new Set(), seen);
  return seen;
}

const ONLY_NAME = new RegExp(`^@${NAME}$`);

/** Whether `text` is an `@name` and nothing else, as the text of a code span that safeMentions adds is. */
export const isOnlyName = (text: string): boolean => ONLY_NAME.test(text);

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

/** A code span on one line: a run of backticks, up to the next run of the same length. */
const LINE_SPAN = /(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)/g;

/** Whether a commit message, or a PR's title, holds a name plainMentions would change outside backticks (#1610). */
export function holdsBareMention(message: string): boolean {
  if (!message.includes("@")) return false;
  const bare = message.replace(LINE_SPAN, "``");
  return plainMentions(bare) !== bare;
}
