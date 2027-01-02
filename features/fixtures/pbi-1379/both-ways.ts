// #1379: matches a step with the faster matching and with cucumber-js's own, and says how the two differ. "cucumber-js's
// own" is every definition whose expression matches the step's text, as its StepDefinition's matchesStepName finds them,
// asked of the expression itself so that a faster matching put in that method's place isn't compared with itself.
import type { Argument } from "@cucumber/cucumber-expressions";
import { isDeepStrictEqual } from "node:util";
import { fasterMatching, type Matchable } from "../../../src/bdd/step-matching.ts";

/** A step matched both ways: how many definitions each found, and how what they found differs, if it does. */
export type Matched = { step: string; own: number; faster: number; definitionsDiffer?: string; argumentsDiffer?: string };

type Named = Matchable & { id: string };

/** What a definition is given for an argument: its text and place in the step, and the value made of it. */
function given(args: readonly Argument[]): unknown[] {
  return args.map((a) => {
    let value: unknown;
    try {
      value = a.getValue({});
    } catch (e) {
      value = `throws ${String(e)}`;
    }
    return { text: a.group.value, start: a.group.start, end: a.group.end, value };
  });
}

/** Gives the function that matches a step's text against `definitions` both ways. */
export function bothWays<D extends Named>(definitions: readonly D[]): (step: string) => Matched {
  const faster = fasterMatching(definitions);
  return (step) => {
    const own = new Map<string, readonly Argument[]>();
    for (const d of definitions) {
      const args = d.expression.match(step);
      if (args) own.set(d.id, args);
    }
    const found = faster(step);
    const ids = found.map((f) => f.definition.id).sort();
    const out: Matched = { step, own: own.size, faster: found.length };
    const ownIds = [...own.keys()].sort();
    if (!isDeepStrictEqual(ids, ownIds)) out.definitionsDiffer = `cucumber-js's own found ${JSON.stringify(ownIds)}, the faster matching ${JSON.stringify(ids)}`;
    for (const f of found) {
      const a = own.get(f.definition.id);
      if (a && !isDeepStrictEqual(given(f.args), given(a))) out.argumentsDiffer = `${f.definition.id} got ${JSON.stringify(given(a))} from cucumber-js's own and ${JSON.stringify(given(f.args))} from the faster matching`;
    }
    return out;
  };
}
