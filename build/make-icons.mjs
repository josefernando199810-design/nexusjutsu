// Genera build/icon.ico (PNG 16-256) y build/icon.png (512) desde public/brand/nexusjutsu-mark.svg con Playwright.
// Uso: node build/make-icons.mjs   (necesita `playwright` y su Chromium; ver .github/workflows/windows.yml)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const svg = readFileSync(join(raiz, "public", "brand", "nexusjutsu-mark.svg"), "utf8");
const urlSvg = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
const TAMANOS_ICO = [16, 24, 32, 48, 64, 128, 256];

const navegador = await chromium.launch();
try {
  const pagina = await navegador.newPage({ viewport: { width: 512, height: 512 }, deviceScaleFactor: 1 });
  const renderizar = async (lado) => {
    await pagina.setViewportSize({ width: lado, height: lado });
    await pagina.setContent(
      `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:transparent}img{display:block;width:${lado}px;height:${lado}px}</style><img src="${urlSvg}">`,
    );
    await pagina.waitForFunction(() => document.images[0].complete && document.images[0].naturalWidth > 0);
    return pagina.screenshot({ type: "png", omitBackground: true, clip: { x: 0, y: 0, width: lado, height: lado } });
  };

  const pngs = [];
  for (const lado of TAMANOS_ICO) pngs.push({ lado, datos: await renderizar(lado) });
  const png512 = await renderizar(512);

  // Formato ICO: ICONDIR (6 bytes) + ICONDIRENTRY (16 bytes) por imagen + datos PNG.
  const cabecera = Buffer.alloc(6);
  cabecera.writeUInt16LE(0, 0);
  cabecera.writeUInt16LE(1, 2); // tipo 1 = icono
  cabecera.writeUInt16LE(pngs.length, 4);
  const entradas = Buffer.alloc(16 * pngs.length);
  let desplazamiento = cabecera.length + entradas.length;
  pngs.forEach(({ lado, datos }, i) => {
    const o = i * 16;
    entradas.writeUInt8(lado >= 256 ? 0 : lado, o); // ancho (0 = 256)
    entradas.writeUInt8(lado >= 256 ? 0 : lado, o + 1); // alto
    entradas.writeUInt8(0, o + 2); // colores de paleta
    entradas.writeUInt8(0, o + 3);
    entradas.writeUInt16LE(1, o + 4); // planos
    entradas.writeUInt16LE(32, o + 6); // bits por píxel
    entradas.writeUInt32LE(datos.length, o + 8);
    entradas.writeUInt32LE(desplazamiento, o + 12);
    desplazamiento += datos.length;
  });

  mkdirSync(join(raiz, "build"), { recursive: true });
  writeFileSync(join(raiz, "build", "icon.ico"), Buffer.concat([cabecera, entradas, ...pngs.map((p) => p.datos)]));
  writeFileSync(join(raiz, "build", "icon.png"), png512);
  console.log(`build/icon.ico (${TAMANOS_ICO.join(", ")} px) y build/icon.png (512 px) generados`);
} finally {
  await navegador.close();
}
