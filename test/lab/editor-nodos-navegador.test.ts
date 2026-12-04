// Editor visual de nodos — NAVEGADOR REAL (Chromium con Playwright preinstalado; si no está, la prueba se OMITE y lo dice).
// Servidor real en 127.0.0.1:0 con los ejecutores reales (ffmpeg): crea 3 nodos, los conecta ARRASTRANDO, ve el error al conectar tipos
// incompatibles, guarda, recarga, comprueba el grafo y ejecuta viendo los estados por nodo. Todas las esperas son por condición.
// Captura: NX_CAPTURAS=1 guarda docs/lab/app/capturas/editor-nodos.jpg (1440 px, deviceScaleFactor 1, JPEG calidad 72).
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
/** Arrastra de un elemento a otro con el ratón real. Antes sube el lienzo a la parte alta de la ventana para que todo quede visible. */
async function arrastrar(page: any, desde: any, hasta: any | { dx: number; dy: number }) {
  await page.evaluate(() => document.getElementById("nd-lienzo")!.scrollIntoView({ block: "start" }));
  const centro = async (loc: any) => { const b = await loc.boundingBox(); assert.ok(b, "el elemento debe estar visible"); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  const a = await centro(desde);
  const z = "dx" in hasta ? { x: a.x + hasta.dx, y: a.y + hasta.dy } : await centro(hasta);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + z.x) / 2, (a.y + z.y) / 2, { steps: 6 });
  await page.mouse.move(z.x, z.y, { steps: 6 });
  await page.mouse.up();
}

test("editor de nodos en Chromium: crear, mover, conectar arrastrando, error de tipos, guardar, recargar, ejecutar, conflicto, móvil", { timeout: 240_000 }, async (t) => {
  const nav = await abrirNavegador();
  if (!nav) { t.skip("Playwright/Chromium no disponible en este entorno: prueba de navegador omitida (no verificada)."); return; }
  const dir = await mkdtemp(join(tmpdir(), "nx-editor-nav-"));
  const s = await crearServicios({ datos: dir, ejecutores: crearEjecutores });
  await s.arrancar();
  const server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    await s.sesiones.crearUsuario({ nombre: "ana", rol: "admin", contrasena: "contrasena-larga-1" });
    const { token } = await s.sesiones.entrar("ana", "contrasena-larga-1");
    const contexto = await nav.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
    await contexto.addCookies([{ name: "nx_sesion", value: token, url: base }]);
    // Esta prueba comprueba el guardado MANUAL paso a paso: se apaga el autoguardado (que tiene su propia prueba: editor-nodos-gestos).
    await contexto.addInitScript(() => localStorage.setItem("nx-nodos-autoguardado", "0"));
    const page = await contexto.newPage();
    const errores: string[] = [];
    page.on("pageerror", (e: Error) => errores.push(`pageerror: ${e.message}`));
    page.on("console", (m: any) => { if (m.type() === "error") errores.push(`console: ${m.text()}`); });
    page.on("dialog", (d: any) => d.dismiss().catch(() => undefined));

    // 1. Crear un flujo vacío desde la pantalla y abrir el editor.
    await page.goto(base + B);
    await page.fill("#au-vacio-nombre", "Flujo del editor");
    await page.click("text=Crear flujo vacío");
    await page.waitForSelector('#nd-editor[data-listo="1"]');
    const flujoId = page.url().split("/").pop()!;
    assert.equal(await page.locator(".nd-nodo").count(), 0);
    assert.ok(await page.locator("table.nx-tabla").count() >= 0);

    // 2. Tres nodos desde la paleta: Guion, Metadatos para redes y Voz.
    await page.click('.nd-chip[data-tipo="guion"]');
    await page.click('.nd-chip[data-tipo="metadatos"]');
    await page.click('.nd-chip[data-tipo="voz"]');
    await page.waitForFunction(() => document.querySelectorAll(".nd-nodo").length === 3);
    assert.deepEqual(await page.locator(".nd-nodo").evaluateAll((els: HTMLElement[]) => els.map((e) => e.dataset.id)), ["guion", "metadatos", "voz"]);

    // 3. Mover un nodo arrastrando su cabecera (la posición cambia y se conserva).
    await page.evaluate(() => document.getElementById("nd-lienzo")!.scrollIntoView({ block: "start" }));
    const antes = await page.locator('.nd-nodo[data-id="voz"]').boundingBox();
    await arrastrar(page, page.locator('.nd-nodo[data-id="voz"] .nd-cab .nd-tit'), { dx: 40, dy: 70 });
    await page.waitForFunction((a: number) => Math.abs(document.querySelector<HTMLElement>('.nd-nodo[data-id="voz"]')!.getBoundingClientRect().left - a) > 20, antes!.x);
    const despues = await page.locator('.nd-nodo[data-id="voz"]').boundingBox();
    assert.ok(Math.abs(despues!.x - antes!.x - 40) <= 3 && Math.abs(despues!.y - antes!.y - 70) <= 3, `movido ~(40,70): ${JSON.stringify({ antes, despues })}`);

    // 4. Parámetro obligatorio del guion desde el panel; mientras tanto el nodo avisa de lo que falta.
    await page.click('.nd-nodo[data-id="guion"] .nd-cab .nd-tit');
    await page.waitForSelector("#nd-p-guion-texto");
    assert.match(await page.locator('.nd-nodo[data-id="guion"]').innerText(), /Falta: Texto del guion/);
    await page.fill("#nd-p-guion-texto", "# Inicio\nnarrador: Hola, mundo.");
    await page.locator("#nd-p-guion-texto").blur();
    await page.waitForFunction(() => !/Falta: Texto del guion/.test(document.querySelector<HTMLElement>('.nd-nodo[data-id="guion"]')!.innerText));

    // 5. Conectar ARRASTRANDO: salida «Guion» del guion → entrada «Guion o texto» de Metadatos.
    const salida = page.locator('.nd-puerto[data-nodo="guion"][data-dir="out"] .nd-pt');
    const entradaTexto = page.locator('.nd-puerto[data-nodo="metadatos"][data-puerto="guion"] .nd-pt');
    await arrastrar(page, salida, entradaTexto);
    await page.waitForFunction(() => document.querySelectorAll(".nd-cable").length === 1);
    assert.match(await page.locator("#nd-estado-global").innerText(), /Conectado «guion» → «metadatos»/);

    // 6. Tipos incompatibles: guion → entrada «Proyecto» de Metadatos → error junto al nodo y NO se conecta.
    await arrastrar(page, salida, page.locator('.nd-puerto[data-nodo="metadatos"][data-puerto="proyecto"] .nd-pt'));
    await page.waitForSelector('.nd-nodo[data-id="metadatos"] .nd-msg--error');
    assert.match(await page.locator('.nd-nodo[data-id="metadatos"] .nd-msg--error').innerText(), /No se puede conectar .*no son compatibles/);
    assert.equal(await page.locator(".nd-cable").count(), 1);
    assert.match(await page.locator("#nd-estado-global").innerText(), /No se pudo conectar/);

    // 7. Conectar con el MENÚ (teclado/táctil): guion → voz; deshacer la quita; se vuelve a conectar.
    await page.click('.nd-nodo[data-id="guion"] .nd-cab .nd-tit');
    await page.selectOption("#nd-m-destino", "voz");
    await page.waitForSelector('#nd-m-entrada option[value="guion"]', { state: "attached" });
    await page.selectOption("#nd-m-entrada", "guion");
    await page.click("#nd-m-conectar");
    await page.waitForFunction(() => document.querySelectorAll(".nd-cable").length === 2);
    await page.click("#nd-deshacer");
    await page.waitForFunction(() => document.querySelectorAll(".nd-cable").length === 1);
    await page.click('.nd-nodo[data-id="guion"] .nd-cab .nd-tit');
    await page.selectOption("#nd-m-destino", "voz");
    await page.waitForSelector('#nd-m-entrada option[value="guion"]', { state: "attached" });
    await page.click("#nd-m-conectar");
    await page.waitForFunction(() => document.querySelectorAll(".nd-cable").length === 2);

    // 8. El servidor manda: un guardado manipulado (conexión de tipos incompatibles) recibe 422 y el error sale junto al nodo.
    await page.route("**/grafo", async (route: any) => {
      const cuerpo = JSON.parse(route.request().postData()!);
      cuerpo.conexiones.push({ desde: "guion", puertoSalida: "guion", hasta: "metadatos", puertoEntrada: "proyecto" });
      await route.continue({ postData: JSON.stringify(cuerpo) });
    });
    await page.click("#nd-guardar");
    await page.waitForSelector('.nd-nodo[data-id="metadatos"] .nd-msg--error');
    assert.match(await page.locator("#nd-estado-global").innerText(), /No se ha guardado/);
    await page.unroute("**/grafo");
    assert.equal(JSON.parse((await tablaFlujos(dir).get(flujoId))!.json).flujo.nodos.length, 0, "el servidor no guardó el grafo inválido");

    // 9. Guardar de verdad y recargar: el grafo vuelve igual (nodos, posición, parámetro, conexiones).
    const posVoz = await page.locator('.nd-nodo[data-id="voz"]').evaluate((e: HTMLElement) => ({ x: e.style.left, y: e.style.top }));
    await page.click("#nd-guardar");
    await page.waitForFunction(() => /Guardado \(versión \d+\)/.test(document.getElementById("nd-estado-global")!.textContent ?? ""));
    await page.reload();
    await page.waitForSelector('#nd-editor[data-listo="1"]');
    assert.equal(await page.locator(".nd-nodo").count(), 3);
    await page.waitForFunction(() => document.querySelectorAll(".nd-cable").length === 2);
    assert.deepEqual(await page.locator('.nd-nodo[data-id="voz"]').evaluate((e: HTMLElement) => ({ x: e.style.left, y: e.style.top })), posVoz);
    await page.click('.nd-nodo[data-id="guion"] .nd-cab .nd-tit');
    assert.match(await page.inputValue("#nd-p-guion-texto"), /narrador: Hola, mundo\./);
    assert.match(await page.locator("table.nx-tabla").first().innerText(), /guion.*metadatos/is, "la lista de nodos del servidor refleja lo guardado");

    // 10. Ejecutar: estados por nodo (Metadatos ejecutado, Voz pendiente de motor).
    await page.click("#nd-ejecutar");
    await page.waitForSelector('.nd-nodo[data-id="metadatos"] .nd-badge--ejecutado', { timeout: 120_000 });
    await page.waitForSelector('.nd-nodo[data-id="voz"] .nd-badge--pendiente-motor');
    assert.match(await page.locator('.nd-nodo[data-id="voz"] .nd-badge').innerText(), /Pendiente de motor/);
    assert.match(await page.locator("#nd-estado-global").innerText(), /Terminado: \d+ nodos ejecutados, 1 pendientes de motor/);
    const jobs = await s.almacenes.trabajos.list();
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].estado, "completado");
    assert.ok(jobs[0].salidas.some((x) => x.nombre === "metadatos.json"), "metadatos.json real");

    // Captura (solo con NX_CAPTURAS=1): el editor con el flujo ejecutado.
    if (process.env.NX_CAPTURAS === "1") {
      await mkdir("docs/lab/app/capturas", { recursive: true });
      await page.click('.nd-nodo[data-id="metadatos"] .nd-cab .nd-tit');
      await page.locator("#nd-editor").scrollIntoViewIfNeeded();
      await page.locator("#nd-editor").screenshot({ path: "docs/lab/app/capturas/editor-nodos.jpg", type: "jpeg", quality: 72 });
    }

    // 11. Versiones: otra pestaña guarda antes → la primera recibe el conflicto con «Recargar» y NO pisa nada.
    const otra = await contexto.newPage();
    await otra.goto(page.url());
    await otra.waitForSelector('#nd-editor[data-listo="1"]');
    await otra.click('.nd-chip[data-tipo="tema"]');
    await otra.click("#nd-guardar");
    await otra.waitForFunction(() => /Guardado/.test(document.getElementById("nd-estado-global")!.textContent ?? ""));
    await page.click('.nd-chip[data-tipo="idea"]');
    await page.click("#nd-guardar");
    await page.waitForSelector("#nd-recargar");
    assert.match(await page.locator("#nd-estado-global").innerText(), /Otra pestaña o sesión ha guardado/);
    const guardado = JSON.parse((await tablaFlujos(dir).get(flujoId))!.json).flujo.nodos.map((n: { id: string }) => n.id);
    assert.deepEqual(guardado, ["guion", "metadatos", "voz", "tema"]);
    await otra.close();

    // 12. Teléfono (390 px, táctil): sin desbordamiento horizontal y se puede añadir un nodo tocando.
    const movil = await nav.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
    await movil.addCookies([{ name: "nx_sesion", value: token, url: base }]);
    const pm = await movil.newPage();
    await pm.goto(page.url());
    await pm.waitForSelector('#nd-editor[data-listo="1"]');
    assert.equal(await pm.locator(".nd-nodo").count(), 4);
    assert.ok(await pm.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), "sin desbordamiento horizontal a 390 px");
    await pm.tap("#nd-paleta-abrir");   // en el teléfono la paleta es una hoja inferior
    await pm.tap('.nd-chip[data-tipo="estilo"]');
    await pm.waitForFunction(() => document.querySelectorAll(".nd-nodo").length === 5);
    await movil.close();

    // Los únicos «errores» de consola esperados son las respuestas 422 y 409 que esta prueba provoca a propósito.
    const inesperados = errores.filter((x) => !/Failed to load resource: the server responded with a status of (422|409)/.test(x));
    assert.deepEqual(inesperados, [], `sin errores de consola inesperados: ${inesperados.join(" | ")}`);
    assert.equal(errores.length - inesperados.length, 2, "exactamente un 422 y un 409");
    await contexto.close();
  } finally {
    await nav.close();
    server.close();
    await s.trabajos.detener();
    await rm(dir, { recursive: true, force: true });
  }
});
