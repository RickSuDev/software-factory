// Loaded before src/worker/main.ts by src/worker/docker-wiring.test.ts, in the worker's own process: answers its GitHub
// requests, so none leaves the machine. `octo/app` has a package cache to fill. Anything else isn't found.
const SHA = "1597".repeat(10);
const config = "bdd:\n  parse: p\n  run: r\n  report: r.ndjson\ncommands:\n  setup: npm ci\n  setup_cache: .npm\n  test: npm test\n  lint: npm run lint\n";

const answers: [method: string, path: RegExp, body: unknown][] = [
  ["POST", /^\/app\/installations\/\d+\/access_tokens$/, { token: "test-token", expires_at: "2099-01-01T00:00:00Z", permissions: {} }],
  ["GET", /^\/repos\/octo\/app$/, { default_branch: "main" }],
  ["GET", /^\/repos\/octo\/app\/branches\/main$/, { commit: { sha: SHA } }],
  ["GET", /^\/repos\/octo\/app\/contents\/(\.|%2E)factory(\/|%2F)config\.yml$/i, { type: "file", content: Buffer.from(config).toString("base64") }],
];

globalThis.fetch = async (input, init) => {
  const req = new Request(input, init);
  const body = answers.find(([method, path]) => method === req.method && path.test(new URL(req.url).pathname))?.[2];
  return Response.json(body ?? { message: "Not Found" }, { status: body ? (req.method === "POST" ? 201 : 200) : 404 });
};
