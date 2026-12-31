// PBI 1566: the stand-in `gh` that features/steps/pbi-1566.steps.ts puts first on the watch-floor command's PATH. It
// never reaches GitHub. PBI1566_DIR names a directory that holds:
// - board.json, a Board: the entries in listing order, and the priority issue 7 goes on showing whatever the edits;
// - calls.ndjson, where each call is written as one JSON line, a Call, before it's answered.
// It answers the calls a priority change can need, in gh's own shapes, and refuses any other with an error:
//   gh project item-list 4 --owner ricksu978 --format json [-L n]    30 entries unless -L asks for more
//   gh project field-list 4 --owner ricksu978 --format json [-L n]
//   gh project view 4 --owner ricksu978 --format json
//   gh project item-edit, naming the entry with --id, and the field and option by name (--field, --value) or by id
//     (--project-id, --field-id, --single-select-option-id)
//   gh api graphql, reading one entry's Priority through node(id:) and fieldValueByName
// An item-edit that names the entry by --url fails, as gh does: it can't find the entry that way.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

export type Entry = { issue: number; entry: string; priority: string | null };
export type Board = { entries: Entry[]; stuck?: { priority: string | null } };
export type Call = { args: string[]; edit?: { entry: string; field: string; option: string } };

const PROJECT = "PVT_board4";
const PRIORITY = "PVTSSF_priority";
const OPTIONS = ["1", "2", "3", "4", "5"].map((name) => ({ id: `option-${name}`, name }));

function refuse(message: string): never {
  console.error(message);
  process.exit(1);
}

function main(): void {
  const dir = process.env["PBI1566_DIR"];
  if (!dir) refuse("the stand-in gh needs PBI1566_DIR");
  const args = process.argv.slice(2);
  const call: Call = { args };
  const record = () => appendFileSync(join(dir, "calls.ndjson"), JSON.stringify(call) + "\n");
  const fail = (message: string): never => { record(); return refuse(message); };
  const boardFile = join(dir, "board.json");
  const board = JSON.parse(readFileSync(boardFile, "utf8")) as Board;

  const [group, command, ...rest] = args;
  if (group === "api" && command === "graphql") {
    record();
    const fields = new Map<string, string>();
    rest.forEach((a, i) => {
      const kv = ["-f", "-F", "--raw-field", "--field"].includes(a) ? (rest[i + 1] ?? "") : (/^--(?:raw-)?field=(.*)$/s.exec(a)?.[1] ?? "");
      if (kv.includes("=")) fields.set(kv.slice(0, kv.indexOf("=")), kv.slice(kv.indexOf("=") + 1));
    });
    const query = fields.get("query") ?? "";
    const id = /\bnode\s*\(\s*id\s*:\s*(?:"([^"]+)"|\$(\w+))/.exec(query);
    if (/\bmutation\b/.test(query) || !id || !query.includes("fieldValueByName")) refuse("the stand-in gh answers no such GraphQL query");
    const e = board.entries.find((x) => x.entry === (id[1] ?? fields.get(id[2] ?? "")));
    if (!e) refuse("gh: Could not resolve to a node with that global id");
    const option = OPTIONS.find((o) => o.name === e.priority);
    console.log(JSON.stringify({ data: { node: { id: e.entry, fieldValueByName: option ? { name: option.name, optionId: option.id } : null } } }));
    return;
  }
  if (group !== "project") fail(`the stand-in gh has no command "${args.join(" ")}"`);

  let parsed;
  try {
    parsed = parseArgs({
      args: rest, allowPositionals: true,
      options: {
        owner: { type: "string" }, format: { type: "string" }, limit: { type: "string", short: "L" }, id: { type: "string" }, url: { type: "string" },
        field: { type: "string" }, value: { type: "string" }, "project-id": { type: "string" }, "field-id": { type: "string" },
        "single-select-option-id": { type: "string" },
      },
    });
  } catch (e) {
    return fail(`the stand-in gh can't read the call: ${(e as Error).message}`);
  }
  const { values: v, positionals } = parsed;
  const onBoard = () => { if (positionals[0] !== "4" || v.owner !== "ricksu978") fail(`no project ${positionals[0]} for owner ${v.owner}`); };
  const limit = v.limit === undefined ? 30 : Number(v.limit);
  if (!Number.isInteger(limit) || limit < 1) fail(`invalid limit: ${v.limit}`);

  if (command === "item-edit") {
    if (v.url !== undefined) fail(`no item found for ${v.url}`);
    if (v.id === undefined) fail("item-edit needs --id");
    if (v["project-id"] === undefined) onBoard();
    else if (v["project-id"] !== PROJECT) fail(`no project ${v["project-id"]}`);
    if (v.field !== "Priority" && v["field-id"] !== PRIORITY) fail(`no field ${v.field ?? v["field-id"]}`);
    const option = OPTIONS.find((o) => (v.value !== undefined ? o.name === v.value : o.id === v["single-select-option-id"]));
    if (!option) return fail(`no Priority option ${v.value ?? v["single-select-option-id"]}`);
    call.edit = { entry: v.id!, field: "Priority", option: option.name };
    record();
    const e = board.entries.find((x) => x.entry === v.id);
    if (!e) return refuse(`no item ${v.id}`);
    if (!board.stuck || e.issue !== 7) e.priority = option.name;
    writeFileSync(boardFile, JSON.stringify(board));
    console.log(v.format === "json" ? JSON.stringify({ id: e.entry }) : "Edited item");
    return;
  }

  record();
  onBoard();
  if (v.format !== "json") refuse("the stand-in gh answers only with --format json");
  if (command === "item-list") {
    const items = board.entries.slice(0, limit).map((e) => {
      const title = `issue number ${e.issue}`;
      const url = `https://github.com/RickSuDev/software-factory/issues/${e.issue}`;
      return {
        content: { type: "Issue", number: e.issue, repository: "RickSuDev/software-factory", title, url, body: "" },
        id: e.entry, title, repository: "https://github.com/RickSuDev/software-factory",
        ...(e.priority === null ? {} : { priority: e.priority }), // gh leaves out a field with no value
      };
    });
    console.log(JSON.stringify({ items, totalCount: board.entries.length }));
  } else if (command === "field-list") {
    const fields = [
      { id: "PVTF_title", name: "Title", type: "ProjectV2Field" },
      { id: PRIORITY, name: "Priority", options: OPTIONS, type: "ProjectV2SingleSelectField" },
    ];
    console.log(JSON.stringify({ fields: fields.slice(0, limit), totalCount: fields.length }));
  } else if (command === "view") {
    console.log(JSON.stringify({ id: PROJECT, number: 4, owner: { login: "ricksu978", type: "User" }, title: "Software Factory Project" }));
  } else refuse(`the stand-in gh has no command "project ${command}"`);
}

if (import.meta.main) main();
