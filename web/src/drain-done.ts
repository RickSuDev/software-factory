// What the browser's tab says of a drain (#743): its title, and one notification when a drain finishes while Floor is
// open. Kept free of React and of the browser's globals, as web/src/live.ts is, so it runs in Node against stand-ins.
// Floor's page starts it as the page mounts, tells it each floor it draws, whether from its first read, a live read or
// an accepted form, and stops it as the page goes.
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

/** Whether the factory drains and no cell is running. A floor with no count of the cells doesn't say. */
export const drainDone = (f: FloorData) => f.running === 0 && f.factory.some((o) => o.kind === "drain");

/** Starts watching the floors Floor draws for a drain that finishes. */
export function startDrainWatch(tab: DrainTab): DrainWatch {
  const usual = tab.document.title;
  /** Whether Floor has drawn this drain with a cell still running, so its end is news. */
  let sawRunning = false;
  let shown: ShownNotification | undefined;

  function notify(): void {
    const N = tab.Notification;
    if (N?.permission !== "granted") return;
    try {
      // One tag, so Floor open in two tabs leaves one notification on screen.
      const n = new N("Drain done", { body: "No cell is running, so it's safe to restart the factory or stop Docker.", tag: "drain-done" });
      n.onclick = () => {
        tab.window.focus();
        n.close();
      };
      shown = n;
    } catch {
      // Some browsers, such as Chrome on Android, have the class but throw when a page makes one. The title still says it.
    }
  }

  return {
    drew(f) {
      const done = drainDone(f);
      tab.document.title = done ? `Drain done - ${usual}` : usual;
      if (done) {
        if (sawRunning) notify();
        sawRunning = false;
        return;
      }
      // What an earlier notification says no longer holds.
      shown?.close();
      shown = undefined;
      if (!f.factory.some((o) => o.kind === "drain")) sawRunning = false;
      else if (f.running) sawRunning = true;
    },
    stop() {
      tab.document.title = usual;
    },
  };
}

/**
 * Asks the owner to allow notifications, unless they've already answered. Floor calls it as the owner presses Drain,
 * since a browser may show the question only in answer to a click. A refusal or a failure changes nothing else.
 */
export async function askToNotify(N: Notifications | undefined): Promise<void> {
  if (N?.permission !== "default") return;
  try {
    await N.requestPermission();
  } catch {
    // The tab's title and the banner still say when the drain is done.
  }
}
