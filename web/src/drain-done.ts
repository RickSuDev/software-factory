// What the browser's tab says of a drain (#743): its title, and one notification when a drain finishes while Floor is
// open. Kept free of React and of the browser's globals, as web/src/live.ts is, so it runs in Node against stand-ins.
// Floor's page starts it as the page mounts, tells it each floor it draws, whether from its first read, a live read or
// an accepted form, and stops it as the page goes.
// Nothing here does anything yet: the scenarios of features/pbi-743-drain-done-tab-title-and-notification.feature say
// what it's to do.
import type { FloorData } from "./api.ts";

/** The part of a browser notification Floor uses. */
export type ShownNotification = { onclick: ((e: any) => unknown) | null; close(): void };

/** The part of the browser's Notification class Floor uses. */
export type Notifications = {
  readonly permission: "default" | "granted" | "denied";
  requestPermission(): Promise<"default" | "granted" | "denied">;
  new (title: string, options?: { body?: string; tag?: string }): ShownNotification;
};

/** The browser's tab: in the browser, `document`, `window` and `window.Notification`. */
export type DrainTab = {
  document: { title: string };
  window: { focus(): void };
  /** Absent in a browser that has no notifications. */
  Notification?: Notifications;
};

export type DrainWatch = {
  /** Tells it the floor Floor has just drawn. */
  drew(floor: FloorData): void;
  /** Stops it, as Floor's page goes, and leaves the tab its usual title. */
  stop(): void;
};

/** Starts watching the floors Floor draws for a drain that finishes. */
export function startDrainWatch(_tab: DrainTab): DrainWatch {
  return { drew() {}, stop() {} };
}
