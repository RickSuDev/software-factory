// The rule on issue references the factory's judge-mode writers get in their prompts (PBI 568). They write text that
// ends up on GitHub, but run in judge mode, so they never load the repo's CLAUDE.md, where the rule lives. Each of their
// prompts carries this line in the factory's own words, outside the data it hands over, so it appears whatever that
// data says.

/**
 * One line: reference an issue or PR as #N (owner/repo#N in another repo), never "PBI N", put no closing word in any
 * tense right before #N, and keep quoted text, such as a rule change's Before, word for word.
 */
export const ISSUE_REFERENCE_RULE =
  'Reference an issue or PR as #N, or as owner/repo#N when it is in another repo, never as "PBI N", so GitHub links it, and put no closing word (fix, close or resolve, in any tense) right before #N, since a merge would close that issue. Text you quote, such as a rule change\'s Before, stays word for word, even where it says "PBI N".';
