// #1106: GitHub reads ask again with the last answer's ETag, so a 304 doesn't count against the API limit.
import { ETAG_LINE } from "../../adapters/github/etag.ts";

export const line = (): string => ETAG_LINE;
