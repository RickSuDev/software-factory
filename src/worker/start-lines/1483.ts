// #1483: open-pr acts on CI that failed on the head before it starts its agent session.
export const line = (): string =>
  "worker: open-pr acts on a failed CI read of the head before it starts its agent session, re-running the failed checks once and sending the item back to Green, or to the base question, when they fail again (#1483)";
