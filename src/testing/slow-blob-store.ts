// A blob account for tests whose store is too slow to answer.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";

/**
 * Starts a local blob store that holds every request for 10 seconds, and gives its connection string. It then answers
 * 404, which a reader turns into null, so a reader that lost its limit fails its test rather than hanging it. With
 * `sent`, it answers at once with the start of a longer blob, and breaks the blob off after those 10 seconds.
 */
export async function slowBlobStore(t: TestContext, sent?: string): Promise<string> {
  const server = createServer((_req, res) => {
    if (sent !== undefined) res.writeHead(200, { etag: "\"1\"", "content-length": Buffer.byteLength(sent) + 1 }).write(sent);
    setTimeout(() => (sent === undefined ? res.writeHead(404).end() : res.destroy()), 10_000).unref();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return `DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;AccountKey=a2V5;BlobEndpoint=http://127.0.0.1:${(server.address() as AddressInfo).port}/devstoreaccount1;`;
}
