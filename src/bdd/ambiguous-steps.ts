// #1073: the steps a cucumber-js dry run found ambiguous or undefined, from its messages. `npm run merge-check`
// (scripts/merge-check.ts) names each ambiguous step with the files that define it, and each undefined one with the
// feature files that use it, so a merge of two branches that each pass alone, one defining a step twice or dropping a
// definition another still uses, fails there before the factory merges the second, instead of on main after it.
// `npm test` checks the @local scenarios' steps the same way (#1078, src/bdd/local-steps.test.ts), naming the scenarios.
//
// It imports nothing by relative path: the merge check's scenarios copy only the files its script reaches that way.

/** The slice of a Cucumber Messages envelope this module reads. */
export type StepEnvelope = {
  stepDefinition?: { id: string; pattern: { source: string }; sourceReference: { uri?: string; location?: { line: number } } };
  pickle?: { id: string; name?: string; uri: string; steps: { id: string; text: string }[] };
  testCase?: { pickleId: string; testSteps: { pickleStepId?: string; stepDefinitionIds?: string[] }[] };
};

/** What a report names as using a step, from the scenario that does: by default its feature file. */
export type UsedBy = (scenario: { name?: string; uri: string }) => string;

/** Names the scenario itself, with its feature file (#1078). */
export const scenarioOf: UsedBy = ({ name, uri }) => `the scenario "${name}" (${uri})`;

const featureOf: UsedBy = ({ uri }) => uri;

/** One ambiguous step: its text, the feature files or scenarios that use it, and each definition it matches, by `file:line`. */
export type AmbiguousStep = { text: string; usedIn: string[]; definitions: { pattern: string; at: string }[] };

/** One undefined step: its text and the feature files or scenarios that use it. */
export type UndefinedStep = { text: string; usedIn: string[] };

/** Each step that matches more than one definition, once per text and set of definitions, in the order first met. */
export function ambiguousSteps(envelopes: StepEnvelope[], usedBy: UsedBy = featureOf): AmbiguousStep[] {
  return scan(envelopes, usedBy).ambiguous;
}

/** Each step that matches no definition, once per text, in the order first met. */
export function undefinedSteps(envelopes: StepEnvelope[], usedBy: UsedBy = featureOf): UndefinedStep[] {
  return scan(envelopes, usedBy).undefined;
}

function scan(envelopes: StepEnvelope[], usedBy: UsedBy): { ambiguous: AmbiguousStep[]; undefined: UndefinedStep[] } {
  const defs = new Map<string, { pattern: string; at: string }>();
  const pickles = new Map<string, { user: string; steps: Map<string, string> }>();
  for (const e of envelopes) {
    if (e.stepDefinition) {
      const { id, pattern, sourceReference: ref } = e.stepDefinition;
      defs.set(id, { pattern: pattern.source, at: `${ref.uri ?? "(unknown file)"}${ref.location ? `:${ref.location.line}` : ""}` });
    }
    if (e.pickle) pickles.set(e.pickle.id, { user: usedBy(e.pickle), steps: new Map(e.pickle.steps.map((s) => [s.id, s.text])) });
  }
  const found = new Map<string, AmbiguousStep>();
  const missing = new Map<string, UndefinedStep>();
  for (const e of envelopes) {
    const tc = e.testCase;
    if (!tc) continue;
    const pickle = pickles.get(tc.pickleId);
    for (const step of tc.testSteps) {
      const ids = step.stepDefinitionIds ?? [];
      // A hook's step has no pickle step.
      if (!step.pickleStepId) continue;
      const text = pickle?.steps.get(step.pickleStepId) ?? "(unknown step)";
      if (!ids.length) {
        const seen = missing.get(text) ?? { text, usedIn: [] };
        if (pickle && !seen.usedIn.includes(pickle.user)) seen.usedIn.push(pickle.user);
        missing.set(text, seen);
        continue;
      }
      if (ids.length < 2) continue;
      const definitions = ids.map((id) => defs.get(id) ?? { pattern: "(unknown)", at: `(definition ${id})` });
      const key = `${text}\0${definitions.map((d) => d.at).sort().join("\0")}`;
      const seen = found.get(key) ?? { text, usedIn: [], definitions };
      if (pickle && !seen.usedIn.includes(pickle.user)) seen.usedIn.push(pickle.user);
      found.set(key, seen);
    }
  }
  return { ambiguous: [...found.values()], undefined: [...missing.values()] };
}

/**
 * The report of `check`, the merge check unless told otherwise: one paragraph per ambiguous step, naming the step and
 * each file that defines it with no blank line inside, then one per undefined step, naming what uses it. With neither,
 * a line saying every step has one definition.
 */
export function ambiguousReport(steps: AmbiguousStep[], undefinedOnes: UndefinedStep[] = [], check = "merge-check"): string {
  if (!steps.length && !undefinedOnes.length) return `${check}: every step the feature files use matches one step definition.\n`;
  const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
  const blocks: string[] = [];
  if (steps.length) {
    blocks.push(`${check}: ${plural(steps.length, "ambiguous step")}. Keep one definition of each and delete the others.`);
    blocks.push(...steps.map((s) => [
      `Ambiguous step "${s.text}", used in ${s.usedIn.join(", ")}, matches ${s.definitions.length} step definitions:`,
      ...s.definitions.map((d) => `  ${d.at}  ${JSON.stringify(d.pattern)}`),
    ].join("\n")));
  }
  if (undefinedOnes.length) {
    blocks.push(`${check}: ${plural(undefinedOnes.length, "undefined step")}. Define each in features/steps/, or change the scenario to a step that exists.`);
    blocks.push(...undefinedOnes.map((s) => `Undefined step "${s.text}", used in ${s.usedIn.join(", ")}, matches no step definition.`));
  }
  return `${blocks.join("\n\n")}\n`;
}
