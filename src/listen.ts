import { createServer } from "node:http";
import type { Handler } from "./http.ts";

interface ListenOptions {
  port: number;
  /** Leave out to accept connections from other computers. */
  host?: string;
  /** What `GET /health` shows. Hosts call it to see whether the server is up. */
  health?: () => object;
}

/** Starts the web server, and stops it cleanly when the host replaces or shuts it down. */
export function listen(handle: Handler, { port, host, health = () => ({}) }: ListenOptions): void {
  const server = createServer((req, res) => {
    if (req.method === "GET" && req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true, ...health() }));
    } else {
      void handle(req, res);
    }
  });
  server.listen(port, host, () => console.log(`Listening on port ${port}`));

  const stop = () => {
    // Lets requests in progress finish, such as a TMS write a customer is waiting for.
    server.close(() => process.exit(0));
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 25_000).unref();
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}
