// #1732: a backup file's format, which the backup writes and the restore command reads. It's one gzip stream of lines of
// JSON, in this order:
//   {"format":"software-factory-backup","version":1,"takenAt":…,"try":…,"migrations":[…]}
//   {"table":"item","columns":[…]}, then one line per row: an array of each column's value as Postgres writes it as text
//   {"sequences":{"outbox_seq_seq":"42"}}
//   {"blob":"transcripts/…","size":N}, then the blob's N bytes and a newline
//   {"end":true,"at":…,"rows":N,"blobs":N}
// The last line and gzip's own checksum show that a file is whole.
import { createReadStream } from "node:fs";
import { createGunzip } from "node:zlib";

export const FORMAT = "software-factory-backup";
export const VERSION = 1;

/** A finished backup's file name, for a try that started at `at`. */
export const backupName = (at: Date): string => `factory-backup-${at.toISOString().replace(/\.\d+Z$/, "Z").replace(/[-:]/g, "")}.gz`;
/** What the file is called until the backup is complete. */
export const partialName = (file: string): string => `${file}.partial`;
/** The names above: a finished backup's, or a partial one's. The owner's own copy may have one too. */
export const BACKUP_FILE = /^factory-backup-\d{8}T\d{6}Z\.gz(\.partial)?$/;

export type Header = { format: string; version: number; takenAt: string; try: string; migrations: string[] };
export type End = { end: true; at: string; rows: number; blobs: number };

export type BackupReader = {
  /** A table's columns, before its rows. */
  table?(name: string, columns: string[]): Promise<void>;
  /** One row's line, as JSON. */
  row?(json: string): Promise<void>;
  sequences?(values: Record<string, string>): Promise<void>;
  /** One blob. What it leaves unread of `bytes` is skipped. */
  blob?(path: string, size: number, bytes: AsyncGenerator<Buffer>): Promise<void>;
};

/** The backup's file is damaged or cut short, or isn't a backup at all. */
export class NotWhole extends Error {}

/** Reads lines and runs of bytes from a stream of chunks. */
class Source {
  readonly #chunks: AsyncIterator<Buffer>;
  #rest: Buffer = Buffer.alloc(0);
  constructor(chunks: AsyncIterable<Buffer>) {
    this.#chunks = chunks[Symbol.asyncIterator]();
  }

  /** The next chunk, or null at the end. A stream that breaks off is a backup that isn't whole. */
  async #next(): Promise<Buffer | null> {
    if (this.#rest.length) {
      const b = this.#rest;
      this.#rest = Buffer.alloc(0);
      return b;
    }
    let r: IteratorResult<Buffer>;
    try {
      r = await this.#chunks.next();
    } catch (e) {
      throw new NotWhole((e as Error).message);
    }
    return r.done ? null : r.value;
  }

  /** The next line without its newline, or null at the end. */
  async line(): Promise<string | null> {
    const parts: Buffer[] = [];
    for (let b = await this.#next(); b; b = await this.#next()) {
      const i = b.indexOf(10);
      if (i < 0) {
        parts.push(b);
        continue;
      }
      parts.push(b.subarray(0, i));
      this.#rest = b.subarray(i + 1);
      return Buffer.concat(parts).toString("utf8");
    }
    if (parts.length) throw new NotWhole("its last line breaks off");
    return null;
  }

  async *bytes(n: number): AsyncGenerator<Buffer> {
    while (n > 0) {
      const b = await this.#next();
      if (!b) throw new NotWhole("a stored file in it breaks off");
      const take = b.subarray(0, n);
      this.#rest = b.subarray(take.length);
      n -= take.length;
      yield take;
    }
  }
}

function parsed(line: string): Record<string, unknown> {
  try {
    return JSON.parse(line) as Record<string, unknown>;
  } catch {
    throw new NotWhole("a line of it can't be read");
  }
}

/**
 * Reads the backup at `path` from start to end, giving each part to `to`, and returns its header and its last line.
 * `begin` gets the header before anything else is read. It throws NotWhole for a file that isn't a whole backup.
 */
export async function readBackup(path: string, to: BackupReader = {}, begin?: (h: Header) => Promise<void>): Promise<{ header: Header; end: End }> {
  const file = createReadStream(path);
  const unzip = createGunzip();
  file.on("error", (e) => unzip.destroy(e));
  file.pipe(unzip);
  try {
    const src = new Source(unzip);
    const first = await src.line();
    const header = (first === null ? {} : parsed(first)) as Header;
    if (header.format !== FORMAT) throw new NotWhole("it doesn't begin as a backup does");
    if (header.version !== VERSION) throw new Error(`This factory reads backups of version ${VERSION}, and this one is version ${header.version}.`);
    await begin?.(header);
    let rows = 0;
    let blobs = 0;
    for (;;) {
      const line = await src.line();
      if (line === null) throw new NotWhole("its end is missing");
      if (line.startsWith("[")) {
        rows++;
        await to.row?.(line);
        continue;
      }
      const r = parsed(line);
      if (typeof r.table === "string") await to.table?.(r.table, r.columns as string[]);
      else if (r.sequences) await to.sequences?.(r.sequences as Record<string, string>);
      else if (typeof r.blob === "string") {
        blobs++;
        const bytes = src.bytes(r.size as number);
        // `next` by hand, since a `for await` the reader leaves early would end the generator before the rest is skipped.
        const shared = (async function* () {
          for (let b = await bytes.next(); !b.done; b = await bytes.next()) yield b.value;
        })();
        await to.blob?.(r.blob, r.size as number, shared);
        while (!(await bytes.next()).done);
        if (await src.line() !== "") throw new NotWhole("a stored file in it has the wrong size");
      } else if (r.end === true) {
        const end = r as End;
        if (end.rows !== rows || end.blobs !== blobs) throw new NotWhole("it holds fewer rows or stored files than it says");
        if (await src.line() !== null) throw new NotWhole("something follows its end");
        return { header, end };
      } else throw new NotWhole("a line of it can't be read");
    }
  } finally {
    file.destroy();
    unzip.destroy();
  }
}
