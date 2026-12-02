// Proceso falso que imita a ComfyUI (GET /system_stats) o al proxy (GET /api/v2/health) para probar el supervisor.
// Uso: node engine-fake.mjs --port N --role comfy|proxy [--mode ok|crash-once|crash-always|never-ready|hang] [--count archivo]
import { appendFileSync, existsSync } from "node:fs";
import http from "node:http";

const args = process.argv.slice(2);
const get = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const port = Number(get("port", "0"));
const role = get("role", "comfy");
const mode = get("mode", "ok");
const count = get("count", null);

let launches = 1;
if (count) {
  const first = !existsSync(count);
  appendFileSync(count, `${role}\n`);
  launches = first ? 1 : 2;
}

if (mode === "never-ready") {
  setInterval(() => {}, 1000); // vive, pero nunca abre el puerto
} else {
  const server = http.createServer((request, response) => {
    if (request.method === "POST" && request.url === "/free") {
      response.end("{}");
      return;
    }
    const path = role === "comfy" ? "/system_stats" : "/api/v2/health";
    if (request.url === path) {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ pid: process.pid, role, system: { comfyui_version: "fake" } }));
    } else {
      response.statusCode = 404;
      response.end();
    }
  });
  server.listen(port, "127.0.0.1", () => {
    if (role === "comfy" && mode === "crash-once" && launches === 1) setTimeout(() => process.exit(3), 150);
    if (role === "comfy" && mode === "crash-always") setTimeout(() => process.exit(3), 150);
    if (role === "comfy" && mode === "hang") setTimeout(() => { server.close(); server.closeAllConnections(); }, 300); // sigue vivo pero deja de responder
  });
}
process.on("SIGTERM", () => process.exit(0));
