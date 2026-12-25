// Fetching the test suite's Docker images before the first test (#1197). On CI the suite starts its Postgres from the
// image `postgres:17`, which each test used to ask Docker for as it started, so one 502 from Docker Hub failed a test.
// `npm test` and `npm run bdd` run scripts/fetch-test-images.ts first. It asks Docker, through the `docker` command on
// PATH, whether the machine has each image in TEST_IMAGES, and downloads only those it lacks. A failed download is
// tried again after a wait longer than the one before, up to TRIES tries in all. When the last try fails too, the fetch
// exits with an error that names the image and Docker's last error, so no test runs. With FACTORY_PG_BIN set, as in a
// cell, the suite needs no image, and Docker is asked for nothing.
//
// Its waits go through a clock. When CLOCK_ENV names a file, as in #1197's scenarios, each wait appends its length in
// milliseconds to that file, as a line of its own, and returns at once, so no scenario waits in real time.

/** Every Docker image the test suite uses. */
export const TEST_IMAGES: readonly string[] = ["postgres:17"];

/** How many times a download is tried before the fetch gives up. */
export const TRIES = 4;

/** Names a file the fetch's waits are written to, in place of waiting on the real clock. */
export const CLOCK_ENV = "FACTORY_IMAGE_FETCH_CLOCK";

/** What the fetch asks of Docker. */
export type Docker = {
  /** Whether the machine has `image`. */
  has(image: string): Promise<boolean>;
  /** Downloads `image`, rejecting with Docker's own error when the download fails. */
  pull(image: string): Promise<void>;
};

export type FetchOptions = {
  docker: Docker;
  images?: readonly string[];
  /** Waits `ms` milliseconds. */
  sleep: (ms: number) => Promise<void>;
  log?: (line: string) => void;
};

/** Docker through the `docker` command on PATH. */
export function dockerCli(_env: NodeJS.ProcessEnv): Docker {
  return {
    has: async () => true,
    pull: async () => undefined,
  };
}

/** Downloads each image in `images` the machine lacks, trying a failed download again, up to TRIES tries. */
export async function fetchTestImages(_opts: FetchOptions): Promise<void> {
  // Red stub (#1197): no behaviour yet.
}

/** The fetch as `npm test` and `npm run bdd` run it first: its exit code, non-zero when an image couldn't be fetched. */
export async function main(_env: NodeJS.ProcessEnv): Promise<number> {
  // Red stub (#1197): no behaviour yet.
  return 0;
}
