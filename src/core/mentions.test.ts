import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { holdsBareMention, mentionsIn, plainMentions, safeMentions } from "./mentions.ts";

/** Asserts each text comes out as given, and that a second pass changes nothing. */
function gives(cases: [text: string, posted: string][]): void {
  for (const [text, posted] of cases) {
    assert.equal(safeMentions(text), posted);
    assert.equal(safeMentions(posted), posted, "a second pass changed the text");
  }
}
const kept = (texts: string[]) => gives(texts.map((t) => [t, t]));

describe("safeMentions (#1560)", () => {
  test("a bare name goes in a code span, wherever it stands", () => {
    gives([
      ["@pbi-7", "`@pbi-7`"],
      ["@ac-1: passed\r\n@ac-2: failed", "`@ac-1`: passed\r\n`@ac-2`: failed"],
      ["(@pbi-7), **@ac-1**, _@ac-2_, \"@ac-3\".", "(`@pbi-7`), **`@ac-1`**, _`@ac-2`_, \"`@ac-3`\"."],
      ["> - [ ] @ac-1 | @ac-2", "> - [ ] `@ac-1` | `@ac-2`"],
      ["# About @ac-1", "# About `@ac-1`"],
      ["Install @types/node, or ask @acme/core-team.", "Install `@types/node`, or ask `@acme/core-team`."],
      ["An escaped \\@octo is a mention too", "An escaped `@octo` is a mention too"],
      ["    @ac-1 on an indented line", "    `@ac-1` on an indented line"],
    ]);
  });

  test("a name right after a letter that isn't ASCII goes in a code span, and an email address there stays whole", () => {
    gives([
      ["> 请问@someone 吗", "> 请问`@someone` 吗"],
      ["感谢@octo", "感谢`@octo`"],
      ["café@octo, cafe\u0301@octo", "café`@octo`, cafe\u0301`@octo`"],
      ["用@types/node吧", "用`@types/node`吧"],
    ]);
    kept(["josé@example.com, jose\u0301@example.com, 用户@example.com", "word@octo and 7@octo"]);
  });

  test("a name right after another goes in a code element on the first pass", () => {
    gives([
      ["This pins @types/node@22.1.0.", "This pins `@types/node`<code>@22</code>.1.0."],
      ["@a\\@b", "`@a`<code>@b</code>"],
      ["@a@b@c", "`@a`<code>@b</code><code>@c</code>"],
      ["@a_@example.com", "`@a`_`@example`.com"],
    ]);
  });

  test("code and HTML comments stay as they were", () => {
    kept([
      "`@ac-1` and ``a ` @ac-1`` and `over\ntwo @lines`",
      "```gherkin\n@ac-1\n\n@ac-2\n```\n",
      "````\n```\n@ac-1\n```\n@ac-1\n````",
      "~~~\n@ac-1\n```\n@ac-1\n~~~",
      "> ```\n> @ac-1\n> ```",
      "- a list\n\n  ```\n  @ac-1\n  ```",
      "1. ```\n   @ac-1\n   ```",
      "```\n@ac-1 in a block that never closes",
      "<!-- @ac-1\n\n@ac-1 -->",
      "Words <!-- @ac-1 --> and <code>@ac-1</code>",
    ]);
  });

  test("a fenced block ends where GitHub ends it", () => {
    gives([
      ["```\n@a\n```\n@b", "```\n@a\n```\n`@b`"],
      ["> ```\n> @a\n@b", "> ```\n> @a\n`@b`"],
      ["- ```\n  @a\n\n@b", "- ```\n  @a\n\n`@b`"],
      ["```\n@a\n~~~\n@a\n``` not an end\n@a\n`````\n@b", "```\n@a\n~~~\n@a\n``` not an end\n@a\n`````\n`@b`"],
      ["Words\n    ```\n@b", "Words\n    ```\n<code>@b</code>"],
      ["```inline``` @b", "```inline``` `@b`"],
    ]);
  });

  test("a tab counts up to the next multiple of four columns, so a fenced block in a list item ends where GitHub ends it", () => {
    kept([
      "1. ```\n\t@ac-1\n\t```",
      "- ```\n\t@ac-1\n\n\t@ac-2\n\t```",
      "-\t```\n\t@ac-1\n\t```",
      "-\n\t```\n\t@ac-1\n\t```",
      "- a\n\t- ```\n\t  @ac-1\n\t  ```",
      "- a\n  - b\n    - c\n\n    ```\n    @ac-1\n\n    @ac-1\n    ```",
      ">\t```\n>\t@ac-1\n>\t```",
      "- > ```\n  > @ac-1\n  > ```",
    ]);
    gives([
      ["-\t```\n\t@ac-1\n\t```\n\tThen @pbi-7", "-\t```\n\t@ac-1\n\t```\n\tThen `@pbi-7`"],
      ["1. ```\n\t@ac-1\n\t```\n@pbi-7", "1. ```\n\t@ac-1\n\t```\n`@pbi-7`"],
      ["-\t```\n  @pbi-7", "-\t```\n  `@pbi-7`"],
      ["- ```\n\t\t```\n\t@ac-1\n\t```\n\t@pbi-7", "- ```\n\t\t```\n\t@ac-1\n\t```\n\t`@pbi-7`"],
      ["- > ```\n  > @ac-1\n  > ```\n  > @pbi-7", "- > ```\n  > @ac-1\n  > ```\n  > `@pbi-7`"],
      ["-\n\n    ```\n  @pbi-7", "-\n\n    ```\n  `@pbi-7`"],
    ]);
  });

  test("no code span runs from one cell of a table to the next", () => {
    gives([
      ["a | b\n--|--\n`x | @b`", "a | b\n--|--\n`x | <code>@b</code>`"],
      ["| a | b |\n|---|---|\n| `x | @pbi-7` |\n| ` | `@ac-1` |", "| a | b |\n|---|---|\n| `x | <code>@pbi-7</code>` |\n| ` | `@ac-1` |"],
      ["| `a | @b` |\n|:-:|---|", "| `a | <code>@b</code>` |\n|:-:|---|"],
      ["> a | b\n> --|--\n> `x | @b`\n\n`x | @c`", "> a | b\n> --|--\n> `x | <code>@b</code>`\n\n`x | @c`"],
      ["a | b\n--|--\n@a | `@b \\| @c`", "a | b\n--|--\n`@a` | `@b \\| @c`"],
    ]);
    // With no row of dashes under its first line, or one with another number of cells, it's a paragraph and no table.
    kept(["| `x | @pbi-7` |", "a | b\n--|--|--\n`x | @b`"]);
  });

  test("a code span ends with its paragraph, and a paragraph ends where GitHub ends it", () => {
    gives([
      ["a `b\n---\n@c`", "a `b\n---\n<code>@c</code>`"],
      ["a `b\n***\n@c`", "a `b\n***\n<code>@c</code>`"],
      ["a `b\n===\n@c`", "a `b\n===\n<code>@c</code>`"],
      ["a ` b\n2. `@c`", "a ` b\n2. `<code>@c</code>`"],
      ["> a ` b\n`@c`", "> a ` b\n`<code>@c</code>`"],
      ["1. a ` b\n2. @c ` d", "1. a ` b\n2. <code>@c</code> ` d"],
    ]);
  });

  test("mentionsIn gives the names a text mentions, and none in code", () => {
    assert.deepEqual(mentionsIn("cc @alice and @acme/core-team, on `@ac-1` for pat@example.com"), ["alice", "acme/core-team"]);
    assert.deepEqual(mentionsIn("none"), []);
  });

  test("a backtick that opens no code span never leaves a name bare", () => {
    gives([
      ["a ` b @octo", "a ` b <code>@octo</code>"],
      ["`@octo", "`<code>@octo</code>"],
      ["`a`@octo", "`a`<code>@octo</code>"],
      ["@octo-@pat", "`@octo-`<code>@pat</code>"],
      ["- one ` here\n- @octo ` there", "- one ` here\n- <code>@octo</code> ` there"],
      ["one ` here\n\n@octo ` there", "one ` here\n\n<code>@octo</code> ` there"],
      ["\\` @octo", "\\` `@octo`"],
    ]);
  });

  test("in an HTML block, where Markdown isn't read, a name goes in a code element", () => {
    gives([
      ["<details>\n<summary>About @ac-1</summary>\n\n@ac-2\n</details>", "<details>\n<summary>About <code>@ac-1</code></summary>\n\n`@ac-2`\n</details>"],
      ["<!-- note --> @ac-1\n@ac-2", "<!-- note --> <code>@ac-1</code>\n`@ac-2`"],
    ]);
  });

  test("in an HTML block, backticks, fences, quotes and link brackets hide no name", () => {
    gives([
      ["<details><summary>Log of `@ac-1`</summary>\n```\n@ac-2 failed\n```\n</details>", "<details><summary>Log of `<code>@ac-1</code>`</summary>\n```\n<code>@ac-2</code> failed\n```\n</details>"],
      ["<div>\n> `@a`\n- `@b`\n[c](@c)\n</div>", "<div>\n> `<code>@a</code>`\n- `<code>@b</code>`\n[c](<code>@c</code>)\n</div>"],
      ["<div>\n>\n- \n`@a`", "<div>\n>\n- \n`<code>@a</code>`"],
      ["<sub>\n`@a`\n</sub>", "<sub>\n`<code>@a</code>`\n</sub>"],
      ["- a\n  <div>\n  ```\n  @a", "- a\n  <div>\n  ```\n  <code>@a</code>"],
      ["- a\n <div>\n```\n@a", "- a\n <div>\n```\n<code>@a</code>"],
      ["> <div>\n> ```\n> @a\n\n`@b` @c", "> <div>\n> ```\n> <code>@a</code>\n\n`@b` `@c`"],
    ]);
  });

  test("a <pre> block runs over fence marks and blank lines to its closing tag, and what follows is Markdown again", () => {
    gives([
      ["<pre>\n$ npm test\n```\n1 failed\n</pre>\n\n@ac-1: the total is wrong. cc @pbi-7", "<pre>\n$ npm test\n```\n1 failed\n</pre>\n\n`@ac-1`: the total is wrong. cc `@pbi-7`"],
      ["<pre>\n@ac-1\n\n@ac-2\n</pre>\n@pbi-7", "<pre>\n@ac-1\n\n@ac-2\n</pre>\n`@pbi-7`"],
      ["Words `\n<pre>\n~~~\n<!-- @a\n</pre> @b\n@c", "Words `\n<pre>\n~~~\n<!-- @a\n</pre> <code>@b</code>\n`@c`"],
      ["<pre>@a</pre> @b\n@c", "<pre>@a</pre> <code>@b</code>\n`@c`"],
      ["<style>\n\n`@a`\n</style>\n`@b`", "<style>\n\n`<code>@a</code>`\n</style>\n`@b`"],
      // The quote or the list item that holds the block ends it too.
      ["> <pre>\n> ```\n>\n> x\n\n@a", "> <pre>\n> ```\n>\n> x\n\n`@a`"],
      ["- <pre>\n  ```\n\n  x\n\n@a", "- <pre>\n  ```\n\n  x\n\n`@a`"],
    ]);
    kept(["<pre>\nx\n</pre>\n```\n@a\n```", "```\n<pre>\n```\n`@a`"]);
  });

  test("no code span runs from an indented code line into the next line", () => {
    gives([
      ["The template:\n\n    echo `date\n@ac-1: covers `date` too.", "The template:\n\n    echo `date\n`@ac-1`: covers `date` too."],
      ["- a\n\n      echo `date\n  @ac-1: covers `date` too.", "- a\n\n      echo `date\n  `@ac-1`: covers `date` too."],
    ]);
    // Under a paragraph's line, it's no code but more of the paragraph.
    kept(["Words `over\n    two @lines`"]);
  });

  test("after an HTML block, a fence and a code span hold their names again", () => {
    kept([
      "<details><summary>Log</summary>\n\n```\n@a\n```\n</details>",
      "- <div>\n- ```\n  @a\n  ```",
      "> <div>\n\n```\n@a\n```",
      "- <div>x</div>\n\n`@a`",
      "Words\n<b>\n`@a`",
      "<div>\n<!-- @a\n\n@b -->\n\n```\n@c\n```",
    ]);
  });

  test("email addresses, URLs, link targets and HTML attributes stay as they were", () => {
    kept([
      "pat@example.com, <pat@example.com>, a.b+c_@example.com, josé@example.com, git@github.com:acme/shop.git",
      "The commit's author is 49699333+dependabot[bot]@users.noreply.github.com.",
      "https://www.npmjs.com/package/@types/node and http://x.test/?q=@octo, www.example.com/@octo",
      "[a](https://example.com/@octo/a) [b](docs/@octo.md \"by @octo\") <https://example.com/@octo>",
      "<img alt=\"by @octo\" src=\"x.png\">",
    ]);
    gives([
      ["[a](https://example.com/@octo) @pat", "[a](https://example.com/@octo) `@pat`"],
      ["dependabot[bot]@octo hi", "dependabot[bot]`@octo` hi"],
    ]);
  });

  test("a login the factory mentions on purpose stays bare, and no other does", () => {
    assert.equal(safeMentions("@Sam-x and @sam: ask @sam-y", ["Sam"]), "`@Sam-x` and @sam: ask `@sam-y`");
  });

  test("a text with no name comes back unchanged, at any size", () => {
    kept(["", "\n", "A price @ 5 euros, a lone @ and @-", "x".repeat(60_000), "`a ".repeat(2_001)]);
  });
});

describe("plainMentions (#1560)", () => {
  test("each name loses its @, in code marks too, since a commit message has no code spans", () => {
    assert.equal(plainMentions("specify(@pbi-7): cover @ac-1\n\nIt runs `@ac-2` and @@ac-3."), "specify(pbi-7): cover ac-1\n\nIt runs `ac-2` and ac-3.");
  });

  test("a name right after a letter that isn't ASCII loses its @, and an email address there stays whole", () => {
    assert.equal(plainMentions("请问@someone 吗, 感谢@octo, café@octo"), "请问someone 吗, 感谢octo, caféocto");
    assert.equal(plainMentions("josé@example.com, 用户@example.com, word@octo"), "josé@example.com, 用户@example.com, word@octo");
  });

  test("email addresses, URLs and Co-Authored-By lines stay as they were", () => {
    const m = "See https://example.com/@octo\n\nSigned-off-by: Pat <pat@example.com>\nSigned-off-by: dependabot[bot] <49699333+dependabot[bot]@users.noreply.github.com>\nCo-authored-by: Pat @octo <pat@example.com>\n";
    assert.equal(plainMentions(m), m);
  });
});

describe("holdsBareMention (#1610)", () => {
  test("a name outside backticks is a bare mention, beside a backticked one or an unclosed backtick too", () => {
    for (const t of ["@local orders", "Off CI (@local)", "Run `@local` and @smoke", "A stray ` before @local", "`a`@local", "Two ``@a` @b", "Open `\n@local` here"]) {
      assert.ok(holdsBareMention(t), t);
    }
  });

  test("a name in backticks, an email address, a URL and a Co-Authored-By line hold none", () => {
    for (const t of ["Run `@local` apart", "Run ``a ` @local`` apart", "Mail orders@example.com", "See https://example.com/@octo", "Add a\n\nCo-Authored-By: Pat @octo <pat@example.com>", "No name"]) {
      assert.ok(!holdsBareMention(t), t);
    }
  });
});
