// Regenera lib/engine/proxy-lock.ts: comfy-api-proxy==PROXY_VERSION y TODAS sus dependencias, fijadas y con sus hashes
// SHA-256, para el python embebido del ComfyUI portable de Windows (3.12 y 3.13; si difieren, falla y hay que
// separar los locks). Necesita `uv` (pip install uv). Uso: node build/generate-proxy-lock.mjs
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const versiones = readFileSync(join(raiz, "lib", "engine", "versions.ts"), "utf8");
const proxy = /PROXY_VERSION = "([^"]+)"/.exec(versiones)?.[1];
if (!proxy) throw new Error("No se encontró PROXY_VERSION en lib/engine/versions.ts");

const temporal = mkdtempSync(join(tmpdir(), "nexusjutsu-proxy-lock-"));
const locks = [];
try {
  writeFileSync(join(temporal, "in.txt"), `comfy-api-proxy==${proxy}\n`);
  for (const python of ["3.12", "3.13"]) {
    const salida = join(temporal, `lock-${python}.txt`);
    execFileSync("uv", ["pip", "compile", join(temporal, "in.txt"), "--python-platform", "x86_64-pc-windows-msvc", "--python-version", python, "--only-binary", ":all:", "--generate-hashes", "--no-header", "--no-annotate", "-q", "-o", salida], { stdio: "inherit" });
    locks.push(readFileSync(salida, "utf8"));
  }
} finally {
  rmSync(temporal, { recursive: true, force: true });
}
if (locks[0] !== locks[1]) throw new Error("Las resoluciones para Python 3.12 y 3.13 difieren: separa el lock por versión de Python.");

const ts = `// GENERADO por build/generate-proxy-lock.mjs: no lo edites a mano. comfy-api-proxy==${proxy} y sus dependencias para
// Windows (Python 3.12 y 3.13), fijadas con hashes SHA-256. lib/engine/install.ts lo instala con --require-hashes,
// --no-deps y --only-binary=:all: (ningún paquete se resuelve en el equipo del usuario ni se compila desde código fuente).
export const PROXY_LOCK_VERSION = ${JSON.stringify(proxy)};
export const PROXY_REQUIREMENTS_LOCK = ${JSON.stringify(locks[0])};
`;
writeFileSync(join(raiz, "lib", "engine", "proxy-lock.ts"), ts);
console.log("lib/engine/proxy-lock.ts regenerado.");
