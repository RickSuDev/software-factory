// Floor's page in web/src/App.tsx, with its effects and its Controls form running (#743): the page watches the floors it
// draws for a drain that finishes, and asks for notifications as the owner presses Drain. react-dom/server runs neither
// effects nor handlers, so this mounts App with react-dom/client on a stand-in for the few parts of the DOM React uses.
import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { act, type ReactElement } from "react";
import { createServer, type ViteDevServer } from "vite";
import type { Call } from "./api.ts";

// ---- the stand-in DOM ----

class FakeNode {
  parentNode: FakeNode | null = null;
  childNodes: FakeNode[] = [];
  nodeType: number;
  nodeName: string;
  nodeValue: string | null;
  style = { setProperty() {} };
  attributes: Record<string, string> = {};
  listeners: { type: string; fn: (e: object) => void; capture: boolean }[] = [];
  /** An input's own properties, which React sets directly. */
  name = "";
  value = "";
  constructor(nodeType: number, nodeName: string, nodeValue: string | null = null) {
    this.nodeType = nodeType;
    this.nodeName = nodeName.toUpperCase();
    this.nodeValue = nodeValue;
  }
  get tagName() { return this.nodeName; }
  get ownerDocument() { return doc; }
  get firstChild(): FakeNode | null { return this.childNodes[0] ?? null; }
  get lastChild(): FakeNode | null { return this.childNodes.at(-1) ?? null; }
  get nextSibling(): FakeNode | null { return this.parentNode?.childNodes[this.parentNode.childNodes.indexOf(this) + 1] ?? null; }
  get textContent(): string { return this.nodeValue ?? this.childNodes.map((c) => c.textContent).join(""); }
  set textContent(t: string) {
    this.childNodes = [];
    if (t) this.appendChild(new FakeNode(3, "#text", t));
  }
  insertBefore(n: FakeNode, ref: FakeNode | null) {
    n.parentNode?.removeChild(n);
    this.childNodes.splice(ref ? this.childNodes.indexOf(ref) : this.childNodes.length, 0, n);
    n.parentNode = this;
    return n;
  }
  appendChild(n: FakeNode) { return this.insertBefore(n, null); }
  removeChild(n: FakeNode) {
    this.childNodes.splice(this.childNodes.indexOf(n), 1);
    n.parentNode = null;
    return n;
  }
  setAttribute(k: string, v: string) { this.attributes[k] = String(v); }
  removeAttribute(k: string) { delete this.attributes[k]; }
  addEventListener(type: string, fn: (e: object) => void, o?: boolean | { capture?: boolean }) {
    this.listeners.push({ type, fn, capture: typeof o === "object" ? !!o.capture : !!o });
  }
  removeEventListener() {}
  all(): FakeNode[] { return [this, ...this.childNodes.flatMap((c) => c.all())]; }
}

const doc = Object.assign(new FakeNode(9, "#document"), {
  title: "Usual",
  activeElement: null,
  createElement: (name: string) => new FakeNode(1, name),
  createElementNS: (_ns: string, name: string) => new FakeNode(1, name),
  createTextNode: (t: string) => new FakeNode(3, "#text", t),
});

// ---- the browser's notifications ----

const seen = { asked: 0, shown: [] as string[] };
class FakeNotification {
  static permission = "default";
  static async requestPermission() {
    seen.asked++;
    return FakeNotification.permission;
  }
  onclick = null;
  constructor(title: string) { seen.shown.push(title); }
  close() {}
}

/** Node's FormData takes no form, so this one reads the stand-in's fields. */
class FakeFormData {
  form: FakeNode;
  constructor(form: FakeNode) { this.form = form; }
  get(name: string) { return this.form.all().find((n) => n.name === name)?.value ?? null; }
}

// ---- the factory ----

const base = {
  waitingOnYou: [], productionLine: [], productionMore: 0, failed: [], waitingCount: 0, capacity: 1, keys: {},
  baseFails: [], mainBreaks: [], restart: null, cellImage: null, canOperate: true, claudeToken: null,
};
const draining = (running: number) => ({ ...base, factory: [{ kind: "drain", reason: "deploy" }], running });
const lifted = { ...base, factory: [] };
let floor: object;
let events: ReadableStreamDefaultController<Uint8Array>;
const sent: string[] = [];

const call: Call = async (path, init) => {
  if (path === "/bff/v1/events") return new Response(new ReadableStream({ start: (c) => void (events = c) }));
  if (path === "/bff/v1/floor") return Response.json(floor);
  if (path === "/bff/v1/overrides") {
    sent.push((JSON.parse(String(init?.body)) as { kind: string }).kind);
    return Response.json({});
  }
  return new Response("{}", { status: 404 });
};

let vite: ViteDevServer;
let App: (p: { call: Call; path?: string }) => ReactElement;
let createElement: typeof import("react").createElement;
let createRoot: typeof import("react-dom/client").createRoot;

before(async () => {
  vite = await createServer({
    configFile: join(import.meta.dirname, "..", "vite.config.ts"),
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
    logLevel: "silent",
  });
  ({ App } = await vite.ssrLoadModule("/src/App.tsx"));
  ({ createElement } = await import("react"));
  // React looks for a DOM as react-dom/client loads, so the stand-ins come first.
  const window = {
    document: doc, Notification: FakeNotification, focus() {}, HTMLIFrameElement: class {}, event: undefined,
    setTimeout, clearTimeout, addEventListener() {}, removeEventListener() {},
  };
  Object.assign(globalThis, { window, document: doc, FormData: FakeFormData, IS_REACT_ACT_ENVIRONMENT: true });
  ({ createRoot } = await import("react-dom/client"));
});

after(async () => {
  await vite?.close();
});

/** Opens Floor's page on the floor the factory has now. It closes as the test ends, or its timers would keep Node up. */
async function openFloor(t: TestContext) {
  const div = new FakeNode(1, "div");
  const root = createRoot(div as unknown as Element);
  const close = () => act(async () => root.unmount());
  t.after(close);
  await act(async () => root.render(createElement(App, { call, path: "/" })));
  await until(() => div.textContent.includes("Controls"), "Floor never drew its first read");
  return { div, close };
}

/** Waits, letting React draw, until `done` holds. */
async function until(done: () => boolean, otherwise: string) {
  const giveUp = Date.now() + 30_000;
  while (!done()) {
    assert.ok(Date.now() < giveUp, otherwise);
    await act(() => new Promise<void>((r) => setTimeout(r, 10)));
  }
}

/** Presses one of the Controls form's buttons, with a reason, as a browser's submit event reaches React. */
async function press(div: FakeNode, name: string) {
  const form = div.all().find((n) => n.attributes["aria-label"] === "Controls");
  const submitter = form?.all().find((n) => n.nodeName === "BUTTON" && n.textContent === name);
  const reason = form?.all().find((n) => n.name === "reason");
  assert.ok(form && submitter && reason, `Floor has no ${name} button or no Reason field`);
  reason.value = "deploy";
  const before = sent.length;
  const event = { type: "submit", target: form, currentTarget: form, submitter, bubbles: true, cancelable: true, timeStamp: Date.now(), preventDefault() {}, stopPropagation() {} };
  await act(async () => {
    for (const l of div.listeners) if (l.type === "submit" && !l.capture) l.fn(event);
  });
  await until(() => sent.length > before, `${name} was never sent`);
}

test("Floor's page watches each floor it draws for a drain that finishes, until the page goes", async (t) => {
  FakeNotification.permission = "granted";
  floor = draining(1);
  const { div, close } = await openFloor(t);
  assert.equal(doc.title, "Usual");
  floor = draining(0);
  events.enqueue(new TextEncoder().encode("data: {}\n\n"));
  await until(() => div.textContent.includes("Drain done"), "Floor never drew the live read");
  assert.equal(doc.title, "Drain done - Usual", "a live read reaches the watch");
  assert.deepEqual(seen.shown, ["Drain done"], "so did the first read, which had a cell running");
  floor = lifted;
  await press(div, "Resume");
  await until(() => !div.textContent.includes("Drain done"), "Floor never drew the read after Resume");
  assert.equal(doc.title, "Usual", "an accepted form's read reaches the watch");
  floor = draining(0);
  await press(div, "Drain");
  await until(() => div.textContent.includes("Drain done"), "Floor never drew the read after Drain");
  assert.equal(doc.title, "Drain done - Usual");
  await close();
  assert.equal(doc.title, "Usual", "the watch stops with the page");
});

test("only Drain, of the Controls' buttons, asks the owner to allow notifications", async (t) => {
  FakeNotification.permission = "default";
  floor = lifted;
  const { div } = await openFloor(t);
  for (const [button, kind, asks] of [["Pause", "pause", 0], ["Resume", "resume", 0], ["Kill switch", "kill", 0], ["Prepare restart", "restart", 0], ["Drain", "drain", 1]] as const) {
    seen.asked = 0;
    await press(div, button);
    assert.equal(sent.at(-1), kind);
    assert.equal(seen.asked, asks, button);
  }
});
