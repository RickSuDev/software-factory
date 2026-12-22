import assert from "node:assert/strict";
import { test } from "node:test";
import { portTakenByAnother, startPgContainer, type ContainerHost, type PgContainer } from "./pg-container.ts";

/** A host that refuses the ports in `taken`, as Docker does, and records each port it's asked to bind. */
function host(taken: Set<number>, refusal = (port: number) => new Error(`listen tcp4 0.0.0.0:${port}: bind: address already in use`)) {
  const asked: (number | undefined)[] = [];
  const h: ContainerHost = {
    async run(port) {
      asked.push(port);
      if (port !== undefined && taken.has(port)) throw refusal(port);
      let up = true;
      const c: PgContainer = {
        url: () => `postgresql://u@127.0.0.1:${up ? port : "stopped"}/db`,
        stop: async () => void (up = false),
        start: async () => void (up = true),
        remove: async () => void (up = false),
      };
      return c;
    },
  };
  return { h, asked };
}

const picks = (ports: number[]) => async () => ports.shift()!;

test("a container whose picked port is free starts on it", async () => {
  const { h, asked } = host(new Set());
  const pg = await startPgContainer(h, picks([21_001]));
  assert.equal(pg.url, "postgresql://u@127.0.0.1:21001/db");
  assert.deepEqual(asked, [21_001]);
});

test("a container whose picked port is taken starts on the next picked port", async () => {
  const { h, asked } = host(new Set([21_001, 21_002]));
  const pg = await startPgContainer(h, picks([21_001, 21_002, 21_003]));
  assert.equal(pg.url, "postgresql://u@127.0.0.1:21003/db");
  assert.deepEqual(asked, [21_001, 21_002, 21_003]);
});

test("the URL stays the same across a stop and a start after a move", async () => {
  const { h } = host(new Set([21_001]));
  const pg = await startPgContainer(h, picks([21_001, 21_002]));
  const before = pg.url;
  await pg.stop();
  await pg.start();
  assert.equal(pg.url, before);
});

test("a failure other than a taken port fails at once", async () => {
  const { h, asked } = host(new Set([21_001]), () => new Error("no such image: postgres:17"));
  await assert.rejects(startPgContainer(h, picks([21_001, 21_002])), /no such image/);
  assert.deepEqual(asked, [21_001]);
});

test("when every port it tries is taken, it fails naming them", async () => {
  const { h } = host(new Set([1, 2, 3]));
  await assert.rejects(startPgContainer(h, picks([1, 2, 3]), 3), /1, 2, 3/);
});

test("Docker's words for a taken host port are recognised", () => {
  assert.ok(portTakenByAnother(new Error("Error starting userland proxy: listen tcp4 0.0.0.0:21001: bind: address already in use")));
  assert.ok(portTakenByAnother(new Error("Bind for 0.0.0.0:21001 failed: port is already allocated")));
  assert.ok(!portTakenByAnother(new Error("no such image")));
  assert.ok(!portTakenByAnother("address already in use"));
});
