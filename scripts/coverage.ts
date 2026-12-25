// `npm run coverage` (#726). The work is in src/coverage/run.ts.
import { main } from "../src/coverage/run.ts";

process.exitCode = await main(process.argv.slice(2), process.cwd(), process.env);
