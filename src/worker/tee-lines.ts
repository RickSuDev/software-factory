// PBI 960: keeps each line a stream writes, for the live evidence check (src/worker/process-output.ts).
import type { OutputLine } from "../scheduler/live-evidence.ts";

/** The most lines of output kept. The oldest go first. */
export const OUTPUT_MAX = 20_000;

/** Keeps each line written to `stream`, with when it was written, in `lines`, and still writes it as before. */
export function teeLines(stream: NodeJS.WriteStream, lines: OutputLine[], now: () => Date, max = OUTPUT_MAX): void {
  const write = stream.write.bind(stream) as (...a: unknown[]) => boolean;
  let partial = "";
  stream.write = ((chunk: unknown, ...rest: unknown[]) => {
    try {
      const text = partial + (typeof chunk === "string" ? chunk : Buffer.from(chunk as Uint8Array).toString("utf8"));
      const parts = text.split("\n");
      partial = parts.pop() ?? "";
      const at = now();
      for (const p of parts) lines.push({ at, text: p });
      if (lines.length > max) lines.splice(0, lines.length - max);
    } catch {
      // Keeping a line must never stop the process writing it.
    }
    return write(chunk, ...rest);
  }) as typeof stream.write;
}
