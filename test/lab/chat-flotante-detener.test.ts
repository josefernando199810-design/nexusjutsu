// Botón «Detener» del chat flotante en Chromium REAL (Playwright; si no está, la prueba se OMITE y lo dice). Servidor del laboratorio REAL con servicios
// reales en carpeta temporal; el «Ollama» es un servidor HTTP FALSO que emite un primer fragmento y RETIENE el resto hasta que la petición se cancela
// (registra si Nexusjutsu cortó la conexión con el modelo). Se prueba el contrato de cliente y servidor (POST /api/prompts/:id/cancelar), no un modelo real.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios } from "../../lib/lab/app/servicios.ts";
import { AJUSTES_OLLAMA } from "../../lib/lab/asistente/ollama.ts";
import { esperarCondicion } from "./ayudantes/esperar.ts";

const require = createRequire(import.meta.url);
const PARCIAL = "Empiezo a responder y";
async function abrirNavegador() {
  try { const { chromium } = require("playwright") as { chromium: { launch(): Promise<any> } }; return await chromium.launch(); } catch { return null; }
}

async function ollamaRetenido() {
  const o = { puerto: 0, peticiones: 0, cortadas: 0, liberar: () => {}, cerrar: async () => {} };
  let fin: (() => void) | null = null;
  const srv = createServer((req, res) => {
    const json = (d: unknown) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(d)); };
    if (req.method === "GET" && req.url === "/api/tags") return json({ models: [{ name: "qwen3.5:9b" }] });
    if (req.method === "GET" && req.url === "/v1/models") return json({ data: [{ id: "falso" }] });
    let t = ""; req.on("data", (d) => (t += d));
    req.on("end", () => {
      if (req.url !== "/v1/chat/completions") { res.statusCode = 404; return res.end("no"); }
      o.peticiones++;
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: PARCIAL } }] })}\n\n`);
      let cerrada = false;
      res.on("close", () => { if (!cerrada && !res.writableEnded) o.cortadas++; cerrada = true; });
      fin = () => { cerrada = true; res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: " termino." } }] })}\n\ndata: [DONE]\n\n`); res.end(); };
    });
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  o.puerto = (srv.address() as AddressInfo).port;
  o.liberar = () => fin?.();
  o.cerrar = () => new Promise<void>((ok) => { srv.closeAllConnections(); srv.close(() => ok()); });
  return o;
}

test("botón «Detener» en Chromium: aparece solo mientras responde, se alcanza con teclado, cancela en el servidor y deja el mensaje «interrumpido» con lo ya escrito", { timeout: 180_000 }, async (t) => {
  const navegador = await abrirNavegador();
  if (!navegador) { t.skip("Playwright/Chromium no disponible: prueba del botón Detener NO ejecutada"); return; }
  const dir = await mkdtemp(join(tmpdir(), "nx-detener-"));
  const o = await ollamaRetenido();
  AJUSTES_OLLAMA.puerto = String(o.puerto);
  const s = await crearServicios({ datos: dir, ejecutores: () => ({}) });
  await s.arrancar();
  await s.guardarAjustes({ llmUrl: `http://127.0.0.1:${o.puerto}`, llmModelo: null });
  const srv = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  try {
    await s.sesiones.crearUsuario({ nombre: "ana", rol: "admin", contrasena: "contrasena-larga-1" });
    const { token } = await s.sesiones.entrar("ana", "contrasena-larga-1");
    const ctx = await navegador.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx.addCookies([{ name: "nx_sesion", value: token, url: base }]);
    const p = await ctx.newPage();
    const errores: string[] = [];
    p.on("pageerror", (e: any) => errores.push(String(e)));
    const cancelaciones: string[] = [];
    p.on("request", (r: any) => { if (r.method() === "POST" && /\/cancelar$/.test(r.url())) cancelaciones.push(r.url()); });
    await p.goto(base + "/cola");
    await p.click(".nxc-burbuja");
    const parar = p.locator(".nxc-parar");
    assert.equal(await parar.isVisible(), false, "sin respuesta en curso el botón no aparece");

    await p.fill(".nxc-texto", "Cuéntame algo largo");
    await p.click(".nxc-enviar");
    await parar.waitFor({ state: "visible" });
    await esperarCondicion("llega el primer fragmento", async () => (await p.locator(".nxc-msg--assistant .nxc-msg__texto").last().textContent())?.includes(PARCIAL));
    assert.equal(await parar.getAttribute("aria-label"), "Detener la respuesta del asistente", "nombre accesible");
    assert.equal(await parar.evaluate((b: HTMLButtonElement) => b.tagName), "BUTTON", "es un botón real, alcanzable con teclado");
    await parar.focus();
    assert.equal(await p.evaluate(() => document.activeElement?.classList.contains("nxc-parar")), true);
    await p.keyboard.press("Enter"); // activación con teclado

    await esperarCondicion("el botón se oculta al terminar", async () => !(await parar.isVisible()), 20_000);
    assert.equal(cancelaciones.length, 1); assert.match(cancelaciones[0], /\/api\/prompts\/[^/]+\/cancelar$/);
    await esperarCondicion("el servidor corta la petición al modelo", async () => o.cortadas >= 1, 20_000);
    const textoFinal = (await p.locator(".nxc-msg--assistant .nxc-msg__texto").last().textContent()) ?? "";
    assert.ok(textoFinal.includes(PARCIAL), "lo escrito hasta ahora se conserva");
    assert.ok(!textoFinal.includes("termino"), "no llegó el resto de la respuesta");
    // al recargar, el mensaje figura como interrumpido (estado persistido en el servidor) y el botón sigue oculto
    await p.reload(); await p.locator(".nxc-panel").waitFor({ state: "visible" });
    await esperarCondicion("mensaje marcado como interrumpido", async () => /Respuesta interrumpida/.test((await p.locator(".nxc-mensajes").textContent()) ?? ""));
    assert.equal(await parar.isVisible(), false);
    // se puede seguir conversando tras detener
    await p.fill(".nxc-texto", "otra pregunta"); await p.click(".nxc-enviar");
    await esperarCondicion("nueva petición al modelo", async () => o.peticiones >= 2, 20_000);
    o.liberar();
    await esperarCondicion("segunda respuesta completa", async () => /termino\./.test((await p.locator(".nxc-msg--assistant .nxc-msg__texto").last().textContent()) ?? ""), 20_000);
    assert.deepEqual(errores, [], "sin errores de página");
    await ctx.close();
  } finally {
    o.liberar(); await navegador.close();
    await s.trabajos.detener(); srv.closeAllConnections(); await new Promise((r) => srv.close(r)); await o.cerrar(); await rm(dir, { recursive: true, force: true });
    AJUSTES_OLLAMA.puerto = "11434";
  }
});
