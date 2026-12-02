// Prepara build/server: servidor standalone de Next + .next/static + public + workflows.
// Es lo que electron-builder empaqueta en resources/server y lo que lanza la app de escritorio.
import { cpSync, existsSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const standalone = join(raiz, ".next", "standalone");
const destino = join(raiz, "build", "server");
if (!existsSync(join(standalone, "server.js"))) {
  console.error("Falta .next/standalone/server.js: ejecuta antes `next build` (output standalone).");
  process.exit(1);
}
rmSync(destino, { recursive: true, force: true });
const opciones = { recursive: true, dereference: true };
cpSync(standalone, destino, opciones);
cpSync(join(raiz, ".next", "static"), join(destino, ".next", "static"), opciones);
cpSync(join(raiz, "public"), join(destino, "public"), opciones);
// Los flujos se leen con process.cwd()/workflows: se fijan siempre desde el repositorio.
rmSync(join(destino, "workflows"), { recursive: true, force: true });
cpSync(join(raiz, "workflows"), join(destino, "workflows"), opciones);
console.log("Servidor preparado en build/server");
