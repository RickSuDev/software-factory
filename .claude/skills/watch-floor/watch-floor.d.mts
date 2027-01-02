// Types for the part of watch-floor.mjs that src/watch-floor.test.ts imports. The script stays plain JavaScript, so it
// runs without a build.
/** The Floor's JSON, as far as the wait reads it. */
export type FloorView = {
  restart: { running: number } | null;
  factory: { kind: string; reason: string }[];
  productionLine: object[];
};
/** How the wait ended: no cell runs, a STOP line's text, or the items that held a Prepare restart it withdrew. */
export type WaitEnd = { stop?: string; held?: string[]; minutes?: number };
export function waitForCells(deps: {
  reason: string | null;
  floor: () => Promise<FloorView | null>;
  withdraw: () => Promise<unknown>;
  say: (line: string) => void;
  now?: () => number;
  sleep?: (ms: number) => Promise<unknown>;
}): Promise<WaitEnd>;
/** One restart's Floor reads and override posts, which share a session and sign in again after a 401. */
export function floorSession(deps: {
  jar: unknown;
  signIn: () => Promise<unknown>;
  call: (jar: unknown, path: string, init?: object) => Promise<unknown>;
}): { floor: () => Promise<FloorView | null>; override: (kind: string, reason: string, more?: object) => Promise<unknown> };
