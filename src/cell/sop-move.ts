// PBI 173: a run pinned to an older SOP moves to the SOP in the cell image and carries on from its stage, instead of
// asking a question no answer can fix. The one run that can't move is one whose next stage the image's SOP lacks.
import type { Sop } from "../config/sop.ts";
import { Rejected, type CellApi, type TransitionBody } from "./api-client.ts";
import { ClaimUnreported, type CellContext } from "./engine.ts";

/** The kind of the system event that records a run's move from one SOP version to another, on the run's item. */
export const SOP_MOVED = "sop_moved";

/** What the cell needs from the cell API to move its run: a question when it can't, and the move when it can. */
export type SopMoveApi = Pick<CellApi, "transition"> & {
  /** Records the run's move to SOP `to` from SOP `from`, and logs it as a system event on the item. */
  moveSop(b: { from: string; to: string }): Promise<void>;
};

/**
 * Settles which SOP the run goes on with before any stage runs. A run pinned to the image's SOP goes on as it is. A run
 * pinned to another version moves to the image's SOP when that SOP has the run's next stage, and the context it gets
 * back carries the new version. A run whose next stage the image's SOP lacks asks for input, naming the stage, and gets
 * null, so no stage runs.
 *
 * The run keeps its config commit, its branch and the stage it was at; only the SOP it goes on with changes.
 */
export async function resumeOnImageSop(api: SopMoveApi, ctx: CellContext, sop: Sop): Promise<CellContext | null> {
  if (ctx.sopVersion === sop.version) return ctx;
  if (!sop.stages.some((s) => s.id === ctx.nextStage)) {
    const body = `This cell image has SOP ${sop.version}. The run is pinned to SOP ${ctx.sopVersion} and goes on at ${ctx.nextStage}, but SOP ${sop.version} has no ${ctx.nextStage} stage, so the run can't move to it.`;
    await block(api, body);
    return null;
  }
  try {
    await api.moveSop({ from: ctx.sopVersion, to: sop.version });
  } catch (e) {
    // #806: a move the cell API turns down is wrong as sent, so it isn't sent again: the item waits on a person instead.
    if (!(e instanceof Rejected)) throw e;
    await block(api, `The cell API turned down the run's move to SOP ${sop.version} from SOP ${ctx.sopVersion} with ${e.status}: "${e.why}". The move changed nothing, so the cell sent it no second time and ran no stage. A report the cell API turns down is a bug in the factory: once it's fixed, answer this question and the item goes back to Queued at ${ctx.nextStage}.`);
    return null;
  }
  return { ...ctx, sopVersion: sop.version };
}

/**
 * #806: blocks the item with `body` as its question. A block the cell API turns down is sent no second time: the client
 * has logged the refusal, and the claim ends with ClaimUnreported, so the cell exits non-zero without crashing.
 */
export async function block(api: Pick<CellApi, "transition">, body: string): Promise<void> {
  const b: TransitionBody = { event: "blocked", question: { kind: "needs_input", body } };
  await api.transition(b).catch((e: unknown) => {
    throw e instanceof Rejected ? new ClaimUnreported("the cell API turned down the block, so the item stays InProgress until its lease runs out") : e;
  });
}
