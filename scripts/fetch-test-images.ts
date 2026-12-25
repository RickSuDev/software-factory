// Fetches the test suite's Docker images before the first test (#1197). The work is in src/bdd/test-images.ts.
import { main } from "../src/bdd/test-images.ts";

process.exitCode = await main(process.env);
