/**
 * #1074: address and PR review run the Definition of Done lines that name no CI check before they push the PR
 * addresser's commit. That acts only when an addresser commits, so the worker prints this line as main() starts, as the
 * item's live evidence. It isn't printed as the module loads, so a process that only imports it keeps a clean stdout.
 */
export const PRE_PUSH_DOD_LINE = "worker: address and PR review run the Definition of Done lines that name no CI check at the PR addresser's commit before they push it, and a failed line goes back to the addresser (#1074)";
