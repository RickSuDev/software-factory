// A stand-in for the local blob account, Azurite, which needs Docker and so can't run in a cell (#1732). It answers, over
// HTTP and from memory, the parts of the Blob service's REST API that @azure/storage-blob calls to list containers and
// blobs, and to read, write and delete block blobs, staged blocks included. It checks no signature.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

const ACCOUNT = "devstoreaccount1";

export type BlobAccount = {
  /** The account's connection string, as FACTORY_BLOB holds one. */
  connection: string;
  /** Every blob, by its path: its container, then its name in it. */
  blobs: Map<string, Buffer>;
  /** Stores a blob, making its container when there is none. */
  put(path: string, bytes: Buffer | string): void;
  /** From now on it answers `reads` more blob reads, then drops every request's connection. */
  stopAnsweringAfter(reads: number): void;
  /** From now on a read of the blob at `path` gives half of it and then nothing more. Resolves once one has. */
  hangOn(path: string): Promise<void>;
  /** From now on it takes the requests that `which` picks and never answers them. It calls `reached` at each one. */
  neverAnswer(which: (method: string, path: string) => boolean, reached: () => void): void;
  close(): Promise<void>;
};

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function bodyOf(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

export async function blobAccount(): Promise<BlobAccount> {
  const containers = new Set<string>();
  const blobs = new Map<string, Buffer>();
  /** The blocks staged for each blob and not committed yet. */
  const staged = new Map<string, Map<string, Buffer>>();
  let readsLeft = Infinity;
  let hanging: { path: string; reached: () => void } | undefined;
  let silent: { which: (method: string, path: string) => boolean; reached: () => void } | undefined;
  const at = new Date(0).toUTCString();

  const send = (res: ServerResponse, status: number, headers: Record<string, string | number> = {}, body?: Buffer | string) =>
    void res.writeHead(status, { "x-ms-version": "2025-01-05", "x-ms-request-id": "stand-in", date: new Date().toUTCString(), ...headers }).end(body);
  const fail = (res: ServerResponse, status: number, code: string, head = false) =>
    send(res, status, { "x-ms-error-code": code, "content-type": "application/xml" }, head ? undefined : `<?xml version="1.0" encoding="utf-8"?><Error><Code>${code}</Code><Message>${code}</Message></Error>`);
  const list = (res: ServerResponse, inner: string) =>
    send(res, 200, { "content-type": "application/xml" }, `<?xml version="1.0" encoding="utf-8"?><EnumerationResults>${inner}<NextMarker /></EnumerationResults>`);
  const written = { etag: '"1"', "last-modified": at, "x-ms-request-server-encrypted": "true" };

  async function answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url!, "http://blob");
    const q = url.searchParams;
    const [, , container = "", ...rest] = url.pathname.split("/").map(decodeURIComponent);
    const name = rest.join("/");
    const path = `${container}/${name}`;
    const head = req.method === "HEAD";
    const body = await bodyOf(req);
    if (silent?.which(req.method!, path)) return silent.reached();
    if (readsLeft <= 0) return void req.socket.destroy();

    if (!container) {
      if (q.get("comp") !== "list") return fail(res, 400, "UnsupportedByTheStandIn", head);
      const found = [...containers].sort().filter((c) => c.startsWith(q.get("prefix") ?? ""));
      return list(res, `<Containers>${found.map((c) => `<Container><Name>${xml(c)}</Name><Properties><Last-Modified>${at}</Last-Modified><Etag>"1"</Etag></Properties></Container>`).join("")}</Containers>`);
    }
    if (!name) {
      if (req.method === "PUT" && !q.has("comp")) {
        if (containers.has(container)) return fail(res, 409, "ContainerAlreadyExists");
        containers.add(container);
        return send(res, 201, written);
      }
      if (!containers.has(container)) return fail(res, 404, "ContainerNotFound", head);
      if (req.method === "DELETE") {
        containers.delete(container);
        for (const p of blobs.keys()) if (p.startsWith(`${container}/`)) blobs.delete(p);
        return send(res, 202);
      }
      if (q.get("comp") !== "list") return send(res, 200, written);
      if (q.get("delimiter")) return fail(res, 400, "UnsupportedByTheStandIn");
      const found = [...blobs].map(([p, b]) => [p.slice(0, p.indexOf("/")), p.slice(p.indexOf("/") + 1), b] as const)
        .filter(([c, n]) => c === container && n.startsWith(q.get("prefix") ?? "")).sort((a, b) => (a[1] < b[1] ? -1 : 1));
      return list(res, `<Blobs>${found.map(([, n, b]) => `<Blob><Name>${xml(n)}</Name><Properties><Last-Modified>${at}</Last-Modified><Etag>"1"</Etag><Content-Length>${b.length}</Content-Length><Content-Type>application/octet-stream</Content-Type><BlobType>BlockBlob</BlobType></Properties></Blob>`).join("")}</Blobs>`);
    }
    if (!containers.has(container)) return fail(res, 404, "ContainerNotFound", head);
    if (req.method === "PUT") {
      if (q.get("comp") === "block") {
        const blocks = staged.get(path) ?? new Map<string, Buffer>();
        staged.set(path, blocks.set(q.get("blockid")!, body));
        return send(res, 201, written);
      }
      if (q.get("comp") === "blocklist") {
        const blocks = staged.get(path) ?? new Map<string, Buffer>();
        const ids = [...body.toString("utf8").matchAll(/<(?:Latest|Uncommitted|Committed)>([^<]*)</g)].map((m) => m[1]!);
        if (ids.some((id) => !blocks.has(id))) return fail(res, 400, "InvalidBlockList");
        blobs.set(path, Buffer.concat(ids.map((id) => blocks.get(id)!)));
        staged.delete(path);
        return send(res, 201, written);
      }
      if (q.has("comp") || req.headers["x-ms-copy-source"] || req.headers["x-ms-blob-type"] !== "BlockBlob") return fail(res, 400, "UnsupportedByTheStandIn");
      blobs.set(path, body);
      return send(res, 201, written);
    }
    const blob = blobs.get(path);
    if (!blob) return fail(res, 404, "BlobNotFound", head);
    if (req.method === "DELETE") {
      blobs.delete(path);
      return send(res, 202);
    }
    const props = { ...written, "content-type": "application/octet-stream", "x-ms-blob-type": "BlockBlob", "accept-ranges": "bytes" };
    if (head) return send(res, 200, { ...props, "content-length": blob.length });
    readsLeft--;
    if (hanging?.path === path) {
      res.writeHead(200, { "x-ms-version": "2025-01-05", "x-ms-request-id": "stand-in", date: at, ...props, "content-length": blob.length });
      return void res.write(blob.subarray(0, Math.floor(blob.length / 2)), hanging.reached);
    }
    const range = /^bytes=(\d+)-(\d*)$/.exec(String(req.headers["x-ms-range"] ?? req.headers.range ?? ""));
    if (!range) return send(res, 200, { ...props, "content-length": blob.length }, blob);
    const from = Number(range[1]);
    if (from >= blob.length) return fail(res, 416, "InvalidRange");
    const part = blob.subarray(from, range[2] ? Number(range[2]) + 1 : undefined);
    return send(res, 206, { ...props, "content-length": part.length, "content-range": `bytes ${from}-${from + part.length - 1}/${blob.length}` }, part);
  }

  const server = createServer((req, res) => void answer(req, res).catch(() => req.socket.destroy()));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}/${ACCOUNT}`;
  return {
    connection: `DefaultEndpointsProtocol=http;AccountName=${ACCOUNT};AccountKey=a2V5;BlobEndpoint=${endpoint};`,
    blobs,
    put(path, bytes) {
      containers.add(path.slice(0, path.indexOf("/")));
      blobs.set(path, Buffer.from(bytes as string));
    },
    stopAnsweringAfter(reads) {
      readsLeft = reads;
    },
    hangOn: (path) => new Promise<void>((reached) => void (hanging = { path, reached })),
    neverAnswer: (which, reached) => void (silent = { which, reached }),
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
