// PBI 960: keeps each line a stream writes, for the live evidence check (src/worker/process-output.ts).
// PBI 1128: keeps the first lines written as well as the newest, so a line printed as the worker starts, which a change
// acting on a rare event names as its evidence, isn't pushed out by a busy log.
import type { OutputLine } from "../scheduler/live-evidence.ts";

/** The most of the newest lines of output kept, besides the first OUTPUT_FIRST. Older ones go first. */
export const OUTPUT_MAX = 20_000;

/** How many of the first lines of output are always kept. */
export const OUTPUT_FIRST = 2_000;

/** The line the worker prints as it starts, as #1128's live evidence (src/worker/start-lines/1128.ts). */
export const OUTPUT_KEPT_LINE = `worker: keeps its first ${OUTPUT_FIRST.toLocaleString("en-US")} lines of output as well as its newest ${OUTPUT_MAX.toLocaleString("en-US")}`;

/**
 * Keeps each line written to `stream`, with when it was written, in `lines`, and still writes it as before. `lines`
 * holds the first `first` lines written to it and the newest `max`, oldest first, each line once. Streams teed into
 * one list share its first lines, since only lines after them are ever dropped.
 */
export function teeLines(stream: NodeJS.WriteStream, lines: OutputLine[], now: () => Date, max = OUTPUT_MAX, first = OUTPUT_FIRST): void {
  const write = stream.write.bind(stream) as (...a: unknown[]) => boolean;
  let partial = "";
  stream.write = ((chunk: unknown, ...rest: unknown[]) => {
    try {
      const text = partial + (typeof chunk === "string" ? chunk : Buffer.from(chunk as Uint8Array).toString("utf8"));
      const parts = text.split("\n");
      partial = parts.pop() ?? "";
      const at = now();
      for (const p of parts) lines.push({ at, text: p });
      const over = lines.length - first - max;
      if (over > 0) lines.splice(first, over);
    } catch {
      // Keeping a line must never stop the process writing it.
    }
    return write(chunk, ...rest);
  }) as typeof stream.write;
}
