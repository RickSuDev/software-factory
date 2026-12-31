// #1103: a criteria change, a rules edit, an operator's stop or a merge closes the run's started attempts. Each is rare
// on an InProgress item, so the worker says so as it starts.
export const line =
  "worker: a criteria change, a rules edit, an operator's stop or a merge closes the item's started attempts as it leaves InProgress (#1103)";
