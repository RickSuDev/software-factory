// `node scripts/time-check.ts <report>` warns when the scenario suite ran past its time limit (src/bdd/time-check.ts).
import { main } from "../src/bdd/time-check.ts";

process.exitCode = await main(process.argv.slice(2), process.env);
