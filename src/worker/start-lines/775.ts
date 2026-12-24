// #775: the claim's wait on a locked row, which acts only when every claimable item is locked.
import { CLAIM_LOCK_WAIT_LINE } from "../../store/items.ts";

export const line = (): string => CLAIM_LOCK_WAIT_LINE;
