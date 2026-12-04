// Chat flotante del asistente en Chromium REAL (Playwright preinstalado; si no está, la prueba se OMITE y lo dice).
// Servidor del laboratorio REAL con servicios reales en carpeta temporal; el «Ollama» es un servidor HTTP FALSO en 127.0.0.1
// (no hay modelo de lenguaje real: lo que se prueba es el cliente flotante y su contrato, no la calidad del modelo).
// Capturas: NX_CAPTURAS=1 → docs/lab/app/capturas/chat-flotante-{pc,telefono}.jpg (deviceScaleFactor 1).
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios } from "../../lib/lab/app/servicios.ts";
import { AJUSTES_OLLAMA } from "../../lib/lab/asistente/ollama.ts";

const require = createRequire(import.meta.url);
const REPLICA = "Respuesta <b>del modelo falso</b> con texto en streaming";
// PNG 1×1 válido y PDF mínimo (datos de prueba, nunca se ejecutan).
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");

async function abrirNavegador() {
  try { const { chromium } = require("playwright") as { chromium: { launch(): Promise<any> } }; return await chromium.launch(); } catch { return null; }
}

type Fake = { puerto: number; cuerpos: Record<string, any>[]; retardo: number; cerrar(): Promise<void> };
async function ollamaFalso(): Promise<Fake> {
  const f: Fake = { puerto: 0, cuerpos: [], retardo: 0, cerrar: async () => {} };
  const srv = createServer((req: IncomingMessage, res) => {
    if (req.method === "GET" && req.url === "/api/tags") { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ models: [{ name: "qwen3.5:9b" }] })); return; }
    if (req.method === "GET" && req.url === "/v1/models") { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ data: [{ id: "falso" }] })); return; }
    let t = "";
    req.on("data", (d) => (t += d));
    req.on("end", () => {
      if (req.url === "/v1/chat/completions") { // protocolo OpenAI-compatible (el turno actual del chat lo usa)
        f.cuerpos.push(JSON.parse(t));
        res.writeHead(200, { "content-type": "text/event-stream" });
        const delta = (c: string) => res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`);
        delta(REPLICA.slice(0, 12));
        setTimeout(() => { delta(REPLICA.slice(12)); res.write("data: [DONE]\n\n"); res.end(); }, f.retardo);
        return;
      }
      if (req.url !== "/api/chat") { res.statusCode = 404; res.end("no"); return; }
      f.cuerpos.push(JSON.parse(t));
      res.writeHead(200, { "content-type": "application/x-ndjson" });
      res.write(JSON.stringify({ message: { content: REPLICA.slice(0, 12) }, done: false }) + "\n");
      setTimeout(() => {
        res.write(JSON.stringify({ message: { content: REPLICA.slice(12) }, done: false }) + "\n");
        res.end(JSON.stringify({ message: { content: "" }, done: true }) + "\n");
      }, f.retardo);
    });
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  f.puerto = (srv.address() as AddressInfo).port;
  f.cerrar = () => new Promise<void>((ok) => { srv.closeAllConnections(); srv.close(() => ok()); });
  return f;
}

const hayRutas = existsSync(new URL("../../lib/lab/app/paginas/asistente-api.ts", import.meta.url));

test("chat flotante en Chromium: pantallas, tamaño, streaming, persistencia al navegar, contador, adjuntos, móvil y tablet", { timeout: 300_000 }, async (t) => {
  if (!hayRutas) { t.skip("Faltan las rutas /api/asistente/* del contrato (asistente-api.ts): prueba NO ejecutada"); return; }
  const navegador = await abrirNavegador();
  if (!navegador) { t.skip("Playwright/Chromium no disponible: verificación visual NO ejecutada"); return; }
  const dir = await mkdtemp(join(tmpdir(), "nx-chatflot-"));
  const f = await ollamaFalso();
  AJUSTES_OLLAMA.puerto = String(f.puerto);
  const s = await crearServicios({ datos: dir, ejecutores: () => ({}) });
  await s.arrancar();
  await s.guardarAjustes({ llmUrl: `http://127.0.0.1:${f.puerto}`, llmModelo: null });
  const srv = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const capturas = process.env.NX_CAPTURAS === "1" ? join(process.cwd(), "docs/lab/app/capturas") : null;
  if (capturas) await mkdir(capturas, { recursive: true });
  try {
    await s.sesiones.crearUsuario({ nombre: "ana", rol: "admin", contrasena: "contrasena-larga-1" });
    const { token } = await s.sesiones.entrar("ana", "contrasena-larga-1");
    const ctx = await navegador.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    await ctx.addCookies([{ name: "nx_sesion", value: token, url: base }]);
    const p = await ctx.newPage();
    const errores: string[] = [];
    p.on("console", (m: any) => { if (m.type() === "error") errores.push(`${m.text()} ${m.location()?.url ?? ""}`); });
    p.on("pageerror", (e: any) => errores.push(String(e)));
    const peticiones: { url: string; cuerpo: string | null }[] = [];
    p.on("request", (r: any) => { if (r.method() === "POST") peticiones.push({ url: r.url(), cuerpo: r.postData() }); });
    const sinDesborde = () => p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
    const abierto = () => p.locator(".nxc-panel").isVisible();

    // 1. Aparece en varias pantallas (no sin sesión).
    for (const ruta of ["/", "/crear-imagen", "/cola", "/configuracion", "/biblioteca", "/creacion-prompts"]) {
      await p.goto(base + ruta);
      await p.locator(".nxc-burbuja").waitFor({ state: "visible" });
    }
    const anon = await navegador.newPage();
    await anon.goto(base + "/entrar");
    assert.equal(await anon.locator("#nx-chat").count(), 0, "no debe haber chat en /entrar");
    await anon.close();

    // 2. Ampliar, minimizar (botón y Escape), cerrar; accesibilidad básica.
    await p.goto(base + "/cola");
    assert.equal(await abierto(), false);
    await p.click(".nxc-burbuja");
    assert.equal(await abierto(), true);
    assert.equal(await p.getAttribute(".nxc-panel", "role"), "dialog");
    assert.ok(await p.getAttribute(".nxc-panel", "aria-labelledby"));
    assert.equal(await p.getAttribute(".nxc-mensajes", "aria-live"), "polite");
    await p.waitForFunction(() => document.activeElement?.classList.contains("nxc-texto"));
    await p.keyboard.press("Escape");
    assert.equal(await abierto(), false);
    assert.equal(await p.evaluate(() => document.activeElement?.classList.contains("nxc-burbuja")), true, "el foco vuelve a la burbuja");
    await p.click(".nxc-burbuja");
    await p.click(".nxc-btn--min");
    assert.equal(await abierto(), false);
    await p.click(".nxc-burbuja");

    // 3. Redimensionar con límites y recordar tras recargar.
    const caja0 = await p.locator(".nxc-panel").boundingBox();
    const asa = (await p.locator(".nxc-asa").boundingBox())!;
    await p.mouse.move(asa.x + 10, asa.y + 10); await p.mouse.down(); await p.mouse.move(asa.x - 80, asa.y - 60, { steps: 4 }); await p.mouse.up();
    const caja1 = (await p.locator(".nxc-panel").boundingBox())!;
    assert.ok(caja1.width > caja0!.width + 60 && caja1.height > caja0!.height + 40, `el panel debe crecer (${caja0!.width}x${caja0!.height} → ${caja1.width}x${caja1.height})`);
    const a2 = (await p.locator(".nxc-asa").boundingBox())!;
    await p.mouse.move(a2.x + 10, a2.y + 10); await p.mouse.down(); await p.mouse.move(a2.x + 2000, a2.y + 2000, { steps: 4 }); await p.mouse.up();
    const caja2 = (await p.locator(".nxc-panel").boundingBox())!;
    assert.ok(caja2.width >= 300 && caja2.height >= 360, `límite mínimo respetado (${caja2.width}x${caja2.height})`);
    const a3 = (await p.locator(".nxc-asa").boundingBox())!;
    await p.mouse.move(a3.x + 10, a3.y + 10); await p.mouse.down(); await p.mouse.move(a3.x - 3000, a3.y - 3000, { steps: 4 }); await p.mouse.up();
    const caja3 = (await p.locator(".nxc-panel").boundingBox())!;
    assert.ok(caja3.width <= 720 && caja3.height <= 900 - 88 + 1, `límite máximo respetado (${caja3.width}x${caja3.height})`);
    await p.reload(); await p.locator(".nxc-panel").waitFor({ state: "visible" });
    const caja4 = (await p.locator(".nxc-panel").boundingBox())!;
    assert.ok(Math.abs(caja4.width - caja3.width) < 2 && Math.abs(caja4.height - caja3.height) < 2, "el tamaño se recuerda");
    // Vuelve a un tamaño normal para el resto.
    const a5 = (await p.locator(".nxc-asa").boundingBox())!;
    await p.mouse.move(a5.x + 10, a5.y + 10); await p.mouse.down(); await p.mouse.move(a5.x + 1000, a5.y + 1000, { steps: 4 }); await p.mouse.up();
    // Medida más estable: 360×520.
    await p.evaluate(() => { const k = Object.keys(localStorage).find((x) => x.endsWith(":tam"))!; localStorage.setItem(k, JSON.stringify({ w: 360, h: 520 })); });
    await p.reload(); await p.locator(".nxc-panel").waitFor({ state: "visible" });

    // 4. Estado del asistente y envío con streaming (textContent, nunca HTML del modelo).
    await p.waitForFunction(() => !document.querySelector<HTMLTextAreaElement>(".nxc-texto")!.disabled);
    await p.fill(".nxc-texto", "Hola, ¿qué hago aquí?");
    await p.click(".nxc-enviar");
    await p.locator(".nxc-msg--assistant .nxc-msg__texto", { hasText: "del modelo falso" }).waitFor({ timeout: 20_000 });
    assert.equal(await p.locator(".nxc-msg--assistant b").count(), 0, "el texto del modelo no se interpreta como HTML");
    assert.ok((await p.locator(".nxc-msg--assistant .nxc-msg__texto").first().textContent())!.includes("<b>del modelo falso</b>"));
    const turno = peticiones.find((x) => x.url.includes("/api/prompts/") && x.url.endsWith("/turno"))!;
    assert.ok(turno, "se envió por /api/prompts/:id/turno");
    const cuerpo = JSON.parse(turno.cuerpo!);
    assert.equal(cuerpo.texto, "Hola, ¿qué hago aquí?");
    assert.equal(cuerpo.contexto.ruta, "/cola");
    assert.ok(cuerpo.contexto.pantalla, "se envía la pantalla activa");
    const idConv = decodeURIComponent(turno.url.split("/api/prompts/")[1].replace("/turno", ""));
    assert.equal(await p.getAttribute(".nxc-btn--completa", "href"), `/creacion-prompts/${idConv}`, "enlace a pantalla completa de la misma conversación");

    // 5. Navegar con la conversación: se ve igual, y el borrador se conserva.
    await p.fill(".nxc-texto", "borrador pendiente");
    await p.goto(base + "/crear-imagen");
    await p.locator(".nxc-panel").waitFor({ state: "visible" });
    await p.locator(".nxc-msg--assistant .nxc-msg__texto", { hasText: "del modelo falso" }).waitFor();
    assert.equal(await p.inputValue(".nxc-texto"), "borrador pendiente");
    assert.equal(await p.locator(".nxc-msg--user .nxc-msg__texto", { hasText: "Hola, ¿qué hago aquí?" }).count(), 1);

    // 6. Contador de nuevos al estar minimizado + indicador de proceso.
    await p.fill(".nxc-texto", "");
    f.retardo = 1500;
    await p.fill(".nxc-texto", "Segunda pregunta");
    await p.click(".nxc-enviar");
    await p.click(".nxc-btn--min");
    await p.locator(".nxc-girando").waitFor({ state: "visible" });
    await p.locator(".nxc-insignia").waitFor({ state: "visible", timeout: 20_000 });
    assert.equal((await p.locator(".nxc-insignia").textContent())!.trim(), "1");
    await p.locator(".nxc-girando").waitFor({ state: "hidden" });
    await p.click(".nxc-burbuja");
    assert.equal(await p.locator(".nxc-insignia").isVisible(), false, "al ampliar se limpia el contador");
    await p.locator(".nxc-msg--user .nxc-msg__texto", { hasText: "Segunda pregunta" }).waitFor();

    // 7. Navegar con una respuesta en curso: se recupera y no se duplica el turno.
    const antes = f.cuerpos.length;
    f.retardo = 2000;
    await p.fill(".nxc-texto", "Tercera pregunta en curso");
    await p.click(".nxc-enviar");
    await p.waitForFunction(() => document.querySelectorAll(".nxc-msg--user").length >= 3);
    await p.goto(base + "/cola");
    await p.locator(".nxc-panel").waitFor({ state: "visible" });
    await p.locator(".nxc-msg--user .nxc-msg__texto", { hasText: "Tercera pregunta en curso" }).waitFor({ timeout: 15_000 });
    await p.waitForFunction(() => document.querySelector(".nxc-girando")?.hasAttribute("hidden") ?? true, null, { timeout: 20_000 });
    assert.equal(f.cuerpos.length - antes, 1, "el turno no se duplica al volver");
    f.retardo = 0;

    // 8. Adjuntos: dos por selector (imagen y PDF), uno por pegado, retirar uno.
    await p.setInputFiles('input[type="file"]', [{ name: "foto.png", mimeType: "image/png", buffer: PNG }, { name: "informe.pdf", mimeType: "application/pdf", buffer: PDF }]);
    await p.locator(".nxc-adj").nth(1).waitFor();
    assert.equal(await p.locator(".nxc-adj").count(), 2);
    assert.equal(await p.locator(".nxc-adj__vista img").count(), 1, "miniatura solo para la imagen");
    assert.ok((await p.locator(".nxc-adj__vista").nth(1).textContent())!.trim().length > 0, "icono por tipo para el PDF");
    await p.waitForFunction(() => ![...document.querySelectorAll(".nxc-adj__meta")].some((m: Element) => /Subiendo|Procesando/.test(m.textContent || "")), null, { timeout: 30_000 });
    const meta = await p.locator(".nxc-adj__meta").allTextContents();
    assert.ok(meta.every((m: string) => /KB|B ·|B$| B /.test(m)), `muestra el tamaño: ${meta.join(" | ")}`);
    await p.evaluate((b64: string) => {
      const bin = Uint8Array.from(atob(b64), (c: string) => c.charCodeAt(0));
      const dt = new DataTransfer(); dt.items.add(new File([bin], "image.png", { type: "image/png" }));
      document.querySelector(".nxc-texto")!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    }, PNG.toString("base64"));
    await p.waitForFunction(() => document.querySelectorAll(".nxc-adj").length === 3);
    await p.locator('.nxc-adj__quitar[aria-label^="Retirar informe.pdf"]').click();
    assert.equal(await p.locator(".nxc-adj").count(), 2);
    await p.waitForFunction(() => ![...document.querySelectorAll(".nxc-adj__meta")].some((m: Element) => /Subiendo|Procesando/.test(m.textContent || "")), null, { timeout: 30_000 });
    // Los adjuntos pendientes sobreviven a la navegación.
    await p.goto(base + "/biblioteca");
    await p.locator(".nxc-adj").nth(1).waitFor();
    assert.equal(await p.locator(".nxc-adj").count(), 2);
    await p.fill(".nxc-texto", "Mira esto");
    await p.waitForFunction(() => !document.querySelector<HTMLButtonElement>(".nxc-enviar")!.disabled, null, { timeout: 30_000 });
    await p.click(".nxc-enviar");
    await p.locator(".nxc-msg--user .nxc-msg__texto", { hasText: "Mira esto" }).waitFor();
    await p.waitForFunction(() => !document.querySelector<HTMLButtonElement>(".nxc-enviar")!.disabled, null, { timeout: 20_000 });
    const conAdj = [...peticiones].reverse().find((x) => x.url.endsWith("/turno"))!;
    assert.equal(JSON.parse(conAdj.cuerpo!).adjuntos.length, 2, "el turno lleva los 2 adjuntos pendientes");
    assert.equal(await p.locator(".nxc-adj").count(), 0, "la bandeja se vacía tras enviar");

    // 9. Nueva conversación, selector y chat completo sobre la misma conversación.
    await p.click(".nxc-btn--nueva");
    await p.waitForFunction(() => document.querySelectorAll(".nxc-msg").length === 0);
    assert.ok((await p.locator(".nxc-selector option").count()) >= 2, "el selector lista las conversaciones");
    await p.selectOption(".nxc-selector", idConv);
    await p.locator(".nxc-msg--user .nxc-msg__texto", { hasText: "Hola, ¿qué hago aquí?" }).waitFor();
    await p.click(".nxc-btn--completa");
    await p.waitForURL(`${base}/creacion-prompts/${idConv}`);
    assert.equal(await p.locator("#nx-chat .nxc-burbuja").isVisible(), false, "en el chat completo de la conversación el flotante se oculta");
    assert.ok((await p.locator("#pr-mensajes").textContent())!.includes("Hola, ¿qué hago aquí?"), "el chat completo muestra la misma conversación");

    // 10. Teléfono y tablet: sin desbordamiento, objetivos ≥44 px, pantalla completa al ampliar.
    await p.goto(base + "/");
    await p.setViewportSize({ width: 390, height: 844 });
    await p.goto(base + "/"); await p.locator(".nxc-panel").waitFor({ state: "visible" });
    await p.waitForFunction(() => !document.querySelector<HTMLTextAreaElement>(".nxc-texto")!.disabled);
    const pm = (await p.locator(".nxc-panel").boundingBox())!;
    assert.ok(pm.width >= 389 && pm.height >= 843, `ocupa toda la pantalla (${pm.width}x${pm.height})`);
    assert.equal(await sinDesborde(), true, "sin desbordamiento horizontal a 390 px (ampliado)");
    for (const sel of [".nxc-btn--min", ".nxc-btn--cerrar", ".nxc-btn--nueva", ".nxc-btn--completa", ".nxc-btn--adj", ".nxc-enviar", ".nxc-selector"]) {
      const b = (await p.locator(sel).boundingBox())!;
      assert.ok(b.width >= 43.5 && b.height >= 43.5, `${sel} ≥ 44 px (${b.width}x${b.height})`);
    }
    if (capturas) await p.screenshot({ path: join(capturas, "chat-flotante-telefono.jpg"), quality: 72 });
    await p.click(".nxc-btn--min");
    const bm = (await p.locator(".nxc-burbuja").boundingBox())!;
    assert.ok(bm.width >= 44 && bm.width <= 56, `burbuja pequeña en móvil (${bm.width})`);
    assert.equal(await sinDesborde(), true, "sin desbordamiento a 390 px (minimizado)");
    await p.setViewportSize({ width: 1024, height: 768 });
    await p.goto(base + "/cola"); await p.click(".nxc-burbuja");
    const pt = (await p.locator(".nxc-panel").boundingBox())!;
    assert.ok(pt.x >= 0 && pt.y >= 0 && pt.x + pt.width <= 1024 && pt.y + pt.height <= 768, "tablet: el panel cabe en la pantalla");
    assert.equal(await sinDesborde(), true, "sin desbordamiento a 1024 px");
    await p.setViewportSize({ width: 1440, height: 900 });
    await p.goto(base + "/"); await p.locator(".nxc-panel").waitFor({ state: "visible" });
    await p.locator(".nxc-msg").first().waitFor();
    if (capturas) await p.screenshot({ path: join(capturas, "chat-flotante-pc.jpg"), quality: 72 });

    // 11. Asistente no disponible: lo dice y no simula.
    const libre = await new Promise<number>((ok) => { const x = createServer(); x.listen(0, "127.0.0.1", () => { const q = (x.address() as AddressInfo).port; x.close(() => ok(q)); }); });
    AJUSTES_OLLAMA.puerto = String(libre);
    await s.guardarAjustes({ llmUrl: `http://127.0.0.1:${libre}`, llmModelo: null });
    await s.motor.capacidades(true); // el motor cachea 15 s: se fuerza la nueva comprobación
    await p.goto(base + "/"); await p.locator(".nxc-aviso").waitFor({ state: "visible" });
    assert.match((await p.locator(".nxc-aviso").textContent())!, /no está disponible|No se pudo/i);
    assert.equal(await p.locator(".nxc-enviar").isDisabled(), true);

    assert.deepEqual(errores.filter((e) => !/Failed to load resource.*(409|404|503)/.test(e)), [], "sin errores de consola");
  } finally {
    await navegador.close(); srv.closeAllConnections(); srv.close(); await s.trabajos.detener(); await f.cerrar(); AJUSTES_OLLAMA.puerto = "11434";
    await rm(dir, { recursive: true, force: true });
  }
});
