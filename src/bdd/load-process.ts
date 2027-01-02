// One load process of `npm run bdd:repeat -- --load <k>` (#1026). It keeps a processor busy until it's killed, or until its
// stdin ends, as it does when the script that started it is gone. Between two stretches of work it lets the event loop
// turn, so it sees that end.
process.stdin.on("end", () => process.exit()).on("error", () => process.exit()).resume();

function work(): void {
  let x = 0;
  for (let i = 0; i < 10_000_000; i++) x = (x + i) | 0;
  setImmediate(work);
}
work();
