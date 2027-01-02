// #540: a criterion that contradicts a shipped scenario is rare, so the worker says as it starts what Readiness checks.
export const line =
  "readiness: an item whose acceptance criterion contradicts an earlier shipped PBI's scenario stays NotReady, and the reason names that PBI (#540)";
