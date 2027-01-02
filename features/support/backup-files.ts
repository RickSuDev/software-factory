// The files a #1732 backup writes in the backup folder, opened so that a test can hold one partway or fill its disk. Each
// goes in as BackupDeps.createFile, in place of node:fs's createWriteStream.
import { createWriteStream } from "node:fs";
import { Writable } from "node:stream";

/** A writable over the real file at `path`. `each` runs once a chunk is on disk, and `end` before the file is closed. */
function over(path: string, each: (bytes: number) => Promise<void>, end: () => Promise<void>): Writable {
  const file = createWriteStream(path);
  const closed = new Promise<void>((resolve) => void file.once("close", resolve));
  const out = new Writable({
    write(chunk: Buffer, _enc, done) {
      file.write(chunk, (e) => (e ? done(e) : void each(chunk.length).then(() => done(), done)));
    },
    final(done) {
      void end().then(() => file.end(() => void closed.then(() => done())), done);
    },
    destroy(e, done) {
      file.destroy();
      void closed.then(() => done(e));
    },
  });
  file.on("error", (e) => out.destroy(e));
  return out;
}

export type HeldFile = {
  createFile: (path: string) => Writable;
  /** Resolves once part of the backup is on disk and the rest is held back. */
  partway: Promise<void>;
  /** Whether the backup is held partway now. */
  held(): boolean;
  /** Lets the backup go on to its end. */
  release(): void;
};

/** Holds the backup once at least `bytes` of its file are on disk, and at the latest before its file is closed. */
export function heldFile(bytes = 1): HeldFile {
  let reached!: () => void;
  let release!: () => void;
  let state: "before" | "held" | "released" = "before";
  const partway = new Promise<void>((resolve) => void (reached = resolve));
  const released = new Promise<void>((resolve) => void (release = resolve));
  const hold = async () => {
    if (state === "before") state = "held";
    reached();
    await released;
  };
  let written = 0;
  return {
    createFile: (path) => over(path, async (n) => {
      written += n;
      if (written >= bytes) await hold();
    }, hold),
    partway,
    held: () => state === "held",
    release() {
      state = "released";
      release();
    },
  };
}

/** A file whose disk is full once half of its first chunk is on it. */
export function onFullDisk(path: string): Writable {
  const file = createWriteStream(path);
  const closed = new Promise<void>((resolve) => void file.once("close", resolve));
  const full = () => Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC", errno: -28, syscall: "write" });
  const out = new Writable({
    write: (chunk: Buffer, _enc, done) => void file.write(chunk.subarray(0, Math.ceil(chunk.length / 2)), () => done(full())),
    final: (done) => done(full()),
    destroy(e, done) {
      file.destroy();
      void closed.then(() => done(e));
    },
  });
  file.on("error", (e) => out.destroy(e));
  return out;
}
