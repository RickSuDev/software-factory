// #522: the handoff of a Green attempt that was stopped or failed: what its background test runs printed, which
// scenarios they say passed and failed, and the attempt's last progress notes. The cell saves it on the item with the
// attempt's closing `/stage` report, as `handoff`, and the next Green attempt's brief carries `handoffText` of it.

/** One test run the attempt started in the background. */
export type HandoffRun = {
  /** The command as the agent gave it. */
  command: string;
  /** What the run wrote, to its file or to the cell, cut to HANDOFF_OUTPUT_LIMIT. Empty when it had written nothing. */
  output: string;
  /** "finished" when the run ended by itself, whatever its exit status, and "cut off" when the cell stopped it. */
  ended: "finished" | "cut off";
  /** The scenarios the run's whole output says passed and failed, by name. Empty when it holds no scenario summary. */
  passed: string[];
  failed: string[];
  /** The link to the artifact that holds the whole output, when `output` was cut. Null when `output` is all of it. */
  artifact: string | null;
};

export type GreenHandoff = {
  /** The Green attempt the handoff is from. */
  attempt: number;
  /** The attempt's background runs, in the order it started them. Empty when it started none. */
  runs: HandoffRun[];
  /** The last message the attempt's agent wrote, or null when it wrote none. */
  progressNotes: string | null;
};

/** The most characters of one run's output, its scenario summary included, that a handoff holds. */
export const HANDOFF_OUTPUT_LIMIT = 20_000;

/**
 * The handoff as the next Green attempt's brief holds it, word for word. It says "no output" of a run that had written
 * nothing, and "no progress notes" of an attempt whose agent wrote no message. A stub until #522's Green writes it.
 */
export function handoffText(_h: GreenHandoff): string {
  return "";
}
