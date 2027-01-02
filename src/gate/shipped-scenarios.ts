// #540: the scenarios of the PBIs a repo already shipped, as the readiness judge reads them to tell whether an item's
// acceptance criterion contradicts one. A feature file belongs to the PBI its feature's @pbi-N tag names.
import { AstBuilder, GherkinClassicTokenMatcher, Parser } from "@cucumber/gherkin";
import { IdGenerator, type Background, type Scenario, type Step, type TableRow } from "@cucumber/messages";

/**
 * One feature file of a shipped PBI, as JSON lines that each name the PBI. `head` names the feature and holds its
 * background steps, and `lines` holds each scenario, with a line before the scenarios of a rule that names the rule.
 */
export type ShippedFile = { pbi: number; head: string; lines: string[] };

/**
 * The most characters of shipped scenarios one judge call holds. A call then stays under 100,000 tokens, where the
 * triage model's price per token goes up (src/agent/rates.ts), and well within a context window of 200,000.
 */
export const SHIPPED_PART_CHARS = 250_000;

/** Whether a dor.md line asks about the scenarios of earlier PBIs, so the judge needs them to answer it. */
export const asksOfShipped = (line: string): boolean => /\bscenarios?\b/i.test(line) && /\b(?:shipped|earlier)\b/i.test(line);

const row = (r: TableRow) => `| ${r.cells.map((c) => c.value).join(" | ")} |`;

function stepText(s: Step): string {
  const table = s.dataTable ? `\n${s.dataTable.rows.map(row).join("\n")}` : "";
  const doc = s.docString ? `\n"""\n${s.docString.content}\n"""` : "";
  return `${s.keyword}${s.text}${table}${doc}`;
}

const background = (b: Background | undefined) => (b ? { background: b.steps.map(stepText) } : {});

function scenarioLine(pbi: number, s: Scenario): string {
  const examples = s.examples.map((e) => [...(e.tableHeader ? [e.tableHeader] : []), ...e.tableBody].map(row).join("\n"));
  return JSON.stringify({ pbi, scenario: s.name, steps: s.steps.map(stepText), ...(examples.length ? { examples } : {}) });
}

/**
 * The shipped scenarios in a repo's feature files. Tags, comments and descriptions are left out, since they check
 * nothing. A file with no PBI tag belongs to no PBI, so it's left out too. One that doesn't parse is given as its whole
 * text, so what it checks isn't missed.
 */
export function shippedScenarios(files: { path: string; text: string }[]): ShippedFile[] {
  const out: ShippedFile[] = [];
  for (const { path, text } of files) {
    let feature;
    try {
      feature = new Parser(new AstBuilder(IdGenerator.incrementing()), new GherkinClassicTokenMatcher()).parse(text).feature;
    } catch {
      const tag = /^[ \t]*@(?:.*\s@)?pbi-(\d+)\b/m.exec(text);
      if (tag) out.push({ pbi: Number(tag[1]), head: JSON.stringify({ pbi: Number(tag[1]), feature: path }), lines: [JSON.stringify({ pbi: Number(tag[1]), text })] });
      continue;
    }
    const tag = feature?.tags.map((t) => /^@pbi-(\d+)$/.exec(t.name)).find((m) => m !== null);
    if (!feature || !tag) continue;
    const pbi = Number(tag[1]);
    const lines: string[] = [];
    for (const child of feature.children) {
      if (child.scenario) lines.push(scenarioLine(pbi, child.scenario));
      if (!child.rule) continue;
      lines.push(JSON.stringify({ pbi, rule: child.rule.name, ...background(child.rule.children.find((c) => c.background)?.background) }));
      for (const c of child.rule.children) if (c.scenario) lines.push(scenarioLine(pbi, c.scenario));
    }
    out.push({ pbi, head: JSON.stringify({ pbi, feature: feature.name, ...background(feature.children.find((c) => c.background)?.background) }), lines });
  }
  return out;
}

/** `files` without those of the item itself, whose scenarios are never an earlier PBI's. */
export const earlierThan = (files: ShippedFile[], externalId: string): ShippedFile[] => files.filter((f) => String(f.pbi) !== externalId);

/**
 * `files` as texts of at most `limit` characters, one for each judge call, that hold every scenario between them. A file
 * stays whole when it fits one part. One that doesn't is split between its lines, each part opening with its head. Only
 * a single line longer than the limit makes a part longer than it.
 */
export function shippedParts(files: ShippedFile[], limit = SHIPPED_PART_CHARS): string[] {
  const parts: string[] = [];
  let part = "";
  const end = () => {
    if (part) parts.push(part);
    part = "";
  };
  for (const f of files) {
    const whole = [f.head, ...f.lines].join("\n");
    if (part && part.length + 1 + whole.length > limit) end();
    if (whole.length <= limit) {
      part = part ? `${part}\n${whole}` : whole;
      continue;
    }
    part = f.head;
    for (const line of f.lines) {
      if (part !== f.head && part.length + 1 + line.length > limit) {
        end();
        part = f.head;
      }
      part += `\n${line}`;
    }
  }
  end();
  return parts;
}
