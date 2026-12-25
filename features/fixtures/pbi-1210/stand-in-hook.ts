// #1210: the stand-in a nested run or a unit-test run of features/steps/pbi-1210.steps.ts is given. The step file starts
// that run with NODE_OPTIONS importing this module, so every Node process of the run, the cucumber-js workers or the
// test files' processes included, loads it before any code of the repo's.
//
// PBI1210_STAND_IN holds the stand-in as JSON: `{ "file": <absolute path>, "edits": [[<text>, <replacement>], ...] }`.
// The module registers a load hook that hands back that file's source with each text put back by its replacement, and
// every other module as it is. A text the file doesn't hold throws as the file loads, so a stand-in that no longer
// fits the code it breaks fails the run loudly rather than leaving the code unbroken.
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";

type StandIn = { file: string; edits: [string, string][] };

const raw = process.env.PBI1210_STAND_IN;
if (raw) {
  const standIn = JSON.parse(raw) as StandIn;
  const url = pathToFileURL(standIn.file).href;
  registerHooks({
    load(u, context, nextLoad) {
      const loaded = nextLoad(u, context);
      if (u !== url) return loaded;
      let source = String(loaded.source);
      for (const [text, replacement] of standIn.edits) {
        if (!source.includes(text)) throw new Error(`#1210's stand-in for ${standIn.file} doesn't fit it: no ${JSON.stringify(text)} in it`);
        source = source.replace(text, replacement);
      }
      return { ...loaded, source };
    },
  });
}
