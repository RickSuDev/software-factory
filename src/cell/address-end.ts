// PBI 545: how the address stage's agent ends. An address attempt passes only when its agent's last message ends with
// the stage's completion result, ADDRESS_DONE, on a line of its own. An agent that ends any other way fails the
// attempt: one that stops after a tool was denied, runs out of turns, ends with no completion result, or stops to wait
// for instructions. The failed attempt's record gives the agent's last message as its reason and lists each tool call
// that was denied.
import type { AgentResult, DeniedCall } from "../agent/run.ts";

export type { DeniedCall };

/** #545's live evidence, printed once as the worker starts: the change acts only when an address attempt's agent runs. */
export const ADDRESS_END_LINE = "worker: an address attempt passes only when its addresser ends with ADDRESS DONE, and its record keeps whether it finished and each tool call it was denied (#545)";

/** The address stage's completion result: the last line of the PR addresser's last message once it has finished. */
export const ADDRESS_DONE = "ADDRESS DONE";

/** How the address attempt's agent ended, as its record gives it. `failureReason` is set only when it didn't finish. */
export type AddressEnd = { finished: boolean; deniedTools: DeniedCall[]; failureReason?: string };

/** Whether a message's last non-blank line is the completion result. */
export const endsDone = (text: string) => text.trimEnd().split("\n").at(-1)?.trim() === ADDRESS_DONE;

/** How the PR addresser's call ended. A call that failed, as one out of turns does, never finished. */
export function addressEnd(r: Pick<AgentResult, "ok" | "text" | "lastMessage" | "deniedTools">): AddressEnd {
  const deniedTools = r.deniedTools ?? [];
  if (r.ok && endsDone(r.text)) return { finished: true, deniedTools };
  const last = (r.lastMessage ?? (r.ok ? r.text : "")).trim();
  return { finished: false, deniedTools, failureReason: last || "The agent's last message was empty." };
}

/** The finding an attempt whose agent didn't finish fails with, for the next attempt's brief and the item's question. */
export function addressUnfinished(e: AddressEnd): string {
  const denied = e.deniedTools.length
    ? ` Its denied tool calls: ${e.deniedTools.map((d) => `${d.tool} ${JSON.stringify(d.input)}`).join("; ")}.`
    : "";
  return `The PR addresser ended without the address stage's completion result, \`${ADDRESS_DONE}\` on the last line of its last message, so it didn't finish. Its last message: ${JSON.stringify(e.failureReason ?? "")}.${denied}`;
}
