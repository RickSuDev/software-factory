// A program PBI 468's practice scenarios start in the BFF's place, through PBI 288's startBff, as a scenario's BFF. It
// writes one JSON line with its process id, its port and the practice scenario that started it to the file
// PBI468_RECORDS names, then, as PBI468_MODE says:
//   plain     listens on PORT and says so, as the BFF does, and exits when asked to stop.
//   stubborn  listens on PORT and says so, and keeps running when sent SIGTERM, SIGINT or SIGHUP.
//   silent    never listens on any port, and keeps running until it's killed.
// In plain and stubborn modes, SIGUSR2 makes it stop listening on PORT and keep running, as PBI 829's steps ask of a
// BFF that still runs after its run but no longer holds its port.
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";

const port = Number(process.env.PORT);
const mode = process.env.PBI468_MODE ?? "plain";
const records = process.env.PBI468_RECORDS;
if (records) {
  appendFileSync(records, `${JSON.stringify({ event: "bff", pid: process.pid, port, mode, scenario: process.env.PBI468_SCENARIO ?? null, at: Date.now() })}\n`);
}

if (mode === "stubborn") {
  for (const s of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(s, () => console.log(`the stand-in BFF ignores ${s}`));
}

if (mode === "silent") {
  console.log("the stand-in BFF started, and won't listen on any port");
  setInterval(() => {}, 60_000);
} else {
  const server = createServer((_req, res) => res.end("the stand-in BFF\n"));
  server.on("error", (e) => {
    console.error(String(e));
    process.exit(1);
  });
  server.listen(port, () => console.log(`the BFF is listening on port ${port}`));
  process.on("SIGUSR2", () => {
    server.close(() => console.log(`the stand-in BFF stopped listening on port ${port}, and keeps running`));
    setInterval(() => {}, 60_000);
  });
}
