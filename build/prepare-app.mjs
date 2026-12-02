// Prepara build/app: el paquete mínimo de Electron (dist-electron + electron-updater).
// Así el asar no arrastra next, react ni el resto de dependencias de la web, que ya van en resources/server.
//
// Reproducible: electron-updater va con versión EXACTA y su árbol completo sale de build/app-package-lock.json
// (comprometido en el repositorio) con `npm ci --omit=dev --ignore-scripts`; nada se resuelve en el momento del build
// ni se ejecutan scripts de instalación de terceros.
//
//   node build/prepare-app.mjs                  prepara build/app (necesita dist-electron)
//   node build/prepare-app.mjs --actualizar-lock regenera build/app-package-lock.json a partir del package-lock.json raíz
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const destino = join(raiz, "build", "app");
const lockApp = join(raiz, "build", "app-package-lock.json");
const paquete = JSON.parse(readFileSync(join(raiz, "package.json"), "utf8"));
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const ejecutarNpm = (args, cwd) => execFileSync(npm, args, { cwd, stdio: "inherit", shell: process.platform === "win32" });

const versionUpdater = paquete.dependencies["electron-updater"];
if (!/^\d+\.\d+\.\d+$/.test(versionUpdater ?? "")) {
  console.error(`electron-updater debe ir con versión exacta en package.json (ahora: ${versionUpdater}).`);
  process.exit(1);
}

// package.json del paquete de Electron. El lock solo depende de `dependencies`; nombre y versión no lo invalidan.
const paqueteApp = (version) => ({
  name: paquete.name,
  productName: paquete.productName,
  version,
  description: paquete.description,
  author: paquete.author,
  homepage: paquete.homepage,
  license: paquete.license,
  main: "dist-electron/main.js",
  dependencies: { "electron-updater": versionUpdater },
});

if (process.argv.includes("--actualizar-lock")) {
  // Parte del lock raíz (el árbol ya auditado) y deja solo lo que necesita electron-updater: npm reutiliza las versiones
  // bloqueadas que satisfacen los rangos en vez de buscar las últimas.
  const temporal = mkdtempSync(join(tmpdir(), "nexusjutsu-app-lock-"));
  try {
    writeFileSync(join(temporal, "package.json"), JSON.stringify(paqueteApp("0.0.0"), null, 2));
    cpSync(join(raiz, "package-lock.json"), join(temporal, "package-lock.json"));
    ejecutarNpm(["install", "--package-lock-only", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"], temporal);
    cpSync(join(temporal, "package-lock.json"), lockApp);
  } finally {
    rmSync(temporal, { recursive: true, force: true });
  }
  console.log("build/app-package-lock.json regenerado: revisa el diff y compruébalo en el repositorio.");
  process.exit(0);
}

const principal = join(raiz, "dist-electron", "main.js");
if (!existsSync(principal)) {
  console.error("Falta dist-electron/main.js: ejecuta antes `npm run build:electron`.");
  process.exit(1);
}
if (!existsSync(lockApp)) {
  console.error("Falta build/app-package-lock.json: genéralo con `node build/prepare-app.mjs --actualizar-lock`.");
  process.exit(1);
}
const lock = JSON.parse(readFileSync(lockApp, "utf8"));
const bloqueada = lock.packages?.["node_modules/electron-updater"]?.version;
if (bloqueada !== versionUpdater) {
  console.error(`build/app-package-lock.json fija electron-updater ${bloqueada ?? "(ninguna)"} pero package.json pide ${versionUpdater}. Regenera el lock con \`node build/prepare-app.mjs --actualizar-lock\`.`);
  process.exit(1);
}

rmSync(destino, { recursive: true, force: true });
mkdirSync(destino, { recursive: true });
cpSync(join(raiz, "dist-electron"), join(destino, "dist-electron"), { recursive: true });
writeFileSync(join(destino, "package.json"), JSON.stringify(paqueteApp(paquete.version), null, 2));
cpSync(lockApp, join(destino, "package-lock.json"));
// npm ci falla si el lock no casa con package.json; --ignore-scripts: ningún paquete ejecuta código al instalarse.
ejecutarNpm(["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"], destino);
console.log("Paquete de Electron preparado en build/app");
