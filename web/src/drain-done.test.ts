// What the browser's tab says of a drain (#743), against stand-ins for the tab and its notifications.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { FloorData } from "./api.ts";
import { askToNotify, startDrainWatch, type DrainTab, type Notifications } from "./drain-done.ts";

const floor = (running?: number) => ({ factory: [{ kind: "drain", reason: "deploy" }], running }) as unknown as FloorData;
const lifted = { factory: [] } as unknown as FloorData;

type Made = { title: string; body?: string; closed: boolean; onclick: ((e: any) => unknown) | null };

function stand(permission: Notifications["permission"] = "granted", fails = false) {
  const made: Made[] = [];
  const seen = { focused: 0, asked: 0 };
  class StandIn {
    static permission = permission;
    static async requestPermission() {
      seen.asked++;
      if (fails) throw new Error("not now");
      return permission;
    }
    onclick = null;
    closed = false;
    title: string;
    body?: string;
    constructor(title: string, options?: { body?: string }) {
      if (fails) throw new TypeError("Illegal constructor");
      this.title = title;
      this.body = options?.body;
      made.push(this);
    }
    close() {
      this.closed = true;
    }
  }
  const tab: DrainTab = { document: { title: "Usual" }, window: { focus: () => void seen.focused++ }, Notification: StandIn };
  return { tab, made, seen };
}

test("a drain that finishes changes the title and shows one notification, whose click brings the tab forward", () => {
  const { tab, made, seen } = stand();
  const w = startDrainWatch(tab);
  w.drew(floor(1));
  assert.equal(tab.document.title, "Usual");
  w.drew(floor(0));
  w.drew(floor(0));
  assert.equal(tab.document.title, "Drain done - Usual");
  assert.equal(made.length, 1);
  made[0].onclick?.({});
  assert.equal(seen.focused, 1);
  assert.ok(made[0].closed);
});

test("a drain already done when Floor opens shows in the title alone", () => {
  const { tab, made } = stand();
  startDrainWatch(tab).drew(floor(0));
  assert.match(tab.document.title, /^Drain done/);
  assert.equal(made.length, 0);
});

test("a drain with no count isn't done", () => {
  const { tab, made } = stand();
  const w = startDrainWatch(tab);
  w.drew(floor(1));
  w.drew(floor(undefined));
  assert.equal(tab.document.title, "Usual");
  assert.equal(made.length, 0);
});

test("a drain lifted while a cell runs is never announced, even if the next one Floor sees is already done", () => {
  const { tab, made } = stand();
  const w = startDrainWatch(tab);
  w.drew(floor(1));
  w.drew(lifted);
  w.drew(floor(0));
  assert.equal(made.length, 0);
});

test("lifting a finished drain brings the title back and closes its notification, which no longer holds", () => {
  const { tab, made } = stand();
  const w = startDrainWatch(tab);
  w.drew(floor(1));
  w.drew(floor(0));
  w.drew(lifted);
  assert.equal(tab.document.title, "Usual");
  assert.ok(made[0].closed);
});

test("a cell that starts again under the same drain takes back the title and the notification, and its end is announced again", () => {
  const { tab, made } = stand();
  const w = startDrainWatch(tab);
  w.drew(floor(1));
  w.drew(floor(0));
  w.drew(floor(1));
  assert.equal(tab.document.title, "Usual");
  assert.equal(made.length, 1);
  assert.ok(made[0].closed);
  w.drew(floor(0));
  assert.match(tab.document.title, /^Drain done/);
  assert.equal(made.length, 2);
  assert.ok(!made[1].closed);
});

test("a finished drain whose count goes missing takes back the title and the notification, and isn't announced again when the count returns as 0", () => {
  const { tab, made } = stand();
  const w = startDrainWatch(tab);
  w.drew(floor(1));
  w.drew(floor(0));
  w.drew(floor(undefined));
  assert.equal(tab.document.title, "Usual");
  assert.ok(made[0].closed);
  w.drew(floor(0));
  assert.match(tab.document.title, /^Drain done/);
  assert.equal(made.length, 1);
});

test("stopping leaves the tab its usual title", () => {
  const { tab } = stand();
  const w = startDrainWatch(tab);
  w.drew(floor(0));
  w.stop();
  assert.equal(tab.document.title, "Usual");
});

test("a browser that refuses to make a notification still gets the title", () => {
  const { tab } = stand("granted", true);
  const w = startDrainWatch(tab);
  w.drew(floor(1));
  w.drew(floor(0));
  assert.match(tab.document.title, /^Drain done/);
});

test("the owner is asked for notifications only while they've given no answer, and a failed ask does no harm", async () => {
  for (const [permission, asked] of [["default", 1], ["granted", 0], ["denied", 0]] as const) {
    const { tab, seen } = stand(permission);
    await askToNotify(tab.Notification);
    assert.equal(seen.asked, asked, permission);
  }
  await askToNotify(stand("default", true).tab.Notification);
  await askToNotify(undefined);
});
