// #884: a merge that changes only a .factory/ policy file the factory reads from main asks for no restart.
export const line =
  "worker: a change to .factory/dod.md, .factory/dor.md, .factory/scenarios.md, .factory/pr-review.md or .factory/risk.md on main needs no restart, so the cell image rebuilds from main unless the merge also changes code the control plane or the worker runs (#884)";
