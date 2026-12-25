// #826: rate-limit pacing, which holds anything back only when an installation runs low.
import { RATE_LIMIT_LINE } from "../../adapters/github/rate-limit.ts";

export const line = (): string => RATE_LIMIT_LINE;
