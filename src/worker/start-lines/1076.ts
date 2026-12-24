// #1076: the package cache keeper, whose fills act only when a lockfile changes on main.
import { SETUP_CACHE_LINE } from "../setup-cache.ts";

export const line = (): string => SETUP_CACHE_LINE;
