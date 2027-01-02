// The suite's steps are matched with their definitions the faster way (#1379, src/bdd/step-matching.ts), in every run
// that loads features/support. cucumber-js has no setting for it, so its StepDefinition's matchesStepName is replaced:
// it asks that of every definition for each step as it puts the scenarios together. #1379's @ac-2 compares the two ways.
import { createRequire } from "node:module";
import { useFasterMatching } from "../../src/bdd/step-matching.ts";

const require = createRequire(import.meta.url);
useFasterMatching((require("@cucumber/cucumber/lib/models/step_definition") as { default: Parameters<typeof useFasterMatching>[0] }).default);
