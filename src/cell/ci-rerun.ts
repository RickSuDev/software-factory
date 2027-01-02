// PBI 233: a red CI on a commit a stage pushed has its failed checks re-run once before it is charged to the attempt.
// A flaky check that passes on the re-run costs no attempt. These are the sentences the stage's message carries about it.
import type { CiCheck } from "../adapters/types.ts";
import type { FlakyOutcome, FlakyRerun } from "../control/flaky-filing.ts";

const short = (sha: string) => sha.slice(0, 7);

/** The checks that failed, each named once. A check that passed or still runs isn't one. */
export function failedNames(checks: CiCheck[] | null): string[] {
  return [...new Set((checks ?? []).filter((c) => c.conclusion === "failure").map((c) => c.name))];
}

/**
 * One sentence per re-run check: it passed, failed again, was cancelled, or hadn't finished on the re-run. `after` is each check as the re-run left it;
 * when it couldn't be read, CI's overall answer `status` stands for every check.
 */
export function rerunNotes(sha: string, rerun: string[], status: "success" | "failure", after: CiCheck[] | null): string[] {
  return rerun.map((name) => {
    const head = `The check "${name}" failed on ${short(sha)}, so the factory re-ran it once, and`;
    if (!after) return status === "success" ? `${head} it passed on the re-run.` : `${head} CI was still red after the re-run.`;
    const mine = after.filter((c) => c.name === name);
    // #1053: a re-run check the repo host doesn't list yet hasn't finished either, and hasn't passed.
    if (!mine.length) return `${head} its re-run hadn't finished when CI was read.`;
    if (mine.some((c) => c.conclusion === "failure")) return `${head} it failed again on the re-run.`;
    // A check whose re-run hasn't finished hasn't passed.
    if (mine.some((c) => c.conclusion === "pending")) return `${head} its re-run hadn't finished when CI was read.`;
    // PBI 423: a cancelled re-run neither failed nor passed.
    if (mine.some((c) => c.conclusion === "cancelled")) return `${head} its re-run was cancelled.`;
    return `${head} it passed on the re-run.`;
  });
}

/** #907: the sentence for a failure charged with no re-run, since its failed checks `checks` name `tests` failing tests. */
export function notRerunNote(sha: string, checks: string[], tests: number): string {
  const which = checks.length === 1 ? `The failed check ${quoteList(checks)} wasn't` : `The failed checks ${quoteList(checks)} weren't`;
  return `${which} re-run on ${short(sha)}, since ${tests} tests failed there.`;
}

/** #907: that sentence on a commit whose checks `rerun` the factory re-ran before this claim. */
export function alreadyRerunNote(sha: string, rerun: string[], tests: number): string {
  const which = rerun.length === 1 ? `The check ${quoteList(rerun)} was` : `The checks ${quoteList(rerun)} were`;
  return `${which} already re-run once on ${short(sha)}, so nothing is re-run there again. ${tests} tests failed there.`;
}

const NONE_RERUN = "the repo host re-ran none of the checks: ";
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * PBI 420: each check's reason in the cell API's answer that the repo host re-ran none of `checks`, which reads
 * "<check>: <reason>; <check>: <reason>". A reason runs up to "; " and another of the checks, so one may hold "; ".
 * Empty when the error isn't that answer.
 */
function reasonsOf(e: unknown, checks: string[]): Map<string, string> {
  const text = e instanceof Error ? e.message : String(e);
  let error = text;
  const brace = text.indexOf("{");
  if (brace >= 0) {
    try { error = String((JSON.parse(text.slice(brace)) as { error?: unknown }).error ?? text); } catch { /* not JSON */ }
  }
  const at = error.indexOf(NONE_RERUN);
  if (at < 0 || !checks.length) return new Map();
  const names = checks.map(escapeRe).join("|");
  const re = new RegExp(`(?:^|; )(${names}): ([\\s\\S]*?)(?=; (?:${names}): |$)`, "g");
  return new Map([...error.slice(at + NONE_RERUN.length).matchAll(re)].map((m) => [m[1], m[2]]));
}

/** One sentence per check the repo host wouldn't re-run, with why, so the failure is charged as it stands. */
export function refusedNotes(sha: string, checks: string[], e: unknown): string[] {
  const why = (e instanceof Error ? e.message : String(e)).split("\n")[0].trim();
  const reasons = reasonsOf(e, checks);
  return checks.map((name) => {
    const reason = reasons.get(name) ?? why;
    return `The check "${name}" failed on ${short(sha)}, and the factory couldn't re-run it${reason ? ` (${reason})` : ""}, so the failure stands.`;
  });
}

/**
 * #1065: a re-run check's first run, the one that failed: its URL, when CI gave one, the tests its log named, and
 * whether its log couldn't be read.
 */
export type FirstRun = { name: string; url: string; tests: string[]; logUnread?: boolean };

/** #1065: each of `checks` as it failed in `before`, CI's checks before the re-run. */
export function firstRuns(checks: string[], before: CiCheck[] | null): FirstRun[] {
  return checks.map((name) => {
    const failed = (before ?? []).filter((c) => c.name === name && c.conclusion === "failure");
    const tests = [...new Set(failed.flatMap((c) => c.failingTests ?? []))];
    const unread = !tests.length && failed.some((c) => c.logUnread);
    return { name, url: failed.find((c) => c.url)?.url ?? "", tests, ...(unread ? { logUnread: true } : {}) };
  });
}

/**
 * #1065: the re-run checks that passed on the re-run, each with its first run, as the flaky-test filing takes them. A
 * check passed when `after` lists it and every run of it succeeded, as rerunNotes reads it; with no `after`, every
 * check passed when CI's overall answer `status` did.
 */
export function passedReruns(sha: string, rerun: string[], status: "success" | "failure", after: CiCheck[] | null, first: FirstRun[]): FlakyRerun[] {
  return rerun.flatMap((name) => {
    const mine = (after ?? []).filter((c) => c.name === name);
    const passed = after ? mine.length > 0 && mine.every((c) => c.conclusion === "success") : status === "success";
    if (!passed) return [];
    const f = first.find((x) => x.name === name);
    return [{
      check: name, sha, firstRunUrl: f?.url ?? "", rerunUrl: mine.find((c) => c.url)?.url ?? "", tests: [...(f?.tests ?? [])],
      ...(f?.logUnread ? { logUnread: true } : {}),
    }];
  });
}

const quoteList = (xs: string[]) => xs.map((x) => `"${x}"`).join(xs.length === 2 ? " and " : ", ");

/**
 * #1065: one sentence per check that passed on the re-run, naming the tests its first run failed, or saying its log
 * named none, or that its log couldn't be read.
 */
export function firstRunNotes(passed: FlakyRerun[]): string[] {
  return passed.map((r) => r.tests.length
    ? `The first run of the check "${r.check}" on ${short(r.sha)} failed the ${r.tests.length === 1 ? "test" : "tests"} ${quoteList(r.tests)}, so the factory takes ${r.tests.length === 1 ? "it" : "them"} for flaky.`
    : r.logUnread
      ? `The factory couldn't read the log of the first run of the check "${r.check}" on ${short(r.sha)}, so it can't say which test failed, and no flaky issue was filed for it.`
      : `The first run of the check "${r.check}" on ${short(r.sha)} named no failing test in its log, so no flaky issue was filed for it.`);
}

/** #1065: one sentence per test the flaky-test filing handled: the issue filed or commented on, or why it couldn't be filed. */
export function flakyNotes(outcomes: FlakyOutcome[]): string[] {
  return outcomes.map((o) => {
    if ("error" in o) return `The flaky issue for the test "${o.test}" couldn't be filed (${o.error.replace(/[.;]\s*$/, "")}), and the stage goes on as after a pass.`;
    if (o.action === "filed") return `The factory filed flaky issue #${o.issue} for the test "${o.test}".`;
    if (o.action === "commented") return `The factory commented on flaky issue #${o.issue}, which names the test "${o.test}", with this occurrence.`;
    return `Flaky issue #${o.issue} already holds this run of the test "${o.test}", so the factory added nothing to it.`;
  });
}
