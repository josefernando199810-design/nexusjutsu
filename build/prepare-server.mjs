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
// Catálogo de modelos: lib/models/env.ts lo lee desde <cwd>/lib/models/catalog.json.
cpSync(join(raiz, "lib", "models", "catalog.json"), join(destino, "lib", "models", "catalog.json"), opciones);
// electron-builder excluye el paquete 7zip-bin de los recursos: su 7za.exe (Windows x64) y su licencia se copian a
// tools/, donde lib/engine/install.ts los busca en la app empaquetada.
const sieteZip = join(raiz, "node_modules", "7zip-bin");
cpSync(join(sieteZip, "win", "x64", "7za.exe"), join(destino, "tools", "7za.exe"));
cpSync(join(sieteZip, "LICENSE.txt"), join(destino, "tools", "7za-LICENSE.txt"));
console.log("Servidor preparado en build/server");
