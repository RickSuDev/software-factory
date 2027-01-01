// #1674: an item's own results from a stored Cucumber Messages report of any size, read as it arrives. cucumber-js
// writes every feature's source and pickles into each report, so one of the whole suite is over 200 MB, more than the
// cell API may hold at once. Only the item's own lines are kept, and classify reads those.
import { classify, type ScenarioResult } from "./messages.ts";

/** How much of a report may be read, and how much of it held at once. A report past either fails its read. */
export const ITEM_REPORT_LIMITS = { reportBytes: 1024 ** 3, heldBytes: 16 * 1024 ** 2 };

/** The start of a line that holds a message classify reads. An envelope holds one message, named by its first key. */
const READ = /^\s*\{\s*"(?:pickle|testCase|testCaseStarted|testStepFinished)"/;
/** How many bytes of a line show whether READ matches it. */
const HEAD = 64;

/**
 * The results of the scenarios tagged `tag` in the report `chunks` hold, as classify gives them. Any other message's
 * line is passed over without being held or parsed. It relies on a message coming after those it names, as a run
 * writes them.
 */
export async function itemResults(chunks: AsyncIterable<Uint8Array>, tag: string, limits = ITEM_REPORT_LIMITS): Promise<ScenarioResult[]> {
  const mine = { pickles: new Set<string>(), cases: new Set<string>(), starts: new Set<string>() };
  const kept: string[] = [];
  let keptBytes = 0;
  const take = (line: string, bytes: number) => {
    let m: Record<string, any>;
    try {
      m = JSON.parse(line);
    } catch {
      return; // a line cut short, which classify passes over too
    }
    if (m.pickle) {
      if (!m.pickle.tags.some((t: { name: string }) => t.name === tag)) return;
      mine.pickles.add(m.pickle.id);
    } else if (m.testCase) {
      if (!mine.pickles.has(m.testCase.pickleId)) return;
      mine.cases.add(m.testCase.id);
    } else if (m.testCaseStarted) {
      if (!mine.cases.has(m.testCaseStarted.testCaseId)) return;
      mine.starts.add(m.testCaseStarted.id);
    } else if (!mine.starts.has(m.testStepFinished?.testCaseStartedId)) return;
    kept.push(line);
    keptBytes += bytes;
  };

  let line: Uint8Array[] = []; // the pieces of the line being read, until it's known to be passed over
  let lineBytes = 0;
  let reading: boolean | null = null; // whether READ matches the line, or null until enough of it has come
  const endLine = () => {
    if (reading !== false && lineBytes > 0) {
      const text = Buffer.concat(line).toString("utf8");
      if (READ.test(text)) take(text, lineBytes);
    }
    line = [];
    lineBytes = 0;
    reading = null;
  };
  let total = 0;
  for await (const chunk of chunks) {
    total += chunk.length;
    if (total > limits.reportBytes) throw new Error(`the report is over ${limits.reportBytes} bytes`);
    for (let from = 0; from < chunk.length;) {
      const newline = chunk.indexOf(10, from);
      const end = newline < 0 ? chunk.length : newline;
      if (reading !== false) {
        line.push(chunk.subarray(from, end));
        lineBytes += end - from;
        if (reading === null && lineBytes >= HEAD) {
          reading = READ.test(Buffer.concat(line).toString("latin1", 0, HEAD));
          if (!reading) line = [];
        }
        if (reading !== false && keptBytes + lineBytes > limits.heldBytes) throw new Error(`the item's part of the report is over ${limits.heldBytes} bytes`);
      }
      if (newline >= 0) endLine();
      from = end + 1;
    }
  }
  endLine();
  return [...classify(kept.join("\n")).values()];
}
