// #1075: a PR body sent back to Open PR, which acts only when a body fails a Definition of Done line.
import { BODY_REWRITE_LINE } from "../../cell/engine.ts";

export const line = (): string => BODY_REWRITE_LINE;
