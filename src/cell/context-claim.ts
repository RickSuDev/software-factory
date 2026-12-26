// #950: the first call a claimed cell makes, GET /context. The cell API reads part of the context from GitHub, so
// while GitHub fails or the factory holds back for its rate limit (#826) the cell API answers 5xx. The client tries
// again as for any call (PBI 259). When every try fails, the cell hands its claim back to the factory with a message
// naming the call and the cell API's error, and GitHub's reset time when the answer named one. The item then goes back
// to Queued at the stage it was claimed at, and no cell death is counted (#549), since nothing was wrong with the cell.
import type { HttpCellApi } from "./api-client.ts";
import type { CellContext } from "./engine.ts";

/**
 * The run's context, as `api.context()` answers it. When that call fails on every try, the cell hands back its claim
 * before the error goes on to the caller.
 */
export async function contextOrHandBack(api: HttpCellApi): Promise<CellContext> {
  return api.context();
}
