// The item's data a stage's brief carries, as the JSON after "The item follows as JSON". #996: a red main's bug item's
// data also holds the failed checks its main_break row records, each with its URL and the failing tests its log names,
// so a criterion such as "every check below passes" names checks the brief holds. Any other item's data is its title
// and acceptance criteria alone.

/** A failed check of a red main, as GET /context hands it to the cell in `redMainChecks`. */
export type RedMainCheck = { name: string; url: string; tests: string[] };

export type ItemData = {
  title: string;
  acceptanceCriteria: { tag: string; text: string }[];
  failedChecks?: { name: string; url: string; failingTests: string[] }[];
};

export function itemData(ctx: { title: string; acceptanceCriteria: string[]; redMainChecks?: RedMainCheck[] }): ItemData {
  const data: ItemData = { title: ctx.title, acceptanceCriteria: ctx.acceptanceCriteria.map((text, i) => ({ tag: `@ac-${i + 1}`, text })) };
  if (ctx.redMainChecks?.length) data.failedChecks = ctx.redMainChecks.map((c) => ({ name: c.name, url: c.url, failingTests: [...c.tests] }));
  return data;
}

/** The worker's startup line for #996, its live evidence: a red main is rare, so the line shows the code is loaded. */
export const RED_MAIN_BRIEF_LINE = "cell: a red main's bug item's briefs hold its failed checks and failing tests";
