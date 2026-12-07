// Resend simulado para los e2e (Sprint 10 · §10): recibe POST /emails como la API real y guarda
// los mensajes en memoria. Solo escucha en localhost. La app lo usa con
// RESEND_API_BASE_URL=http://localhost:4020 (en .env.local de desarrollo).
import http from "node:http";

export const FAKE_RESEND_PORT = Number(process.env.FAKE_RESEND_PORT ?? 4020);

export function startFakeResend(port = FAKE_RESEND_PORT) {
  const sent = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      if (req.method === "POST" && req.url === "/emails") {
        if (!/^Bearer \S+/.test(req.headers.authorization ?? "")) {
          res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ name: "missing_api_key" }));
          return;
        }
        const msg = JSON.parse(body || "{}");
        const id = `fake-${sent.length + 1}`;
        sent.push({ id, idempotencyKey: req.headers["idempotency-key"], ...msg });
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id }));
        return;
      }
      res.writeHead(404).end();
    });
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({ sent, close: () => server.close() })));
}
