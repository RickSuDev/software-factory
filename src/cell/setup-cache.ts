// PBI 1076: a starting cell copies the repo's package cache, which the worker keeps filled on a volume it mounts
// read-only into the cell, into the folder `commands.setup_cache` names, before `commands.setup` runs. The install then
// reads package files from the cell's own copy rather than the registry, and nothing the cell does reaches the volume.
// An empty cache or a failed copy is logged, and setup runs as it did before.

/** Copies the folder `from` into `to`, making `to` if it's missing. Rejects with the reason a copy failed. */
export type CacheCopy = (from: string, to: string) => Promise<void>;

/** The environment variable that tells a cell where its cache volume is mounted. Unset, the cell has none. */
export const SETUP_CACHE_ENV = "FACTORY_SETUP_CACHE";

/**
 * Copies the cache at `volume` into `folder`, relative to the clone `dir`, and logs how that went: copied, empty, or
 * failed with its reason. It never throws, so a cache that can't be used never stops the cell. With no `folder` or no
 * `volume` it does nothing.
 */
export async function startFromCache(_d: {
  dir: string;
  /** `commands.setup_cache`. */
  folder: string | undefined;
  /** Where the cell's cache volume is mounted, or undefined when it has none. */
  volume: string | undefined;
  copy?: CacheCopy;
  log: (line: string) => void;
}): Promise<void> {
  // Red: no behaviour yet.
}
