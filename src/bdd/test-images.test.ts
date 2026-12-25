import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { CLOCK_ENV, dockerCli, fetchTestImages, main, TEST_IMAGES, TRIES, waitBefore, type Docker } from "./test-images.ts";

/** A Docker that has `images` and answers the nth download of an image with `answers[n - 1]`, true for the image. */
function fakeDocker(images: string[], answers: (true | string)[]) {
  const calls: string[] = [];
  let pulls = 0;
  const docker: Docker = {
    async has(image) {
      calls.push(`has ${image}`);
      return images.includes(image);
    },
    async pull(image) {
      calls.push(`pull ${image}`);
      const a = answers[pulls++] ?? true;
      if (a !== true) throw new Error(a);
      images.push(image);
    },
  };
  return { docker, calls };
}

/** The tests that write a stand-in `docker` need a shebang script and a `:`-joined PATH. */
const posixOnly = { skip: process.platform === "win32" ? "the stand-in docker is a shebang script" : false };

function recorder() {
  const waits: number[] = [];
  return { waits, sleep: async (ms: number) => void waits.push(ms) };
}

test("an image the machine has isn't downloaded", async () => {
  const { docker, calls } = fakeDocker(["postgres:17"], []);
  const { waits, sleep } = recorder();
  await fetchTestImages({ docker, images: ["postgres:17"], sleep });
  assert.deepEqual(calls, ["has postgres:17"]);
  assert.deepEqual(waits, []);
});

test("a failed download is tried again after a wait longer than the one before", async () => {
  const { docker, calls } = fakeDocker([], ["502 Bad Gateway", "502 Bad Gateway", true]);
  const { waits, sleep } = recorder();
  await fetchTestImages({ docker, images: ["postgres:17"], sleep });
  assert.deepEqual(calls, ["has postgres:17", "pull postgres:17", "pull postgres:17", "pull postgres:17"]);
  assert.equal(waits.length, 2);
  assert.ok(waits[0]! > 0 && waits[1]! > waits[0]!, JSON.stringify(waits));
});

test("after TRIES failed downloads it gives up with the image and Docker's last error", async () => {
  const { docker, calls } = fakeDocker([], ["502 one", "502 two", "502 three", "503 four", "never asked"]);
  const { waits, sleep } = recorder();
  await assert.rejects(fetchTestImages({ docker, images: ["postgres:17"], sleep }), (e: Error) => {
    assert.match(e.message, /postgres:17/);
    assert.match(e.message, /503 four/);
    assert.doesNotMatch(e.message, /502 three/);
    return true;
  });
  assert.equal(calls.filter((c) => c.startsWith("pull")).length, TRIES);
  assert.equal(waits.length, TRIES - 1);
});

test("each wait is longer than the one before", () => {
  for (let n = 2; n < TRIES; n++) assert.ok(waitBefore(n + 1) > waitBefore(n));
  assert.ok(waitBefore(2) > 0);
});

test("main asks Docker for nothing when FACTORY_DB_TESTS=skip", posixOnly, async () => {
  const dir = mkdtempSync(join(tmpdir(), "test-images-"));
  try {
    const docker = join(dir, "docker");
    writeFileSync(docker, `#!/bin/sh\necho "$@" >> ${join(dir, "asked")}\necho "Cannot connect to the Docker daemon" >&2\nexit 1\n`);
    chmodSync(docker, 0o755);
    const code = await main({ PATH: `${dir}:${process.env.PATH}`, FACTORY_DB_TESTS: "skip" }, () => undefined);
    assert.equal(code, 0);
    assert.throws(() => readFileSync(join(dir, "asked")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("main asks Docker for nothing when FACTORY_PG_BIN is set", posixOnly, async () => {
  const dir = mkdtempSync(join(tmpdir(), "test-images-"));
  try {
    const docker = join(dir, "docker");
    writeFileSync(docker, `#!/bin/sh\necho "$@" >> ${join(dir, "asked")}\n`);
    chmodSync(docker, 0o755);
    const code = await main({ PATH: `${dir}:${process.env.PATH}`, FACTORY_PG_BIN: "/pg/bin" }, () => undefined);
    assert.equal(code, 0);
    assert.throws(() => readFileSync(join(dir, "asked")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("main fetches nothing, and lets the tests start, on a machine with no docker command", async () => {
  const dir = mkdtempSync(join(tmpdir(), "test-images-"));
  try {
    const lines: string[] = [];
    const code = await main({ PATH: dir }, (l) => lines.push(l));
    assert.equal(code, 0);
    assert.match(lines.join("\n"), /no `docker` command/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("main writes each wait to the clock file, and exits 1 naming the image and Docker's error", posixOnly, async () => {
  const dir = mkdtempSync(join(tmpdir(), "test-images-"));
  try {
    const docker = join(dir, "docker");
    writeFileSync(docker, `#!/bin/sh\nif [ "$1" = pull ]; then echo "Error response from daemon: 502 Bad Gateway" >&2; fi\nexit 1\n`);
    chmodSync(docker, 0o755);
    const clock = join(dir, "clock");
    const lines: string[] = [];
    const code = await main({ PATH: `${dir}:${process.env.PATH}`, [CLOCK_ENV]: clock }, (l) => lines.push(l));
    assert.equal(code, 1);
    const out = lines.join("\n");
    assert.match(out, /postgres:17/);
    assert.match(out, /Error response from daemon: 502 Bad Gateway/);
    assert.equal(readFileSync(clock, "utf8").split("\n").filter(Boolean).length, TRIES - 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("dockerCli reads a non-zero `docker image inspect` as an image the machine lacks", posixOnly, async () => {
  const dir = mkdtempSync(join(tmpdir(), "test-images-"));
  try {
    const docker = join(dir, "docker");
    writeFileSync(docker, `#!/bin/sh\n[ "$3" = here:1 ]\n`);
    chmodSync(docker, 0o755);
    const cli = dockerCli({ PATH: `${dir}:${process.env.PATH}` });
    assert.equal(await cli.has("here:1"), true);
    assert.equal(await cli.has("gone:1"), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("dockerCli counts a pull that stalls past its time limit as a failed download", posixOnly, async () => {
  const dir = mkdtempSync(join(tmpdir(), "test-images-"));
  try {
    const docker = join(dir, "docker");
    writeFileSync(docker, `#!/bin/sh\n[ "$1" = pull ] && exec sleep 3600\nexit 1\n`);
    chmodSync(docker, 0o755);
    const cli = dockerCli({ PATH: `${dir}:${process.env.PATH}` }, 300);
    await assert.rejects(cli.pull("postgres:17"), /docker pull postgres:17 was stopped after 0.3 s with no answer/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("TEST_IMAGES names the reaper the installed Testcontainers starts", () => {
  const { getReaperImage } = createRequire(import.meta.url)("testcontainers/build/reaper/reaper.js") as { getReaperImage(): string };
  assert.ok(TEST_IMAGES.includes(getReaperImage()), `Testcontainers starts ${getReaperImage()}`);
});
