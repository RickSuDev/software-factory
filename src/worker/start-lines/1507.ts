// #1507: the BDD run's end retries a start time and says why it left a process, which runs in a cell or CI, not in the worker.
export const line =
  "bdd: a run tries a failed read or write of a process's start time again, and names each process it leaves running with when the start time was lost and the error (#1507)";
