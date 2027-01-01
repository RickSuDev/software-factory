// Step definitions for features/pbi-1588-readme-steps-remove-a-claude-credential.feature.
//
// Each scenario gets its own temp folder, which holds everything the test makes for it:
// - profile/ and appdata/, the owner's profile and app data folders. The README's commands run with USERPROFILE and HOME
//   set to the one and APPDATA set to the other. The AppHost's secrets file is under appdata/.
// - checkout/, the stand-in checkout the commands run in. It holds copies of the repo's aspire-apphost/apphost.mts, so it
//   declares the same parameters, and of the PowerShell scripts in scripts/.
// - bin/, put first on PATH, with the stand-in `aspire`. It appends each call's arguments to calls.jsonl.
//
// How the README's steps are read. The passage for a credential starts at one of the phrases in STARTS and ends at
// "start the factory again", at an `aspire run` or `aspire start`, or at the next heading. In it, in order:
// - a fenced block is a command, and so is inline code that starts the way a command does (COMMAND);
// - "type `X` at `<parameter>`" (or enter, for "type", and for, for "at"), or "at `<parameter>`, type `X`", is what the
//   owner types at that parameter's prompt. "Type `X`" alone answers the prompts for the credential, and those that name
//   no parameter. Every other prompt gets the empty answer Enter gives.
//
// The commands run in one PowerShell session, as in the owner's terminal. Read-Host and `pwsh <script>` are functions of
// the test's: the script runs in the same session, so that its prompts reach the test's Read-Host. A passage that isn't
// found, or a pwsh that can't start, is reported by the scenario's Thens.
import { After, Given, Then, When, type DataTable } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";

const repo = process.cwd();
/** pwsh takes a few seconds to start, more on a busy runner. */
const RUN = { timeout: 120_000 };
const ID = "aspire-3f9a1c";

type Json = Record<string, unknown>;
type Steps = { commands: string[]; typed: { text: string; at?: string }[] };
type Ctx = {
  root: string;
  profile: string;
  appdata: string;
  checkout: string;
  bin: string;
  calls: string;
  secrets: string;
  before: Json;
  /** Every command the owner ran, and everything the commands printed, over the scenario. */
  ran: string[];
  out: string;
  readme?: string;
};

const worlds = new WeakMap<object, Ctx>();

function ctx(world: object): Ctx {
  const c = worlds.get(world);
  assert.ok(c, "the scenario has no stand-in checkout");
  return c;
}

After({ tags: "@pbi-1588" }, function () {
  const c = worlds.get(this);
  if (c) rmSync(c.root, { recursive: true, force: true });
});

function readSecrets(c: Ctx): Json {
  assert.ok(existsSync(c.secrets), `there is no ${c.secrets}. ${report(c)}`);
  return JSON.parse(readFileSync(c.secrets, "utf8").replace(/^\uFEFF/, "")) as Json;
}

function writeSecrets(c: Ctx, json: Json): void {
  mkdirSync(dirname(c.secrets), { recursive: true });
  writeFileSync(c.secrets, JSON.stringify(json, null, 2));
  c.before = json;
}

function calls(c: Ctx): string[][] {
  if (!existsSync(c.calls)) return [];
  return readFileSync(c.calls, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as string[]);
}

function report(c: Ctx): string {
  return `The README's commands were:\n${c.ran.join("\n") || "(none)"}\nThey printed:\n${c.out || "(nothing)"}`;
}

// ---- The README's steps ----

const STARTS: Record<string, RegExp[]> = {
  "claude-oauth-token": [
    /\bstop using (?:the|your) (?:Claude )?(?:subscription(?:'s)? )?(?:token|subscription)\b/i,
    /\bstop using `claude-oauth-token`/i,
    /^#+ Run on the API key alone$/m,
  ],
  "claude-api-key": [/\bstop using (?:the|your) (?:Anthropic )?(?:API )?key\b/i, /\bstop using `claude-api-key`/i],
};
const END = /\bstart(?:ing)? the factory again\b|\baspire (?:run|start)\b|^#+ /im;
const COMMAND = /^(?:(?:pwsh|aspire|dotnet|node|npm|cd)\s|\.{1,2}[\\/]|&\s|\$\w|[A-Z][A-Za-z]*-[A-Z][A-Za-z]+\s)/;

function readmeSteps(readme: string, credential: string): Steps {
  const steps: Steps = { commands: [], typed: [] };
  const start = (STARTS[credential] ?? []).map((re) => re.exec(readme)).find((m) => m !== null);
  if (!start) return steps;
  const rest = readme.slice(start.index + start[0].length);
  let passage = rest.slice(0, END.exec(rest)?.index ?? rest.length);

  const typed = /\bat `([\w-]+)`,? (?:type|enter) `([^`]+)`|\b(?:type|enter) `([^`]+)`(?: (?:at|for) (?:the )?`([\w-]+)`)?/gi;
  passage = passage.replace(typed, (_, at1?: string, text1?: string, text2?: string, at2?: string) => {
    steps.typed.push({ text: text1 ?? text2 ?? "", at: at1 ?? at2 });
    return "";
  });
  for (const m of passage.matchAll(/^[ \t]*```\w*\r?\n([\s\S]*?)^[ \t]*```|`([^`\n]+)`/gm)) {
    if (m[1] !== undefined) steps.commands.push(m[1].trim());
    else if (COMMAND.test(m[2])) steps.commands.push(m[2].trim());
  }
  return steps;
}

const SESSION = String.raw`
function global:Read-Host {
  param([Parameter(Position = 0)] $Prompt, [switch] $AsSecureString, [switch] $MaskInput)
  $named = { param($n) "$Prompt" -match "(^|[^\w-])$([regex]::Escape($n))([^\w-]|$)" }
  $typed = @($env:PBI1588_TYPED | ConvertFrom-Json)
  $credential = $env:PBI1588_CREDENTIAL
  $hit = $typed | Where-Object { $_.at -and (& $named $_.at) } | Select-Object -First 1
  if (-not $hit) {
    $others = @($env:PBI1588_PARAMETERS | ConvertFrom-Json) | Where-Object { $_ -ne $credential -and (& $named $_) }
    if (-not $others) { $hit = $typed | Where-Object { -not $_.at } | Select-Object -First 1 }
  }
  $value = if ($hit) { $hit.text } else { '' }
  if ($AsSecureString) {
    $s = [securestring]::new()
    foreach ($ch in $value.ToCharArray()) { $s.AppendChar($ch) }
    return $s
  }
  return $value
}
function global:pwsh {
  $i = 0
  while ($i -lt $args.Count -and "$($args[$i])" -match '^-(NoProfile|NoLogo|File)$') { $i++ }
  $rest = @($args | Select-Object -Skip ($i + 1))
  & "$($args[$i])" @rest
}
foreach ($pbi1588 in @($env:PBI1588_COMMANDS | ConvertFrom-Json)) {
  try { Invoke-Expression $pbi1588 } catch { "$_" }
}
`;

/** The parameters the AppHost declares, through its secret() helper or addParameter. */
function parameters(): string[] {
  const src = readFileSync(join(repo, "aspire-apphost", "apphost.mts"), "utf8");
  return [...src.matchAll(/(?:\bsecret|addParameter)\('([\w-]+)'/g)].map((m) => m[1]);
}

async function follow(c: Ctx, credential: string): Promise<void> {
  const steps = readmeSteps(readFileSync(join(repo, "README.md"), "utf8"), credential);
  if (!steps.commands.length) {
    c.out += `README.md gives no command to stop using ${credential}\n`;
    return;
  }
  c.ran.push(...steps.commands);
  const env = {
    ...process.env,
    PATH: `${c.bin}${delimiter}${process.env.PATH ?? ""}`,
    USERPROFILE: c.profile,
    HOME: c.profile,
    APPDATA: c.appdata,
    PBI1588_COMMANDS: JSON.stringify(steps.commands),
    PBI1588_TYPED: JSON.stringify(steps.typed),
    PBI1588_CREDENTIAL: credential,
    PBI1588_PARAMETERS: JSON.stringify(parameters()),
  };
  await new Promise<void>((resolve) => {
    const child = spawn("pwsh", ["-NoProfile", "-NonInteractive", "-Command", SESSION], { cwd: c.checkout, env, stdio: ["ignore", "pipe", "pipe"] });
    const kill = setTimeout(() => {
      c.out += "the commands hadn't ended, so the test stopped them\n";
      child.kill("SIGKILL");
    }, RUN.timeout - 10_000);
    child.stdout.on("data", (d: Buffer) => (c.out += d.toString()));
    child.stderr.on("data", (d: Buffer) => (c.out += d.toString()));
    child.on("error", (e) => {
      clearTimeout(kill);
      c.out += `pwsh didn't start, so no command ran: ${e.message}\n`;
      resolve();
    });
    child.on("close", () => {
      clearTimeout(kill);
      resolve();
    });
  });
}

// ---- Given ----

Given("a stand-in checkout with Aspire CLI 17", function () {
  const root = mkdtempSync(join(tmpdir(), "pbi1588-"));
  const c: Ctx = {
    root,
    profile: join(root, "profile"),
    appdata: join(root, "appdata"),
    checkout: join(root, "checkout"),
    bin: join(root, "bin"),
    calls: join(root, "calls.jsonl"),
    secrets: join(root, "appdata", "Microsoft", "UserSecrets", ID, "secrets.json"),
    before: {},
    ran: [],
    out: "",
  };
  worlds.set(this, c);
  for (const d of [c.profile, c.appdata, c.bin, join(c.checkout, "scripts"), join(c.checkout, "aspire-apphost")]) mkdirSync(d, { recursive: true });
  copyFileSync(join(repo, "aspire-apphost", "apphost.mts"), join(c.checkout, "aspire-apphost", "apphost.mts"));
  for (const f of readdirSync(join(repo, "scripts")).filter((n) => n.endsWith(".ps1"))) {
    copyFileSync(join(repo, "scripts", f), join(c.checkout, "scripts", f));
  }

  const own = join(c.profile, ".aspire", "secrets", ID, "Development.json");
  const standIn = join(c.bin, "aspire.mjs");
  writeFileSync(
    standIn,
    `import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const own = ${JSON.stringify(own)};
appendFileSync(${JSON.stringify(c.calls)}, JSON.stringify(args) + "\\n");
if (args[0] === "secret" && args[1] === "path") {
  console.log(own);
} else if (args[0] === "secret" && args[1] === "delete") {
  const held = existsSync(own) ? JSON.parse(readFileSync(own, "utf8")) : {};
  if (args[2] in held) {
    delete held[args[2]];
    writeFileSync(own, JSON.stringify(held, null, 2));
  } else {
    console.error("the stand-in aspire's Development.json doesn't hold " + args[2]);
    process.exitCode = 1;
  }
} else {
  console.error("the stand-in aspire has no answer for: " + args.join(" "));
  process.exitCode = 1;
}
`,
  );
  if (process.platform === "win32") {
    writeFileSync(join(c.bin, "aspire.cmd"), `@"${process.execPath}" "%~dp0aspire.mjs" %*\r\n`);
  } else {
    const sh = join(c.bin, "aspire");
    writeFileSync(sh, `#!/bin/sh\nexec "${process.execPath}" "${standIn}" "$@"\n`);
    chmodSync(sh, 0o755);
  }
});

Given("the AppHost's secrets file holds these keys:", function (table: DataTable) {
  writeSecrets(ctx(this), Object.fromEntries(table.hashes().map((r) => [r.key, r.value])));
});

Given(
  "the AppHost's secrets file also holds the value {string} nested {int} levels deep under {string}",
  function (value: string, levels: number, top: string) {
    const c = ctx(this);
    let entry: unknown = value;
    for (let level = levels; level > 0; level--) entry = { [`Level${level}`]: entry };
    writeSecrets(c, { ...c.before, [top]: entry });
  },
);

// ---- When ----

When(/^the owner follows the README's steps to stop using "([^"]+)"(?: again)?$/, RUN, async function (credential: string) {
  await follow(ctx(this), credential);
});

When('the owner looks through the whole README for "aspire secret delete" commands', function () {
  ctx(this).readme = readFileSync(join(repo, "README.md"), "utf8");
});

// ---- Then ----

Then("the AppHost's secrets file no longer holds {string}", function (key: string) {
  const c = ctx(this);
  assert.ok(key in c.before, `the AppHost's secrets file never held ${key}`);
  assert.ok(!(key in readSecrets(c)), `the AppHost's secrets file still holds ${key}. ${report(c)}`);
});

Then("every other key in the AppHost's secrets file is as it was before", function () {
  const c = ctx(this);
  // The scenario's step before this one checks that the credential itself is gone.
  const gone = Object.keys(c.before).filter((k) => /^Parameters:claude-(?:oauth-token|api-key)$/.test(k) && !(k in readSecrets(c)));
  assert.equal(gone.length, 1, `the credentials gone from the AppHost's secrets file are ${JSON.stringify(gone)}, not one. ${report(c)}`);
  const expected = Object.fromEntries(Object.entries(c.before).filter(([k]) => k !== gone[0]));
  assert.deepEqual(readSecrets(c), expected, `the other keys changed. ${report(c)}`);
});

Then("nothing the steps printed holds any of these values:", function (table: DataTable) {
  const c = ctx(this);
  assert.ok(c.ran.length, "no command ran");
  const printed = table.raw().flat().filter((v) => c.out.includes(v));
  assert.deepEqual(printed, [], `the steps printed a secret's value. ${report(c)}`);
});

Then("no command the owner ran, and no call to the stand-in aspire, holds any of these values:", function (table: DataTable) {
  const c = ctx(this);
  assert.ok(c.ran.length, "no command ran");
  const lines = [...c.ran, ...calls(c).map((args) => ["aspire", ...args].join(" "))];
  const holding = lines.filter((l) => table.raw().flat().some((v) => l.includes(v)));
  assert.deepEqual(holding, [], "a command line holds a secret's value");
});

Then(
  /^the README names none for an AppHost parameter, whether the AppHost still declares it or, like "([^"]+)", no longer does$/,
  function (former: string) {
    const { readme } = ctx(this);
    assert.ok(readme, "the README wasn't read");
    const declared = parameters();
    assert.ok(declared.includes("claude-api-key"), "the AppHost's parameters couldn't be read from apphost.mts");
    const names = [...declared, former];
    const commands = [...readme.matchAll(/aspire\s+secret\s+delete\b[^`\r\n]*/gi)].map((m) => m[0]);
    const forParameters = commands.filter((l) => /\bParameters:/i.test(l) || l.split(/[\s'"]+/).some((w) => names.includes(w)));
    assert.deepEqual(forParameters, [], "the README names aspire secret delete for the AppHost's parameters");
  },
);
