// PBI 636: the background runs a cell's agents start, and what an attempt hears when it asks to read one's output.
//
// An attempt reads only the runs it started itself: the output so far while a run is still going, and, once it has
// ended, everything it printed to stdout and stderr with how it ended, its exit code or the cell stopping it at its time
// limit. A request for a run another attempt or another cell started is denied, and the attempt's transcript gets a line
// naming the request and the command it was for.
//
// Red stage: these are stubs with no behaviour. The Green stage fills them in.

/** Who started a run, or asks to read one: a cell, by its own name, and one attempt of one stage in it. */
export type Owner = { cell: string; stageId: string; attempt: number };

/** How a run ended: its exit code, and the limit in minutes when the cell stopped it at its time limit. */
export type RunEnd = { code: number; stoppedAtMinutes?: number };

/** What an attempt's request to read a background run's output gets. `text` is what its agent hears. */
export type BackgroundRead =
  | {
    denied: false;
    command: string;
    /** Everything the run has printed so far, stdout and stderr, in the order it printed them. */
    output: string;
    running: boolean;
    /** The run's exit code once it has ended, or null while it runs. */
    exitCode: number | null;
    /** The limit in minutes the cell stopped the run at, or null when it ended by itself or is still running. */
    stoppedAtMinutes: number | null;
    text: string;
  }
  | {
    denied: true;
    /** The command of the run the request was for, when the cell knows it. */
    command: string | null;
    reason: string;
    text: string;
  };

/**
 * One line of an attempt's transcript for one request to read a background run, as JSON:
 * `{"type":"background_output","command":"npm test","denied":true,"reason":"..."}`. An allowed request's line has
 * `denied: false` and no reason.
 */
export type BackgroundOutputEntry = { type: "background_output"; command: string | null; denied: boolean; reason?: string };

/** The cell's background runs, across its attempts. */
export class BackgroundRuns {
  /** A run `owner` started, with `command`. Gives back the run's id, which a request to read the run names. */
  start(_owner: Owner, _command: string): string {
    return "";
  }

  /** What a run printed, to stdout or to stderr, as it printed it. */
  write(_id: string, _stream: "stdout" | "stderr", _chunk: string): void {}

  /** A run has ended. */
  end(_id: string, _end: RunEnd): void {}

  /** `reader`'s request to read the output of the run `id`. */
  read(_reader: Owner, id: string): BackgroundRead {
    return { denied: false, command: id, output: "", running: false, exitCode: null, stoppedAtMinutes: null, text: "" };
  }

  /** The transcript lines `reader`'s requests to read background runs wrote, one per request, in order. */
  transcript(_reader: Owner): string[] {
    return [];
  }
}
