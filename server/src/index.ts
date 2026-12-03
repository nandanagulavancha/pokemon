import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "colyseus";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { MatchRoom } from "./MatchRoom";

const port = Number(process.env.PORT ?? 2567);
// In production the game server also serves the built client (client/dist), so one port does everything.
const DIST = fileURLToPath(new URL("../../client/dist", import.meta.url));
const MIME: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".json": "application/json", ".ico": "image/x-icon", ".woff2": "font/woff2" };

const http = createServer(async (req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") return; // leave Colyseus matchmaking requests alone
  const url = decodeURIComponent((req.url ?? "/").split("?")[0]);
  if (url.startsWith("/matchmake")) return;
  const file = normalize(join(DIST, url === "/" ? "index.html" : url));
  if (!file.startsWith(DIST)) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { "Content-Type": MIME[extname(file)] ?? "application/octet-stream", "Cache-Control": url.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache" }).end(body);
  } catch {
    try { res.writeHead(200, { "Content-Type": "text/html" }).end(await readFile(join(DIST, "index.html"))); }
    catch { res.writeHead(404).end("Client not built. Run: npm run build"); }
  }
});

const server = new Server({ transport: new WebSocketTransport({ server: http }) });
server.define("match", MatchRoom).filterBy(["online"]);
server.listen(port).then(() => console.log(`Game server on http://localhost:${port}`));
