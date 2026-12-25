// Fetching the test suite's Docker images before the first test (#1197). On CI the suite starts its Postgres from the
// image `postgres:17`, which each test used to ask Docker for as it started, so one 502 from Docker Hub failed a test.
// `npm test` and `npm run bdd` run scripts/fetch-test-images.ts first. It asks Docker, through the `docker` command on
// PATH, whether the machine has each image in TEST_IMAGES, and downloads only those it lacks. A failed download is
// tried again after a wait longer than the one before, up to TRIES tries in all. When the last try fails too, the fetch
// exits with an error that names the image and Docker's last error, so no test runs. With FACTORY_PG_BIN set, as in a
// cell, the suite needs no image, and Docker is asked for nothing. The same holds with FACTORY_DB_TESTS=skip, which
// skips the DB tests on a machine with the `docker` command but no daemon. On a machine with no `docker` command at
// all, the fetch says so and lets the tests start, since a test that needs Docker fails there on its own.
//
// Its waits go through a clock. When CLOCK_ENV names a file, as in #1197's scenarios, each wait appends its length in
// milliseconds to that file, as a line of its own, and returns at once, so no scenario waits in real time.
import { execFile } from "node:child_process";
import { appendFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

/**
 * Every Docker image the test suite uses: the Postgres startTestDb starts (src/store/test-db.ts), and the reaper
 * Testcontainers starts beside it, at the version @testcontainers/postgresql's testcontainers pins.
 */
export const TEST_IMAGES: readonly string[] = ["postgres:17", "testcontainers/ryuk:0.14.0"];

/** How many times a download is tried before the fetch gives up. */
export const TRIES = 4;

/** Names a file the fetch's waits are written to, in place of waiting on the real clock. */
export const CLOCK_ENV = "FACTORY_IMAGE_FETCH_CLOCK";

/** The wait before try `n`, from the second on, in milliseconds: 5 s, then 10 s, then 20 s. */
export function waitBefore(n: number): number {
  return 5_000 * 2 ** (n - 2);
}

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

/** Thrown when there's no `docker` command to ask. */
export class NoDocker extends Error {}

type Ran = { code: number; stderr: string } | { missing: true };

/**
 * How long one `docker` call may run before it's stopped and counted as a failed try, so a download that stalls is
 * tried again instead of hanging CI. Ten minutes leaves room for a slow connection.
 */
export const CALL_TIMEOUT_MS = 10 * 60_000;

function docker(args: string[], env: NodeJS.ProcessEnv, timeout: number): Promise<Ran> {
  return new Promise((resolve) => {
    execFile("docker", args, { env, maxBuffer: 64 * 1024 * 1024, timeout }, (err, _stdout, stderr) => {
      if (err && (err as NodeJS.ErrnoException).code === "ENOENT") resolve({ missing: true });
      else if (err?.killed) resolve({ code: 1, stderr: `docker ${args.join(" ")} was stopped after ${timeout / 1000} s with no answer` });
      else resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stderr: String(stderr) });
    });
  });
}

/** Docker through the `docker` command on PATH. */
export function dockerCli(env: NodeJS.ProcessEnv, timeout: number = CALL_TIMEOUT_MS): Docker {
  return {
    async has(image) {
      const r = await docker(["image", "inspect", image], env, timeout);
      if ("missing" in r) throw new NoDocker("no `docker` command on PATH");
      return r.code === 0;
    },
    async pull(image) {
      const r = await docker(["pull", image], env, timeout);
      if ("missing" in r) throw new NoDocker("no `docker` command on PATH");
      if (r.code !== 0) throw new Error(r.stderr.trim() || `docker pull ${image} exited ${r.code}`);
    },
  };
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Downloads each image in `images` the machine lacks, trying a failed download again, up to TRIES tries. */
export async function fetchTestImages(opts: FetchOptions): Promise<void> {
  const log = opts.log ?? (() => undefined);
  for (const image of opts.images ?? TEST_IMAGES) {
    if (await opts.docker.has(image)) {
      log(`test images: the machine has ${image} already`);
      continue;
    }
    let last = "";
    for (let n = 1; n <= TRIES; n++) {
      if (n > 1) {
        const ms = waitBefore(n);
        log(`test images: waiting ${ms / 1000} s before try ${n} of ${TRIES} for ${image}`);
        await opts.sleep(ms);
      }
      try {
        await opts.docker.pull(image);
        log(`test images: downloaded ${image} on try ${n} of ${TRIES}`);
        last = "";
        break;
      } catch (e) {
        if (e instanceof NoDocker) throw e;
        last = message(e);
        log(`test images: try ${n} of ${TRIES} to download ${image} failed: ${last}`);
      }
    }
    if (last) throw new Error(`test images: couldn't download ${image} in ${TRIES} tries, so no test ran. Docker's last error: ${last}`);
  }
}

/** The clock `env` names: a wait written to the CLOCK_ENV file, or a real one. */
function sleeper(env: NodeJS.ProcessEnv): (ms: number) => Promise<void> {
  const file = env[CLOCK_ENV];
  if (file) return async (ms) => appendFileSync(file, `${ms}\n`);
  return (ms) => delay(ms);
}

/** The fetch as `npm test` and `npm run bdd` run it first: its exit code, non-zero when an image couldn't be fetched. */
export async function main(env: NodeJS.ProcessEnv, log: (line: string) => void = (l) => process.stderr.write(`${l}\n`)): Promise<number> {
  if (env.FACTORY_PG_BIN) {
    log("test images: FACTORY_PG_BIN is set, so the suite starts Postgres from it and needs no Docker image");
    return 0;
  }
  if (env.FACTORY_DB_TESTS === "skip") {
    log("test images: FACTORY_DB_TESTS=skip, so the DB tests are skipped and need no Docker image");
    return 0;
  }
  try {
    await fetchTestImages({ docker: dockerCli(env), sleep: sleeper(env), log });
    return 0;
  } catch (e) {
    if (e instanceof NoDocker) {
      log("test images: there's no `docker` command here, so no image was fetched");
      return 0;
    }
    log(message(e));
    return 1;
  }
}
