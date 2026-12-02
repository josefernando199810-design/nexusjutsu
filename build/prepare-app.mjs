// Prepara build/app: el paquete mínimo de Electron (dist-electron + electron-updater).
// Así el asar no arrastra next, react ni el resto de dependencias de la web, que ya van en resources/server.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const destino = join(raiz, "build", "app");
const principal = join(raiz, "dist-electron", "main.js");
if (!existsSync(principal)) {
  console.error("Falta dist-electron/main.js: ejecuta antes `npm run build:electron`.");
  process.exit(1);
}
const paquete = JSON.parse(readFileSync(join(raiz, "package.json"), "utf8"));

rmSync(destino, { recursive: true, force: true });
mkdirSync(destino, { recursive: true });
cpSync(join(raiz, "dist-electron"), join(destino, "dist-electron"), { recursive: true });
writeFileSync(
  join(destino, "package.json"),
  JSON.stringify(
    {
      name: paquete.name,
      productName: paquete.productName,
      version: paquete.version,
      description: paquete.description,
      author: paquete.author,
      homepage: paquete.homepage,
      license: paquete.license,
      main: "dist-electron/main.js",
      dependencies: { "electron-updater": paquete.dependencies["electron-updater"] },
    },
    null,
    2,
  ),
);
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
execFileSync(npm, ["install", "--omit=dev", "--no-audit", "--no-fund", "--package-lock=false"], {
  cwd: destino,
  stdio: "inherit",
  shell: process.platform === "win32",
});
console.log("Paquete de Electron preparado en build/app");
