// Verificación VISUAL REAL de la aplicación de laboratorio en Chromium (Playwright preinstalado en el entorno de la nube;
// si no está, la prueba se OMITE y lo dice). Recorre todas las pantallas como administración y como invitado en
// computadora (1440), tablet (820) y teléfono (390): sin desbordamiento horizontal, un <h1>, campos con nombre accesible,
// botones con texto, sin errores de consola, foco visible al tabular y contraste AA del texto.
// Capturas: NX_CAPTURAS=1 las guarda en docs/lab/app/capturas/<pantalla>-<ancho>.jpg (pantalla completa, JPEG calidad 72).
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearEjecutores } from "../../lib/lab/app/ejecutores/index.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios } from "../../lib/lab/app/servicios.ts";
import { tablaFlujos } from "../../lib/lab/app/ejecutores/motion-flujo.ts";
import { guardarFlujo, proponerFlujo } from "../../lib/lab/motion/flujos/index.ts";

const require = createRequire(import.meta.url);
export const PANTALLAS: { ruta: string; nombre: string; soloAdmin?: boolean }[] = [
  { ruta: "/", nombre: "inicio" },
  { ruta: "/creacion-prompts", nombre: "creacion-prompts" },
  { ruta: "/crear-imagen", nombre: "crear-imagen" },
  { ruta: "/secuencia-cinematografica", nombre: "secuencia-cinematografica" },
  { ruta: "/crear-video", nombre: "crear-video" },
  { ruta: "/editar-imagen", nombre: "editar-imagen" },
  { ruta: "/editar-video", nombre: "editar-video" },
  { ruta: "/genjutsu-control", nombre: "genjutsu-control" },
  { ruta: "/motion-graphics", nombre: "motion-graphics" },
  { ruta: "/motion-graphics/historias", nombre: "motion-historias" },
  { ruta: "/motion-graphics/publicidad", nombre: "motion-publicidad" },
  { ruta: "/motion-graphics/creativa", nombre: "motion-creativa" },
  { ruta: "/motion-graphics/automatizacion", nombre: "motion-automatizacion" },
  { ruta: "/biblioteca", nombre: "mis-generaciones" },
  { ruta: "/personajes", nombre: "mis-personajes" },
  { ruta: "/proyectos", nombre: "mis-proyectos" },
  { ruta: "/modelos", nombre: "modelos-lora", soloAdmin: true },
  { ruta: "/workflows", nombre: "workflows" },
  { ruta: "/cola", nombre: "cola" },
  { ruta: "/recursos", nombre: "recursos" },
  { ruta: "/usuarios", nombre: "usuarios", soloAdmin: true },
  { ruta: "/configuracion", nombre: "configuracion" },
];
const ANCHOS = [{ ancho: 1440, alto: 900, nombre: "computadora" }, { ancho: 820, alto: 1180, nombre: "tablet" }, { ancho: 390, alto: 844, nombre: "telefono" }];

async function abrirNavegador() {
  try {
    const { chromium } = require("playwright") as { chromium: { launch(): Promise<any> } };
    return await chromium.launch();
  } catch {
    return null;
  }
}

/** Revisión de una página ya cargada; devuelve la lista de problemas (vacía = bien). */
async function revisar(p: any): Promise<string[]> {
  return p.evaluate(() => {
    const problemas: string[] = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) {
      const anchos = [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > doc.clientWidth + 1 && getComputedStyle(e).position !== "fixed").slice(0, 3).map((e) => `${e.tagName.toLowerCase()}.${(e as HTMLElement).className}`);
      problemas.push(`desbordamiento horizontal (${doc.scrollWidth}>${doc.clientWidth}): ${anchos.join(", ")}`);
    }
    if (document.querySelectorAll("h1").length !== 1) problemas.push(`hay ${document.querySelectorAll("h1").length} <h1>`);
    for (const c of document.querySelectorAll("input:not([type=hidden]), select, textarea")) {
      const e = c as HTMLInputElement;
      const nombre = e.labels?.length || e.getAttribute("aria-label") || e.getAttribute("aria-labelledby") || e.title;
      if (!nombre) problemas.push(`campo sin etiqueta: ${e.outerHTML.slice(0, 90)}`);
    }
    for (const b of document.querySelectorAll("button, a.nx-boton")) {
      if (!(b.textContent ?? "").trim() && !b.getAttribute("aria-label")) problemas.push(`botón sin texto: ${b.outerHTML.slice(0, 90)}`);
    }
    // Contraste AA de los textos visibles (muestra de hasta 400 elementos con texto propio).
    const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
    const lum = ([r, g, b]: number[]) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const fondo = (e: Element | null): number[] => {
      const capas: number[][] = [];
      for (let x = e; x; x = x.parentElement) {
        const cs = getComputedStyle(x);
        if (cs.backgroundImage !== "none" && x !== document.body) return [24, 31, 58]; // degradados: se usa el tono medio oscuro de las tarjetas
        const c = rgb(cs.backgroundColor);
        const a = c.length === 4 ? c[3] : 1;
        if (a > 0) capas.push([...c.slice(0, 3), a]);
        if (a >= 1) break;
      }
      let res = [5, 7, 15];
      for (const [r, g, b, a] of capas.reverse()) res = [r * a + res[0] * (1 - a), g * a + res[1] * (1 - a), b * a + res[2] * (1 - a)];
      return res;
    };
    let n = 0;
    for (const e of document.querySelectorAll("body *")) {
      if (n > 400) break;
      const propio = [...e.childNodes].some((x) => x.nodeType === 3 && (x.textContent ?? "").trim());
      const r = e.getBoundingClientRect();
      const cs = getComputedStyle(e);
      if (!propio || r.width === 0 || cs.visibility === "hidden" || cs.color === "rgba(0, 0, 0, 0)" || (e as HTMLElement).closest("[aria-hidden=true], .nx-saltar, option")) continue;
      if (cs.webkitTextFillColor === "rgba(0, 0, 0, 0)" || cs.backgroundClip === "text") continue; // títulos con degradado (texto grande)
      n++;
      const t = rgb(cs.color);
      const L1 = lum(t), L2 = lum(fondo(e));
      const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
      const grande = parseFloat(cs.fontSize) >= 24 || (parseFloat(cs.fontSize) >= 18.66 && Number(cs.fontWeight) >= 700);
      const minimo = (e as HTMLElement).closest("[disabled], [aria-disabled=true]") ? 3 : grande ? 3 : 4.5;
      if (ratio < minimo) problemas.push(`contraste ${ratio.toFixed(2)} < ${minimo} en ${e.tagName.toLowerCase()}.${(e as HTMLElement).className}: «${(e.textContent ?? "").trim().slice(0, 40)}»`);
    }
    return [...new Set(problemas)];
  });
}

async function focoVisible(p: any): Promise<string[]> {
  const malos: string[] = [];
  for (let i = 0; i < 25; i++) {
    await p.keyboard.press("Tab");
    const r = await p.evaluate(() => {
      const e = document.activeElement as HTMLElement | null;
      if (!e || e === document.body) return null;
      const cs = getComputedStyle(e);
      const visible = (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) >= 2) || cs.boxShadow !== "none";
      return visible ? null : e.outerHTML.slice(0, 80);
    });
    if (r) malos.push(r);
  }
  return [...new Set(malos)];
}

test("aplicación de laboratorio en Chromium: todas las pantallas en computadora, tablet y teléfono", { timeout: 600_000 }, async (t) => {
  const navegador = await abrirNavegador();
  if (!navegador) { t.skip("Playwright/Chromium no disponible: verificación visual NO ejecutada"); return; }
  const datos = await mkdtemp(join(tmpdir(), "nx-visual-"));
  const s = await crearServicios({ datos, ejecutores: crearEjecutores });
  await s.arrancar();
  const srv = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  const capturas = process.env.NX_CAPTURAS === "1" ? join(process.cwd(), "docs/lab/app/capturas") : null;
  if (capturas) await mkdir(capturas, { recursive: true });
  const todos: string[] = [];
  try {
    // Cuentas: administración (por la página de bienvenida, como un usuario real) e invitada.
    const ctxAdmin = await navegador.newContext({ viewport: { width: 1440, height: 900 } });
    const pa = await ctxAdmin.newPage();
    await pa.goto(`${base}/`);
    await pa.fill('input[name="nombre"]', "admin");
    await pa.fill('input[name="contrasena"]', "contrasena-larga");
    await Promise.all([pa.waitForURL(`${base}/`), pa.click('button[type="submit"]')]);
    await s.sesiones.crearUsuario({ nombre: "invitada", rol: "guest", contrasena: "contrasena-invitada" });
    const ctxGuest = await navegador.newContext({ viewport: { width: 1440, height: 900 } });
    const pg = await ctxGuest.newPage();
    await pg.goto(`${base}/entrar`);
    if (capturas) await pg.screenshot({ path: join(capturas, "entrar-1440.jpg"), fullPage: true, quality: 72 });
    await pg.fill('input[name="nombre"]', "invitada");
    await pg.fill('input[name="contrasena"]', "contrasena-invitada");
    await Promise.all([pg.waitForURL(`${base}/`), pg.click('button[type="submit"]')]);

    // Datos de ejemplo para revisar las tarjetas que solo aparecen con datos (flujo guardado, calidad, etapas y decisión de la cola).
    // Se escriben directamente en la cola persistente: son filas y archivos de prueba, no resultados de ningún motor.
    const admin = (await s.sesiones.listar()).find((u) => u.nombre === "admin")!;
    const idFlujo = "f-revision-visual";
    await tablaFlujos(datos).insert({ id: idFlujo, ownerId: admin.id, nombre: "Flujo de revisión visual", actualizadoEn: new Date().toISOString(),
      json: guardarFlujo(proponerFlujo({ descripcion: "Un cuento de noche sobre un zorro, vertical, con voz narrada y títulos para redes.", herramienta: "historias", id: idFlujo, creadoEn: new Date().toISOString() }).flujo) });
    const pantallas = [...PANTALLAS]; // copia local: la lista exportada no se muta
    pantallas.push({ ruta: `/motion-graphics/automatizacion/flujo/${idFlujo}`, nombre: "motion-flujo", soloAdmin: true });
    const sembrar = async (id: string, extra: Record<string, unknown>, archivos: Record<string, unknown> = {}) => {
      const dir = join(datos, "salidas", admin.id, id);
      await mkdir(dir, { recursive: true });
      for (const [n, c] of Object.entries(archivos)) await writeFile(join(dir, n), JSON.stringify(c));
      const ahora = new Date().toISOString();
      await s.almacenes.trabajos.insert({ id, ownerId: admin.id, tipo: "crear-video", titulo: "Trabajo de ejemplo", parametros: {}, estado: "completado", progreso: 1, etapa: null, mensaje: null,
        salidas: Object.keys(archivos).map((nombre) => ({ nombre, mime: "application/json", bytes: 10 })), intentos: 1, queuedAt: ahora, iniciadoEn: ahora, terminadoEn: ahora, elementoId: null, ...extra } as never);
    };
    await sembrar("t-calidad", { titulo: "Vídeo con informe de calidad" }, { "informe-calidad.json": {
      decision: { accion: "revision-usuario", motivo: "La nitidez es baja y no se puede medir la identidad sin un modelo." },
      criterios: [{ evidencia: "no-evaluado", etiqueta: "Identidad del personaje", detalle: "requiere modelo" }, { evidencia: "medido-ffmpeg", etiqueta: "Nitidez", puntuacion: 58 }],
      mejorIntento: { numero: 1, puntuacion: 58 }, intentos: [{}], limiteReintentos: 2, estadoReintento: "pendiente" } });
    await sembrar("t-etapas", { tipo: "genjutsu", titulo: "Genjutsu con etapas" }, { "estado-etapas.json": { trabajo: "t-etapas", etapas: [
      { stageId: "a", numero: 1, titulo: "Análisis de escena", estado: "completada", archivos: [], intentos: 1 },
      { stageId: "b", numero: 2, titulo: "Seguimiento de personajes", estado: "bloqueada", motivo: "No hay motor disponible (necesita ComfyUI y GPU); no se simula.", archivos: [], intentos: 0 }] } });
    await sembrar("t-decision", { titulo: "Esperando decisión", estado: "pendiente-validacion", progreso: null, terminadoEn: null, mensaje: "Falta memoria de vídeo.",
      decision: { motivo: "La única salida es bajar la calidad.", opciones: [{ id: "bajar", label: "Bajar la resolución a 720p", bajaCalidad: true }, { id: "esperar", label: "Esperar y reintentar luego", bajaCalidad: false }] } });

    for (const { ctx, quien } of [{ ctx: ctxAdmin, quien: "admin" }, { ctx: ctxGuest, quien: "invitada" }]) {
      for (const v of ANCHOS) {
        const p = await ctx.newPage();
        await p.setViewportSize({ width: v.ancho, height: v.alto });
        const errores: string[] = [];
        p.on("console", (m: any) => { if (m.type() === "error") errores.push(`${m.text()} ${m.location()?.url ?? ""}`); });
        p.on("pageerror", (e: any) => errores.push(String(e)));
        for (const pantalla of pantallas) {
          const resp = await p.goto(base + pantalla.ruta);
          const estado = resp?.status();
          if (pantalla.soloAdmin && quien === "invitada") { assert.equal(estado, 404, `${pantalla.ruta} debe ser 404 para invitados`); continue; }
          if (estado !== 200) { todos.push(`[${quien} ${v.ancho}] ${pantalla.ruta}: HTTP ${estado}`); continue; }
          for (const x of await revisar(p)) todos.push(`[${quien} ${v.ancho}] ${pantalla.ruta}: ${x}`);
          if (capturas && quien === "admin") await p.screenshot({ path: join(capturas, `${pantalla.nombre}-${v.ancho}.jpg`), fullPage: true, quality: 72 });
          if (v.ancho === 1440 && quien === "admin") for (const x of await focoVisible(p)) todos.push(`[foco] ${pantalla.ruta}: sin foco visible en ${x}`);
          if (capturas && quien === "invitada" && v.ancho === 390 && pantalla.ruta === "/") await p.screenshot({ path: join(capturas, `inicio-invitada-390.jpg`), fullPage: true, quality: 72 });
        }
        // El menú móvil se abre y muestra la navegación (sin JS: <details>).
        if (v.ancho < 1100) {
          await p.goto(base + "/");
          await p.click(".nx-menu-movil > summary");
          const visibles = await p.locator(".nx-menu-movil nav a").count();
          if (visibles < 10) todos.push(`[${quien} ${v.ancho}] menú móvil: solo ${visibles} enlaces`);
          if (capturas && quien === "admin") await p.screenshot({ path: join(capturas, `menu-movil-${v.ancho}.jpg`), quality: 72 });
        }
        // Las rutas solo de administración visitadas a propósito como invitada dan 404 (esperado), no es un fallo de la página.
        const esperado = (e: string) => quien === "invitada" && /status of 404/.test(e) && pantallas.some((x) => x.soloAdmin && e.includes(x.ruta));
        for (const e of errores) if (!esperado(e)) todos.push(`[${quien} ${v.ancho}] consola: ${e}`);
        await p.close();
      }
    }
  } finally {
    await navegador.close();
    srv.close();
    await s.trabajos.detener();
  }
  assert.deepEqual(todos, [], `problemas visuales:\n${todos.join("\n")}`);
});
