// Reads a file's lines without holding the file as one string, which Node can't make longer than about 512 MiB. A
// scenario report can be larger than that. It loads only Node's own modules, so the time check can use it without npm ci.
import { closeSync, openSync, readSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";

/** The lines of the file at `path`, reading it a piece at a time. */
export function* linesOf(path: string): Generator<string> {
  const fd = openSync(path, "r");
  try {
    const piece = Buffer.alloc(1 << 20);
    // A character can lie across two pieces.
    const decoder = new StringDecoder("utf8");
    let rest = "";
    for (let n = readSync(fd, piece); n > 0; n = readSync(fd, piece)) {
      const lines = (rest + decoder.write(piece.subarray(0, n))).split("\n");
      rest = lines.pop()!;
      yield* lines;
    }
    rest += decoder.end();
    if (rest) yield rest;
  } finally {
    closeSync(fd);
  }
}
