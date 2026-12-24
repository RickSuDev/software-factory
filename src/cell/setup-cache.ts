// PBI 1076: a starting cell copies the repo's package cache, which the worker keeps filled on a volume it mounts
// read-only into the cell, into the folder under the cell user's home that `commands.setup_cache` names, before `commands.setup` runs. The install then
// reads package files from the cell's own copy rather than the registry, and nothing the cell does reaches the volume.
// An empty cache or a failed copy is logged, and setup runs as it did before.
import { cp, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

/** Copies the folder `from` into `to`, making `to` if it's missing. Rejects with the reason a copy failed. */
export type CacheCopy = (from: string, to: string) => Promise<void>;

/** The environment variable that tells a cell where its cache volume is mounted. Unset, the cell has none. */
export const SETUP_CACHE_ENV = "FACTORY_SETUP_CACHE";

/** A recursive copy that keeps each file's mode, so the copy is the cell's own to add to. */
export const copyFolder: CacheCopy = (from, to) => cp(from, to, { recursive: true, force: true, errorOnExist: false });

const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Copies the cache at `volume` into `folder`, relative to `home` (the cell user's home by default), and logs how that went: copied, empty, or
 * failed with its reason. It never throws, so a cache that can't be used never stops the cell. With no `folder` it does
 * nothing. With a `folder` but no `volume`, the worker hasn't filled the repo's cache yet, and the log says so.
 */
export async function startFromCache(d: {
  /** The folder `folder` is relative to. Defaults to the cell user's home, so the copy lies outside the clone. */
  home?: string;
  /** `commands.setup_cache`. */
  folder: string | undefined;
  /** Where the cell's cache volume is mounted, or undefined when it has none. */
  volume: string | undefined;
  copy?: CacheCopy;
  log: (line: string) => void;
}): Promise<void> {
  if (!d.folder) return;
  if (!d.volume) {
    d.log(`setup cache: this cell has no cache mount, as the worker's cache for the repo is still empty, so setup runs without it`);
    return;
  }
  let entries: string[];
  try {
    entries = await readdir(d.volume);
  } catch (e) {
    d.log(`setup cache: the cache copy into ${d.folder} failed, as the cache volume can't be read (${reasonOf(e)}), so setup runs without it`);
    return;
  }
  if (entries.length === 0) {
    d.log(`setup cache: the cache is empty, so setup runs without it`);
    return;
  }
  const started = Date.now();
  try {
    await (d.copy ?? copyFolder)(d.volume, join(d.home ?? homedir(), d.folder));
  } catch (e) {
    d.log(`setup cache: the cache copy into ${d.folder} failed with ${reasonOf(e)}, so setup runs without it`);
    return;
  }
  d.log(`setup cache: copied the cache into ${d.folder} in ${((Date.now() - started) / 1000).toFixed(1)}s, before setup runs`);
}
