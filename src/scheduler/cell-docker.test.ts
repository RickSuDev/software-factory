import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { cellDocker, cellNet } from "./cell-docker.ts";
import { FACTORY_NET, type Run } from "./launcher.ts";

const testRun = { FACTORY_FLOAT_PORTS: "1", CELL_CONTROL_URL: "http://host.docker.internal:45871" };
const own = { network: "factory-cells-test-45871", proxy: "factory-egress-test-45871" };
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
  test("a real start gets factory-cells and factory-egress, whatever its ports", () => {
    for (const env of [{}, { FACTORY_FLOAT_PORTS: "0" }, { FACTORY_FLOAT_PORTS: "" }]) {
      assert.deepEqual(cellNet({ ...env, CELL_CONTROL_URL: testRun.CELL_CONTROL_URL }), FACTORY_NET);
    }
  });

  test("a test run's names come from its cell API's port, so a worker started again finds its own, and two test runs never share", () => {
    assert.deepEqual(cellNet(testRun), own);
    assert.notDeepEqual(cellNet({ ...testRun, CELL_CONTROL_URL: "http://host.docker.internal:45999" }), own);
  });

  test("a test run whose cell API address is missing still never gets the real factory's names", () => {
    const net = cellNet({ FACTORY_FLOAT_PORTS: "1" });
    assert.notEqual(net.network, FACTORY_NET.network);
    assert.notEqual(net.proxy, FACTORY_NET.proxy);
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
});
