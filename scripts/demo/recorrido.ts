// Demostración visual de la app de laboratorio (Nexusjutsu): recorre las pantallas en Chromium real (Playwright), captura JPEG
// (PC 1440×900 y teléfono 390×844), graba un vídeo del recorrido en PC (webm → MP4 con ffmpeg) y escribe indice.json.
// Uso: node --experimental-strip-types scripts/demo/recorrido.ts [--salida <dir>]   (por defecto docs/lab/demo)
// Datos: carpeta temporal nueva (se borra al final), SOLO datos ficticios; escucha solo en 127.0.0.1. Sin GPU/ComfyUI/Ollama:
// esas partes se muestran con su estado real («no disponible»), nunca simuladas.
import { createRequire } from "node:module";
import { mkdtemp, rm, mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios } from "../../lib/lab/app/servicios.ts";
import { crearEjecutores } from "../../lib/lab/app/ejecutores/index.ts";

const require = createRequire(import.meta.url);
const ejecutar = promisify(execFile);
const arg = (n: string, d: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const salida = resolve(arg("salida", "docs/lab/demo"));
const dirCapturas = join(salida, "capturas");
const PASS_ADMIN = "contrasena-larga-1", PASS_INV = "invitada-demo-1";

type Pantalla = { ruta: string; id: string; pc: boolean; tel: boolean; despues?: (p: any) => Promise<void> };
const PANTALLAS: Pantalla[] = [
  { ruta: "/", id: "inicio", pc: true, tel: true },
  { ruta: "/creacion-prompts", id: "creacion-prompts", pc: true, tel: true },
  { ruta: "/creacion-prompts/memoria", id: "creacion-prompts-memoria", pc: true, tel: false },
  { ruta: "/crear-imagen", id: "crear-imagen", pc: true, tel: false },
  { ruta: "/crear-video", id: "crear-video", pc: true, tel: false },
  { ruta: "/editar-imagen", id: "editar-imagen", pc: true, tel: false },
  { ruta: "/editar-video", id: "editar-video", pc: true, tel: false },
  { ruta: "/genjutsu-control", id: "genjutsu-control", pc: true, tel: false },
  { ruta: "/genjutsu-control/video-referencia", id: "genjutsu-video-referencia", pc: true, tel: false },
  { ruta: "/genjutsu-control/intercambio-movimiento", id: "genjutsu-intercambio-movimiento", pc: true, tel: false },
  { ruta: "/motion-graphics", id: "motion-graphics", pc: true, tel: false },
  { ruta: "/motion-graphics/historias", id: "motion-historias-doodle", pc: true, tel: true, despues: async (p) => { await p.selectOption('select[name="estilo"]', "doodle").catch(() => {}); await p.waitForTimeout(300); } },
  { ruta: "/motion-graphics/publicidad", id: "motion-publicidad", pc: true, tel: false },
  { ruta: "/motion-graphics/creativa", id: "motion-creativa", pc: true, tel: false },
  { ruta: "/motion-graphics/automatizacion", id: "motion-automatizacion", pc: true, tel: false },
  { ruta: "@editor", id: "motion-editor-nodos", pc: true, tel: false },
  { ruta: "/biblioteca", id: "biblioteca", pc: true, tel: false },
  { ruta: "/personajes", id: "personajes", pc: true, tel: false },
  { ruta: "/proyectos", id: "proyectos", pc: true, tel: false },
  { ruta: "/modelos", id: "modelos", pc: true, tel: false },
  { ruta: "/modelos/descargas", id: "modelos-descargas", pc: true, tel: false },
  { ruta: "/modelos/ubicaciones", id: "modelos-ubicaciones", pc: true, tel: false },
  { ruta: "/workflows", id: "workflows", pc: true, tel: false },
  { ruta: "/cola", id: "cola", pc: true, tel: true },
  { ruta: "/recursos", id: "recursos", pc: true, tel: true },
  { ruta: "/recursos/limpieza", id: "recursos-limpieza", pc: true, tel: false },
  { ruta: "/buscar-recursos", id: "buscar-recursos", pc: true, tel: false },
  { ruta: "/carpetas-vigiladas", id: "carpetas-vigiladas", pc: true, tel: false },
  { ruta: "/usuarios", id: "usuarios", pc: true, tel: false },
  { ruta: "/configuracion", id: "configuracion", pc: true, tel: false },
];

const medir = async (p: any): Promise<any> => { for (let i = 0; ; i++) { try { await p.waitForLoadState("load"); return await medirUna(p); } catch (e) { if (i >= 3) throw e; await p.waitForTimeout(500); } } };
const medirUna = (p: any) => p.evaluate(() => {
  const d = document.documentElement;
  return { scrollWidth: d.scrollWidth, clientWidth: d.clientWidth, desborda: d.scrollWidth > d.clientWidth + 1, h1: document.querySelector("h1")?.textContent?.trim() ?? null };
});

async function iniciarSesion(ctx: any, base: string) {
  const p = await ctx.newPage();
  await p.goto(`${base}/entrar`);
  await p.fill('input[name="nombre"]', "admin"); await p.fill('input[name="contrasena"]', PASS_ADMIN);
  await Promise.all([p.waitForURL((u: URL) => !u.pathname.startsWith("/entrar")), p.click('button[type="submit"]')]);
  return p;
}

async function main() {
  const { chromium } = require("playwright") as { chromium: { launch(): Promise<any> } };
  const navegador = await chromium.launch();
  const dir = await mkdtemp(join(tmpdir(), "nx-demo-"));
  await rm(salida, { recursive: true, force: true });
  await mkdir(dirCapturas, { recursive: true });
  const notas: string[] = [];
  const s = await crearServicios({ datos: dir, ejecutores: crearEjecutores });
  await s.arrancar();
  const srv = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  const indice: any[] = [];
  let rutaEditor = "/motion-graphics/automatizacion";
  try {
    const admin = await s.sesiones.crearPrimerAdmin("admin", PASS_ADMIN);
    await s.sesiones.crearUsuario({ nombre: "invitada-demo", rol: "guest", contrasena: PASS_INV });

    // ---- Siembra ficticia mínima (todo por la API pública de la app/servicios) ----
    const ctxS = await navegador.newContext({ viewport: { width: 1440, height: 900 } });
    const ps = await iniciarSesion(ctxS, base);
    try {
      const csrf = await ps.evaluate(() => document.querySelector('meta[name="nx-csrf"]')?.getAttribute("content") ?? "");
      const r = await ps.evaluate(async ([c]: string[]) => (await fetch("/api/asistente/conversaciones", { method: "POST", headers: { "x-csrf": c, "content-type": "application/json" }, body: JSON.stringify({ titulo: "Demo: ideas para un cortometraje (ficticio)" }) })).status, [csrf]);
      if (r !== 201) notas.push(`Conversación del asistente: POST devolvió ${r}`);
    } catch (e) { notas.push(`Conversación del asistente no sembrada: ${(e as Error).message}`); }
    try {
      await ps.goto(`${base}/motion-graphics/automatizacion`);
      await ps.fill("#au-descripcion", "Un cuento de noche sobre un zorro y la luna, vertical, con subtítulos (ficticio)");
      await ps.fill("#au-nombre", "Demo: cuento del zorro");
      await Promise.all([ps.waitForLoadState("load"), ps.click('form[action$="/proponer"] button[type="submit"]')]);
      await Promise.all([ps.waitForURL(/\/flujo\//, { timeout: 8000 }), ps.click('form[action$="/guardar"] button[type="submit"]')]);
      rutaEditor = new URL(ps.url()).pathname;
    } catch (e) { notas.push(`Flujo de nodos no sembrado (se captura solo la pantalla de Automatización): ${(e as Error).message.split("\n")[0]}`); }
    try {
      await ps.goto(`${base}/motion-graphics/creativa`);
      await ps.fill('[name="frase"]', "Demostración de Nexusjutsu").catch(() => {});
      await Promise.all([ps.waitForLoadState("load"), ps.click('button:has-text("Renderizar")')]);
    } catch (e) { notas.push(`Trabajo de cola no sembrado: ${(e as Error).message.split("\n")[0]}`); }
    try {
      const area = await s.carpetas.asegurarArea(admin);
      const tipo = s.carpetas.tiposConEntrada()[0];
      const f = new URLSearchParams({ nombre: "Demo: imágenes de ejemplo", carpeta: area, extension: ".png", destino: "trabajo", tipoTrabajo: tipo ?? "", maxMb: "50", maxPorMinuto: "6", activa: "1" });
      await s.carpetas.crear(admin, f);
    } catch (e) { notas.push(`Regla de carpeta vigilada no sembrada: ${(e as Error).message.split("\n")[0]}`); }
    await ctxS.close();

    // ---- Capturas ----
    for (const vp of [{ n: "pc", w: 1440, h: 900 }, { n: "telefono", w: 390, h: 844 }] as const) {
      const ctx = await navegador.newContext({ viewport: { width: vp.w, height: vp.h }, deviceScaleFactor: 1, isMobile: vp.n === "telefono", hasTouch: vp.n === "telefono" });
      const p = await iniciarSesion(ctx, base);
      const consola: string[] = [];
      p.on("console", (m: any) => { if (m.type() === "error") consola.push(m.text()); });
      p.on("pageerror", (e: Error) => consola.push(`pageerror: ${e.message}`));
      p.on("response", (r: any) => { if (r.status() >= 400 && r.request().resourceType() !== "document") consola.push(`HTTP ${r.status()} en ${new URL(r.url()).pathname}`); });
      const cap = async (id: string) => { const f = `${id}-${vp.n}.jpg`; await p.screenshot({ path: join(dirCapturas, f), type: "jpeg", quality: 80 }); return f; };
      for (const pa of PANTALLAS.filter((x) => (vp.n === "pc" ? x.pc : x.tel))) {
        const ruta = pa.ruta === "@editor" ? rutaEditor : pa.ruta;
        consola.length = 0;
        const resp = await p.goto(`${base}${ruta}`, { waitUntil: "load" });
        await p.waitForTimeout(500);
        if (pa.despues) await pa.despues(p);
        const m = await medir(p);
        const archivo = await cap(pa.id);
        indice.push({ ruta, urlFinal: new URL(p.url()).pathname, pantalla: pa.id, dispositivo: vp.n, archivo: `capturas/${archivo}`, estadoHttp: resp?.status() ?? null, h1: m.h1, anchoDocumento: m.scrollWidth, anchoVentana: m.clientWidth, desbordamientoHorizontal: m.desborda, erroresConsola: [...consola] });
      }
      // Chat flotante: abierto y minimizado sobre otras pantallas
      for (const [ruta, id] of vp.n === "pc" ? [["/biblioteca", "chat-flotante"]] : [["/", "chat-flotante"]]) {
        consola.length = 0;
        const resp = await p.goto(`${base}${ruta}`, { waitUntil: "load" });
        const hay = (await p.locator("#nx-chat").count()) > 0;
        if (!hay) { notas.push(`#nx-chat no existe en ${ruta} (${vp.n})`); continue; }
        await p.locator(".nxc-burbuja").click(); await p.waitForTimeout(800);
        const mAb = await medir(p);
        const fa = await cap(`${id}-abierto`);
        indice.push({ ruta, pantalla: `${id}-abierto`, dispositivo: vp.n, archivo: `capturas/${fa}`, estadoHttp: resp?.status() ?? null, h1: mAb.h1, anchoDocumento: mAb.scrollWidth, anchoVentana: mAb.clientWidth, desbordamientoHorizontal: mAb.desborda, erroresConsola: [...consola] });
        await p.locator(".nxc-btn--min").click(); await p.waitForTimeout(500);
        const mMi = await medir(p);
        const fm = await cap(`${id}-minimizado`);
        indice.push({ ruta, pantalla: `${id}-minimizado`, dispositivo: vp.n, archivo: `capturas/${fm}`, estadoHttp: resp?.status() ?? null, h1: mMi.h1, anchoDocumento: mMi.scrollWidth, anchoVentana: mMi.clientWidth, desbordamientoHorizontal: mMi.desborda, erroresConsola: [...consola] });
      }
      await ctx.close();
    }

    // ---- Vídeo del recorrido en PC ----
    const dirVideo = join(dir, "video");
    const ctxV = await navegador.newContext({ viewport: { width: 1280, height: 800 }, recordVideo: { dir: dirVideo, size: { width: 1280, height: 800 } } });
    const pv = await iniciarSesion(ctxV, base);
    for (const pa of PANTALLAS.filter((x) => x.pc)) {
      await pv.goto(`${base}${pa.ruta === "@editor" ? rutaEditor : pa.ruta}`, { waitUntil: "load" }).catch(() => {});
      if (pa.despues) await pa.despues(pv);
      await pv.waitForTimeout(1500);
      await pv.mouse.wheel(0, 400).catch(() => {}); await pv.waitForTimeout(500);
    }
    await pv.goto(`${base}/biblioteca`); await pv.locator(".nxc-burbuja").click().catch(() => {}); await pv.waitForTimeout(1500);
    await pv.close(); await ctxV.close();
    const webm = (await readdir(dirVideo)).find((f) => f.endsWith(".webm"));
    if (!webm) notas.push("No se generó el vídeo webm");
    else await ejecutar("ffmpeg", ["-y", "-loglevel", "error", "-i", join(dirVideo, webm), "-c:v", "libx264", "-crf", "30", "-preset", "medium", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", join(salida, "recorrido.mp4")]);
  } finally {
    await navegador.close().catch(() => {});
    srv.close();
    await (s.detener ? s.detener() : s.trabajos.detener());
    await rm(dir, { recursive: true, force: true });
  }
  await writeFile(join(salida, "indice.json"), JSON.stringify({ generado: new Date().toISOString(), base: "http://127.0.0.1:<puerto libre>", notas, pantallas: indice }, null, 2));
  let total = 0; for (const f of [...(await readdir(dirCapturas)).map((x) => join(dirCapturas, x)), join(salida, "recorrido.mp4"), join(salida, "indice.json")]) total += (await stat(f).catch(() => ({ size: 0 }))).size;
  console.log(`Capturas: ${indice.length} · tamaño total ${(total / 1048576).toFixed(2)} MB · notas: ${notas.length ? notas.join(" | ") : "ninguna"}`);
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
