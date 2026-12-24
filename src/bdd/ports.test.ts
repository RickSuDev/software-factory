import assert from "node:assert/strict";
import { createServer } from "node:net";
import { test } from "node:test";
import { freePort, ScenarioPorts, scenarioPorts, SetupError, takeOwnPort } from "./ports.ts";

test("a free port can be listened on", async () => {
  const port = await freePort();
  assert.ok(port > 0);
  const s = createServer();
  await new Promise<void>((resolve, reject) => {
    s.once("error", reject);
    s.listen(port, "127.0.0.1", () => resolve());
  });
  await new Promise((resolve) => s.close(resolve));
});

test("a free port lies below the range the OS takes outgoing connections' ports from, so no connection holds it", async () => {
  for (let i = 0; i < 20; i++) {
    const port = await freePort();
    assert.ok(port >= 20_000 && port < 32_768, `port ${port} is in the OS's ephemeral range`);
  }
});

test("a free port can be listened on on every address, as a server listening on :: does", async () => {
  const port = await freePort();
  const s = createServer();
  await new Promise<void>((resolve, reject) => {
    s.once("error", reject);
    s.listen(port, () => resolve());
  });
  await new Promise((resolve) => s.close(resolve));
});

test("a port something already listens on is never handed out", async () => {
  const held = createServer();
  await new Promise<void>((resolve) => held.listen(0, () => resolve()));
  const taken = (held.address() as { port: number }).port;
  let tries = 0;
  const port = await freePort(() => (tries++ === 0 ? taken : 21_000 + tries));
  assert.notEqual(port, taken);
  await new Promise((resolve) => held.close(resolve));
});

test("each named port stands for one free port for the whole scenario", async () => {
  let next = 50_000;
  const ports = new ScenarioPorts(async () => next++);
  assert.equal(await ports.real(7401), 50_000);
  assert.equal(await ports.real(7400), 50_001);
  assert.equal(await ports.real(7401), 50_000);
});

test("a URL on this machine gets the port its named port stands for, and any other URL stays", async () => {
  const ports = new ScenarioPorts(async () => 50_123);
  assert.equal(await ports.url("http://localhost:7400"), "http://localhost:50123");
  assert.equal(await ports.url("http://127.0.0.1:7400/x"), "http://127.0.0.1:50123/x");
  assert.equal(await ports.url("http://control.test:7400"), "http://control.test:7400");
  assert.equal(await ports.url("http://localhost/"), "http://localhost/");
});

test("each world has ports of its own", () => {
  const a = {};
  const b = {};
  assert.equal(scenarioPorts(a), scenarioPorts(a));
  assert.notEqual(scenarioPorts(a), scenarioPorts(b));
});

test("a server started on a named port moves to another free port when its port was taken, and the named port follows it", async () => {
  let next = 50_200;
  const ports = new ScenarioPorts(async () => next++);
  const tried: number[] = [];
  const served = await ports.listen(7400, async (port) => {
    tried.push(port);
    if (port === 50_200) throw Object.assign(new Error("listen EADDRINUSE"), { code: "EADDRINUSE" });
    return `up on ${port}`;
  });
  assert.equal(served, "up on 50201");
  assert.deepEqual(tried, [50_200, 50_201]);
  assert.equal(await ports.real(7400), 50_201);
});

test("a server that fails to start for any other reason fails at once", async () => {
  let next = 50_300;
  const ports = new ScenarioPorts(async () => next++);
  let calls = 0;
  await assert.rejects(ports.listen(7400, async () => {
    calls++;
    throw new Error("no database");
  }), /no database/);
  assert.equal(calls, 1);
});

// ---- PBI 815: a stand-in's own port ----

const listenOn = (port: number) =>
  new Promise<ReturnType<typeof createServer>>((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen({ port, exclusive: true }, () => resolve(s));
  });
const close = (s: ReturnType<typeof createServer>) => new Promise((resolve) => s.close(resolve));

test("a stand-in takes the first port it's given when nothing holds it", async () => {
  const first = await freePort();
  const picked: number[] = [];
  const { port, held } = await takeOwnPort(listenOn, { first, picked: async (p) => void picked.push(p) });
  assert.equal(port, first);
  assert.deepEqual(picked, [first]);
  await close(held);
});

test("when another process takes the stand-in's pick in the gap, the stand-in takes another port", async () => {
  const others: ReturnType<typeof createServer>[] = [];
  const picked: number[] = [];
  const { port, held } = await takeOwnPort(listenOn, {
    picked: async (p) => {
      picked.push(p);
      if (picked.length === 1) others.push(await listenOn(p));
    },
  });
  assert.equal(picked.length, 2);
  assert.equal(port, picked[1]);
  assert.notEqual(port, picked[0]);
  await close(held);
  for (const o of others) await close(o);
});

test("when every port the stand-in tries is held, it fails as the scenario's setup, not as the step under test", async () => {
  const others: ReturnType<typeof createServer>[] = [];
  const err = await takeOwnPort(listenOn, { tries: 3, picked: async (p) => void others.push(await listenOn(p)) }).catch((e) => e);
  assert.ok(err instanceof SetupError, `not a SetupError: ${err}`);
  assert.match(err.message, /the scenario's setup failed/);
  assert.match(err.message, /the stand-in couldn't take a port/);
  assert.doesNotMatch(err.message, /start step|Before hook/);
  assert.equal(others.length, 3);
  for (const o of others) await close(o);
});

test("a stand-in's failure other than a taken port fails the setup at once", async () => {
  let tries = 0;
  const err = await takeOwnPort(async () => {
    tries++;
    throw Object.assign(new Error("EACCES"), { code: "EACCES" });
  }).catch((e) => e);
  assert.ok(err instanceof SetupError);
  assert.equal(tries, 1);
});
