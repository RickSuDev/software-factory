// #1379: matches every step of the suite's feature files both ways against all the suite's step definitions, in a
// process of its own, since a cucumber-js worker may have loaded only some step files. It takes the file to write to, and
// writes { definitions, steps: Matched[] } there, with one entry for each different step text: two steps of the same text
// match alike.
import { loadConfiguration, loadSupport } from "@cucumber/cucumber/api";
import type { Expression } from "@cucumber/cucumber-expressions";
import { writeFileSync } from "node:fs";
import { selectedPickles } from "../../../src/bdd/step-files.ts";
import { bothWays } from "./both-ways.ts";

const cwd = process.cwd();
const { runConfiguration } = await loadConfiguration(
  { file: false, provided: { paths: ["features/**/*.feature"], import: ["features/support/**/*.ts", "features/steps/**/*.ts"] } },
  { cwd },
);
// cucumber-js declares the library it gives back as opaque; its step definitions are on it.
const { stepDefinitions } = (await loadSupport(runConfiguration, { cwd })) as unknown as { stepDefinitions: { id: string; expression: Expression }[] };
const match = bothWays(stepDefinitions);
const texts = new Set(selectedPickles({ cwd, paths: ["features"] }).flatMap((p) => p.steps.map((s) => s.text)));
writeFileSync(process.argv[2]!, JSON.stringify({ definitions: stepDefinitions.length, steps: [...texts].map(match) }));
// A step file may leave something open, as cucumber-js's --force-exit allows.
process.exit(0);
