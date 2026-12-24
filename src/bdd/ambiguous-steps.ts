// #1073: the steps a cucumber-js dry run found ambiguous, from its messages. `npm run merge-check` (scripts/merge-check.ts)
// names each with the files that define it, so a merge of two branches that each define the same step fails there
// before the factory merges the second, instead of on main after it.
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

/** Each step that matches more than one definition, once per text and set of definitions, in the order first met. */
export function ambiguousSteps(envelopes: StepEnvelope[]): AmbiguousStep[] {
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
  for (const e of envelopes) {
    const tc = e.testCase;
    if (!tc) continue;
    const pickle = pickles.get(tc.pickleId);
    for (const step of tc.testSteps) {
      const ids = step.stepDefinitionIds ?? [];
      if (ids.length < 2 || !step.pickleStepId) continue;
      const text = pickle?.steps.get(step.pickleStepId) ?? "(unknown step)";
      const definitions = ids.map((id) => defs.get(id) ?? { pattern: "(unknown)", at: `(definition ${id})` });
      const key = `${text}\0${definitions.map((d) => d.at).sort().join("\0")}`;
      const seen = found.get(key) ?? { text, usedIn: [], definitions };
      if (pickle && !seen.usedIn.includes(pickle.uri)) seen.usedIn.push(pickle.uri);
      found.set(key, seen);
    }
  }
  return [...found.values()];
}

/**
 * The merge check's report: one paragraph per ambiguous step, naming the step and each file that defines it with no
 * blank line inside, or a line saying every step has one definition.
 */
export function ambiguousReport(steps: AmbiguousStep[]): string {
  if (!steps.length) return "merge-check: every step the feature files use matches one step definition.\n";
  const paragraphs = steps.map((s) => [
    `Ambiguous step "${s.text}", used in ${s.usedIn.join(", ")}, matches ${s.definitions.length} step definitions:`,
    ...s.definitions.map((d) => `  ${d.at}  ${JSON.stringify(d.pattern)}`),
  ].join("\n"));
  const head = `merge-check: ${steps.length} ambiguous step${steps.length === 1 ? "" : "s"}. Keep one definition of each and delete the others.`;
  return `${[head, ...paragraphs].join("\n\n")}\n`;
}
