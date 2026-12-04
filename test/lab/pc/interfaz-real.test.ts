// Fase 14: pantallas clave en PC, tablet y teléfono con Chromium real (Playwright) sobre la app real en 127.0.0.1: sin desborde horizontal ni errores de consola.
// Sin Playwright o sin su Chromium se OMITE con motivo → «bloqueado/pendiente» en la auditoría (no se instala nada solo).
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { arrancarApp } from "./ayudantes-pc.ts";

const require = createRequire(import.meta.url);
type Pagina = { goto(u: string, o?: object): Promise<unknown>; evaluate<T>(f: () => T): Promise<T>; on(e: string, f: (x: { type(): string; text(): string }) => void): void; context(): { addCookies(c: object[]): Promise<void> } };
let chromium: { launch(): Promise<{ newContext(o: object): Promise<{ newPage(): Promise<Pagina>; addCookies(c: object[]): Promise<void> }>; close(): Promise<void> }> } | null = null;
let skip: string | false = false;
try {
  chromium = (require("playwright") as { chromium: typeof chromium }).chromium;
  const b = await chromium!.launch(); await b.close();
} catch (e) { skip = `Falta Playwright o su Chromium (${String((e as Error).message).split("\n")[0].slice(0, 120)}): «npm install --no-save playwright» y «npx playwright install chromium» fuera de datos descargados.`; }

const VISTAS = [["pc", { width: 1440, height: 900 }], ["tablet", { width: 820, height: 1180 }], ["telefono", { width: 390, height: 844 }]] as const;
const RUTAS = ["/", "/crear-imagen", "/crear-video", "/secuencia-cinematografica", "/motion-graphics", "/genjutsu-control", "/recursos"];

test("REAL Chromium: pantallas clave sin desborde horizontal ni errores de consola en PC, tablet y teléfono", { skip, timeout: 300_000 }, async () => {
  const app = await arrancarApp();
  const navegador = await chromium!.launch();
  try {
    const se = await app.entrar("auditor");
    const problemas: string[] = [];
    for (const [nombre, vp] of VISTAS) {
      const ctx = await navegador.newContext({ viewport: vp });
      await ctx.addCookies([{ name: "nx_sesion", value: se.cookie.split("=")[1], url: app.url }]);
      const p = await ctx.newPage();
      const errores: string[] = [];
      p.on("console", (m) => { if (m.type() === "error") errores.push(m.text()); });
      for (const ruta of RUTAS) {
        errores.length = 0;
        await p.goto(app.url + ruta, { waitUntil: "load" });
        const desborde = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (desborde > 2) problemas.push(`${nombre} ${ruta}: desborde horizontal de ${desborde}px`);
        for (const e of errores) problemas.push(`${nombre} ${ruta}: consola: ${e.slice(0, 160)}`);
      }
    }
    assert.deepEqual(problemas, []);
  } finally { await navegador.close(); await app.cerrar(); await app.limpiar(); }
});
