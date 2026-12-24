// #1076: the package cache keeper, whose fills act only when a lockfile changes on main. The line names the factory's
// own repo with the folder its .factory/config.yml in the worker's checkout sets as commands.setup_cache, or says no
// repo sets it, so the line shows whether the factory caches anything.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseRepoConfig } from "../../config/repo-config.ts";
import { setupCacheLine } from "../setup-cache.ts";

const checkout = join(import.meta.dirname, "..", "..", "..");

/** The folder the checkout's own config sets as commands.setup_cache, or null when it sets none or can't be read. */
export function ownSetupCache(root: string = checkout): string | null {
  try {
    const { commands } = parseRepoConfig(readFileSync(join(root, ".factory", "config.yml"), "utf8"));
    return commands.setup && commands.setupCache ? commands.setupCache : null;
  } catch {
    return null;
  }
}

/** The checkout's repo as owner/name from its origin, or a plain name when origin can't be read. */
function ownRepo(root: string): string {
  try {
    const url = execFileSync("git", ["remote", "get-url", "origin"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    const m = url.match(/github\.com[:/]([^/]+\/[^/]+?)(\.git)?$/);
    if (m) return m[1]!;
  } catch {
    // no git, or no origin
  }
  return "the factory's own repo";
}

export const line = (root: string = checkout): string => {
  const folder = ownSetupCache(root);
  return setupCacheLine(folder ? [{ repo: ownRepo(root), folder }] : []);
};
