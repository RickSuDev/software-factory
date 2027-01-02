import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ContainerAppsAPIClient } from "@azure/arm-appcontainers";
import { cellExitDetail } from "../store/items.ts";
import { cacheVolume, containerAppsLauncher, dockerCacheFill, dockerLauncher, ensureEgress, fakeLauncher, mergeLogs, watchCell, type CacheFillJob, type CellExit, type Follow, type JobsClient, type Run } from "./launcher.ts";

const token = "a".repeat(64);
const runId = "00000000-0000-4000-8000-000000000001";
const cell = { RUN_ID: runId, ITEM_ID: "item-1", GENERATION: "3", RUN_TOKEN: token, CONTROL_URL: "http://host.docker.internal:7400", RESUME_FROM: "understand" };
// The control plane's own secrets, as Aspire hands them to `control`.
const secrets = { CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-OWNER-SECRET", GITHUB_APP_KEY: "APP-KEY-SECRET", GITHUB_PROJECT_TOKEN: "gho_PROJECT_SECRET", CELL_SECRET: "CELL-SECRET", GITHUB_WEBHOOK_SECRET: "HOOK-SECRET" };
const proxy = "http://factory-egress:3128";

/** A stubbed `execFile`: records each call and answers from `reply`, which may throw like a failed command. */
function stub(reply: (args: string[]) => string | { stdout: string; stderr: string } = () => "") {
  const calls: string[][] = [];
  const run: Run = async (file, args) => {
    calls.push([file, ...args]);
    const r = reply(args);
    return typeof r === "string" ? { stdout: r } : r;
  };
  return { calls, run };
}
const fail = (stderr: string) => Object.assign(new Error("Command failed"), { stderr });

describe("dockerLauncher", () => {
  test("runs the cell with exactly its variables, on the internal network, and none of the control plane's secrets", async () => {
    Object.assign(process.env, secrets);
    const { calls, run } = stub(() => "abc123\n");
    const id = await dockerLauncher({ image: "factory-cell:local", run }).start(cell);
    assert.equal(id, "abc123");
    const env = {
      ...cell,
      ANTHROPIC_BASE_URL: "http://host.docker.internal:7400/internal/model",
      CLAUDE_CODE_OAUTH_TOKEN: `sk-ant-oat01-${runId}.3.${token}`,
      HTTPS_PROXY: proxy, https_proxy: proxy, HTTP_PROXY: proxy, http_proxy: proxy,
      NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost",
      NODE_USE_ENV_PROXY: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", ENABLE_CLAUDEAI_MCP_SERVERS: "false",
    };
    const e = Object.entries(env).flatMap(([k, v]) => ["-e", `${k}=${v}`]);
    assert.deepEqual(calls, [["docker", "run", "-d", "--rm", "--network", "factory-cells", "--label", "factory.cell=1",
      "--cpus", "2", "--memory", "6g", "--memory-swap", "6g", "--pids-limit", "4096", ...e, "factory-cell:local"]]);
    const argv = calls[0]!;
    assert.ok(!argv.includes("CLAUDE_CODE_OAUTH_TOKEN"), "no bare -e that would copy the owner's token by name");
    for (const secret of Object.values(secrets)) assert.ok(argv.every((w) => !w.includes(secret)), secret);
  });

  test("refuses an env with a missing or an extra variable", async () => {
    const { calls, run } = stub();
    const launcher = dockerLauncher({ image: "i", run });
    const { RESUME_FROM: _, ...missing } = cell;
    await assert.rejects(launcher.start(missing), /missing RESUME_FROM/);
    await assert.rejects(launcher.start({ ...cell, CELL_SECRET: "x" }), /may not carry CELL_SECRET/);
    assert.equal(calls.length, 0);
  });

  test("stop runs docker stop, and a cell already gone counts as stopped", async () => {
    const { calls, run } = stub((args) => {
      if (args[1] === "gone") throw fail("Error response from daemon: No such container: gone");
      return "";
    });
    const launcher = dockerLauncher({ image: "i", run });
    await launcher.stop("abc123");
    await launcher.stop("gone");
    assert.deepEqual(calls, [["docker", "stop", "abc123"], ["docker", "stop", "gone"]]);
  });

  test("a cell has exited once Docker says it isn't running, or once --rm has removed it (PBI 739)", async () => {
    const { calls, run } = stub((args) => {
      if (args.at(-1) === "gone") throw fail("Error: No such object: gone");
      if (args.at(-1) === "broken") throw fail("Cannot connect to the Docker daemon");
      return args.at(-1) === "live" ? "true\n" : "false\n";
    });
    const launcher = dockerLauncher({ image: "i", run });
    assert.equal(await launcher.hasExited!("live"), false);
    assert.equal(await launcher.hasExited!("done"), true);
    assert.equal(await launcher.hasExited!("gone"), true);
    await assert.rejects(launcher.hasExited!("broken"), /Command failed/);
    assert.deepEqual(calls[0], ["docker", "inspect", "-f", "{{.State.Running}}", "live"]);
  });
});

describe("a repo's package cache (PBI 1076)", () => {
  const job: CacheFillJob = { repo: "acme/app", sha: "bbb222", setup: "npm ci", folder: ".npm-cache", volume: "factory-cache-acme-app-bbb222" };

  test("a cell started with a cache volume mounts it read-only and is told where; one without has no mount", async () => {
    const { calls, run } = stub(() => "abc\n");
    const launcher = dockerLauncher({ image: "i", run });
    await launcher.start(cell, { cacheVolume: "factory-cache-acme-app-aaa111" });
    await launcher.start(cell);
    const [withCache, without] = calls;
    const at = withCache!.indexOf("--mount");
    assert.equal(withCache![at + 1], "type=volume,src=factory-cache-acme-app-aaa111,dst=/factory-cache,readonly");
    assert.ok(withCache!.includes("FACTORY_SETUP_CACHE=/factory-cache"));
    assert.ok(!without!.includes("--mount") && !without!.some((a) => a.startsWith("FACTORY_SETUP_CACHE")));
  });

  test("names a volume after the repo and the commit, with only the characters Docker allows", () => {
    assert.equal(cacheVolume("acme/app", "aaa111"), "factory-cache-acme-app-aaa111");
    assert.equal(cacheVolume("acme/my app+x", "abc"), "factory-cache-acme-my-app-x-abc");
  });

  test("a fill runs setup in its own container under a cell's caps and network, mounting the volume for writing", async () => {
    const calls: { args: string[]; env?: Record<string, string> }[] = [];
    await dockerCacheFill({ image: "factory-cell", run: async (_f, args, env) => { calls.push({ args, env }); return { stdout: "" }; } })(job);
    const args = calls[0]!.args;
    assert.deepEqual(args.slice(0, 15), ["run", "--rm", "--network", "factory-cells", "--label", "factory.cache-fill=1",
      "--cpus", "2", "--memory", "6g", "--memory-swap", "6g", "--pids-limit", "4096", "--mount"]);
    assert.equal(args[15], "type=volume,src=factory-cache-acme-app-bbb222,dst=/factory-cache,volume-label=factory.cache-filled=1");
    for (const v of ["FILL_REPO=acme/app", "FILL_SHA=bbb222", "FILL_SETUP=npm ci", "FILL_FOLDER=.npm-cache", `HTTPS_PROXY=${proxy}`]) assert.ok(args.includes(v), v);
    assert.ok(!args.includes("factory.cell=1"), "a fill isn't a cell");
    assert.deepEqual(args.slice(-5, -2), ["--entrypoint", "sh", "factory-cell"]);
  });

  test("a fill given another network and proxy, as a test run's is, runs on them (#1597)", async () => {
    let args: string[] = [];
    await dockerCacheFill({ image: "i", net: { network: "n", proxy: "p" }, run: async (_f, a) => { args = a; return { stdout: "" }; } })(job);
    assert.equal(args[args.indexOf("--network") + 1], "n");
    assert.ok(args.includes("HTTPS_PROXY=http://p:3128"));
    assert.ok(args.every((a) => !a.includes("factory-egress") && a !== "factory-cells"));
  });

  test("a fill's token reaches docker through its environment, never its arguments", async () => {
    const calls: { args: string[]; env?: Record<string, string> }[] = [];
    await dockerCacheFill({ image: "i", token: async () => "ghs_TOKEN", run: async (_f, args, env) => { calls.push({ args, env }); return { stdout: "" }; } })(job);
    assert.ok(calls[0]!.args.every((a) => !a.includes("ghs_TOKEN")));
    assert.ok(calls[0]!.args.includes("GH_TOKEN"));
    assert.deepEqual(calls[0]!.env, { GH_TOKEN: "ghs_TOKEN" });
  });

  test("a fill gives setup the larger of the job's limit and 120 minutes, and its clone a limit of its own", async () => {
    const seconds = async (j: typeof job) => {
      let args: string[] = [];
      await dockerCacheFill({ image: "i", run: async (_f, a) => { args = a; return { stdout: "" }; } })(j);
      return { env: args.find((a) => a.startsWith("FILL_SECONDS=")), script: args.at(-1)! };
    };
    assert.equal((await seconds({ ...job, minutes: 15 })).env, "FILL_SECONDS=7200");
    assert.equal((await seconds({ ...job, minutes: 180 })).env, "FILL_SECONDS=10800");
    const { env, script } = await seconds(job);
    assert.equal(env, "FILL_SECONDS=7200");
    assert.match(script, /timeout "\$FILL_SECONDS" sh -c "\$FILL_SETUP"/);
    assert.match(script, /^timeout \d+ git .* clone /m);
  });

  test("a fill's setup gets no token, and the token never lands in the clone's .git/config", async () => {
    let script = "";
    await dockerCacheFill({ image: "i", token: async () => "ghs_TOKEN", run: async (_f, a) => { script = a.at(-1)!; return { stdout: "" }; } })(job);
    const lines = script.split("\n");
    const clone = lines.findIndex((l) => l.includes(" clone "));
    assert.ok(!lines[clone]!.includes("@github.com"), "the clone URL carries no credentials");
    assert.match(lines[clone]!, /credential\.helper=/);
    assert.ok(lines.indexOf("unset GH_TOKEN") > clone && lines.indexOf("unset GH_TOKEN") < lines.findIndex((l) => l.includes("$FILL_SETUP")));
    assert.match(script, /"\$HOME\/\$FILL_FOLDER"/, "the cache folder is under the home folder");
  });

  test("a failed fill rejects with the last lines its container printed, the token hidden", async () => {
    const fill = dockerCacheFill({ image: "i", token: async () => "ghs_TOKEN", run: async () => {
      throw Object.assign(new Error("Command failed: docker run ... ghs_TOKEN"), { stderr: "fatal: https://ghs_TOKEN@github.com\nnpm error getaddrinfo ENOTFOUND registry.npmjs.org\n" });
    } });
    await assert.rejects(fill(job), (e: Error) => e.message.includes("ENOTFOUND registry.npmjs.org") && !e.message.includes("ghs_TOKEN") && !e.message.includes("docker run"));
  });
});

describe("dockerLauncher's exits (PBI 719)", () => {
  /** A watch the test settles by hand, per cell. */
  function watches() {
    const settle = new Map<string, (exit: CellExit | null) => void>();
    const watched: string[] = [];
    const watch = (id: string) => {
      watched.push(id);
      return new Promise<CellExit | null>((resolve) => settle.set(id, resolve));
    };
    return { settle, watched, watch };
  }
  const tick = () => new Promise((resolve) => setImmediate(resolve));

  test("still starts a cell with --rm, and watches it from the start", async () => {
    const { calls, run } = stub(() => "abc123\n");
    const w = watches();
    await dockerLauncher({ image: "i", run, watch: w.watch }).start(cell);
    assert.ok(calls[0]!.includes("--rm"));
    assert.deepEqual(w.watched, ["abc123"]);
  });

  test("exited is null while the cell runs, and gives what the watch saw once it exits", async () => {
    const { run } = stub(() => "abc123\n");
    const w = watches();
    const launcher = dockerLauncher({ image: "i", run, watch: w.watch });
    await launcher.start(cell);
    assert.equal(await launcher.exited!("abc123"), null);
    w.settle.get("abc123")!({ code: 1, output: "boom\n" });
    await tick();
    assert.deepEqual(await launcher.exited!("abc123"), { code: 1, output: "boom\n" });
  });

  test("exited is null for a cell it never watched, and for one whose watch couldn't tell", async () => {
    const { run } = stub(() => "abc123\n");
    const launcher = dockerLauncher({ image: "i", run, watch: async () => null });
    await launcher.start(cell);
    await tick();
    assert.equal(await launcher.exited!("abc123"), null);
    assert.equal(await launcher.exited!("other"), null);
  });

  test("watching is true until the watch ends, with or without an exit, and false for a cell it never watched", async () => {
    let n = 0;
    const { run } = stub(() => `cell${++n}\n`);
    const w = watches();
    const launcher = dockerLauncher({ image: "i", run, watch: w.watch });
    await launcher.start(cell);
    await launcher.start(cell);
    assert.equal(await launcher.watching!("cell1"), true);
    assert.equal(await launcher.watching!("other"), false);
    w.settle.get("cell1")!({ code: 1, output: "boom\n" });
    w.settle.get("cell2")!(null);
    await tick();
    assert.equal(await launcher.watching!("cell1"), false);
    assert.deepEqual(await launcher.exited!("cell1"), { code: 1, output: "boom\n" });
    assert.equal(await launcher.watching!("cell2"), false);
    const failing = dockerLauncher({ image: "i", run, watch: async () => { throw new Error("docker went away"); } });
    const id = await failing.start(cell);
    await tick();
    assert.equal(await failing.watching!(id), false);
  });

  test("a watch that fails leaves exited null", async () => {
    const { run } = stub(() => "abc123\n");
    const launcher = dockerLauncher({ image: "i", run, watch: async () => { throw new Error("docker went away"); } });
    await launcher.start(cell);
    await tick();
    assert.equal(await launcher.exited!("abc123"), null);
  });

  test("tidy forgets the cells it isn't told to keep, and watches a kept cell it doesn't watch yet, once", async () => {
    let n = 0;
    const { run } = stub(() => `cell${++n}\n`);
    const w = watches();
    const launcher = dockerLauncher({ image: "i", run, watch: w.watch });
    await launcher.start(cell);
    await launcher.start(cell);
    w.settle.get("cell1")!({ code: 1, output: "a\n" });
    w.settle.get("cell2")!({ code: 2, output: "b\n" });
    await tick();
    // cell9 was started before a restart, so no watch follows it yet.
    await launcher.tidy!(["cell2", "cell9"]);
    await launcher.tidy!(["cell2", "cell9"]);
    assert.equal(await launcher.exited!("cell1"), null);
    assert.deepEqual(await launcher.exited!("cell2"), { code: 2, output: "b\n" });
    assert.deepEqual(w.watched, ["cell1", "cell2", "cell9"]);
  });
});

describe("watchCell (PBI 719)", () => {
  test("follows the cell's logs and waits for its exit code, merging both streams' last lines oldest first", async () => {
    const { calls, run } = stub((args) => (args[0] === "wait" ? "1\n" : ""));
    const follows: string[][] = [];
    const follow: Follow = async (args, onOut, onErr) => {
      follows.push(args);
      onOut("2026-12-11T05:00:00.000000001Z starting green\n2026-12-11T05:00:00.0");
      onErr("2026-12-11T05:00:00.000000002Z boom\n");
      onOut("00000003Z still going\n");
    };
    assert.deepEqual(await watchCell("abc123", run, follow), { code: 1, output: "starting green\nboom\nstill going\n" });
    assert.deepEqual(follows, [["logs", "--follow", "--timestamps", "--tail", "100", "abc123"]]);
    assert.deepEqual(calls, [["docker", "wait", "abc123"]]);
  });

  test("keeps only the last 100 lines", async () => {
    const { run } = stub(() => "1\n");
    const ts = (i: number) => `2026-12-11T05:00:00.${String(i).padStart(9, "0")}Z`;
    const follow: Follow = async (_args, onOut) => {
      for (let i = 1; i <= 150; i++) onOut(`${ts(i)} line ${i}\n`);
    };
    const exit = await watchCell("abc123", run, follow);
    const lines = exit!.output.trimEnd().split("\n");
    assert.equal(lines.length, 100);
    assert.equal(lines[0], "line 51");
    assert.equal(lines.at(-1), "line 150");
  });

  test("is null when Docker can't wait on the cell, and keeps the code when its logs fail", async () => {
    const gone = stub(() => { throw fail("Error response from daemon: No such container: abc123"); });
    assert.equal(await watchCell("abc123", gone.run, async () => {}), null);
    const ok = stub(() => "137\n");
    assert.deepEqual(await watchCell("abc123", ok.run, async () => { throw new Error("logs failed"); }), { code: 137, output: "" });
  });

  test("a line longer than 32,000 characters keeps its timestamp, so it sorts by it, and its text's last 32,000 characters", async () => {
    const { run } = stub(() => "1\n");
    const blob = "x".repeat(40_000) + "end";
    const follow: Follow = async (_args, onOut, onErr) => {
      onOut(`2026-12-11T05:00:00.000000001Z first\n`);
      onOut(`2026-12-11T05:00:00.000000002Z ${blob.slice(0, 20_000)}`);
      onOut(`${blob.slice(20_000)}\n`);
      onErr(`2026-12-11T05:00:00.000000003Z last\n`);
    };
    const lines = (await watchCell("abc123", run, follow))!.output.split("\n");
    assert.equal(lines[0], "first");
    assert.equal(lines[1], blob.slice(-32_000));
    assert.equal(lines[2], "last");
  });

  test("a long line's cut leaves no part of a credential, whole in the line or still arriving (#1803)", async () => {
    const { run } = stub(() => "1\n");
    const token = `ghp_${"Q".repeat(36)}`;
    const after = "x".repeat(31_980);
    const output = async (...chunks: string[]) =>
      (await watchCell("abc123", run, async (_args, onOut) => { for (const c of chunks) onOut(c); }))!.output;
    const stamp = "2026-12-11T05:00:00.000000001Z ";
    for (const chunks of [
      [`${stamp}start ${token} ${after}\n`],
      // The line has no end yet, so the unfinished line itself is cut.
      [`${stamp}start ${token} ${after}`],
      // The first chunk is over the limit and ends inside the token.
      [`${stamp}${"y".repeat(33_000)} ${token.slice(0, 30)}`, `${token.slice(30)} ${after}`, "\n"],
    ]) {
      const said = await output(...chunks);
      assert.doesNotMatch(said, /ghp_|QQ/);
      assert.match(said, /\[removed\] x/);
    }
  });

  test("a long JSON line's cut leaves no header's value after an escaped tab, split anywhere (#1803)", async () => {
    const { run } = stub(() => "1\n");
    const line = `2026-12-11T05:00:00.000000001Z ${JSON.stringify({ log: `${"x".repeat(33_000)}\tBearer\tQQQQQQQQQQQQ end` })}`;
    for (let at = line.indexOf("\\tBearer"); at <= line.length; at++) {
      const said = (await watchCell("abc123", run, async (_args, onOut) => { onOut(line.slice(0, at)); onOut(`${line.slice(at)}\n`); }))!.output;
      assert.match(said, /x\\tBearer\\t\[removed\] end"\}$/m, `split at ${at}`);
    }
  });

  const PIECE = 16_384;
  const FIRST = "2026-12-11T05:00:00.000000001Z ";
  const INNER = "2026-12-11T05:00:00.000000002Z ";
  const OWN = "2026-12-11T04:59:59.123456789Z ";
  /** `text` as `docker logs --timestamps` prints it: a timestamp before each 16 KiB piece, decoded as the watch does. */
  const logged = (text: string | Buffer, inner = INNER): string => {
    const bytes = Buffer.from(text as string);
    const pieces: Buffer[] = [];
    for (let at = 0; at === 0 || at < bytes.length; at += PIECE) {
      pieces.push(Buffer.from(at === 0 ? FIRST : inner), bytes.subarray(at, at + PIECE));
    }
    return Buffer.concat(pieces).toString("utf8");
  };
  const watched = async (...chunks: string[]): Promise<string> =>
    (await watchCell("abc123", stub(() => "1\n").run, async (_args, onOut) => { for (const c of chunks) onOut(c); }))!.output;

  test("a timestamp Docker prints inside a long line is taken out, so it splits no credential (#1803)", async () => {
    const token = `ghp_${"Q".repeat(36)}`;
    for (const inner of [INNER, "2026-12-11T05:00:00.000000002+01:00 "]) {
      // The token crosses the end of the line's first piece, and of its third, past the length where a line is cut.
      for (const pieces of [1, 3]) {
        const line = logged(`${"x".repeat(pieces * PIECE - 31)} ${token} end`, inner);
        const from = line.indexOf("ghp_");
        // Whole, then in two chunks split at each place in the token and the timestamp, with and without the line's end.
        for (let at = from; at <= line.length; at++) {
          for (const end of ["\n", ""]) {
            const said = await watched(line.slice(0, at), line.slice(at) + end);
            assert.match(cellExitDetail({ code: 1, output: said }), /x \[removed\] end$/, `split at ${at - from}`);
          }
        }
      }
    }
  });

  test("a line keeps the timestamps the cell printed, wherever it's split into chunks (#1803)", async () => {
    for (const text of [`${OWN}boom`, `a ${OWN}to ${OWN}end`, `${OWN}${OWN}end`, `é ${OWN}end`]) {
      const line = logged(text);
      for (let at = 0; at <= line.length; at++) {
        for (const end of ["\n", ""]) assert.equal(await watched(line.slice(0, at), line.slice(at) + end), `${text}\n`, `split at ${at}`);
      }
    }
  });

  test("a line over 16 KiB loses Docker's timestamps and keeps the cell's own around them (#1803)", async () => {
    for (const text of [
      // Before the first piece's end, right up to it, across it, right after it, and later in the second piece.
      `${OWN}${"x".repeat(PIECE)}`,
      `${"x".repeat(PIECE - OWN.length)}${OWN}end`,
      `${"x".repeat(PIECE - 10)}${OWN}end`,
      `${"x".repeat(PIECE)}${OWN}end`,
      `${"x".repeat(PIECE + 500)}${OWN}end`,
      // Docker counts bytes: 16 KiB is half as many of these characters.
      `${"é".repeat(PIECE / 2 - 50)} ${OWN}${"é".repeat(100)}end`,
    ]) {
      const line = logged(text);
      assert.equal(await watched(`${line}\n`), `${text}\n`);
      assert.equal(await watched(...line.match(/.{1,1000}/gs)!), `${text}\n`);
    }
  });

  test("the cell's own timestamps past a long unfinished line's cut stay (#1803)", async () => {
    const text = `${"x".repeat(2 * PIECE + 5_000)}${OWN}end`;
    assert.equal(await watched(...logged(text).match(/.{1,1000}/gs)!), `${text.slice(-32_000)}\n`);
  });

  test("bytes that aren't UTF-8 hide none of Docker's timestamps, even after one of the cell's own (#1803)", async () => {
    const token = `ghp_${"Q".repeat(36)}`;
    const head = Buffer.concat([Buffer.alloc(8_000, 0xff), Buffer.from(OWN)]);
    const bytes = Buffer.concat([head, Buffer.from(`${"x".repeat(PIECE - head.length - 31)} ${token} end`)]);
    assert.match(cellExitDetail({ code: 1, output: await watched(`${logged(bytes)}\n`) }), /x \[removed\] end$/);
    // A character Docker itself cut in two.
    const cut = await watched(`${logged(`${"x".repeat(PIECE - 1)}é end`)}\n`);
    assert.match(cut, /x\uFFFD+ end\n$/);
  });

  test("mergeLogs keeps a line's text after its timestamp, spaces and all", () => {
    assert.equal(mergeLogs("2026-12-11T05:00:00.000000001Z a  b\n", "2026-12-11T05:00:00.000000000Z \n"), "\na  b\n");
  });
});

describe("ensureEgress", () => {
  const cfg = { image: "factory-cell:local", controlUrl: "http://host.docker.internal:7401", blob: "DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;AccountKey=KEY;BlobEndpoint=http://127.0.0.1:7410/devstoreaccount1;" };
  const allow = "EGRESS_ALLOW=tls:github.com:443,tls:api.github.com:443,tls:registry.npmjs.org:443,http:host.docker.internal:7401,sas:host.docker.internal:7410";
  const verbs = (calls: string[][]) => calls.map((c) => c.slice(1, 3).join(" "));

  /** Boots once against an empty Docker to learn this configuration's label. */
  async function freshLabel(): Promise<string> {
    const { calls, run } = stub((args) => {
      if (args[0] === "inspect") throw fail("Error: No such object: factory-egress");
      return "";
    });
    await ensureEgress({ ...cfg, run });
    const started = calls.find((c) => c[1] === "run")!;
    assert.ok(started.includes(allow), "the proxy gets the allowlist");
    assert.deepEqual(started.slice(started.indexOf("--network"), started.indexOf("--network") + 4), ["--network", "bridge", "--network", "factory-cells"]);
    return started[started.indexOf("--label") + 1]!.split("=")[1]!;
  }

  test("an existing network counts as success", async () => {
    const label = await freshLabel();
    const { calls, run } = stub((args) => {
      if (args[0] === "network") throw fail("Error response from daemon: network with name factory-cells already exists");
      return `true ${label}\n`;
    });
    await ensureEgress({ ...cfg, run });
    assert.deepEqual(calls[0], ["docker", "network", "create", "--internal", "factory-cells"]);
  });

  test("a running proxy with this configuration's label stays as it is", async () => {
    const label = await freshLabel();
    const { calls, run } = stub((args) => (args[0] === "inspect" ? `true ${label}\n` : ""));
    await ensureEgress({ ...cfg, run });
    assert.deepEqual(verbs(calls), ["network create", "inspect --format"]);
  });

  test("a proxy with another label is removed and restarted with the new one", async () => {
    const label = await freshLabel();
    const { calls, run } = stub((args) => (args[0] === "inspect" ? "true 0ld\n" : ""));
    await ensureEgress({ ...cfg, run });
    assert.deepEqual(verbs(calls), ["network create", "inspect --format", "rm -f", "run -d"]);
    assert.ok(calls[3]!.includes(`factory.egress.config=${label}`));
    // A changed pinned port changes the label.
    const moved = stub((args) => (args[0] === "inspect" ? `true ${label}\n` : ""));
    await ensureEgress({ ...cfg, controlUrl: "http://host.docker.internal:7404", run: moved.run });
    assert.deepEqual(verbs(moved.calls), ["network create", "inspect --format", "rm -f", "run -d"]);
  });

  test("refuses a cell API address on the dashboard's port 7400 or the API's port 7402, before running any docker command", async () => {
    for (const port of [7400, 7402]) {
      const { calls, run } = stub(() => "");
      await assert.rejects(ensureEgress({ ...cfg, controlUrl: `http://host.docker.internal:${port}`, run }), new RegExp(`\\b${port}\\b`));
      assert.deepEqual(calls, []);
    }
  });

  test("any other Docker failure is thrown", async () => {
    const { run } = stub(() => {
      throw fail("Cannot connect to the Docker daemon");
    });
    await assert.rejects(ensureEgress({ ...cfg, run }), /Command failed/);
  });
});

describe("containerAppsLauncher", () => {
  test("starts an execution of the job with the cell's variables and stops it by name", async () => {
    const seen: unknown[][] = [];
    const client: JobsClient = {
      jobs: {
        async beginStart(...args) {
          seen.push(["start", ...args]);
          return { pollUntilDone: async () => ({ name: "caj-factory-cell-x1y2z" }) };
        },
        async beginStopExecution(...args) {
          seen.push(["stop", ...args]);
          return { pollUntilDone: async () => undefined };
        },
      },
    };
    const launcher = containerAppsLauncher({ client, resourceGroup: "rg-factory", job: "caj-factory-cell", image: "acr.io/cell:1" });
    assert.equal(await launcher.start(cell), "caj-factory-cell-x1y2z");
    await launcher.stop("caj-factory-cell-x1y2z");
    const env = Object.entries({ ...cell, ANTHROPIC_BASE_URL: "http://host.docker.internal:7400/internal/model", CLAUDE_CODE_OAUTH_TOKEN: `sk-ant-oat01-${runId}.3.${token}` }).map(([name, value]) => ({ name, value }));
    assert.deepEqual(seen, [
      ["start", "rg-factory", "caj-factory-cell", { template: { containers: [{ name: "cell", image: "acr.io/cell:1", env }] } }],
      ["stop", "rg-factory", "caj-factory-cell", "caj-factory-cell-x1y2z"],
    ]);
  });

  test("a real ContainerAppsAPIClient fits JobsClient", () => {
    const fits = (c: ContainerAppsAPIClient): JobsClient => c;
    assert.equal(typeof fits, "function");
  });
});

test("fakeLauncher records starts and stops", async () => {
  const f = fakeLauncher();
  assert.equal(await f.start(cell), "cell-1");
  await f.stop("cell-1");
  assert.deepEqual(f.started, [cell]);
  assert.deepEqual(f.stopped, ["cell-1"]);
});
