// `npm run coverage:compare -- <baseline> <new>` (#726). The work is in src/coverage/compare.ts.
import { main } from "../src/coverage/compare.ts";

process.exitCode = await main(process.argv.slice(2));
