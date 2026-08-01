import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { verifySignature } from "../delivery/signing/signer";

// Dependency-free mock receiver for the demo. Behaviour by path:
//   /ok -> 200   /fail -> 500   /gone -> 410
//   /slow?ms=25000 -> sleep then 200      /flaky?failures=3 -> 503 N times then 200
// If MOCK_SECRET is set it also verifies the Relay signature (401 on mismatch).

const PORT = Number(process.env.MOCK_PORT ?? 4000);
const SECRET = process.env.MOCK_SECRET;
const TOLERANCE = Number(process.env.MOCK_TOLERANCE_SECONDS ?? 300);

// event-id -> how many times we've seen it (for /flaky)
const seen = new Map<string, number>();

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c as Buffer));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const server = createServer(
  async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
    const body = await readBody(req);
    const eventId = String(req.headers["relay-event-id"] ?? "");
    const deliveryId = String(req.headers["relay-id"] ?? "");

    // Optional signature verification (receiver side of the spec).
    if (SECRET) {
      const check = verifySignature({
        secret: SECRET,
        rawBody: body,
        timestampHeader: String(req.headers["relay-timestamp"] ?? ""),
        signatureHeader: String(req.headers["relay-signature"] ?? ""),
        toleranceSeconds: TOLERANCE,
      });
      if (!check.valid) {
        // eslint-disable-next-line no-console
        console.log(
          `[mock] REJECT sig eventId=${eventId} reason=${check.reason}`,
        );
        res.writeHead(401).end(JSON.stringify({ error: check.reason }));
        return;
      }
    }

    const log = (status: number, note = "") =>
      // eslint-disable-next-line no-console
      console.log(
        `[mock] ${req.method} ${url.pathname} eventId=${eventId} delivery=${deliveryId} -> ${status} ${note}`,
      );

    switch (url.pathname) {
      case "/ok": {
        log(200);
        res.writeHead(200).end(JSON.stringify({ ok: true }));
        return;
      }
      case "/fail": {
        log(500);
        res.writeHead(500).end(JSON.stringify({ ok: false }));
        return;
      }
      case "/gone": {
        log(410, "permanent");
        res.writeHead(410).end(JSON.stringify({ ok: false }));
        return;
      }
      case "/slow": {
        const ms = Number(url.searchParams.get("ms") ?? 25000);
        await sleep(ms);
        log(200, `after ${ms}ms`);
        res.writeHead(200).end(JSON.stringify({ ok: true }));
        return;
      }
      case "/flaky": {
        const failures = Number(url.searchParams.get("failures") ?? 3);
        const n = (seen.get(eventId) ?? 0) + 1;
        seen.set(eventId, n);
        if (n <= failures) {
          log(503, `attempt ${n}/${failures} fails`);
          res.writeHead(503).end(JSON.stringify({ ok: false, attempt: n }));
          return;
        }
        log(200, `attempt ${n} succeeds`);
        res.writeHead(200).end(JSON.stringify({ ok: true, attempt: n }));
        return;
      }
      default: {
        log(404);
        res.writeHead(404).end(JSON.stringify({ error: "unknown route" }));
      }
    }
  },
);

server.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`[mock] receiver listening on :${PORT} (signed=${!!SECRET})`);
});
