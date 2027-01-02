// #1731: an item rarely waits for data, so the worker says as it starts that such an item isn't claimed until enough is in.
export const line =
  "scheduler: an item blocked by a closed data collection PBI isn't claimed until the amount of data that PBI asks for is in (#1731)";
