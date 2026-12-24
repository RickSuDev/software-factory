// #1073: the steps a cucumber-js dry run found ambiguous or undefined, from its messages. `npm run merge-check`
// (scripts/merge-check.ts) names each ambiguous step with the files that define it, and each undefined one with the
// feature files that use it, so a merge of two branches that each pass alone, one defining a step twice or dropping a
// definition another still uses, fails there before the factory merges the second, instead of on main after it.
//
// It imports nothing by relative path: the merge check's scenarios copy only the files its script reaches that way.

/** The slice of a Cucumber Messages envelope this module reads. */
export type StepEnvelope = {
  stepDefinition?: { id: string; pattern: { source: string }; sourceReference: { uri?: string; location?: { line: number } } };
  pickle?: { id: string; uri: string; steps: { id: string; text: string }[] };
  testCase?: { pickleId: string; testSteps: { pickleStepId?: string; stepDefinitionIds?: string[] }[] };
};

/** One ambiguous step: its text, the feature files that use it, and each definition it matches, by `file:line`. */
export type AmbiguousStep = { text: string; usedIn: string[]; definitions: { pattern: string; at: string }[] };

/** One undefined step: its text and the feature files that use it. */
export type UndefinedStep = { text: string; usedIn: string[] };

/** Each step that matches more than one definition, once per text and set of definitions, in the order first met. */
export function ambiguousSteps(envelopes: StepEnvelope[]): AmbiguousStep[] {
  return scan(envelopes).ambiguous;
}

/** Each step that matches no definition, once per text, in the order first met. */
export function undefinedSteps(envelopes: StepEnvelope[]): UndefinedStep[] {
  return scan(envelopes).undefined;
}

function scan(envelopes: StepEnvelope[]): { ambiguous: AmbiguousStep[]; undefined: UndefinedStep[] } {
  const defs = new Map<string, { pattern: string; at: string }>();
  const pickles = new Map<string, { uri: string; steps: Map<string, string> }>();
  for (const e of envelopes) {
    if (e.stepDefinition) {
      const { id, pattern, sourceReference: ref } = e.stepDefinition;
      defs.set(id, { pattern: pattern.source, at: `${ref.uri ?? "(unknown file)"}${ref.location ? `:${ref.location.line}` : ""}` });
    }
    if (e.pickle) pickles.set(e.pickle.id, { uri: e.pickle.uri, steps: new Map(e.pickle.steps.map((s) => [s.id, s.text])) });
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
        if (pickle && !seen.usedIn.includes(pickle.uri)) seen.usedIn.push(pickle.uri);
        missing.set(text, seen);
        continue;
      }
      if (ids.length < 2) continue;
      const definitions = ids.map((id) => defs.get(id) ?? { pattern: "(unknown)", at: `(definition ${id})` });
      const key = `${text}\0${definitions.map((d) => d.at).sort().join("\0")}`;
      const seen = found.get(key) ?? { text, usedIn: [], definitions };
      if (pickle && !seen.usedIn.includes(pickle.uri)) seen.usedIn.push(pickle.uri);
      found.set(key, seen);
    }
  }
  return { ambiguous: [...found.values()], undefined: [...missing.values()] };
}

/**
 * The merge check's report: one paragraph per ambiguous step, naming the step and each file that defines it with no
 * blank line inside, then one per undefined step, naming the feature files that use it. With neither, a line saying
 * every step has one definition.
 */
export function ambiguousReport(steps: AmbiguousStep[], undefinedOnes: UndefinedStep[] = []): string {
  if (!steps.length && !undefinedOnes.length) return "merge-check: every step the feature files use matches one step definition.\n";
  const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
  const blocks: string[] = [];
  if (steps.length) {
    blocks.push(`merge-check: ${plural(steps.length, "ambiguous step")}. Keep one definition of each and delete the others.`);
    blocks.push(...steps.map((s) => [
      `Ambiguous step "${s.text}", used in ${s.usedIn.join(", ")}, matches ${s.definitions.length} step definitions:`,
      ...s.definitions.map((d) => `  ${d.at}  ${JSON.stringify(d.pattern)}`),
    ].join("\n")));
  }
  if (undefinedOnes.length) {
    blocks.push(`merge-check: ${plural(undefinedOnes.length, "undefined step")}. Define each in features/steps/, or change the scenario to a step that exists.`);
    blocks.push(...undefinedOnes.map((s) => `Undefined step "${s.text}", used in ${s.usedIn.join(", ")}, matches no step definition.`));
  }
  return `${blocks.join("\n\n")}\n`;
}
