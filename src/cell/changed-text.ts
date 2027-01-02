// #1713: which sentences of an item's approved Before and After texts have changed on `main` since. Plain code, no AI call.
//
// A sentence has changed when `main` held it earlier, in the spec section or policy file its heading names, and no longer
// does, unless the Before quotes the wording `main` holds in its place now, or has moved elsewhere: that one the item replaces on purpose. Each
// text is read as prose, so markup and line breaks don't count. What stands in its place comes from lining up the
// newest version of `main` that held the sentence with what `main` holds now.
import { execFile } from "node:child_process";
import { htmlSentences, isRulesFile, markdownSentences, placeSource, quotedAt, SPEC_PATH } from "../gate/rule-changes.ts";
import { approvedEntries } from "./approved-text.ts";
import type { ApprovedEntry, ChangedText } from "./approved-text.ts";

/** A file's versions on `main`, newest first, the first being what `main` holds now. Null is a version where it was deleted. */
export type Versions = (path: string) => AsyncIterable<string | null>;

const holds = (text: string, quote: string) => quotedAt(text, quote) >= 0;
const unique = <T>(xs: T[]) => [...new Set(xs)];
/** Whether `quote` is one of `sentences`, or a run of them whole, as when a list is quoted on one line. */
const holdsWhole = (sentences: string[], quote: string) => sentences.some((_, i) => {
  let rest = quote;
  for (let k = i; k < sentences.length && rest.startsWith(sentences[k]!); k++) {
    rest = rest.slice(sentences[k]!.length);
    if (!rest) return true;
    if (rest[0] !== " ") return false;
    rest = rest.slice(1);
  }
  return false;
});

/**
 * An entry as it's compared: its sentences not yet settled, those of them `main` holds now only as part of a longer
 * sentence, what `main` holds now, and what was found.
 */
type Compared = { entry: ApprovedEntry; before: string[]; pending: string[]; partly: Set<string>; now: string[]; seen: string | null; found: Map<string, string | null> };

/** The approved sentences of `body` that have changed on `main`, one entry per heading that has any, in the section's order. */
export async function changedApprovedText(body: string | undefined, versions: Versions): Promise<ChangedText[]> {
  const all: Compared[] = [];
  const byPath = new Map<string, Compared[]>();
  for (const entry of approvedEntries(body)) {
    const path = entry.change.place.kind === "spec" ? SPEC_PATH : entry.change.place.path;
    if (!isRulesFile(path)) continue;
    const before = markdownSentences(entry.before ?? "");
    const c: Compared = { entry, before, pending: unique([...before, ...markdownSentences(entry.text)]), partly: new Set(), now: [], seen: null, found: new Map() };
    all.push(c);
    byPath.set(path, [...(byPath.get(path) ?? []), c]);
  }
  for (const [path, entries] of byPath) {
    let newest = true;
    for await (const source of versions(path)) {
      for (const c of entries) settle(c, source, newest);
      newest = false;
      if (entries.every((c) => !c.pending.length)) break;
    }
  }
  return all.map((c) => {
    const sentences = unique([...c.before, ...markdownSentences(c.entry.text)]).filter((s) => c.found.has(s)).map((s) => ({ approved: s, current: c.found.get(s)! }));
    return { label: c.entry.label, place: c.entry.change.place, sentences };
  }).filter((c) => c.sentences.length);
}

/** Reads one version of the entry's file: `newest` is what `main` holds now, and any other settles each pending sentence it holds. */
function settle(c: Compared, source: string | null, newest: boolean): void {
  if (!c.pending.length) return;
  const { place } = c.entry.change;
  const part = source === null ? null : placeSource(source, place);
  // Most commits to the spec leave a section as it was, so a part read already isn't read again.
  if (part === null || part === c.seen) return;
  c.seen = part;
  const held = place.kind === "spec" ? htmlSentences(part) : markdownSentences(part);
  const text = held.join(" ");
  if (newest) {
    c.now = held;
    // A sentence may have grown on `main`, which then still holds its words: at its front, as with a condition put before
    // "CI runs it.", or at its end when it has no full stop, as a list item. It's a changed sentence only if an earlier
    // version held it whole, since the approved text may quote a part of a sentence.
    c.partly = new Set(c.pending.filter((s) => holds(text, s) && !holdsWhole(held, s)));
  }
  const here = c.pending.filter((s) => (c.partly.has(s) ? holdsWhole(held, s) : holds(text, s)));
  c.pending = c.pending.filter((s) => !here.includes(s));
  if (newest) return;
  if (!here.length) return;
  const line = lineUp(held, c.now);
  for (const s of here) {
    const places = placesNow(held, c.now, line, s);
    // The Before quotes a sentence of `main` whole, or a part of it this version didn't hold.
    const quoted = (m: string) => holds(c.before.join(" "), m) || c.before.some((b) => holds(m, b) && !holds(text, b));
    // A longer sentence that's new and holds this one whole is its rewording, wherever it stands and however much it adds.
    const grown = places.some((p) => p.main.some((m) => holds(m, s))) ? [] : c.now.filter((m) => holds(m, s) && !held.includes(m));
    const wordings = unique(grown.length ? grown : places.map((p) => p.wording));
    const onPurpose = (places.length > 0 && places.every((p) => p.main.some(quoted))) || grown.some(quoted)
      || quotedElsewhere(held, c.now, line, s, wordings, quoted);
    if (!onPurpose) c.found.set(s, wordings.join(" ") || null);
  }
}

const wordList = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const wordsOf = (s: string) => new Set(wordList(s));
const shared = (a: Set<string>, b: Set<string>) => { let n = 0; for (const w of a) if (b.has(w)) n++; return n; };
/** How alike two sentences' words are, from 0 to 1. */
const alike = (a: Set<string>, b: Set<string>) => (2 * shared(a, b)) / (a.size + b.size || 1);

/** `same[i]` is the sentence of `now` that is sentence i of `then`, `next[i]` the one that stands in its place, or -1. */
type Line = { same: number[]; next: number[] };

/** The pairs of an order-keeping match of `n` by `m` things that has the highest total score; a score of 0 pairs nothing. */
function bestPairs(n: number, m: number, score: (i: number, j: number) => number): [number, number][] {
  const best = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const kept = Array.from({ length: n }, () => new Float64Array(m));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const s = kept[i]![j] = score(i, j);
      best[i]![j] = Math.max(best[i + 1]![j]!, best[i]![j + 1]!, s ? s + best[i + 1]![j + 1]! : 0);
    }
  }
  const pairs: [number, number][] = [];
  for (let i = 0, j = 0; i < n && j < m;) {
    const s = kept[i]![j]!;
    if (s && best[i]![j] === s + best[i + 1]![j + 1]!) pairs.push([i++, j++]);
    else if (best[i]![j] === best[i + 1]![j]) i++;
    else j++;
  }
  return pairs;
}

/** Lines up the sentences `main` held with those it holds now: first the unchanged ones, then, between them, the most alike. */
function lineUp(then: string[], now: string[]): Line {
  const same = new Array<number>(then.length).fill(-1);
  const next = new Array<number>(then.length).fill(-1);
  let a = 0;
  while (a < then.length && a < now.length && then[a] === now[a]) { same[a] = a; a++; }
  let [t, n] = [then.length, now.length];
  while (t > a && n > a && then[t - 1] === now[n - 1]) same[--t] = --n;
  for (const [i, j] of bestPairs(t - a, n - a, (i, j) => (then[a + i] === now[a + j] ? 1 : 0))) same[a + i] = a + j;
  const thenWords = then.map(wordsOf);
  const nowWords = now.map(wordsOf);
  for (let i = 0, from = 0; i < then.length;) {
    if (same[i]! >= 0) { from = same[i++]! + 1; continue; }
    let end = i;
    while (end < then.length && same[end]! < 0) end++;
    const to = end < then.length ? same[end]! : now.length;
    // Two sentences with no word in common still pair, when nothing more alike stands there: one is in the other's place.
    for (const [x, y] of bestPairs(end - i, to - from, (x, y) => alike(thenWords[i + x]!, nowWords[from + y]!) + 0.01)) next[i + x] = from + y;
    i = end;
  }
  return { same, next };
}

/**
 * What `main` holds now in place of `quote`, which `then` holds: for each sentence of `then` it covers, the sentence in
 * its place (`main`), and that with a neighbour it was split into (`wording`). `main` has two sentences when the quote's
 * words went into the sentence beside it and a new one stands where it stood. Empty when `main` removed it.
 */
function placesNow(then: string[], now: string[], { same, next }: Line, quote: string): { main: string[]; wording: string }[] {
  const at = quotedAt(then.join(" "), quote);
  const taken = new Set([...same, ...next]);
  // A sentence `main` only moved is as it was, so nothing else went into it.
  const kept = new Set([...same, ...now.flatMap((s, j) => (then.includes(s) ? [j] : []))]);
  const out: { main: string[]; wording: string }[] = [];
  for (let i = 0, start = 0; i < then.length; start += then[i]!.length + 1, i++) {
    if (start + then[i]!.length <= at || start >= at + quote.length) continue;
    const words = wordsOf(then[i]!);
    let j = same[i]!;
    let own = j;
    if (j < 0) {
      own = next[i]! >= 0 ? next[i]! : elsewhere(words, now, kept, taken);
      j = mergedInto(then, now, { same, next }, i, own) ?? own;
    }
    if (j < 0) continue;
    let [lo, hi] = [j, j + 1];
    if (same[i]! < 0) {
      const of = (x: number, y: number) => alike(words, wordsOf(now.slice(x, y).join(" ")));
      // Another sentence has x in its place, and not only because nothing more alike stood there.
      const others = (x: number) => same.includes(x) || then.some((t, k) => k !== i && next[k] === x && alike(wordsOf(t), wordsOf(now[x]!)) >= alike(words, wordsOf(now[x]!)));
      // A sentence that says what the wording so far leaves out is the rest of it, however much `main` added to that half.
      const rest = (x: number) => {
        const sofar = wordsOf(now.slice(lo, hi).join(" "));
        const left = new Set(content([...words]).filter((w) => !sofar.has(w)));
        const told = wordList(now[x]!);
        if (!says(told, left, sofar)) return false;
        // A lone word with no subject before it opens another thought, as in "Ten retries follow", and carries nothing on.
        return left.size > 1 || told.slice(0, told.findIndex((w) => left.has(w))).some((w) => JOINING_WORDS.has(w) || !FUNCTION_WORDS.has(w));
      };
      while (hi < now.length && !others(hi) && (of(lo, hi + 1) > of(lo, hi) || rest(hi))) hi++;
      while (lo > 0 && !others(lo - 1) && (of(lo - 1, hi) > of(lo, hi) || rest(lo - 1))) lo--;
    }
    out.push({ main: unique([j, own]).filter((x) => x >= 0).map((x) => now[x]!), wording: now.slice(lo, hi).join(" ") });
  }
  return out;
}

/** Words that say nothing about what a sentence is about, so sharing them alone is no sign of a merge. "s" and "t" end "cell's" and "don't". */
const FUNCTION_WORDS = new Set("a an and are as at be been but by for from has have if in into is it its no not of on or s so t that the then there they this to was were when which while will with".split(" "));
/** Words that carry a sentence on with the subject it has, as "and" does in "The item is told and waits". */
const JOINING_WORDS = new Set("and but it or so then they which".split(" "));
const content = (words: string[]) => words.filter((w) => !FUNCTION_WORDS.has(w));

/** Whether `word` stands in `sentence` with no subject that `beside` lacks: "and waits" does, "unless the owner waits" doesn't. */
function joinedOn(word: string, sentence: string[], beside: Set<string>): boolean {
  return sentence.some((w, at) => {
    if (w !== word) return false;
    let k = at - 1;
    while (k >= 0 && FUNCTION_WORDS.has(sentence[k]!) && !JOINING_WORDS.has(sentence[k]!)) k--;
    return k < 0 || JOINING_WORDS.has(sentence[k]!) || beside.has(sentence[k]!);
  });
}

/**
 * Whether `sentence` says what `words` do, the content words of a sentence that the one beside it lacks. It holds more
 * than half of them, since two sentences on one subject often share a word. When those are few, they say so only as
 * they stand: a lone word with no new subject, and two of three words side by side.
 */
function says(sentence: string[], words: Set<string>, beside: Set<string>): boolean {
  const n = shared(words, new Set(sentence));
  if (2 * n <= words.size) return false;
  if (words.size === 1) return joinedOn([...words][0]!, sentence, beside);
  const told = content(sentence);
  return n === words.size || n > 2 || told.some((w, k) => k > 0 && w !== told[k - 1] && words.has(w) && words.has(told[k - 1]!));
}

/**
 * The sentence that sentence i of `then` was merged into along with a sentence beside it, or null for none: one that
 * still says at least half of that neighbour, and says what sentence i adds to it. It must hold more of those words than
 * `own`, the sentence found in sentence i's place (-1 for none), so a sentence reworded where it stood stays with its rewording.
 */
function mergedInto(then: string[], now: string[], { same, next }: Line, i: number, own: number): number | null {
  let best: number | null = null;
  let most = 0;
  for (const step of [-1, 1]) {
    let k = i + step;
    // Over neighbours that have nothing in their place either, as when `main` merged three sentences into one.
    while (k >= 0 && k < then.length && same[k]! < 0 && next[k]! < 0) k += step;
    if (k < 0 || k >= then.length || next[k]! < 0) continue;
    const beside = wordsOf(then[k]!);
    const merged = wordList(now[next[k]!]!);
    if (shared(beside, new Set(merged)) < beside.size / 2) continue;
    const words = new Set(content(wordList(then[i]!)).filter((w) => !beside.has(w)));
    if (!says(merged, words, beside)) continue;
    const part = shared(words, new Set(merged)) / words.size;
    const ownPart = own < 0 ? 0 : shared(words, wordsOf(now[own]!)) / words.size;
    if (part > ownPart && part > most) [best, most] = [next[k]!, part];
  }
  return best;
}

/**
 * Whether the Before quotes a new sentence of `main` that says what `quote` did, though it doesn't stand in its place, as
 * when `main` both moved and reworded it. It holds at least two of the quote's content words and half of them, and is more
 * like the quote than `wordings`, what was found in its place. It isn't the rewording of another sentence of `then`:
 * one at least as like it counts as its source, unless it also says what the quote adds to that one.
 */
function quotedElsewhere(then: string[], now: string[], { same }: Line, quote: string, wordings: string[], quoted: (m: string) => boolean): boolean {
  const words = wordsOf(quote);
  const own = new Set(content([...words]));
  return now.some((m, j) => {
    if (same.includes(j) || then.includes(m) || !quoted(m)) return false;
    const told = wordsOf(m);
    const n = shared(own, told);
    const score = alike(words, told);
    if (n < 2 || 2 * n < own.size || wordings.some((w) => alike(words, wordsOf(w)) >= score)) return false;
    return !then.some((t, k) => {
      if (same[k]! >= 0 || holds(t, quote) || holds(quote, t)) return false;
      const other = wordsOf(t);
      return alike(other, told) >= score && !says(wordList(m), new Set([...own].filter((w) => !other.has(w))), other);
    });
  });
}

/** The new sentence a sentence with nothing in its place was moved to or merged into, or -1 for none. */
function elsewhere(words: Set<string>, now: string[], kept: Set<number>, taken: Set<number>): number {
  let best = -1;
  let score = 0;
  // Counted apart, since "the" and "a" alone can bring a short sentence most of the way to another.
  const own = new Set(content([...words]));
  now.forEach((s, j) => {
    if (kept.has(j)) return;
    const w = wordsOf(s);
    const merged = words.size >= 4 && shared(own, w) >= 0.75 * own.size ? shared(words, w) / words.size : 0;
    const found = Math.max(merged >= 0.8 ? merged : 0, taken.has(j) ? 0 : alike(words, w));
    if (found >= 0.6 && found > score) [best, score] = [j, found];
  });
  return best;
}

/** How many versions one git process reads, so a long history isn't held in memory at once. */
const VERSIONS_AT_ONCE = 20;

/** Runs one git command in `dir`, with `input` on its stdin, and gives its stdout. */
function git(dir: string, args: string[], input = ""): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = execFile("git", args, { cwd: dir, encoding: "buffer", maxBuffer: 512 * 1024 * 1024 }, (e, stdout) => (e ? reject(e) : resolve(stdout)));
    // A git that ends early closes its stdin, and the callback gives the reason.
    child.stdin!.on("error", () => {});
    child.stdin!.end(input);
  });
}

/** The versions of `path` in the history of `commit` on its own branch, newest first, read from the checkout in `dir`. */
export async function* fileVersions(dir: string, commit: string, path: string): AsyncGenerator<string | null> {
  // The first parent only, so a wording that stood just on a branch main merged isn't one main held.
  const shas = (await git(dir, ["log", "--first-parent", "--format=%H", commit, "--", path])).toString("utf8").split("\n").filter(Boolean);
  for (let i = 0; i < shas.length; i += VERSIONS_AT_ONCE) {
    const out = await git(dir, ["cat-file", "--batch"], shas.slice(i, i + VERSIONS_AT_ONCE).map((s) => `${s}:${path}\n`).join(""));
    for (let at = 0; at < out.length;) {
      const end = out.indexOf(10, at);
      const size = /^[0-9a-f]+ blob (\d+)$/.exec(out.toString("utf8", at, end))?.[1];
      at = end + 1;
      if (size === undefined) { yield null; continue; }
      yield out.toString("utf8", at, at + Number(size));
      at += Number(size) + 1;
    }
  }
}
