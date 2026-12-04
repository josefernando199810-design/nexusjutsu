// «Esperando recursos…» en Chromium REAL (Playwright; si no está, la prueba se OMITE y lo dice): con una generación activa el chat flotante
// y el chat completo muestran el aviso de espera (evento SSE «esperando-recursos») y, al liberarse la GPU, la respuesta del modelo.
// También se prueba la pantalla de memoria: añadir, confirmar una propuesta del asistente, desactivar y borrar desde el navegador.
// Servicios y servidor REALES en carpeta temporal; el «Ollama» es falso. Es verificación visual/DOM, no de calidad de modelo.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { esperarCondicion } from "./ayudantes/esperar.ts";
import { AJUSTES_ASISTENTE, asistenteDe } from "../../lib/lab/app/paginas/asistente-comun.ts";
import { entrar, mundo, nuevoChat } from "./asistente-ayudas-memoria.ts";

const require = createRequire(import.meta.url);
async function abrirNavegador() { try { const { chromium } = require("playwright") as { chromium: { launch(): Promise<any> } }; return await chromium.launch(); } catch { return null; } }

test("Chromium: el chat flotante y el completo muestran «Esperando recursos…» y luego responden; la pantalla de memoria funciona", { timeout: 120_000 }, async (t) => {
  const navegador = await abrirNavegador();
  if (!navegador) { t.skip("Playwright/Chromium no disponible: verificación visual NO ejecutada"); return; }
  const m = await mundo({ ollama: { guion: () => "Respuesta ya sin espera." } });
  try {
    const u = await entrar(m, "ana", "admin");
    let libre = false;
    AJUSTES_ASISTENTE.ocupado = () => (libre ? null : "otro trabajo pesado usa la GPU ahora: «comfyui»");
    AJUSTES_ASISTENTE.sondeoMs = 20; AJUSTES_ASISTENTE.esperaMaxMs = 30_000;
    const ctx = await navegador.newContext({ viewport: { width: 1280, height: 860 } });
    await ctx.addCookies([{ name: "nx_sesion", value: decodeURIComponent(u.cookie.split("=")[1]), url: m.base }]);
    const p = await ctx.newPage();
    const errores: string[] = [];
    p.on("pageerror", (e: any) => errores.push(String(e)));

    // Chat flotante
    await p.goto(`${m.base}/cola`);
    await p.click(".nxc-burbuja");
    await p.fill(".nxc-texto", "hola desde el flotante");
    await p.click(".nxc-enviar");
    await p.locator("[data-espera]").first().waitFor({ state: "visible", timeout: 10_000 });
    assert.match((await p.locator("[data-espera]").first().textContent()) ?? "", /^Esperando recursos…/);
    assert.equal(await p.locator("[data-espera]").first().getAttribute("role"), "status");
    libre = true;
    await p.waitForFunction(() => document.querySelector(".nxc-mensajes")?.textContent?.includes("Respuesta ya sin espera."), null, { timeout: 15_000 });

    // Chat completo
    libre = false;
    const chat = await nuevoChat(m, u);
    await p.goto(`${m.base}/creacion-prompts/${chat}`);
    await p.fill("#pr-texto", "hola desde el completo");
    await p.click("#pr-enviar");
    await p.locator(".pr-espera").first().waitFor({ state: "visible", timeout: 10_000 });
    assert.match((await p.locator(".pr-espera").first().textContent()) ?? "", /Esperando recursos…/);
    libre = true;
    await p.waitForFunction(() => document.querySelector("#pr-mensajes")?.textContent?.includes("Respuesta ya sin espera."), null, { timeout: 15_000 });

    // Pantalla de memoria: una propuesta del asistente se confirma con un clic; luego se desactiva y se borra
    const as = asistenteDe(m.s);
    await as.memoria.proponer({ id: u.id }, { tipo: "preferencia", texto: "Propuesta: prefiere fondos neutros" });
    await p.goto(`${m.base}/creacion-prompts/memoria`);
    assert.match((await p.textContent("main, body")) ?? "", /El asistente propone recordar \(1\)/);
    await p.locator("tr", { hasText: "Propuesta: prefiere fondos neutros" }).first().getByRole("button", { name: "Confirmar" }).click();
    await p.waitForLoadState("networkidle");
    await esperarCondicion("recuerdo confirmado", async () => (await as.memoria.listar({ id: u.id }))[0]?.estado === "confirmado", 5000);
    await p.locator("tr", { hasText: "Propuesta: prefiere fondos neutros" }).first().getByRole("button", { name: "Desactivar" }).click();
    await esperarCondicion("recuerdo desactivado", async () => (await as.memoria.listar({ id: u.id }))[0]?.activo === false, 5000);
    p.once("dialog", (d: any) => d.accept());
    await p.locator("tr", { hasText: "Propuesta: prefiere fondos neutros" }).first().getByRole("button", { name: "Eliminar" }).click();
    await esperarCondicion("recuerdo eliminado", async () => (await as.memoria.listar({ id: u.id })).length === 0, 5000);
    assert.deepEqual(errores, [], `errores de JavaScript: ${errores.join(" | ")}`);
    await ctx.close();
  } finally { await navegador.close(); await m.cerrar(); }
});
