// #1168: every GitHub API client comes from the rate-limit tracker's module (src/adapters/github/rate-limit.ts), so
// each request keeps to the tracker's holds and reports its refusals. ownClients reads the modules under a `src/`
// folder and names, as `src/<path>`, each one that makes its own GitHub API client: an Octokit of its own, or a GitHub
// App on a client class of its own choosing, rather than one from the tracker's module.

/** The modules under `srcDir` that make their own GitHub API client, each as `src/<path>`, sorted. */
export function ownClients(srcDir: string): string[] {
  void srcDir;
  throw new Error("ownClients is not implemented yet");
}
