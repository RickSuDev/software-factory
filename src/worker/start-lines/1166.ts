// #1166: a cell's own GitHub calls keep to the factory's one rate-limit tracker, through the cell API's GET and POST
// /rate-limit. A hold happens only once an installation's limit is reached, so the worker says so as it starts.
export const line =
  "worker: a cell sends GitHub nothing while a rate-limit hold stands for its installation, and a refusal GitHub gives a cell holds the board poll too, for an hour at most (#1166)";
