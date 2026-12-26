// #1404: the coding model every coding call names. It's a runtime setting on the Configuration page, beside the effort,
// kept on the one wip_policy row's `coding_model` column. While none is set, the factory uses the SOP's `models.coding`.
// A cell reads it once, when it starts; the control plane's split, rewrite and Retro calls read it each time they run.
import type pg from "pg";

/** The message a value that isn't a model ID is turned down with. */
export const MODEL_ID_RULE = "A model ID starts with claude- and holds only lowercase letters, digits and hyphens.";

/** The coding model set now, or null while none is set and the SOP's `models.coding` is the one in use. */
export async function currentCodingModel(_c: pg.Pool | pg.PoolClient): Promise<string | null> {
  throw new Error("not built yet: #1404's coding model setting");
}
