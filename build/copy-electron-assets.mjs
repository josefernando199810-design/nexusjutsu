// Copia a dist-electron lo que tsc no emite: package.json CommonJS, pantalla de arranque y logotipo.
import { cpSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const destino = join(raiz, "dist-electron");
mkdirSync(destino, { recursive: true });
cpSync(join(raiz, "electron", "package.json"), join(destino, "package.json"));
cpSync(join(raiz, "electron", "splash.html"), join(destino, "splash.html"));
cpSync(join(raiz, "public", "brand", "nexusjutsu-mark.svg"), join(destino, "nexusjutsu-mark.svg"));
console.log("Recursos de Electron copiados a dist-electron");
