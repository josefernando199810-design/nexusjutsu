// Editor visual de nodos — gestos, selección múltiple, rehacer, autoguardado y vistas PC/tablet/teléfono en CHROMIUM REAL.
// Servidor real en 127.0.0.1:0. Los gestos táctiles son SINTÉTICOS (CDP Input.dispatchTouchEvent con dos puntos de contacto): no hay
// dispositivo táctil físico en este entorno. Si Playwright/Chromium no está, la prueba se OMITE y lo dice (no verificada).
// Capturas (solo con NX_CAPTURAS=1): docs/lab/app/capturas/editor-nodos-{pc,tablet,telefono}.jpg (deviceScaleFactor 1, JPEG 72).
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearEjecutores } from "../../lib/lab/app/ejecutores/index.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios } from "../../lib/lab/app/servicios.ts";
import { tablaFlujos } from "../../lib/lab/app/ejecutores/motion-flujo.ts";

const require = createRequire(import.meta.url);
const B = "/motion-graphics/automatizacion";
async function abrirNavegador() {
  try { return await (require("playwright") as { chromium: { launch(): Promise<any> } }).chromium.launch(); } catch { return null; }
}
const ESTADO = () => document.getElementById("nd-indicador")!.textContent;
const nodosGuardados = async (dir: string, id: string): Promise<string[]> => JSON.parse((await tablaFlujos(dir).get(id))!.json).flujo.nodos.map((n: { id: string }) => n.id);
const versionGuardada = async (dir: string, id: string): Promise<number> => (await tablaFlujos(dir).get(id))!.version ?? 0;
const dormir = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
/** Transformación actual del mundo: {x, y, k}. */
const vistaDe = (page: any): Promise<{ x: number; y: number; k: number }> => page.evaluate(() => {
  const m = /translate\(([-\d.e]+)px, ([-\d.e]+)px\) scale\(([-\d.e]+)\)/.exec((document.querySelector(".nd-mundo") as HTMLElement).style.transform)!;
  return { x: Number(m[1]), y: Number(m[2]), k: Number(m[3]) };
});
const posNodo = (page: any, id: string): Promise<{ x: number; y: number }> => page.locator(`.nd-nodo[data-id="${id}"]`).evaluate((e: HTMLElement) => ({ x: parseInt(e.style.left), y: parseInt(e.style.top) }));
/** Toca un elemento: lo lleva a la vista, deja acabar el desplazamiento y repite el toque (hasta 3 veces) solo si el clic NO llegó:
 * Chromium emulado puede perder el primer toque tras un gesto CDP o un scroll. Nunca repite un toque que sí llegó. */
const tocar = async (page: any, sel: string) => {
  for (let intento = 0; intento < 3; intento++) {
    await page.locator(sel).scrollIntoViewIfNeeded(); await dormir(150);
    await page.evaluate((q: string) => { (window as any).__clic = false; const el = document.querySelector(q)!; el.addEventListener("click", () => { (window as any).__clic = true; }, { once: true, capture: true }); }, sel);
    await page.tap(sel);
    try { await page.waitForFunction(() => (window as any).__clic === true, undefined, { timeout: 1200 }); return; } catch { /* el toque se perdió: se repite */ }
  }
  throw new Error(`el toque sobre ${sel} no llegó tras 3 intentos`);
};
const cuantos = (page: any, sel: string): Promise<number> => page.locator(sel).count();
const GRAFO = {
  nodos: [
    { id: "guion", tipo: "guion", x: 40, y: 40, parametros: { texto: "# Inicio\nnarrador: Hola, mundo." } },
    { id: "metadatos", tipo: "metadatos", x: 320, y: 40, parametros: {} },
    { id: "voz", tipo: "voz", x: 320, y: 270, parametros: {} },
  ],
  conexiones: [
    { desde: "guion", puertoSalida: "guion", hasta: "metadatos", puertoEntrada: "guion" },
    { desde: "guion", puertoSalida: "guion", hasta: "voz", puertoEntrada: "guion" },
  ],
};

test("editor de nodos en Chromium: rehacer, selección múltiple, duplicar, pellizco, autoguardado y vistas PC/tablet/teléfono", { timeout: 300_000 }, async (t) => {
  const nav = await abrirNavegador();
  if (!nav) { t.skip("Playwright/Chromium no disponible en este entorno: prueba de navegador omitida (no verificada)."); return; }
  const dir = await mkdtemp(join(tmpdir(), "nx-editor-gestos-"));
  const s = await crearServicios({ datos: dir, ejecutores: crearEjecutores });
  await s.arrancar();
  const server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const errores: string[] = [];
  const vigilar = (page: any) => {
    page.on("pageerror", (e: Error) => errores.push(`pageerror: ${e.message}`));
    page.on("console", (m: any) => { if (m.type() === "error") errores.push(`console: ${m.text()}`); });
    page.on("dialog", (d: any) => d.accept().catch(() => undefined));
  };
  try {
    await s.sesiones.crearUsuario({ nombre: "ana", rol: "admin", contrasena: "contrasena-larga-1" });
    const { token } = await s.sesiones.entrar("ana", "contrasena-larga-1");
    const nuevoContexto = async (opts: any, autoguardado: boolean) => {
      const ctx = await nav.newContext({ deviceScaleFactor: 1, ...opts });
      await ctx.addCookies([{ name: "nx_sesion", value: token, url: base }]);
      if (!autoguardado) await ctx.addInitScript(() => localStorage.setItem("nx-nodos-autoguardado", "0"));
      return ctx;
    };
    /** Crea un flujo vacío, le guarda GRAFO desde la propia página (como lo haría el editor) y deja el editor abierto con él. */
    const flujoSembrado = async (ctx: any, nombre: string, sembrar = true) => {
      const page = await ctx.newPage();
      vigilar(page);
      await page.goto(base + B);
      await page.fill("#au-vacio-nombre", nombre);
      await page.click("text=Crear flujo vacío");
      await page.waitForSelector('#nd-editor[data-listo="1"]');
      const id = page.url().split("/").pop()!;
      if (sembrar) {
        const r = await page.evaluate(async (g: unknown) => {
          const d = JSON.parse(document.getElementById("nd-datos")!.textContent!);
          const csrf = document.querySelector<HTMLMetaElement>('meta[name="nx-csrf"]')!.content;
          const res = await fetch(d.api + "/grafo", { method: "POST", headers: { "x-csrf": csrf, "content-type": "application/json" }, body: JSON.stringify({ version: d.version, nombre: d.nombre, ...(g as object) }) });
          return res.status;
        }, GRAFO);
        assert.equal(r, 200);
        await page.reload();
        await page.waitForSelector('#nd-editor[data-listo="1"]');
        await page.waitForFunction(() => document.querySelectorAll(".nd-cable").length === 2);
      }
      return { page, id };
    };
    const centro = async (loc: any) => { const b = await loc.boundingBox(); assert.ok(b, "elemento visible"); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
    const arrastrarRaton = async (page: any, a: { x: number; y: number }, z: { x: number; y: number }) => {
      await page.mouse.move(a.x, a.y); await page.mouse.down();
      await page.mouse.move((a.x + z.x) / 2, (a.y + z.y) / 2, { steps: 5 }); await page.mouse.move(z.x, z.y, { steps: 5 });
      await page.mouse.up();
    };

    // =====================================================================================================================
    // PC 1366×768, autoguardado APAGADO: rehacer, selección múltiple, mover, duplicar, borrar en grupo.
    // =====================================================================================================================
    const pc = await nuevoContexto({ viewport: { width: 1366, height: 768 } }, false);
    const { page, id: flujoId } = await flujoSembrado(pc, "Gestos PC");
    await page.evaluate(() => document.getElementById("nd-lienzo")!.scrollIntoView({ block: "start" }));

    // --- Deshacer / rehacer con pila coherente ---
    assert.equal(await page.locator("#nd-rehacer").isDisabled(), true, "sin nada que rehacer al empezar");
    await page.click('.nd-chip[data-tipo="estilo"]');
    await page.click('.nd-chip[data-tipo="tema"]');
    assert.equal(await cuantos(page, ".nd-nodo"), 5);
    await page.click("#nd-deshacer");
    assert.equal(await cuantos(page, ".nd-nodo"), 4);
    assert.equal(await page.locator("#nd-rehacer").isDisabled(), false);
    await page.click("#nd-rehacer");
    assert.equal(await cuantos(page, ".nd-nodo"), 5, "rehacer devuelve el nodo");
    assert.equal(await page.locator("#nd-rehacer").isDisabled(), true);
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+z");
    assert.equal(await cuantos(page, ".nd-nodo"), 3, "dos Ctrl+Z");
    await page.keyboard.press("Control+y");
    assert.equal(await cuantos(page, ".nd-nodo"), 4, "Ctrl+Y rehace uno");
    await page.keyboard.press("Control+Shift+z");
    assert.equal(await cuantos(page, ".nd-nodo"), 5, "Ctrl+Shift+Z rehace otro");
    await page.keyboard.press("Control+z");
    assert.equal(await page.locator("#nd-rehacer").isDisabled(), false);
    await page.click('.nd-chip[data-tipo="idea"]');            // acción nueva: vacía la pila de rehacer
    assert.equal(await page.locator("#nd-rehacer").isDisabled(), true, "una acción nueva vacía rehacer");
    await page.keyboard.press("Control+z"); await page.keyboard.press("Control+z"); await page.keyboard.press("Control+z");
    assert.equal(await cuantos(page, ".nd-nodo"), 3, "vuelve al grafo sembrado");
    assert.equal(await cuantos(page, ".nd-cable"), 2);
    await page.keyboard.press("Control+y"); await page.keyboard.press("Control+y"); await page.keyboard.press("Control+y");
    await page.keyboard.press("Control+z"); await page.keyboard.press("Control+z"); await page.keyboard.press("Control+z");
    await page.waitForFunction(() => document.querySelectorAll(".nd-nodo").length === 3);

    // --- Selección múltiple: Mayús+clic, mover en grupo ---
    const tit = (id: string) => page.locator(`.nd-nodo[data-id="${id}"] .nd-cab .nd-tit`);
    await tit("metadatos").click();
    await tit("voz").click({ modifiers: ["Shift"] });
    assert.equal(await cuantos(page, ".nd-nodo.nd-sel"), 2, "Mayús+clic suma");
    assert.match(await page.locator("#nd-lienzo + .nd-panel, .nd-panel").first().innerText(), /2 nodos seleccionados/);
    await tit("guion").click({ modifiers: ["Control"] });
    assert.equal(await cuantos(page, ".nd-nodo.nd-sel"), 3, "Ctrl+clic suma");
    await tit("guion").click({ modifiers: ["Control"] });
    assert.equal(await cuantos(page, ".nd-nodo.nd-sel"), 2, "Ctrl+clic sobre uno ya seleccionado lo quita");
    const antesG = { m: await posNodo(page, "metadatos"), v: await posNodo(page, "voz"), g: await posNodo(page, "guion") };
    const o = await centro(tit("voz"));
    await arrastrarRaton(page, o, { x: o.x + 30, y: o.y + 50 });
    await page.waitForFunction((x: number) => document.querySelector<HTMLElement>('.nd-nodo[data-id="voz"]')!.style.left !== `${x}px`, antesG.v.x);
    const despG = { m: await posNodo(page, "metadatos"), v: await posNodo(page, "voz"), g: await posNodo(page, "guion") };
    const k = (await vistaDe(page)).k;
    for (const n of ["m", "v"] as const) { assert.ok(Math.abs(despG[n].x - antesG[n].x - 30 / k) <= 2 && Math.abs(despG[n].y - antesG[n].y - 50 / k) <= 2, `el grupo se movió junto (${n}): ${JSON.stringify([antesG[n], despG[n]])}`); }
    assert.deepEqual(despG.g, antesG.g, "el nodo no seleccionado no se mueve");
    await page.click("#nd-deshacer");
    assert.deepEqual(await posNodo(page, "voz"), antesG.v, "mover en grupo es UNA acción deshacible");
    assert.deepEqual(await posNodo(page, "metadatos"), antesG.m);

    // --- Rectángulo de selección con Mayús sobre el fondo ---
    await page.keyboard.press("Escape");   // el foco puede estar en un nodo: Esc quita la selección
    await page.locator("#nd-lienzo").evaluate((e: HTMLElement) => e.scrollIntoView({ block: "start" }));
    const lb = (await page.locator("#nd-lienzo").boundingBox())!;
    await page.keyboard.down("Shift");
    await arrastrarRaton(page, { x: lb.x + lb.width - 4, y: lb.y + lb.height - 4 }, { x: lb.x + 4, y: lb.y + 4 });
    await page.keyboard.up("Shift");
    assert.equal(await cuantos(page, ".nd-nodo.nd-sel"), 3, "el rectángulo (Mayús + arrastrar el fondo) selecciona todo");
    assert.equal(await page.locator(".nd-rect").isHidden(), true, "el rectángulo desaparece al soltar");

    // --- Duplicar (Ctrl+D): ids nuevos válidos, parámetros copiados, desplazados, conexiones internas duplicadas ---
    await page.locator('.nd-nodo[data-id="guion"]').focus();
    await page.keyboard.press("Control+d");
    await page.waitForFunction(() => document.querySelectorAll(".nd-nodo").length === 6);
    assert.equal(await cuantos(page, ".nd-cable"), 4, "2 conexiones originales + 2 internas duplicadas");
    const ids: string[] = await page.locator(".nd-nodo").evaluateAll((els: HTMLElement[]) => els.map((e) => e.dataset.id!));
    assert.equal(new Set(ids).size, 6, "ids únicos");
    for (const i of ids) assert.match(i, /^[a-z][a-z0-9-]{0,39}$/);
    const nuevos = ids.filter((i) => !["guion", "metadatos", "voz"].includes(i));
    assert.equal(nuevos.length, 3);
    assert.equal(await cuantos(page, ".nd-nodo.nd-sel"), 3, "quedan seleccionadas las copias");
    const copiaGuion = nuevos.find((i) => i.startsWith("guion"))!;
    assert.deepEqual(await posNodo(page, copiaGuion), { x: (await posNodo(page, "guion")).x + 40, y: (await posNodo(page, "guion")).y + 40 }, "copia desplazada 40/40");
    // Cada copia con entrada conecta SOLO con otra copia (nunca a una entrada ya ocupada por el original).
    const conex = await page.evaluate(() => [...document.querySelectorAll<SVGGElement>(".nd-cable")].map((g) => g.getAttribute("aria-label")!));
    assert.equal(conex.filter((c: string) => new RegExp(`de ${copiaGuion} `).test(c)).length, 2);
    assert.equal(conex.filter((c: string) => /a guion /.test(c)).length, 0);
    // El parámetro obligatorio se copió: la copia del guion no está «incompleta».
    assert.doesNotMatch(await page.locator(`.nd-nodo[data-id="${copiaGuion}"]`).innerText(), /Falta: Texto del guion/);
    // Duplicar en grupo es UNA acción: deshacer vuelve a 3 nodos y 2 conexiones.
    await page.click("#nd-deshacer");
    assert.equal(await cuantos(page, ".nd-nodo"), 3); assert.equal(await cuantos(page, ".nd-cable"), 2);
    await page.click("#nd-rehacer");
    assert.equal(await cuantos(page, ".nd-nodo"), 6);
    assert.equal(await cuantos(page, ".nd-nodo.nd-sel"), 0, "tras deshacer/rehacer la selección se vacía (los nodos eran otros)");
    await tit(nuevos[0]).click();
    for (const i of nuevos.slice(1)) await tit(i).click({ modifiers: ["Shift"] });
    assert.equal(await cuantos(page, ".nd-nodo.nd-sel"), 3);

    // --- Borrar en grupo: botón y tecla Supr ---
    await page.click("#nd-borrar-sel");
    assert.equal(await cuantos(page, ".nd-nodo"), 3, "se borran las 3 copias");
    assert.equal(await cuantos(page, ".nd-cable"), 2, "y solo sus conexiones");
    await tit("metadatos").click();
    await tit("voz").click({ modifiers: ["Shift"] });
    await page.locator('.nd-nodo[data-id="voz"]').focus();
    await page.keyboard.press("Delete");
    assert.deepEqual(await page.locator(".nd-nodo").evaluateAll((els: HTMLElement[]) => els.map((e) => e.dataset.id)), ["guion"], "Supr borra el grupo");
    assert.equal(await cuantos(page, ".nd-cable"), 0);
    await page.keyboard.press("Control+z");
    assert.equal(await cuantos(page, ".nd-nodo"), 3);
    assert.equal(await cuantos(page, ".nd-cable"), 2, "deshacer restaura nodos y conexiones del grupo");

    // --- Panel lateral plegable (PC) ---
    assert.equal(await page.locator(".nd-panel").isVisible(), true);
    await page.click("#nd-panel-abrir");
    assert.equal(await page.locator(".nd-panel").isVisible(), false, "el panel se pliega");
    await page.click("#nd-panel-abrir");
    assert.equal(await page.locator(".nd-panel").isVisible(), true);

    // --- Vista PC: sin desbordamiento + captura ---
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), "PC sin desbordamiento horizontal");
    if (process.env.NX_CAPTURAS === "1") {
      await mkdir("docs/lab/app/capturas", { recursive: true });
      await tit("metadatos").click(); await tit("voz").click({ modifiers: ["Shift"] });
      await page.locator("#nd-editor").scrollIntoViewIfNeeded();
      await page.locator("#nd-editor").screenshot({ path: "docs/lab/app/capturas/editor-nodos-pc.jpg", type: "jpeg", quality: 72 });
    }
    await pc.close();

    // =====================================================================================================================
    // TABLET 1024×768 táctil (orientación horizontal): pellizco, desplazamiento táctil, modo «Seleccionar», panel plegable.
    // =====================================================================================================================
    const tab = await nuevoContexto({ viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true }, false);
    const { page: pt } = await flujoSembrado(tab, "Gestos tablet");
    await pt.evaluate(() => document.getElementById("nd-lienzo")!.scrollIntoView({ block: "start" }));
    const cdp = await tab.newCDPSession(pt);
    // Tras soltar, Chromium puede tratar el siguiente toque como «parar inercia» y no entregarlo como clic: se deja pasar un instante.
    const toque = async (type: string, pts: { x: number; y: number; id: number }[]) => { await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map((p) => ({ x: p.x, y: p.y, id: p.id, radiusX: 4, radiusY: 4, force: 1 })) }); if (type === "touchEnd") await dormir(700); };
    // Pellizco hacia fuera (zoom) con dos punteros: el zoom cambia y el punto medio queda fijo en el mundo.
    await pt.click("#nd-ajustar");
    await pt.evaluate(() => document.getElementById("nd-lienzo")!.scrollIntoView({ block: "start" }));   // los gestos usan coordenadas de pantalla
    const lt = (await pt.locator("#nd-lienzo").boundingBox())!;
    const cx = lt.x + lt.width / 2, cy = lt.y + lt.height / 2;
    const v0 = await vistaDe(pt);
    const m0 = { x: cx - lt.x, y: cy - lt.y };
    const mundoBajo = (v: { x: number; y: number; k: number }, m: { x: number; y: number }) => ({ x: (m.x - v.x) / v.k, y: (m.y - v.y) / v.k });
    await toque("touchStart", [{ x: cx - 40, y: cy, id: 1 }, { x: cx + 40, y: cy, id: 2 }]);
    for (let i = 1; i <= 6; i++) await toque("touchMove", [{ x: cx - 40 - i * 8, y: cy, id: 1 }, { x: cx + 40 + i * 8, y: cy, id: 2 }]);
    await toque("touchEnd", []);
    const v1 = await vistaDe(pt);
    assert.ok(v1.k > v0.k * 1.5, `el pellizco hacia fuera acerca: ${v0.k} → ${v1.k}`);
    const w0 = mundoBajo(v0, m0), w1 = mundoBajo(v1, m0);
    assert.ok(Math.abs(w0.x - w1.x) < 2 && Math.abs(w0.y - w1.y) < 2, `el zoom se centra en el punto medio: ${JSON.stringify([w0, w1])}`);
    // Pellizco hacia dentro: aleja.
    await toque("touchStart", [{ x: cx - 100, y: cy, id: 1 }, { x: cx + 100, y: cy, id: 2 }]);
    for (let i = 1; i <= 6; i++) await toque("touchMove", [{ x: cx - 100 + i * 14, y: cy, id: 1 }, { x: cx + 100 - i * 14, y: cy, id: 2 }]);
    await toque("touchEnd", []);
    const v2 = await vistaDe(pt);
    assert.ok(v2.k < v1.k * 0.6, `el pellizco hacia dentro aleja: ${v1.k} → ${v2.k}`);
    assert.equal(await pt.locator(".nd-nodo.nd-sel").count(), 0, "el pellizco no selecciona nada");

    // Desplazamiento táctil con un dedo sobre el fondo (esquina vacía): la vista se mueve y no se mueve ningún nodo.
    await pt.click("#nd-ajustar");
    await pt.evaluate(() => document.getElementById("nd-lienzo")!.scrollIntoView({ block: "start" }));
    const posAntes = await posNodo(pt, "guion");
    const vp0 = await vistaDe(pt);
    const sx = lt.x + lt.width - 30, sy = lt.y + lt.height - 30;
    await toque("touchStart", [{ x: sx, y: sy, id: 1 }]);
    for (let i = 1; i <= 5; i++) await toque("touchMove", [{ x: sx - i * 12, y: sy - i * 8, id: 1 }]);
    await toque("touchEnd", []);
    const vp1 = await vistaDe(pt);
    assert.ok(Math.abs(vp1.x - vp0.x + 60) <= 2 && Math.abs(vp1.y - vp0.y + 40) <= 2, `un dedo desplaza la vista (−60, −40): ${JSON.stringify([vp0, vp1])}`);
    assert.equal(vp1.k, vp0.k);
    assert.deepEqual(await posNodo(pt, "guion"), posAntes);
    // touch-action: none SOLO en el lienzo (la página sigue desplazándose fuera de él).
    assert.equal(await pt.evaluate(() => getComputedStyle(document.getElementById("nd-lienzo")!).touchAction), "none");
    assert.notEqual(await pt.evaluate(() => getComputedStyle(document.body).touchAction), "none");
    assert.notEqual(await pt.evaluate(() => getComputedStyle(document.querySelector(".nd-barra")!).touchAction), "none");

    // Modo «Seleccionar» (táctil): tocar alterna nodos; arrastrar el fondo con un dedo dibuja el rectángulo.
    await pt.click("#nd-ajustar");
    await tocar(pt, "#nd-modo-sel");
    assert.equal(await pt.getAttribute("#nd-modo-sel", "aria-pressed"), "true");
    await pt.locator('.nd-nodo[data-id="metadatos"] .nd-badge, .nd-nodo[data-id="metadatos"] .nd-puertos').first().tap({ position: { x: 100, y: 5 } });
    await pt.locator('.nd-nodo[data-id="voz"] .nd-cab .nd-tit').tap();
    assert.equal(await pt.locator(".nd-nodo.nd-sel").count(), 2, "tocar con el modo Seleccionar suma nodos");
    await pt.locator('.nd-nodo[data-id="voz"] .nd-cab .nd-tit').tap();
    assert.equal(await pt.locator(".nd-nodo.nd-sel").count(), 1, "tocar uno ya seleccionado lo quita");
    await tocar(pt, "#nd-borrar-sel");
    await pt.waitForFunction(() => document.querySelectorAll(".nd-nodo").length === 2);
    await tocar(pt, "#nd-deshacer");
    await pt.waitForFunction(() => document.querySelectorAll(".nd-nodo").length === 3);
    await tocar(pt, "#nd-ajustar");
    await pt.evaluate(() => document.getElementById("nd-lienzo")!.scrollIntoView({ block: "start" }));
    const lt2 = (await pt.locator("#nd-lienzo").boundingBox())!;
    await toque("touchStart", [{ x: lt2.x + lt2.width - 6, y: lt2.y + lt2.height - 6, id: 1 }]);
    for (let i = 1; i <= 8; i++) await toque("touchMove", [{ x: lt2.x + lt2.width - 6 - ((lt2.width - 12) * i) / 8, y: lt2.y + lt2.height - 6 - ((lt2.height - 12) * i) / 8, id: 1 }]);
    await toque("touchEnd", []);
    await pt.waitForFunction(() => document.querySelectorAll(".nd-nodo.nd-sel").length === 3);
    await tocar(pt, "#nd-duplicar");
    await pt.waitForFunction(() => document.querySelectorAll(".nd-nodo").length === 6);
    await tocar(pt, "#nd-deshacer");
    await tocar(pt, "#nd-modo-sel");
    assert.equal(await pt.getAttribute("#nd-modo-sel", "aria-pressed"), "false");

    // Tablet: panel plegable, lienzo amplio y sin desbordamiento.
    const anchoConPanel = (await pt.locator("#nd-lienzo").boundingBox())!.width;
    assert.ok(anchoConPanel > 550 && lt.height > 380, `lienzo usable en 1024×768: ${anchoConPanel}×${lt.height}`);
    await tocar(pt, "#nd-panel-abrir");
    const anchoSinPanel = (await pt.locator("#nd-lienzo").boundingBox())!.width;
    assert.ok(anchoSinPanel > anchoConPanel + 200, `al plegar el panel el lienzo gana ancho: ${anchoConPanel} → ${anchoSinPanel}`);
    await tocar(pt, "#nd-panel-abrir");
    assert.ok(await pt.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), "tablet sin desbordamiento horizontal");
    assert.deepEqual(await objetivosPequenos(pt), [], "tablet: objetivos táctiles ≥ 44 px");
    if (process.env.NX_CAPTURAS === "1") {
      await pt.locator('.nd-nodo[data-id="metadatos"] .nd-cab .nd-tit').tap();
      await pt.locator("#nd-editor").scrollIntoViewIfNeeded();
      await pt.locator("#nd-editor").screenshot({ path: "docs/lab/app/capturas/editor-nodos-tablet.jpg", type: "jpeg", quality: 72 });
    }
    await tab.close();

    // =====================================================================================================================
    // TELÉFONO 390×844 (iPhone emulado): hojas inferiores, objetivos ≥ 44 px, sin desbordamiento.
    // =====================================================================================================================
    const tel = await nuevoContexto({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1" }, false);
    const { page: pm } = await flujoSembrado(tel, "Gestos teléfono");
    const desborda = () => pm.evaluate(() => ({ doc: document.documentElement.scrollWidth - document.documentElement.clientWidth, ed: (document.getElementById("nd-editor") as HTMLElement).scrollWidth - (document.getElementById("nd-editor") as HTMLElement).clientWidth }));
    assert.ok((await desborda()).doc <= 1 && (await desborda()).ed <= 1, `teléfono sin desbordamiento: ${JSON.stringify(await desborda())}`);
    assert.equal(await pm.locator("#nd-paleta").isVisible(), false, "la paleta no ocupa sitio hasta abrirla");
    assert.equal(await pm.locator(".nd-panel").isVisible(), false, "el panel empieza plegado");
    await tocar(pm, "#nd-paleta-abrir");
    assert.equal(await pm.locator("#nd-paleta").isVisible(), true);
    const hoja = (await pm.locator("#nd-paleta").boundingBox())!;
    assert.ok(hoja.y + hoja.height >= 844 - 2 && hoja.width >= 388, `la paleta es una hoja inferior: ${JSON.stringify(hoja)}`);
    await tocar(pm, '.nd-chip[data-tipo="estilo"]');
    await pm.waitForFunction(() => document.querySelectorAll(".nd-nodo").length === 4);
    assert.deepEqual(await objetivosPequenos(pm), [], "teléfono (paleta abierta): objetivos táctiles ≥ 44 px");
    if (process.env.NX_CAPTURAS === "1") {
      await pm.evaluate(() => document.getElementById("nd-lienzo")!.scrollIntoView({ block: "start" }));
      await pm.screenshot({ path: "docs/lab/app/capturas/editor-nodos-telefono.jpg", type: "jpeg", quality: 72 });
    }
    await tocar(pm, "#nd-paleta-cerrar");
    assert.equal(await pm.locator("#nd-paleta").isVisible(), false);
    await tocar(pm, "#nd-panel-abrir");
    assert.equal(await pm.locator(".nd-panel").isVisible(), true, "el panel es una hoja inferior");
    const hojaP = (await pm.locator(".nd-panel").boundingBox())!;
    assert.ok(hojaP.y + hojaP.height >= 844 - 2 && hojaP.width >= 388);
    await pm.locator(".nd-panel .nd-cerrar").tap();
    assert.equal(await pm.locator(".nd-panel").isVisible(), false);
    assert.deepEqual(await objetivosPequenos(pm), [], "teléfono: objetivos táctiles ≥ 44 px");
    const sobre = await desborda();
    assert.ok(sobre.doc <= 1 && sobre.ed <= 1, `teléfono sin desbordamiento tras abrir y cerrar hojas: ${JSON.stringify(sobre)}`);
    await tel.close();

    // =====================================================================================================================
    // AUTOGUARDADO (PC, autoguardado ACTIVADO por defecto): versión, desactivar, 422, 409, borrador tras recarga.
    // =====================================================================================================================
    const au = await nuevoContexto({ viewport: { width: 1366, height: 768 } }, true);
    const { page: pa, id: idA } = await flujoSembrado(au, "Autoguardado");
    await pa.evaluate(() => document.getElementById("nd-lienzo")!.scrollIntoView({ block: "start" }));
    assert.equal(await pa.locator("#nd-auto").isChecked(), true, "activado por defecto");
    assert.equal(await pa.locator("#nd-indicador").innerText(), "Guardado");
    const peticiones: { n: number } = { n: 0 };
    pa.on("request", (r: any) => { if (r.method() === "POST" && /\/grafo$/.test(r.url())) peticiones.n++; });
    const v0g = await versionGuardada(dir, idA);

    // (a) Un cambio → «Cambios sin guardar» al instante y, tras ~2 s sin tocar nada, «Guardado» con la versión subida.
    await pa.click('.nd-chip[data-tipo="estilo"]');
    assert.equal(await pa.locator("#nd-indicador").innerText(), "Cambios sin guardar");
    await pa.click('.nd-chip[data-tipo="tema"]');                       // otro cambio reinicia el anti-rebote: un solo guardado
    await pa.waitForFunction(() => document.getElementById("nd-indicador")!.textContent === "Guardado", undefined, { timeout: 10_000 });
    assert.equal(peticiones.n, 1, "los dos cambios seguidos se guardaron en UNA petición");
    assert.equal(await versionGuardada(dir, idA), v0g + 1, "la versión sube en uno");
    assert.deepEqual(await nodosGuardados(dir, idA), ["guion", "metadatos", "voz", "estilo", "tema"]);
    assert.equal(await pa.evaluate((p: string) => Object.keys(localStorage).filter((k) => k.startsWith(p)).length, `nx-nodos-borrador:${idA}:`), 0, "tras guardar no queda borrador");
    assert.match(await pa.locator("#nd-estado-global").innerText(), /Guardado automático \(versión \d+\)/);

    // (b) Desactivable: con el interruptor apagado no se guarda solo.
    await pa.uncheck("#nd-auto");
    const n0 = peticiones.n;
    await pa.click('.nd-chip[data-tipo="idea"]');
    await dormir(3_300);
    assert.equal(peticiones.n, n0, "autoguardado apagado: ninguna petición");
    assert.equal(await pa.locator("#nd-indicador").innerText(), "Cambios sin guardar");
    assert.equal(await pa.evaluate(() => localStorage.getItem("nx-nodos-autoguardado")), "0", "la preferencia se recuerda");
    await pa.check("#nd-auto");
    await pa.waitForFunction(() => document.getElementById("nd-indicador")!.textContent === "Guardado", undefined, { timeout: 10_000 });
    assert.equal(await nodosGuardados(dir, idA).then((x) => x.includes("idea")), true);

    // (c) 422: el servidor manda. Se conserva el borrador local, se marcan errores y NO se reintenta en bucle.
    await pa.route("**/grafo", async (route: any) => {
      const cuerpo = JSON.parse(route.request().postData()!);
      cuerpo.conexiones.push({ desde: "guion", puertoSalida: "guion", hasta: "metadatos", puertoEntrada: "proyecto" });
      await route.continue({ postData: JSON.stringify(cuerpo) });
    });
    const n1 = peticiones.n, v1g = await versionGuardada(dir, idA);
    await pa.click('.nd-chip[data-tipo="estilo"]');
    await pa.waitForSelector('.nd-nodo[data-id="metadatos"] .nd-msg--error', { timeout: 10_000 });
    assert.match(await pa.locator("#nd-estado-global").innerText(), /No se ha guardado.*borrador local/);
    assert.equal(await pa.locator("#nd-indicador").innerText(), "Cambios sin guardar");
    await dormir(5_000);
    assert.equal(peticiones.n, n1 + 1, "un 422 no se reintenta en bucle");
    assert.equal(await versionGuardada(dir, idA), v1g, "no se guardó nada");
    assert.equal(await pa.evaluate((p: string) => Object.keys(localStorage).filter((k) => k.startsWith(p)).length, `nx-nodos-borrador:${idA}:`), 1, "el borrador local se conserva");
    await pa.unroute("**/grafo");
    await pa.click('.nd-chip[data-tipo="idea"]');                       // un cambio nuevo permite un nuevo intento, ya sin manipular
    await pa.waitForFunction(() => document.getElementById("nd-indicador")!.textContent === "Guardado", undefined, { timeout: 10_000 });
    assert.equal(await versionGuardada(dir, idA), v1g + 1);

    // (d) 409: otra pestaña guarda antes → «Conflicto», el autoguardado se detiene y no se pisa nada.
    const otra = await au.newPage();
    vigilar(otra);
    await otra.goto(pa.url());
    await otra.waitForSelector('#nd-editor[data-listo="1"]');
    await otra.click('.nd-chip[data-tipo="subtitulos"]');
    await otra.waitForFunction(() => document.getElementById("nd-indicador")!.textContent === "Guardado", undefined, { timeout: 10_000 });
    const guardadoOtra = await nodosGuardados(dir, idA);
    assert.ok(guardadoOtra.includes("subtitulos"));
    await otra.close();
    const n2 = peticiones.n;
    await pa.click('.nd-chip[data-tipo="tema"]');
    await pa.waitForFunction(() => document.getElementById("nd-indicador")!.textContent === "Conflicto", undefined, { timeout: 10_000 });
    assert.match(await pa.locator("#nd-estado-global").innerText(), /Autoguardado detenido: Otra pestaña o sesión ha guardado/);
    assert.equal(await pa.locator("#nd-recargar").count(), 1);
    await pa.click('.nd-chip[data-tipo="idea"]');                       // más cambios: el autoguardado sigue detenido
    await dormir(4_500);
    assert.equal(peticiones.n, n2 + 1, "tras un 409 no hay más peticiones automáticas (ni bucle de reintentos)");
    assert.deepEqual(await nodosGuardados(dir, idA), guardadoOtra, "lo guardado por la otra pestaña no se pisó");
    assert.equal(await pa.locator("#nd-indicador").innerText(), "Conflicto");

    // (e) Recarga accidental: se OFRECE restaurar el borrador (no se restaura en silencio).
    const nodosAntes = await pa.locator(".nd-nodo").count();
    await pa.reload();
    await pa.waitForSelector('#nd-editor[data-listo="1"]');
    await pa.waitForSelector("#nd-borrador-restaurar");
    assert.match(await pa.locator("#nd-borrador").innerText(), /borrador sin guardar/);
    assert.equal(await pa.locator(".nd-nodo").count(), guardadoOtra.length, "no se restauró en silencio: se ve lo guardado en el servidor");
    assert.ok(nodosAntes > guardadoOtra.length);
    await pa.click("#nd-borrador-restaurar");
    await pa.waitForFunction((n: number) => document.querySelectorAll(".nd-nodo").length === n, nodosAntes);
    assert.equal(await pa.locator("#nd-borrador").isHidden(), true);
    await pa.waitForFunction(() => document.getElementById("nd-indicador")!.textContent === "Guardado", undefined, { timeout: 10_000 });   // tras restaurar, el autoguardado lo guarda (versión nueva)
    assert.equal((await nodosGuardados(dir, idA)).length, nodosAntes);
    // Descartar: otro borrador, recarga y «Descartar» lo borra.
    await pa.uncheck("#nd-auto");
    await pa.click('.nd-chip[data-tipo="estilo"]');
    await pa.reload();
    await pa.waitForSelector("#nd-borrador-descartar");
    await pa.click("#nd-borrador-descartar");
    assert.equal(await pa.evaluate((p: string) => Object.keys(localStorage).filter((k) => k.startsWith(p)).length, `nx-nodos-borrador:${idA}:`), 0);
    await au.close();

    // Los únicos «errores» de consola esperados son las respuestas 422 y 409 provocadas a propósito.
    const inesperados = errores.filter((x) => !/Failed to load resource: the server responded with a status of (422|409)/.test(x));
    assert.deepEqual(inesperados, [], `sin errores de consola inesperados: ${inesperados.join(" | ")}`);
  } finally {
    await nav.close();
    server.close();
    await s.trabajos.detener();
    await rm(dir, { recursive: true, force: true });
  }
});

/** Elementos interactivos visibles del editor con un lado menor de 44 px (los checkbox se miden por su etiqueta; los del lienzo, a zoom 100 %). */
async function objetivosPequenos(page: any): Promise<string[]> {
  return page.evaluate(() => {
    const visible = (e: Element) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none"; };
    const malos: string[] = [];
    for (const e of document.querySelectorAll("#nd-editor button, #nd-editor select, #nd-editor textarea, #nd-editor input:not([type=checkbox]), #nd-editor label.nd-auto")) {
      if (!visible(e)) continue;
      // Dentro del lienzo se mide el tamaño de diseño (sin el zoom del usuario); fuera, el tamaño en pantalla.
      const r = e.closest(".nd-mundo") ? { width: (e as HTMLElement).offsetWidth, height: (e as HTMLElement).offsetHeight } : e.getBoundingClientRect();
      if (r.width < 43.5 || r.height < 43.5) malos.push(`${e.tagName.toLowerCase()}#${(e as HTMLElement).id || (e.textContent || "").trim().slice(0, 20)} ${Math.round(r.width)}×${Math.round(r.height)}`);
    }
    return malos;
  });
}
