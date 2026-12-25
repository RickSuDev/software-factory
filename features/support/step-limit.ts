// The suite's default step limit (#1190): a step that sets no limit of its own gets src/bdd/step-limit.ts's 60 seconds,
// not cucumber's 5. A step that sets its own limit keeps it.
import { setDefaultTimeout } from "@cucumber/cucumber";
import { DEFAULT_STEP_LIMIT_MS } from "../../src/bdd/step-limit.ts";

setDefaultTimeout(DEFAULT_STEP_LIMIT_MS);
