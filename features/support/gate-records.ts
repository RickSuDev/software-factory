// What a step that calls the gate itself, and reads no readiness record, gives it to save records with (#528).
import type { GateContext } from "../../src/gate/readiness.ts";

/** Takes each readiness record and keeps none. */
export const keepNoRecord: GateContext["saveRecord"] = async () => {};
