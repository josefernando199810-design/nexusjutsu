// Panel /recursos en Chromium REAL (Playwright preinstalado; si no está, se OMITE y lo dice): PC (1440) y teléfono (390×844) sin
// desbordamiento horizontal, sin errores de consola, campos con nombre, refresco con JavaScript y estado visible SIN JavaScript.
// El gestor de recursos y nvidia-smi son SIMULADOS (no hay GPU).
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios } from "../../lib/lab/app/servicios.ts";
import { esperarCondicion } from "./ayudantes/esperar.ts";

const require = createRequire(import.meta.url);
const abrir = async () => { try { return await (require("playwright") as { chromium: { launch(): Promise<any> } }).chromium.launch(); } catch { return null; } };

async function problemas(p: any): Promise<string[]> {
  return p.evaluate(() => {
    const out: string[] = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) {
      const anchos = [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > doc.clientWidth + 1 && getComputedStyle(e).position !== "fixed").slice(0, 4).map((e) => `${e.tagName.toLowerCase()}.${(e as HTMLElement).className}`);
      out.push(`desbordamiento horizontal (${doc.scrollWidth}>${doc.clientWidth}): ${anchos.join(", ")}`);
    }
    if (document.querySelectorAll("h1").length !== 1) out.push("no hay exactamente un <h1>");
    for (const c of document.querySelectorAll("input:not([type=hidden]), select, textarea")) {
      const e = c as HTMLInputElement;
      if (!(e.labels?.length || e.getAttribute("aria-label") || e.title)) out.push(`campo sin etiqueta: ${e.outerHTML.slice(0, 80)}`);
    }
    for (const b of document.querySelectorAll("button, a.nx-boton")) if (!(b.textContent ?? "").trim() && !b.getAttribute("aria-label")) out.push(`botón sin texto: ${b.outerHTML.slice(0, 80)}`);
    for (const s of document.querySelectorAll("svg[role=img]")) { const r = s.getBoundingClientRect(); if (r.width < 20 || r.height < 10) out.push("gráfica sin tamaño"); }
    return out;
  });
}

test("panel de recursos en Chromium: PC y teléfono, refresco con JS y estado sin JS", { timeout: 240_000 }, async (t) => {
  const navegador = await abrir();
  if (!navegador) { t.skip("Playwright/Chromium no disponible: verificación visual NO ejecutada"); return; }
  const dir = await mkdtemp(join(tmpdir(), "nx-panel-nav-"));
  const motores = [
    { id: "comfyui", nombre: "ComfyUI con un nombre de motor bastante largo para probar el ajuste de línea", clase: "pesado-gpu", estado: "cargado", ramMB: 6000, vramMB: 11000, ultimoUso: new Date().toISOString(), liberaEn: new Date(Date.now() + 90_000).toISOString(), inactividadMs: 180_000, trabajosActivos: 0 },
    { id: "ollama", nombre: "Asistente local", clase: "ligero-gpu", estado: "descargado", ramMB: null, vramMB: null, ultimoUso: null, liberaEn: null, inactividadMs: 180_000, trabajosActivos: 0 },
  ];
  const gestor = { estado: async () => ({ motores: motores.map((m) => ({ ...m })), cola: [], reservas: [], pesadosActivos: 0, maxPesados: 1, externos: null, historial: [], config: { inactividadMs: 180_000, porMotor: {} } }), liberar: async () => ({ liberado: true, motivo: "" }), liberarInactivos: async () => ({ liberados: [], omitidos: [] }), configurarInactividad: async () => ({}) };
  const s = await crearServicios({ datos: dir, motor: { fetch: (async () => { throw new Error("sin red"); }) as never, exec: (async () => { throw new Error("sin binarios"); }) as never } });
  (s as any).gestorRecursos = gestor;
  let temp = 60;
  (s as any).panelRecursosDeps = { runner: async (_c: string, a: string[]) => (a[0].startsWith("--query-compute-apps") ? "" : `${temp}, 35, 5120, 16303, 190.5\n`), plataforma: "linux", fsSensor: { listar: async () => [], leer: async () => null }, dormir: async () => {} };
  await s.arrancar();
  const srv = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  const todos: string[] = [];
  try {
    await s.sesiones.crearPrimerAdmin("admin", "contrasena-larga-1");
    for (const vp of [{ ancho: 1440, alto: 900, n: "pc" }, { ancho: 390, alto: 844, n: "telefono" }]) {
      const ctx = await navegador.newContext({ viewport: { width: vp.ancho, height: vp.alto } });
      const p = await ctx.newPage();
      const consola: string[] = [];
      p.on("console", (m: any) => { if (m.type() === "error") consola.push(m.text()); });
      p.on("pageerror", (e: Error) => consola.push(`pageerror: ${e.message}`));
      await p.goto(`${base}/entrar`);
      await p.fill('input[name="nombre"]', "admin"); await p.fill('input[name="contrasena"]', "contrasena-larga-1");
      await Promise.all([p.waitForURL((u: URL) => !u.pathname.startsWith("/entrar")), p.click('button[type="submit"]')]);
      for (const ruta of ["/recursos", "/recursos/limpieza", "/configuracion"]) {
        await p.goto(`${base}${ruta}`);
        for (const x of await problemas(p)) todos.push(`${vp.n} ${ruta}: ${x}`);
      }
      await p.goto(`${base}/recursos`);
      assert.match(await p.locator("#rec-vivo").innerText(), /Supervisión del equipo/);
      await esperarCondicion("la lectura vuelve a 60 °C (la caché de sensores dura 2 s)", async () => { await p.reload(); return /60 °C/.test(await p.locator("#rec-vivo").innerText()); }, 15_000, 500);
      assert.ok(await p.locator("#rec-vivo svg[role=img], #rec-vivo .rec-grafica, #rec-vivo .rec-graficas").count() >= 1);
      if (vp.n === "telefono") {
        const bt = await p.locator('button:has-text("Liberar")').first().boundingBox();
        assert.ok(bt && bt.x >= 0 && bt.x + bt.width <= 390 + 1, `el botón «Liberar» cabe en 390 px (${JSON.stringify(bt)})`);
      }
      // refresco con JS: cambia la temperatura simulada y aparece sola, sin recargar
      if (vp.n === "pc") {
        temp = 77; motores[0].estado = "descargado";
        await esperarCondicion("el bloque se refresca solo con la nueva temperatura", async () => /77 °C/.test(await p.locator("#rec-vivo").innerText()), 15_000, 200);
        await esperarCondicion("el motor descargado también se refleja", async () => /Cargado ahora:\s*ningún modelo en memoria/.test(await p.locator("#rec-vivo").innerText()), 15_000, 200);
        temp = 60; motores[0].estado = "cargado";
      }
      for (const c of consola) todos.push(`${vp.n}: consola: ${c}`);
      await ctx.close();
    }
    // Sin JavaScript el estado completo también se ve
    const sinJs = await navegador.newContext({ viewport: { width: 1440, height: 900 }, javaScriptEnabled: false });
    const q = await sinJs.newPage();
    await q.goto(`${base}/entrar`);
    await q.fill('input[name="nombre"]', "admin"); await q.fill('input[name="contrasena"]', "contrasena-larga-1");
    await Promise.all([q.waitForURL((u: URL) => !u.pathname.startsWith("/entrar")), q.click('button[type="submit"]')]);
    await q.goto(`${base}/recursos`);
    const texto = await q.locator("#rec-vivo").innerText();
    assert.match(texto, /Supervisión del equipo/); assert.match(texto, /Cargado ahora:/); assert.match(texto, /Historial de rendimiento/);
    await sinJs.close();
    assert.deepEqual(todos, []);
  } finally { await navegador.close(); srv.close(); await s.trabajos.detener(); await rm(dir, { recursive: true, force: true }); }
});
