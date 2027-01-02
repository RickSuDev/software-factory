import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, test } from "node:test";
import { dockerObjects } from "../../features/support/docker-objects.ts";
import { cellDocker, cellNet } from "./cell-docker.ts";
import { FACTORY_NET, type Run } from "./launcher.ts";

const testRun = { FACTORY_FLOAT_PORTS: "1" };
const own = cellNet(testRun);
const fail = (stderr: string) => Object.assign(new Error("Command failed"), { stderr });

/** A stubbed `docker`: records each command, and answers from `reply`, which may throw like a failed command. */
function stub(reply: (command: string) => string = () => "") {
  const calls: string[] = [];
  const run: Run = async (_file, args) => {
    calls.push(args.join(" "));
    return { stdout: reply(args.join(" ")) };
  };
  return { calls, run };
}

describe("cellNet", () => {
  test("a real start gets factory-cells and factory-egress, whatever FACTORY_FLOAT_PORTS says but 1", () => {
    for (const env of [{}, { FACTORY_FLOAT_PORTS: "0" }, { FACTORY_FLOAT_PORTS: "" }]) {
      assert.deepEqual(cellNet(env), FACTORY_NET);
    }
  });

  test("a test run's names come from its checkout's path, whatever the path's case or the run's ports", () => {
    const net = cellNet(testRun, "/work/Factory/aspire-apphost");
    assert.match(net.network, /^factory-cells-test-[0-9a-f]{10}$/);
    assert.match(net.proxy, /^factory-egress-test-[0-9a-f]{10}$/);
    assert.deepEqual(cellNet({ ...testRun, CELL_CONTROL_URL: "http://host.docker.internal:45999" }, "/work/factory/aspire-apphost"), net);
    assert.notDeepEqual(cellNet(testRun, "/work/other/aspire-apphost"), net);
  });
});

describe("a test run that was killed, so its stop never ran", () => {
  test("leaves nothing behind once the next test run from the checkout, on other ports, has stopped", async () => {
    const { run, containers, networks } = dockerObjects();
    const before = [...networks.keys()];
    const start = async (port: number) => {
      const controlUrl = `http://host.docker.internal:${port}`;
      const worker = cellDocker({ ...testRun, CELL_CONTROL_URL: controlUrl }, { image: "i", run });
      await worker.egress({ image: "i", controlUrl, blob: `BlobEndpoint=http://127.0.0.1:${port + 1}/devstoreaccount1;` });
      return worker;
    };
    const killed = await start(45871);
    await killed.launcher.start({ RUN_ID: "r", ITEM_ID: "i", GENERATION: "1", RUN_TOKEN: "t", CONTROL_URL: "http://host.docker.internal:45871", RESUME_FROM: "red" });
    const next = await start(46200);
    const proxies = [...containers.values()].filter((c) => "EGRESS_ALLOW" in c.env);
    assert.equal(proxies.length, 1);
    assert.match(proxies[0]!.env.EGRESS_ALLOW!, /http:host\.docker\.internal:46200,/);
    await next.stop();
    assert.deepEqual([...containers.values()].map((c) => c.name), []);
    assert.deepEqual([...networks.keys()], before);
  });
});

describe("cellDocker's stop", () => {
  test("a real start's stop runs no docker command, so live cells and their proxy outlive it", async () => {
    const { calls, run } = stub();
    await cellDocker({}, { image: "i", run }).stop();
    assert.deepEqual(calls, []);
  });

  test("a test run's stop removes its proxy, the containers on its network, and then the network", async () => {
    const { calls, run } = stub((c) => (c.startsWith("ps") ? "aaa\nbbb\n" : ""));
    await cellDocker(testRun, { image: "i", run }).stop();
    assert.deepEqual(calls, [`ps -aq --no-trunc --filter network=${own.network}`, `rm -f ${own.proxy} aaa bbb`, `network rm ${own.network}`]);
  });

  test("a test run that set nothing up, or was already taken down, stops without an error", async () => {
    const { run } = stub((c) => {
      if (c.startsWith("rm")) throw fail(`Error response from daemon: No such container: ${own.proxy}`);
      if (c.startsWith("network rm")) throw fail(`Error response from daemon: network ${own.network} not found`);
      return "";
    });
    await cellDocker(testRun, { image: "i", run }).stop();
  });

  test("a container that joins the network as the test run stops is removed on the next try", async () => {
    let lists = 0;
    const { calls, run } = stub((c) => {
      if (c.startsWith("ps")) return ++lists === 1 ? "" : "late\n";
      if (c.startsWith("network rm") && lists === 1) throw fail("error while removing network: network has active endpoints");
      return "";
    });
    await cellDocker(testRun, { image: "i", run, pause: async () => {} }).stop();
    assert.deepEqual(calls.slice(3), [`ps -aq --no-trunc --filter network=${own.network}`, `rm -f ${own.proxy} late`, `network rm ${own.network}`]);
  });

  test("a network Docker never lets go of fails the stop with Docker's reason", async () => {
    const { run } = stub((c) => {
      if (c.startsWith("network rm")) throw fail("network has active endpoints");
      return "";
    });
    await assert.rejects(cellDocker(testRun, { image: "i", run, pause: async () => {} }).stop(), (e: { stderr?: string }) => /active endpoints/.test(e.stderr ?? ""));
  });

  test("a docker that never answers fails the stop once the command's time is up", { skip: process.platform === "win32" ? "the fake docker is a shell script" : false, timeout: 60_000 }, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "cell-docker-"));
    const path = process.env.PATH;
    t.after(() => {
      process.env.PATH = path;
      rmSync(dir, { recursive: true, force: true });
    });
    // It ignores SIGTERM too, so only a kill ends it.
    writeFileSync(join(dir, "docker"), "#!/bin/sh\ntrap '' TERM\nexec sleep 60\n");
    chmodSync(join(dir, "docker"), 0o755);
    process.env.PATH = `${dir}${delimiter}${path}`;
    await assert.rejects(cellDocker(testRun, { image: "i", stopCommandMs: 200 }).stop(), /`docker ps .*` didn't answer within 0\.2 seconds/);
  });
});
