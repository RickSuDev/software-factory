// A blob store for tests, held in memory.
import { Readable } from "node:stream";

/** Opens the blobs `blobs` holds by path, in the shape `blobOpener` (src/sources.ts) gives the cell API. */
export const openHeld = (blobs: ReadonlyMap<string, string>) => async (path: string): Promise<Readable | null> => {
  const text = blobs.get(path);
  return text === undefined ? null : Readable.from([Buffer.from(text)]);
};
