// Demostración visual de la app de laboratorio (Nexusjutsu): recorre las pantallas en Chromium real (Playwright) en TRES tamaños
// (PC 1440×900, tablet 820×1180 táctil, teléfono 390×844), captura JPEG, graba un vídeo del recorrido en PC (webm → MP4 con ffmpeg),
// escribe indice.json y GENERA docs/lab/demo/DEMO.md (scripts/demo/documento.ts). Ya no se escribe a mano.
// Uso: node --experimental-strip-types scripts/demo/recorrido.ts [--salida <dir>]   (por defecto docs/lab/demo)
// Datos: carpeta temporal nueva (se borra al final), SOLO datos ficticios sembrados con las funciones del propio módulo (almacén de
// secuencias, subidas, rutas HTTP reales); escucha solo en 127.0.0.1. Sin GPU/ComfyUI/Ollama: esas partes se muestran con su estado
// real («no disponible», «pendiente de validación»), nunca simuladas. Borra solo capturas/ y los archivos que genera (no toda la carpeta).
import { createRequire } from "node:module";
import { mkdtemp, rm, mkdir, readdir, stat, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios, actores } from "../../lib/lab/app/servicios.ts";
import { crearEjecutores } from "../../lib/lab/app/ejecutores/index.ts";
import { agregarVersion, crear as crearSecuencia } from "../../lib/lab/secuencia/almacen.ts";
import { escenaNueva, renumerar, fijarEstado } from "../../lib/lab/secuencia/escenas.ts";
import { guiaVacia, type Guia } from "../../lib/lab/secuencia/tipos.ts";
import { esperarCondicion } from "../../test/lab/ayudantes/esperar.ts";
import { generarDemo, type Resultado, type Tam, type PantallaDoc } from "./documento.ts";

const require = createRequire(import.meta.url);
const ejecutar = promisify(execFile);
const arg = (n: string, d: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const salida = resolve(arg("salida", "docs/lab/demo"));
const dirCapturas = join(salida, "capturas");
const PASS_ADMIN = "contrasena-larga-1", PASS_INV = "invitada-demo-1";
const CALIDAD_JPEG = 75;

const TAMANOS: Record<Tam, { w: number; h: number; movil: boolean; tactil: boolean }> = {
  pc: { w: 1440, h: 900, movil: false, tactil: false },
  tablet: { w: 820, h: 1180, movil: false, tactil: true },
  telefono: { w: 390, h: 844, movil: true, tactil: true },
};
const T3: Tam[] = ["pc", "tablet", "telefono"], PC: Tam[] = ["pc"], PT: Tam[] = ["pc", "tablet"];
/** Rutas dinámicas (se rellenan al sembrar): una ruta «@clave» se resuelve aquí. */
const R: Record<string, string> = {};

type Pantalla = PantallaDoc & { ruta: string; despues?: (p: any) => Promise<void> };
const irA = async (p: any, sel: string, abrir = false) => {
  await p.evaluate(([s, ab]: [string, boolean]) => { const e = document.querySelector(s) as HTMLElement | null; if (!e) return; if (ab) e.closest("details")?.setAttribute("open", ""); if (ab && e.tagName === "DETAILS") e.setAttribute("open", ""); e.scrollIntoView({ block: "start" }); window.scrollBy(0, -70); }, [sel, abrir]);
  await p.waitForTimeout(250);
};
/** Desplaza hasta el primer elemento (selector) cuyo texto cumple la expresión; `arriba` = margen visible por encima. */
const irATexto = async (p: any, sel: string, re: RegExp, arriba = 70) => {
  await p.evaluate(([s, r, a]: [string, string, number]) => { const e = Array.from(document.querySelectorAll(s)).find((x) => new RegExp(r).test(x.textContent ?? "")) as HTMLElement | undefined; if (!e) return; e.scrollIntoView({ block: "start" }); window.scrollBy(0, -a); }, [sel, re.source, arriba]);
  await p.waitForTimeout(250);
};
const imagenesListas = (p: any) => p.waitForFunction(() => Array.from(document.images).every((i) => i.complete), null, { timeout: 8000 }).catch(() => {});

const PANTALLAS: Pantalla[] = [
  { ruta: "/", id: "inicio", tam: T3, que: "Panel de inicio con accesos", real: "Verificado en Linux" },
  { ruta: "/creacion-prompts", id: "creacion-prompts", tam: T3, que: "Asistente completo (chat, conversaciones, adjuntos); el modelo local no está: lo dice con aviso", real: "Pantalla verificada; el modelo de chat requiere Ollama/llama.cpp, no disponible aquí" },
  { ruta: "/creacion-prompts/memoria", id: "creacion-prompts-memoria", tam: PC, que: "Memoria del asistente (recuerdos propuestos/confirmados)", real: "Verificado en Linux" },
  { ruta: "/crear-imagen", id: "crear-imagen", tam: PT, que: "Formulario de imagen; «Pendiente» en el menú", real: "Pantalla verificada; generar requiere ComfyUI + GPU (no disponible)" },
  { ruta: "/crear-video", id: "crear-video", tam: PC, que: "Formulario de vídeo; «Pendiente»", real: "Pantalla verificada; generar requiere ComfyUI + GPU" },
  { ruta: "/editar-imagen", id: "editar-imagen", tam: PC, que: "Editor de imágenes con IA", real: "Pantalla verificada; la IA requiere ComfyUI + GPU" },
  { ruta: "/editar-video", id: "editar-video", tam: PC, que: "Editor de vídeo", real: "Pantalla verificada; las partes con IA requieren GPU" },
  { ruta: "/genjutsu-control", id: "genjutsu-control", tam: T3, que: "Índice de GENJUTSU CONTROL", real: "Pantalla verificada; la ejecución requiere GPU/Windows" },
  { ruta: "/genjutsu-control/video-referencia", id: "genjutsu-video-referencia", tam: PC, que: "Crear vídeo con referencia (alta del flujo: elegir vídeo subido)", real: "Pantalla verificada; la ejecución requiere GPU" },
  { ruta: "/genjutsu-control/intercambio-movimiento", id: "genjutsu-intercambio-movimiento", tam: PC, que: "Intercambio de movimiento", real: "Pantalla verificada; la ejecución requiere GPU" },
  { ruta: "@genjutsu-flujo", id: "genjutsu-puntos-etapas", tam: T3, que: "Tarjeta «Puntos y etapas opcionales» de un flujo con vídeo subido (ficticio, ffmpeg testsrc2) y su primer fotograma real; opciones de interpolación y restauración", real: "Verificado en Linux (pantalla, fotograma real con ffmpeg); el seguimiento SAM 2 y el resto de etapas requieren ComfyUI/GPU",
    despues: async (p) => { await imagenesListas(p); await irA(p, "#gj-opciones"); } },
  { ruta: "@genjutsu-flujo", id: "genjutsu-etapas", tam: T3, que: "Tarjeta «Etapas de GENJUTSU» tras encolar el clip de prueba (sin ComfyUI: pendiente de validación, sin simular etapas)", real: "Verificado en Linux (estado real); las 16 etapas solo se ejecutan con ComfyUI/GPU: no disponible aquí",
    despues: async (p) => { await irA(p, "#gj-etapas"); } },
  { ruta: "/motion-graphics", id: "motion-graphics", tam: PC, que: "Índice de Motion Graphics", real: "Verificado en Linux (render con ffmpeg real)" },
  { ruta: "/motion-graphics/historias", id: "motion-historias-doodle", tam: T3, que: "Historias animadas con estilo Doodle 2D seleccionado", real: "Verificado en Linux (plan/fotograma); voces TTS pendientes", despues: async (p) => { await p.selectOption('select[name="estilo"]', "doodle").catch(() => {}); await p.waitForTimeout(300); } },
  { ruta: "/motion-graphics/publicidad", id: "motion-publicidad", tam: PC, que: "Publicidad animada", real: "Verificado en Linux (ffmpeg)" },
  { ruta: "/motion-graphics/creativa", id: "motion-creativa", tam: PC, que: "Animación creativa (tipografía cinética)", real: "Verificado en Linux: el render sembrado se completó con ffmpeg real" },
  { ruta: "/motion-graphics/automatizacion", id: "motion-automatizacion", tam: PT, que: "Automatización: describir vídeo, flujos guardados y plantillas de Secuencia", real: "Verificado en Linux (flujo propuesto por reglas, sin IA)" },
  { ruta: "/motion-graphics/automatizacion", id: "motion-plantillas-secuencia", tam: PT, que: "Tarjeta «Plantillas de Secuencia cinematográfica» (incluye «Secuencia cinematográfica completa»)", real: "Verificado en Linux", despues: async (p) => { await irA(p, "ul.nx-lista"); } },
  { ruta: "@editor", id: "motion-editor-nodos", tam: PC, que: "Editor visual de un flujo guardado de Motion Graphics (lienzo y paleta); sus nodos listos se ejecutan con ffmpeg", real: "Verificado en Linux; los nodos de IA/voz/3D quedan bloqueados, no simulados", despues: async (p) => { await p.waitForSelector(".nd-grupo", { state: "attached", timeout: 8000 }); await irA(p, "#nd-editor"); } },
  { ruta: "@editor-secuencia", id: "editor-nodos-secuencia", tam: T3, que: "Editor de nodos con la categoría «Secuencia» en la paleta y el flujo creado desde la plantilla «Secuencia cinematográfica completa»", real: "Verificado en Linux (editor, validación y plan); los nodos que generan imágenes requieren ComfyUI/GPU",
    despues: async (p) => { await p.waitForSelector('.nd-grupo[data-categoria="Secuencia"]', { state: "attached", timeout: 8000 }); const abrir = p.locator("#nd-paleta-abrir"); if (await abrir.isVisible()) { await abrir.click(); await p.waitForTimeout(300); await p.locator('.nd-grupo[data-categoria="Secuencia"]').scrollIntoViewIfNeeded(); } else await irA(p, "#nd-editor"); } },
  { ruta: "/secuencia-cinematografica", id: "secuencia-lista", tam: T3, que: "Lista «Mis secuencias» (dos secuencias con miniaturas reales) y formulario de nueva secuencia con guía visual", real: "Verificado en Linux; generar imágenes requiere ComfyUI + modelo (aviso visible)" },
  { ruta: "@secuencia", id: "secuencia-escenas", tam: T3, que: "Secuencia «El faro» con 5 escenas (imágenes de versión creadas con ffmpeg: testsrc2, barras, Mandelbrot…), dos aprobadas", real: "Almacén y pantalla verificados en Linux; las imágenes son patrones de prueba de ffmpeg (no las genera la IA)",
    despues: async (p) => { await imagenesListas(p); await irA(p, "#sq-escenas"); await imagenesListas(p); } },
  { ruta: "@secuencia", id: "secuencia-guia", tam: T3, que: "Guía visual compartida: personaje, estilo, paleta de colores y bloqueos activos (identidad, rostro, vestimenta, paleta, iluminación, continuidad)", real: "Verificado en Linux", despues: async (p) => { await irATexto(p, "label", /^Paleta/, 40); } },
  { ruta: "@secuencia", id: "secuencia-editor-escena", tam: PT, que: "Editor de una escena: prompt, aprobar, regenerar, mejorar, mover, duplicar, referencias y «Animar escena» desplegado", real: "Verificado en Linux; regenerar/mejorar/animar necesitan ComfyUI (quedan pendientes de validación)",
    despues: async (p) => { await p.evaluate(() => document.querySelector('article[data-orden="3"] details.sq-animar')?.setAttribute("open", "")); await imagenesListas(p); await irA(p, 'article[data-orden="3"]'); } },
  { ruta: "@secuencia", id: "secuencia-mejorar-animar", tam: T3, que: "Botones «Mejorar secuencia a Ultra» / «Mejorar a Medio» con el aviso de que falta ComfyUI y el trabajo «Animar escena» ya encolado (pendiente de validación)", real: "Verificado en Linux (estado real sin ComfyUI: se puede encolar y queda pendiente, no se simula)",
    despues: async (p) => { await irA(p, ".sq-controles"); } },
  { ruta: "@secuencia", id: "secuencia-unir-imagenes", tam: PT, que: "Formulario «Unir imágenes y crear video» (transición, movimiento, resolución, audio opcional)", real: "Verificado en Linux (ffmpeg real)", despues: async (p) => { await irA(p, "#video"); } },
  { ruta: "@secuencia", id: "secuencia-video-trabajo", tam: T3, que: "«Trabajos de esta secuencia»: montaje REAL completado con ffmpeg (ejecutor secuencia-video) con enlaces «Ver vídeo» y «Descargar»", real: "Verificado en Linux: MP4 H.264 generado y medido con ffprobe", despues: async (p) => { await irATexto(p, "a", /^Ver vídeo/, 260); } },
  { ruta: "/biblioteca", id: "biblioteca", tam: PT, que: "Mis generaciones (incluye el render sembrado y el vídeo de la secuencia)", real: "Verificado en Linux" },
  { ruta: "/personajes", id: "personajes", tam: PC, que: "Mis personajes", real: "Verificado en Linux" },
  { ruta: "/proyectos", id: "proyectos", tam: PC, que: "Mis proyectos", real: "Verificado en Linux" },
  { ruta: "/modelos", id: "modelos", tam: PC, que: "Modelos y LoRA (catálogo vacío)", real: "Verificado en Linux; sin modelos reales" },
  { ruta: "/modelos/descargas", id: "modelos-descargas", tam: PC, que: "Descargas de modelos", real: "Verificado en Linux; sin descargas reales" },
  { ruta: "/modelos/ubicaciones", id: "modelos-ubicaciones", tam: T3, que: "Ubicaciones de modelos (multidisco): dos «discos» ficticios registrados como carpetas temporales, con sus avisos", real: "Verificado en Linux con carpetas temporales; el comportamiento con D:\\ y E:\\ de Windows solo está simulado en pruebas" },
  { ruta: "/workflows", id: "workflows", tam: PT, que: "Biblioteca de workflows de ComfyUI", real: "Verificado en Linux" },
  { ruta: "/workflows", id: "workflows-flujos-nodos", tam: T3, que: "Tarjeta «Flujos de nodos» (Secuencia y Motion Graphics): enlace al editor, plantillas de Secuencia y mis flujos", real: "Verificado en Linux", despues: async (p) => { await irATexto(p, "h2,h3,summary,strong", /^Flujos de nodos/, 70); } },
  { ruta: "/cola", id: "cola", tam: T3, que: "Cola con el render y el montaje «Completado» y los trabajos de IA «pendiente de validación»", real: "Verificado en Linux (ffmpeg real); tipos pesados «no disponibles ahora»" },
  { ruta: "/recursos", id: "recursos", tam: T3, que: "Panel de recursos (RAM, GPU, motores)", real: "Linux real; sin nvidia-smi la GPU sale «sin dato»" },
  { ruta: "/recursos/limpieza", id: "recursos-limpieza", tam: PC, que: "Limpieza de temporales", real: "Verificado en Linux" },
  { ruta: "/buscar-recursos", id: "buscar-recursos", tam: PC, que: "Buscador de recursos (proveedores apagados por defecto)", real: "Pantalla verificada; las búsquedas reales requieren activar proveedores y red" },
  { ruta: "/carpetas-vigiladas", id: "carpetas-vigiladas", tam: PC, que: "Regla sembrada «Vigilando» + formulario", real: "Verificado en Linux; discos de red/extraíbles de Windows sin verificar" },
  { ruta: "/usuarios", id: "usuarios", tam: PC, que: "Gestión de usuarios (admin + invitada-demo)", real: "Verificado en Linux" },
  { ruta: "/configuracion", id: "configuracion", tam: PC, que: "Configuración (ComfyUI, chat local, perfil)", real: "Verificado en Linux" },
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
/** Envía un formulario a la app (CSRF real de la sesión) y devuelve estado y URL final tras las redirecciones. */
const enviar = (p: any, ruta: string, campos: [string, string][]): Promise<{ estado: number; url: string }> => p.evaluate(async ([r, cs]: [string, [string, string][]]) => {
  const csrf = document.querySelector('meta[name="nx-csrf"]')?.getAttribute("content") ?? "";
  const cuerpo = new URLSearchParams([["_csrf", csrf], ...cs]);
  const x = await fetch(r, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-csrf": csrf }, body: cuerpo, redirect: "follow" });
  return { estado: x.status, url: new URL(x.url).pathname + new URL(x.url).search };
}, [ruta, campos]);

async function ff(args: string[]) { await ejecutar("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", ...args]); }

async function main() {
  const { chromium } = require("playwright") as { chromium: { launch(): Promise<any> } };
  const navegador = await chromium.launch();
  const dir = await mkdtemp(join(tmpdir(), "nx-demo-"));
  await mkdir(salida, { recursive: true });
  // Solo lo que genera este script: la carpeta de capturas y sus tres archivos. Cualquier otro archivo de la carpeta se respeta.
  await rm(dirCapturas, { recursive: true, force: true });
  for (const f of ["recorrido.mp4", "indice.json", "DEMO.md"]) await rm(join(salida, f), { force: true });
  await mkdir(dirCapturas, { recursive: true });
  const notas: string[] = [];
  const datosDoc: Resultado["extra"] = { montaje: null, secuencia: null };
  const s = await crearServicios({ datos: dir, ejecutores: crearEjecutores });
  await s.arrancar();
  const srv = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  const indice: any[] = [];
  R["@editor"] = "/motion-graphics/automatizacion";
  const t0 = Date.now();
  try {
    const admin = await s.sesiones.crearPrimerAdmin("admin", PASS_ADMIN);
    await s.sesiones.crearUsuario({ nombre: "invitada-demo", rol: "guest", contrasena: PASS_INV });
    const actor = actores(admin);

    // ---- Siembra ficticia (por la API pública de la app/servicios y las funciones de cada módulo) ----
    const ctxS = await navegador.newContext({ viewport: { width: 1440, height: 900 } });
    const ps = await iniciarSesion(ctxS, base);
    const intento = async (nombre: string, f: () => Promise<void>) => { try { await f(); } catch (e) { notas.push(`${nombre} no sembrado: ${(e as Error).message.split("\n")[0]}`); } };
    await intento("Conversación del asistente", async () => {
      const csrf = await ps.evaluate(() => document.querySelector('meta[name="nx-csrf"]')?.getAttribute("content") ?? "");
      const r = await ps.evaluate(async ([c]: string[]) => (await fetch("/api/asistente/conversaciones", { method: "POST", headers: { "x-csrf": c, "content-type": "application/json" }, body: JSON.stringify({ titulo: "Demo: ideas para un cortometraje (ficticio)" }) })).status, [csrf]);
      if (r !== 201) throw new Error(`POST devolvió ${r}`);
    });
    await intento("Flujo de nodos de Motion Graphics", async () => {
      await ps.goto(`${base}/motion-graphics/automatizacion`);
      await ps.fill("#au-descripcion", "Un cuento de noche sobre un zorro y la luna, vertical, con subtítulos (ficticio)");
      await ps.fill("#au-nombre", "Demo: cuento del zorro");
      await Promise.all([ps.waitForLoadState("load"), ps.click('form[action$="/proponer"] button[type="submit"]')]);
      await Promise.all([ps.waitForURL(/\/flujo\//, { timeout: 8000 }), ps.click('form[action$="/guardar"] button[type="submit"]')]);
      R["@editor"] = new URL(ps.url()).pathname;
    });
    await intento("Flujo de «Secuencia» desde la plantilla", async () => {
      await ps.goto(`${base}/motion-graphics/automatizacion`);
      const r = await enviar(ps, "/motion-graphics/automatizacion/plantilla/secuencia-completa", []);
      if (!/\/flujo\//.test(r.url)) throw new Error(`plantilla devolvió ${r.estado} ${r.url}`);
      R["@editor-secuencia"] = r.url.split("?")[0];
    });
    await intento("Trabajo de cola (animación creativa)", async () => {
      await ps.goto(`${base}/motion-graphics/creativa`);
      await ps.fill('[name="frase"]', "Demostración de Nexusjutsu").catch(() => {});
      await Promise.all([ps.waitForLoadState("load"), ps.click('button:has-text("Renderizar")')]);
    });
    await intento("Regla de carpeta vigilada", async () => {
      const area = await s.carpetas.asegurarArea(admin);
      const tipo = s.carpetas.tiposConEntrada()[0];
      const f = new URLSearchParams({ nombre: "Demo: imágenes de ejemplo", carpeta: area, extension: ".png", destino: "trabajo", tipoTrabajo: tipo ?? "", maxMb: "50", maxPorMinuto: "6", activa: "1" });
      await s.carpetas.crear(admin, f);
    });
    await intento("Ubicaciones de modelos (multidisco ficticio)", async () => {
      for (const [disco, etiqueta, prioridad] of [["disco-D-ficticio", "Disco D: (ficticio)", "10"], ["disco-E-ficticio", "Disco E: (ficticio, modelos de reserva)", "20"]] as const) {
        const ruta = join(dir, "discos", disco, "models");
        await mkdir(join(ruta, "checkpoints"), { recursive: true }); await mkdir(join(ruta, "loras"), { recursive: true });
        const r = await s.ubicaciones.registrar({ ruta, tipo: "externa", etiqueta, prioridad });
        if (!r.ok) throw new Error(r.motivo);
      }
    });

    // --- Secuencia cinematográfica: imágenes de versión REALES (ffmpeg) por el almacén; nada de HTML falso ---
    const dirImg = join(dir, "imagenes-demo"); await mkdir(dirImg, { recursive: true });
    const FUENTES: [string, string][] = [["testsrc2=s=960x540:d=1", "format=yuvj420p"], ["smptebars=s=960x540:d=1", "hue=h=30,format=yuvj420p"], ["mandelbrot=s=960x540:end_pts=1", "hue=h=200,format=yuvj420p"], ["rgbtestsrc=s=960x540:d=1", "eq=brightness=-0.1,format=yuvj420p"], ["cellauto=s=960x540:rule=110:rate=1:full=0", "hue=s=0,colorize=hue=210:saturation=0.7:lightness=0.1,format=yuvj420p"]];
    const imagen = async (i: number) => { const f = join(dirImg, `e${i}.jpg`); const [src, vf] = FUENTES[i % FUENTES.length]; await ff(["-f", "lavfi", "-i", src, "-vf", vf, "-frames:v", "1", "-q:v", "3", f]); return new Uint8Array(await readFile(f)); };
    await intento("Secuencia «El faro»", async () => {
      const guia: Guia = { ...guiaVacia(12345), personajes: ["Marta, la guardiana"], personajesInfo: [{ id: "marta", nombre: "Marta", descripcion: "guardiana del faro con abrigo amarillo", rasgos: ["pelo canoso", "gorro de lana"], subidas: [] }],
        estilo: "pintura al óleo cinematográfica", paleta: ["#1f3a5f", "#f2c14e", "#e8e4d8", "#7a9e9f"], iluminacion: "luz dorada de amanecer, contraluz suave", direccion: "plano medio, cámara lenta, travelling lateral",
        bloqueos: ["identidad", "rostro", "vestimenta", "paleta", "iluminacion", "continuidad"] };
      const prompts = ["Amanecer sobre un faro en la costa, niebla baja", "Marta sube la escalera de caracol del faro", "Plano detalle de la lámpara del faro encendiéndose", "Una barca pequeña aparece entre las olas", "Marta saluda desde la galería al amanecer"];
      const escenas = prompts.map((pr) => escenaNueva(pr)); renumerar({ escenas } as any);
      const sec = await crearSecuencia(s.datos, admin.id, { titulo: "El faro (demo ficticia)", promptGeneral: "Una guardiana de faro recibe al amanecer a una barca que llega entre la niebla.", aspecto: "16:9", estiloVisual: "Live Action", guia, escenas });
      for (const [i, e] of sec.escenas.entries()) await agregarVersion(s.datos, admin.id, sec.id, e.id, await imagen(i), { calidad: "Normal", origen: "generada", semilla: 12345 + i, modelo: null, loras: [], notas: ["Patrón de prueba de ffmpeg (demostración): no lo ha generado la IA."], ancho: 960, alto: 540 }, (x) => fijarEstado(x, i < 2 ? "aprobada" : "lista"));
      R["@secuencia"] = `/secuencia-cinematografica/${sec.id}`;
      datosDoc.secuencia = { titulo: sec.titulo, escenas: sec.escenas.length };
    });
    await intento("Segunda secuencia", async () => {
      const prompts = ["Plano general del puerto al atardecer", "Los pescadores recogen las redes", "Las luces del puerto se encienden"];
      const escenas = prompts.map((pr) => escenaNueva(pr)); renumerar({ escenas } as any);
      const sec = await crearSecuencia(s.datos, admin.id, { titulo: "El puerto (demo ficticia)", promptGeneral: "Un día en un puerto pequeño.", aspecto: "16:9", estiloVisual: "Anime 2.5D", escenas });
      for (const [i, e] of sec.escenas.entries()) await agregarVersion(s.datos, admin.id, sec.id, e.id, await imagen(i + 2), { calidad: "Normal", origen: "generada", semilla: 99 + i, modelo: null, loras: [], notas: ["Patrón de prueba de ffmpeg (demostración)."] }, (x) => fijarEstado(x, "lista"));
      await ps.goto(`${base}/secuencia-cinematografica/${sec.id}`);
      const r = await enviar(ps, `/secuencia-cinematografica/${sec.id}/mejorar`, [["calidad", "Ultra"]]);
      if (r.estado >= 400) throw new Error(`mejorar devolvió ${r.estado}`);
    });
    if (R["@secuencia"]) {
      await intento("Animar escena (encolado sin ComfyUI)", async () => {
        await ps.goto(`${base}${R["@secuencia"]}`);
        const eid = await ps.evaluate(() => document.querySelector('article[data-orden="2"]')?.getAttribute("data-escena") ?? "");
        const r = await enviar(ps, `${R["@secuencia"]}/escena/${eid}/animar`, [["prompt", "La cámara sube despacio por la escalera mientras la luz entra por las ventanas"], ["duracion", "4"], ["calidadVideo", "480"]]);
        if (r.estado >= 400) throw new Error(`animar devolvió ${r.estado}`);
      });
      await intento("Montaje real «Unir imágenes y crear video»", async () => {
        await ps.goto(`${base}${R["@secuencia"]}`);
        const ids: string[] = await ps.evaluate(() => Array.from(document.querySelectorAll("input[name^='inc_']")).map((i) => (i as HTMLInputElement).name.slice(4)));
        if (ids.length < 5) throw new Error(`solo ${ids.length} escenas con imagen en el formulario de vídeo`);
        const campos: [string, string][] = [...ids.map((id): [string, string] => [`inc_${id}`, "on"]), ["duracionGeneral", "1.5"], ["transicion", "fundido"], ["transicionS", "0.5"], ["movimiento", "zoom"], ["intensidad", "0.5"], ["color", "ninguno"], ["resolucion", "720p"], ["aspectoVideo", "16:9"], ["fps", "24"], ["motor", "ffmpeg"]];
        const r = await enviar(ps, `${R["@secuencia"]}/montaje`, campos);
        if (r.estado >= 400) throw new Error(`montaje devolvió ${r.estado}`);
        const t = await esperarCondicion("montaje de la secuencia completado", async () => { const l = (await s.trabajos.listar(actor.trabajos)).find((x) => x.tipo === "secuencia-video"); return l && ["completado", "fallido", "cancelado", "pendiente-validacion"].includes(l.estado) ? l : null; }, 180_000, 200);
        if (t.estado !== "completado") throw new Error(`el montaje terminó en «${t.estado}»: ${t.mensaje ?? ""}`);
        const { ruta } = await s.trabajos.rutaSalida(actor.trabajos, t.id, "video.mp4");
        const sonda = (await ejecutar("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,width,height:format=duration,size", "-of", "json", ruta])).stdout;
        const j = JSON.parse(sonda) as { streams: { codec_name: string; width: number; height: number }[]; format: { duration: string; size: string } };
        datosDoc.montaje = { codec: j.streams[0].codec_name, ancho: j.streams[0].width, alto: j.streams[0].height, duraciones: Number(j.format.duration), bytes: Number(j.format.size) };
        // Fotograma real del MP4 resultante (el navegador de pruebas no reproduce H.264).
        await ff(["-ss", "2.5", "-i", ruta, "-frames:v", "1", "-q:v", "4", join(dirCapturas, "secuencia-video-fotograma-pc.jpg")]);
        indice.push({ ruta: `/salidas/${t.id}/video.mp4`, urlFinal: null, pantalla: "secuencia-video-fotograma", dispositivo: "pc", archivo: "capturas/secuencia-video-fotograma-pc.jpg", estadoHttp: null, h1: null, anchoDocumento: null, anchoVentana: null, desbordamientoHorizontal: false, erroresConsola: [], origen: "fotograma extraído del MP4 con ffmpeg" });
      });
    }
    // --- GENJUTSU: vídeo subido (ffmpeg testsrc, ficticio) + referencia ficticia → flujo → opciones → clip de prueba encolado ---
    await intento("Flujo GENJUTSU", async () => {
      const fv = join(dirImg, "baile.mp4"), fr = join(dirImg, "ref.jpg");
      await ff(["-f", "lavfi", "-i", "testsrc2=s=640x360:r=25:d=3", "-f", "lavfi", "-i", "sine=frequency=330:d=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", fv]);
      await ff(["-f", "lavfi", "-i", "mandelbrot=s=512x512:end_pts=1", "-vf", "hue=h=120,format=yuvj420p", "-frames:v", "1", "-q:v", "3", fr]);
      const video = await s.subidas.guardar(admin, "demo-baile-ficticio.mp4", new Uint8Array(await readFile(fv)), ["video"]);
      const ref = await s.subidas.guardar(admin, "referencia-ficticia.jpg", new Uint8Array(await readFile(fr)), ["imagen"]);
      await ps.goto(`${base}/genjutsu-control/video-referencia`);
      const n = await enviar(ps, "/genjutsu-control/nuevo", [["modo", "video-referencia"], ["v", video.id], ["nombre", "Demo: reinterpretar el baile"]]);
      const m = /\/genjutsu-control\/video-referencia\?f=([\w-]+)/.exec(n.url); if (!m) throw new Error(`nuevo devolvió ${n.estado} ${n.url}`);
      const f = m[1], b = `/genjutsu-control/${f}`;
      const pasos: [string, [string, string][]][] = [
        ["panel", [["prompt", "El bailarín se convierte en un personaje de dibujo animado, misma coreografía (ficticio)"], ["refs", ref.id], ["p_ritmo", "1"], ["p_gestos", "1"], ["p_camara", "1"], ["p_audio", "1"], ["test_ini", "0"], ["test_dur", "2"]]],
        ["consentimiento", [["identidad", "video"], ["referencia", ref.id], ["acepto", "1"]]],
        ["opciones", [["topologia", ""], ["pt_video_x", "42"], ["pt_video_y", "58"], ["interpolar", "1"], ["fps_interp", "48"], ["restaurar", "1"]]],
        ["probar", []],
      ];
      for (const [paso, cs] of pasos) { const r = await enviar(ps, `${b}/${paso}`, cs); if (r.estado >= 400) throw new Error(`${paso} devolvió ${r.estado}`); }
      R["@genjutsu-flujo"] = `/genjutsu-control/video-referencia?f=${f}`;
    });
    // Esperar a que la cola reparta lo sembrado (completado, pendiente de validación…) antes de capturar.
    await esperarCondicion("cola sin trabajos en curso", async () => (await s.trabajos.listar(actor.trabajos)).every((t) => !["en-cola", "ejecutando"].includes(t.estado)), 120_000, 200).catch(() => notas.push("La cola aún tenía trabajos en curso al empezar las capturas"));
    await ctxS.close();

    // ---- Capturas (3 tamaños) ----
    for (const tam of Object.keys(TAMANOS) as Tam[]) {
      const vp = TAMANOS[tam];
      const ctx = await navegador.newContext({ viewport: { width: vp.w, height: vp.h }, deviceScaleFactor: 1, isMobile: vp.movil, hasTouch: vp.tactil });
      const p = await iniciarSesion(ctx, base);
      const consola: string[] = [];
      p.on("console", (m: any) => { if (m.type() === "error") consola.push(m.text()); });
      p.on("pageerror", (e: Error) => consola.push(`pageerror: ${e.message}`));
      p.on("response", (r: any) => { if (r.status() >= 400 && r.request().resourceType() !== "document") consola.push(`HTTP ${r.status()} en ${new URL(r.url()).pathname}`); });
      const cap = async (id: string) => { const f = `${id}-${tam}.jpg`; await p.screenshot({ path: join(dirCapturas, f), type: "jpeg", quality: CALIDAD_JPEG }); return f; };
      for (const pa of PANTALLAS.filter((x) => x.tam.includes(tam))) {
        const ruta = pa.ruta.startsWith("@") ? R[pa.ruta] : pa.ruta;
        if (!ruta) { notas.push(`«${pa.id}» (${tam}) omitida: su dato de siembra no existe`); continue; }
        consola.length = 0;
        const resp = await p.goto(`${base}${ruta}`, { waitUntil: "load" });
        await p.waitForTimeout(500);
        if (pa.despues) await pa.despues(p).catch((e: Error) => notas.push(`«${pa.id}» (${tam}): ${e.message.split("\n")[0]}`));
        await imagenesListas(p);
        const m = await medir(p);
        const archivo = await cap(pa.id);
        indice.push({ ruta, urlFinal: new URL(p.url()).pathname, pantalla: pa.id, dispositivo: tam, archivo: `capturas/${archivo}`, estadoHttp: resp?.status() ?? null, h1: m.h1, anchoDocumento: m.scrollWidth, anchoVentana: m.clientWidth, desbordamientoHorizontal: m.desborda, erroresConsola: [...consola] });
      }
      // Chat flotante: abierto y minimizado sobre otras pantallas; y el asistente flotante abierto sobre el panel de recursos
      const tomaChat = async (ruta: string, id: string, minimizar: boolean) => {
        consola.length = 0;
        const resp = await p.goto(`${base}${ruta}`, { waitUntil: "load" });
        if ((await p.locator("#nx-chat").count()) === 0) { notas.push(`#nx-chat no existe en ${ruta} (${tam})`); return; }
        await p.locator(".nxc-burbuja").click(); await p.waitForTimeout(800);
        const reg = async (idx: string) => { const mm = await medir(p); const f = await cap(idx); indice.push({ ruta, urlFinal: new URL(p.url()).pathname, pantalla: idx, dispositivo: tam, archivo: `capturas/${f}`, estadoHttp: resp?.status() ?? null, h1: mm.h1, anchoDocumento: mm.scrollWidth, anchoVentana: mm.clientWidth, desbordamientoHorizontal: mm.desborda, erroresConsola: [...consola] }); };
        await reg(`${id}-abierto`);
        if (minimizar) { await p.locator(".nxc-btn--min").click(); await p.waitForTimeout(500); await reg(`${id}-minimizado`); }
      };
      await tomaChat(tam === "telefono" ? "/" : "/biblioteca", "chat-flotante", true);
      await tomaChat("/recursos", "recursos-asistente", false);
      await ctx.close();
    }

    // ---- Vídeo del recorrido en PC (incluye el paso por Secuencia) ----
    const dirVideo = join(dir, "video");
    const ctxV = await navegador.newContext({ viewport: { width: 1280, height: 800 }, recordVideo: { dir: dirVideo, size: { width: 1280, height: 800 } } });
    const pv = await iniciarSesion(ctxV, base);
    const vistas = new Set<string>();
    for (const pa of PANTALLAS.filter((x) => x.tam.includes("pc"))) {
      const ruta = pa.ruta.startsWith("@") ? R[pa.ruta] : pa.ruta;
      if (!ruta || (pa.ruta === "@secuencia" && vistas.has(ruta) && pa.id !== "secuencia-video-trabajo")) continue;
      vistas.add(ruta);
      await pv.goto(`${base}${ruta}`, { waitUntil: "load" }).catch(() => {});
      if (pa.despues) await pa.despues(pv).catch(() => {});
      await pv.waitForTimeout(pa.id.startsWith("secuencia") ? 2200 : 1300);
      await pv.mouse.wheel(0, 400).catch(() => {}); await pv.waitForTimeout(450);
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
  let duracionVideo: number | null = null;
  try { duracionVideo = Number((await ejecutar("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", join(salida, "recorrido.mp4")])).stdout.trim()) || null; } catch { /* sin vídeo */ }
  await writeFile(join(salida, "indice.json"), JSON.stringify({ generado: new Date().toISOString(), base: "http://127.0.0.1:<puerto libre>", tamanos: TAMANOS, notas, pantallas: indice }, null, 2));
  // DEMO.md lo genera el propio script (ya no se escribe a mano): el tamaño total se calcula con indice.json y vídeo ya escritos.
  const medirTotal = async () => { let t = 0; for (const f of [...(await readdir(dirCapturas)).map((x) => join(dirCapturas, x)), join(salida, "recorrido.mp4"), join(salida, "indice.json"), join(salida, "DEMO.md")]) t += (await stat(f).catch(() => ({ size: 0 }))).size; return t; };
  const res: Resultado = { pantallas: indice, doc: PANTALLAS, notas, tamanos: TAMANOS, duracionVideoS: duracionVideo, totalBytes: await medirTotal(), duracionEjecucionS: Math.round((Date.now() - t0) / 1000), calidadJpeg: CALIDAD_JPEG, extra: datosDoc };
  await writeFile(join(salida, "DEMO.md"), generarDemo(res));
  res.totalBytes = await medirTotal();
  await writeFile(join(salida, "DEMO.md"), generarDemo(res));
  const desbordes = indice.filter((x) => x.desbordamientoHorizontal).length, conErr = indice.filter((x) => x.erroresConsola.length).length;
  console.log(`Capturas: ${indice.length} · desbordes: ${desbordes} · con errores de consola: ${conErr} · tamaño total ${(res.totalBytes / 1048576).toFixed(2)} MB · notas: ${notas.length ? notas.join(" | ") : "ninguna"}`);
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
