// Spike, never merged. Before a run's first scenario, cucumber matches every step against every step definition, some
// thousands of patterns each. Nearly all patterns open with fixed words, so comparing those first rules most out.
import { CucumberExpression, RegularExpression } from "@cucumber/cucumber-expressions";

/** The fixed text every match of `re` starts with, or "" when that isn't certain. */
export function fixedStart(re: RegExp): string {
  const s = re.source;
  if (s[0] !== "^" || re.flags.includes("i")) return "";
  for (let i = 0, depth = 0, set = false; i < s.length; i++) {
    if (s[i] === "\\") i++;
    else if (set) set = s[i] !== "]";
    else if (s[i] === "[") set = true;
    else if (s[i] === "(") depth++;
    else if (s[i] === ")") depth--;
    else if (s[i] === "|" && depth === 0) return "";
  }
  const lit = /^[^\\.*+?()[\]{}|^$]*/.exec(s.slice(1))![0];
  return /[*+?{]/.test(s[1 + lit.length] ?? "") ? lit.slice(0, -1) : lit;
}

const starts = new WeakMap<RegExp, string>();
for (const proto of [CucumberExpression.prototype, RegularExpression.prototype] as any[]) {
  const match = proto.match;
  proto.match = function (text: string) {
    const re: RegExp = this.treeRegexp.regexp;
    let start = starts.get(re);
    if (start === undefined) starts.set(re, (start = fixedStart(re)));
    if (!text.startsWith(start)) return null;
    re.lastIndex = 0;
    if (!re.test(text)) return null;
    re.lastIndex = 0;
    return match.call(this, text);
  };
}
