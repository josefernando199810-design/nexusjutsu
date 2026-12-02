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
// 7zip-bin se carga con import() dinámico y su binario no lo rastrea Next: se copia entero (solo Windows x64).
const sieteZip = join(raiz, "node_modules", "7zip-bin");
const sieteZipDestino = join(destino, "node_modules", "7zip-bin");
rmSync(sieteZipDestino, { recursive: true, force: true });
cpSync(sieteZip, sieteZipDestino, { ...opciones, filter: (ruta) => !/[\\/](linux|mac)([\\/]|$)/.test(ruta.slice(sieteZip.length)) });
if (!existsSync(join(sieteZipDestino, "win", "x64", "7za.exe"))) {
  console.error("Falta 7za.exe de 7zip-bin en el servidor preparado.");
  process.exit(1);
}
console.log("Servidor preparado en build/server");
