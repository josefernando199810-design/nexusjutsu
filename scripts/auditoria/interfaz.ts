// Auditoría automatizada de TODA la interfaz del laboratorio (Nexusjutsu · punto 15 del encargo del usuario).
// Qué hace: arranca la aplicación REAL (127.0.0.1, datos temporales, sin ComfyUI/Ollama), entra como administración e invitado
// en un Chromium real (Playwright) y rastrea todas las pantallas alcanzables (menú + enlaces + subpáginas con datos de ejemplo).
// En cada página inventaría y comprueba: enlaces (destino ≠404/405/5xx), formularios (la ruta existe en el enrutador y el POST sin CSRF
// se rechaza con 403/303, no 404/405; los POST llevan _csrf), botones (cada uno tiene manejador JS real, detectado envolviendo
// addEventListener antes de cargar el JS, o envía un formulario), endpoints fetch() de los JS estáticos, errores de consola/página,
// desbordamiento horizontal a 1440/820/390 px y nombre accesible de todos los controles.
// Uso: la prueba test/lab/auditoria-interfaz.test.ts lo invoca; también `node --experimental-strip-types scripts/auditoria/interfaz.ts`
// (escribe docs/lab/cierre/AUDITORIA_INTERFAZ.md). Solo lectura sobre la aplicación: no ejecuta acciones destructivas.
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { crearEjecutores } from "../../lib/lab/app/ejecutores/index.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";

const require = createRequire(import.meta.url);
const RAIZ = fileURLToPath(new URL("../../", import.meta.url));
const DIR_ESTATICO = join(RAIZ, "lib/lab/app/estatico");
export const RUTA_INFORME = join(RAIZ, "docs/lab/cierre/AUDITORIA_INTERFAZ.md");
export const ANCHOS = [1440, 820, 390] as const;

export type Rol = "admin" | "invitado";
export type Sesion = { cookie: string; csrf: string };
export type Entorno = { base: string; rutas: string[]; sesiones: Record<Rol, Sesion>; servicios: Servicios; cerrar(): Promise<void> };
export type PaginaInforme = { rol: Rol; ruta: string; estado: number; enlaces: number; formularios: number; botones: number; campos: number; problemas: string[] };
export type EndpointJs = { archivo: string; metodo: string; ruta: string; ok: boolean };
export type Informe = { fecha: string; paginas: PaginaInforme[]; endpoints: EndpointJs[]; problemas: string[]; anchos: readonly number[]; rutasRegistradas: number };

/** Correcciones hechas a raíz de esta auditoría (se listan en el informe; ver también el historial de git). */
export const CORREGIDOS: string[] = [
  "`/modelos/ubicaciones`: desbordamiento horizontal a 820 y 390 px (vista previa de `extra_model_paths.yaml`: `pre.nx-codigo` no tenía estilos y ensanchaba la página hasta 1126 px). Corregido en `lib/lab/app/estatico/nexus-app.css` (bloque `pre.nx-codigo` con desplazamiento interno y foco visible).",
  "Formularios `.nx-form` con campos y `<code>` largos podían ensanchar la rejilla en móvil. Corregido en `lib/lab/app/estatico/nexus-app.css` (`grid-template-columns: minmax(0,1fr)`, `min-width:0`, `overflow-wrap:anywhere` en `code`).",
];

// ---------------------------------------------------------------------------------------------------------------------------------
// Entorno: aplicación real + cuentas + datos de ejemplo
// ---------------------------------------------------------------------------------------------------------------------------------
async function sesionDe(s: Servicios, nombre: string, rol: "admin" | "guest"): Promise<Sesion> {
  await s.sesiones.crearUsuario({ nombre, rol, contrasena: "contrasena-larga-1" });
  const { token } = await s.sesiones.entrar(nombre, "contrasena-larga-1");
  return { cookie: `nx_sesion=${token}`, csrf: (await s.sesiones.deToken(token))!.csrf };
}
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const enviar = (base: string, u: Sesion, ruta: string, cuerpo: Record<string, string>) =>
  fetch(base + ruta, { method: "POST", redirect: "manual", headers: { cookie: u.cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf: u.csrf, ...cuerpo }) });

export async function crearEntorno(): Promise<Entorno> {
  const datos = await mkdtemp(join(tmpdir(), "nx-auditoria-"));
  const servicios = await crearServicios({ datos, ejecutores: crearEjecutores });
  await servicios.arrancar();
  const app = crearAplicacion(servicios, { registro: () => {} });
  const server = await app.escuchar(0);
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const admin = await sesionDe(servicios, "ana", "admin");
  const invitado = await sesionDe(servicios, "beto", "guest");
  // Datos de ejemplo para que existan las subpáginas que solo aparecen con datos (detalles, editores, flujos…). Para ambos roles.
  for (const u of [admin, invitado]) {
    const intentos: [string, Record<string, string>][] = [
      ["/personajes/crear", { nombre: "Zorro", descripcion: "Un zorro" }],
      ["/proyectos/crear", { nombre: "Proyecto A", descripcion: "x" }],
      ["/colecciones/crear", { nombre: "Coleccion A" }],
      ["/creacion-prompts/nueva", { titulo: "Chat A" }],
      ["/motion-graphics/automatizacion/guardar", { descripcion: "Un cuento de noche sobre un zorro", herramienta: "historias", nombre: "Flujo A" }],
      ["/genjutsu-control/nuevo", { nombre: "Escena A" }],
      ["/editar-imagen/nueva", { nombre: "Imagen A" }],
      ["/secuencia-cinematografica", { titulo: "El faro", prompt: "Un faro en la tormenta y su guardián", cantidad: "4", aspecto: "16:9", estilo: "Auto" }],
    ];
    for (const [ruta, cuerpo] of intentos) await enviar(base, u, ruta, cuerpo);
    // Imagen subida → editor de imagen; workflow importado → detalle de workflow; generación completada → detalle de biblioteca.
    const sub = await fetch(base + "/api/subidas?tipo=imagen", { method: "POST", headers: { cookie: u.cookie, "x-csrf": u.csrf, "x-nombre": "punto.png", "content-type": "application/octet-stream" }, body: PNG });
    const idSubida = ((await sub.json().catch(() => ({}))) as { id?: string }).id;
    if (idSubida) await enviar(base, u, "/editar-imagen/nueva", { subida: idSubida, nombre: "Foto A" });
    await enviar(base, u, "/workflows/importar", { nombre: "Flujo de ejemplo", tipo: "imagen", contenido: JSON.stringify({ "1": { class_type: "KSampler", inputs: { seed: 1 } } }) });
    const quien = (await servicios.sesiones.listar()).find((x) => u === admin ? x.nombre === "ana" : x.nombre === "beto")!;
    await servicios.compartir.crear({ id: quien.id, role: quien.rol }, { tipo: "generacion", nombre: "Generación de ejemplo", etiquetas: ["crear-imagen"], contenido: { trabajoId: "t-ejemplo", tipo: "crear-imagen", salidas: [], parametros: {} } });
  }
  return {
    base, rutas: app.rutas(), sesiones: { admin, invitado }, servicios,
    async cerrar() { server.close(); await servicios.trabajos.detener(); await rm(datos, { recursive: true, force: true }); },
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------------------------------------------------------------
type Patron = { metodo: string; plantilla: string; re: RegExp };
const patrones = (rutas: string[]): Patron[] => rutas.map((r) => {
  const [metodo, plantilla] = r.split(" ");
  return { metodo, plantilla, re: new RegExp("^" + plantilla.replace(/:[a-z]+/gi, "[^/]+") + "$") };
});
const existe = (p: Patron[], metodo: string, ruta: string) => p.some((x) => x.metodo === metodo && x.re.test(ruta));
/** Normaliza identificadores dinámicos para que el informe sea estable entre ejecuciones. */
export const normalizar = (ruta: string) => ruta.replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}(?=\/|$|\?)/gi, "/:id").replace(/\/[a-z]{1,3}-[0-9a-f]{6,}(?=\/|$|\?)/gi, "/:id").replace(/\/[0-9a-f]{12,}(?=\/|$|\?)/gi, "/:id").replace(/\/[a-z]{1,3}-[a-z0-9]{6,}-[a-z0-9]{4,}(?=\/|$|\?)/gi, "/:id");

const NO_NAVEGAR = /\/(descargar|archivo|imagen|salida|miniatura|adjunto|fotograma|estado|vivo|limpieza\/ejecutar)(\/|$)|^\/(api|salidas|subidas|estatico)\/|\.(yaml|txt|json|png|jpg|webm|mp4)$|^\/salir/;
const cabeceras = (u: Sesion) => ({ cookie: u.cookie });
async function estadoGet(base: string, u: Sesion, ruta: string): Promise<number> {
  const r = await fetch(base + ruta, { redirect: "manual", headers: cabeceras(u) });
  await r.body?.cancel().catch(() => {});
  return r.status;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Extracción dentro del navegador
// ---------------------------------------------------------------------------------------------------------------------------------
/** Se inyecta ANTES del JS de la página: registra qué elementos tienen manejadores de eventos reales. */
const SCRIPT_REGISTRO = `(() => {
  const reg = new WeakMap(); const globales = new Set(); const orig = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (tipo, ...resto) {
    try {
      if (/^(click|submit|change|input|keydown|keyup|pointerdown|mousedown|dblclick|toggle)$/.test(tipo)) {
        if (this === document || this === window || this === document.body || this === document.documentElement) globales.add(tipo);
        else { let s = reg.get(this); if (!s) { s = new Set(); reg.set(this, s); } s.add(tipo); }
      }
    } catch { /* nunca romper la página */ }
    return orig.call(this, tipo, ...resto);
  };
  window.__nx = { reg, globales };
})();`;

type Extraido = {
  enlaces: { href: string; texto: string; sinDestino: boolean; nombre: boolean }[];
  formularios: { accion: string; metodo: string; csrf: boolean; enctype: string; origen: string }[];
  botones: { html: string; id: string; datos: string[]; clases: string[]; tipo: string; enFormulario: boolean; directo: boolean; delegado: boolean; deshabilitado: boolean; motivo: boolean; nombre: boolean }[];
  camposSinNombre: string[];
  imagenesSinAlt: string[];
  scripts: string[];
  desbordes: Record<number, string>;
};

function extraer(): Extraido {
  const nombreAccesible = (e: Element): boolean => {
    const x = e as HTMLElement;
    if ((x.textContent ?? "").trim() || x.getAttribute("aria-label") || x.getAttribute("title") || x.getAttribute("aria-labelledby")) return true;
    if (e.querySelector("img[alt]:not([alt=''])")) return true;
    if (e instanceof HTMLInputElement && e.value) return true;
    return false;
  };
  const abs = (h: string) => new URL(h, location.href);
  const enlaces: Extraido["enlaces"] = [];
  for (const a of document.querySelectorAll("a")) {
    const h = a.getAttribute("href");
    const nombre = nombreAccesible(a);
    if (h === null || h === "" || h === "#" || /^javascript:/i.test(h)) { enlaces.push({ href: h ?? "(sin href)", texto: (a.textContent ?? "").trim().slice(0, 40), sinDestino: true, nombre }); continue; }
    if (h.startsWith("#") || /^(mailto|tel):/i.test(h)) continue;
    const u = abs(h);
    enlaces.push({ href: u.origin === location.origin ? u.pathname + u.search : u.href, texto: (a.textContent ?? "").trim().slice(0, 40), sinDestino: false, nombre });
  }
  const formularios: Extraido["formularios"] = [];
  for (const f of document.querySelectorAll("form")) {
    const u = abs(f.getAttribute("action") ?? location.pathname);
    formularios.push({ accion: u.origin === location.origin ? u.pathname + u.search : u.href, metodo: (f.getAttribute("method") ?? "get").toUpperCase(), csrf: !!f.querySelector('input[name="_csrf"]'), enctype: f.enctype, origen: f.outerHTML.slice(0, 80) });
  }
  for (const b of document.querySelectorAll("[formaction]")) {
    const u = abs(b.getAttribute("formaction")!);
    const f = (b as HTMLButtonElement).form;
    formularios.push({ accion: u.pathname + u.search, metodo: (b.getAttribute("formmethod") ?? f?.getAttribute("method") ?? "get").toUpperCase(), csrf: !!f?.querySelector('input[name="_csrf"]'), enctype: "", origen: b.outerHTML.slice(0, 80) });
  }
  const g = (window as unknown as { __nx?: { reg: WeakMap<Element, Set<string>>; globales: Set<string> } }).__nx;
  const EVENTOS = ["click", "pointerdown", "mousedown", "keydown", "keyup", "dblclick"];
  const tieneEvento = (e: Element, t: string) => !!g?.reg.get(e)?.has(t);
  const conEvento = (e: Element) => EVENTOS.some((t) => tieneEvento(e, t));
  const botones: Extraido["botones"] = [];
  for (const e of document.querySelectorAll('button, [role="button"], input[type="button"], input[type="submit"], input[type="reset"]')) {
    const b = e as HTMLButtonElement;
    const tipo = e.tagName === "BUTTON" ? (b.getAttribute("type") ?? "submit") : (e.getAttribute("type") ?? "button");
    const directo = conEvento(e) || !!(e as HTMLElement).onclick || e.hasAttribute("onclick");
    let delegado = false;
    for (let p: Element | null = e.parentElement; p; p = p.parentElement) if (conEvento(p)) { delegado = true; break; }
    if (EVENTOS.some((t) => g?.globales.has(t))) delegado = true;
    botones.push({
      html: e.outerHTML.replace(/\s+/g, " ").slice(0, 110), id: e.id, datos: [...e.getAttributeNames()].filter((n) => n.startsWith("data-")),
      clases: [...e.classList], tipo, enFormulario: !!b.form, directo, delegado, deshabilitado: b.disabled || e.getAttribute("aria-disabled") === "true",
      motivo: !!(e.getAttribute("title") || e.getAttribute("aria-describedby") || e.getAttribute("data-motivo")), nombre: nombreAccesible(e),
    });
  }
  const camposSinNombre: string[] = [];
  for (const c of document.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]), select, textarea")) {
    const e = c as HTMLInputElement;
    const ok = (e.labels && e.labels.length) || e.getAttribute("aria-label") || e.getAttribute("aria-labelledby") || e.title;
    if (!ok) camposSinNombre.push(e.outerHTML.replace(/\s+/g, " ").slice(0, 100));
  }
  const imagenesSinAlt = [...document.querySelectorAll("img:not([alt])")].map((i) => i.outerHTML.slice(0, 90));
  const scripts = [...document.scripts].map((s) => s.getAttribute("src") ?? "").filter(Boolean);
  return { enlaces, formularios, botones, camposSinNombre, imagenesSinAlt, scripts, desbordes: {} };
}

function medirDesborde(): string {
  const d = document.documentElement;
  if (d.scrollWidth <= d.clientWidth + 1) return "";
  const culpables = [...document.querySelectorAll("body *")].filter((e) => {
    const r = e.getBoundingClientRect();
    return r.right > d.clientWidth + 1 && r.width > 0 && getComputedStyle(e).position !== "fixed" && !(e as HTMLElement).closest("[aria-hidden=true]");
  }).slice(0, 3).map((e) => `${e.tagName.toLowerCase()}.${String((e as HTMLElement).className).split(" ")[0]}`);
  return `${d.scrollWidth}>${d.clientWidth}: ${culpables.join(", ")}`;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Rastreo
// ---------------------------------------------------------------------------------------------------------------------------------
const GENERICAS = new Set(["nx-boton", "nx-boton--secundario", "nx-boton--peligro", "nx-boton--primario", "nx-pequeno"]);

export type OpcionesAuditoria = { chromium: { launch(): Promise<any> }; entorno: Entorno; maxPaginasPorRol?: number };

export async function auditarInterfaz(o: OpcionesAuditoria): Promise<Informe> {
  const { base, rutas, sesiones } = o.entorno;
  const tabla = patrones(rutas);
  const problemas: string[] = [];
  const paginas: PaginaInforme[] = [];
  const navegador = await o.chromium.launch();
  const cacheEnlaces = new Map<string, number>(), cachePost = new Map<string, string>();
  const textoScripts = new Map<string, string>();
  const leerScript = async (src: string) => {
    const n = /^\/estatico\/([a-z0-9-]+\.js)$/.exec(src)?.[1];
    if (!n) return "";
    if (!textoScripts.has(n)) textoScripts.set(n, await readFile(join(DIR_ESTATICO, n), "utf8").catch(() => ""));
    return textoScripts.get(n)!;
  };

  try {
    for (const rol of ["admin", "invitado"] as Rol[]) {
      const u = sesiones[rol];
      const ctx = await navegador.newContext({ viewport: { width: 1440, height: 900 } });
      await ctx.addCookies([{ name: "nx_sesion", value: u.cookie.split("=")[1], url: base, httpOnly: true, sameSite: "Strict" }]);
      await ctx.addInitScript(SCRIPT_REGISTRO);
      const p = await ctx.newPage();
      let errores: string[] = [];
      p.on("console", (m: any) => { if (m.type() === "error") errores.push(`consola: ${m.text()} ${m.location()?.url ?? ""}`); });
      p.on("pageerror", (e: any) => errores.push(`excepción: ${e}`));
      p.on("requestfailed", (r: any) => { if (!/\/api\/trabajos\/eventos/.test(r.url())) errores.push(`petición fallida: ${r.url()}`); });

      const inicio = await (await fetch(base + "/", { headers: cabeceras(u) })).text();
      const menu = [...new Set([...inicio.matchAll(/<a class="nx-nav__enlace" href="([^"]+)"/g)].map((m) => m[1]))];
      const cola = ["/", ...menu], vistas = new Set<string>(), porPatron = new Map<string, number>();

      while (cola.length && vistas.size < (o.maxPaginasPorRol ?? 150)) {
        const ruta = cola.shift()!.split("#")[0];
        if (vistas.has(ruta) || NO_NAVEGAR.test(ruta.split("?")[0])) continue;
        const clave = normalizar(ruta.split("?")[0]);
        if ((porPatron.get(clave) ?? 0) >= 2) continue; // dos ejemplos por plantilla de ruta bastan
        porPatron.set(clave, (porPatron.get(clave) ?? 0) + 1);
        vistas.add(ruta);
        const etiqueta = `[${rol}] ${normalizar(ruta)}`;
        const inf: PaginaInforme = { rol, ruta: normalizar(ruta), estado: 0, enlaces: 0, formularios: 0, botones: 0, campos: 0, problemas: [] };
        paginas.push(inf);
        errores = [];
        await p.setViewportSize({ width: 1440, height: 900 });
        const resp = await p.goto(base + ruta, { waitUntil: "load" });
        inf.estado = resp?.status() ?? 0;
        const esHtml = (resp?.headers()["content-type"] ?? "").includes("text/html");
        if (inf.estado >= 400 || !esHtml) { if (inf.estado >= 400 && inf.estado !== 404) inf.problemas.push(`HTTP ${inf.estado}`); if (inf.estado === 404 || inf.estado >= 500) inf.problemas.push(`la página responde ${inf.estado}`); continue; }
        await p.waitForLoadState("networkidle", { timeout: 1500 }).catch(() => {});
        const x: Extraido = await p.evaluate(extraer);

        // Desbordamiento horizontal a los tres anchos.
        for (const ancho of ANCHOS) {
          await p.setViewportSize({ width: ancho, height: ancho === 390 ? 844 : ancho === 820 ? 1180 : 900 });
          const d: string = await p.evaluate(medirDesborde);
          if (d) inf.problemas.push(`desbordamiento horizontal a ${ancho}px (${d})`);
        }
        await p.setViewportSize({ width: 1440, height: 900 });

        // Enlaces.
        inf.enlaces = x.enlaces.length;
        for (const e of x.enlaces) {
          if (e.sinDestino) { inf.problemas.push(`enlace decorativo sin destino «${e.texto}» (href=${e.href})`); continue; }
          if (!e.nombre) inf.problemas.push(`enlace sin nombre accesible → ${e.href}`);
          if (!e.href.startsWith("/") || e.href.startsWith("//")) continue; // externo: nada se pide fuera de 127.0.0.1
          const k = `${rol} ${e.href.split("#")[0]}`;
          if (!cacheEnlaces.has(k)) cacheEnlaces.set(k, await estadoGet(base, u, e.href.split("#")[0]).catch(() => -1));
          const est = cacheEnlaces.get(k)!;
          if ([-1, 404, 405].includes(est) || est >= 500) inf.problemas.push(`enlace roto «${e.texto}» → ${normalizar(e.href)} responde ${est}`);
          else if (!NO_NAVEGAR.test(e.href.split("?")[0]) && est === 200) cola.push(e.href);
        }

        // Formularios.
        inf.formularios = x.formularios.length;
        for (const f of x.formularios) {
          const url = new URL(f.accion, base);
          if (url.origin !== base) { inf.problemas.push(`formulario hacia fuera del equipo: ${f.accion}`); continue; }
          const metodo = f.metodo === "POST" ? "POST" : "GET";
          if (!existe(tabla, metodo, url.pathname)) { inf.problemas.push(`formulario ${metodo} → ${normalizar(url.pathname)}: la ruta no existe en el enrutador`); continue; }
          if (metodo === "POST") {
            if (!f.csrf) inf.problemas.push(`formulario POST a ${normalizar(url.pathname)} sin campo _csrf (siempre sería rechazado)`);
            const k = `${rol} ${url.pathname}`;
            if (!cachePost.has(k)) {
              const r = await fetch(base + url.pathname, { method: "POST", redirect: "manual", headers: { cookie: u.cookie, "content-type": "application/x-www-form-urlencoded" }, body: "" });
              await r.body?.cancel().catch(() => {});
              cachePost.set(k, [403, 303].includes(r.status) ? "" : `POST sin token CSRF a ${normalizar(url.pathname)} devolvió ${r.status} (debe ser 403 o redirección)`);
            }
            if (cachePost.get(k)) inf.problemas.push(cachePost.get(k)!);
          }
        }

        // Botones: cada uno envía un formulario o tiene manejador real.
        const js = (await Promise.all(x.scripts.map(leerScript))).join("\n");
        inf.botones = x.botones.length;
        for (const b of x.botones) {
          if (!b.nombre) inf.problemas.push(`botón sin nombre accesible: ${b.html}`);
          if (b.tipo === "reset" || (b.tipo === "submit" && b.enFormulario)) continue;
          if (b.directo) continue;
          if (b.deshabilitado && !b.motivo && !b.directo) inf.problemas.push(`botón deshabilitado sin motivo visible: ${b.html}`);
          if (b.deshabilitado) continue;
          // Delegado: el JS escucha en un contenedor; el botón debe ser identificable por id, data-* o clase propia en ese JS.
          const fichas = [b.id, ...b.datos.flatMap((d) => [d, d.replace(/^data-/, "").replace(/-([a-z])/g, (_, c) => c.toUpperCase())]), ...b.clases.filter((c) => !GENERICAS.has(c))].filter(Boolean);
          const hallado = b.delegado && fichas.some((t) => js.includes(t));
          if (!hallado) inf.problemas.push(`botón sin manejador JS (${b.tipo}${b.tipo === "submit" ? " fuera de formulario" : ""}): ${b.html}`);
        }
        for (const t of x.camposSinNombre) inf.problemas.push(`campo sin etiqueta: ${t}`);
        inf.campos = x.camposSinNombre.length + 0; // ajustado más abajo con el total real
        for (const t of x.imagenesSinAlt) inf.problemas.push(`imagen sin atributo alt: ${t}`);
        inf.campos = await p.evaluate(() => document.querySelectorAll("input:not([type=hidden]), select, textarea").length);
        for (const e of [...new Set(errores)]) inf.problemas.push(e);
        for (const pr of inf.problemas) problemas.push(`${etiqueta}: ${pr}`);
      }
      await ctx.close();
    }
  } finally { await navegador.close(); }

  // Endpoints fetch() de los JS estáticos.
  const endpoints: EndpointJs[] = [];
  for (const f of (await readdir(DIR_ESTATICO)).filter((n) => n.endsWith(".js")).sort()) {
    const js = await readFile(join(DIR_ESTATICO, f), "utf8");
    const vistos = new Set<string>();
    for (const m of js.matchAll(/(?:fetch|Nx\.api|api|subirArchivo)\(\s*([`"'])(\/[^`"']*)\1[\s\S]{0,200}/g)) {
      const cruda = m[2].replace(/\$\{[^}]*$/, ""); // plantilla con expresión anidada: se comprueba el prefijo
      const ruta = cruda.replace(/\$\{[^}]*\}/g, "x1").split("?")[0].replace(/\/$/, "");
      if (!ruta || vistos.has(ruta + m[0].slice(0, 0))) continue;
      vistos.add(ruta);
      const metodoPost = /method\s*:\s*["']POST["']|metodo\s*:\s*["']POST["']|datos\s*:/.test(m[0]) || /^subirArchivo/.test(m[0]) || /^\w[\w.]*\(\s*([`"'])[^`"']*\1\s*,\s*["']POST["']/.test(m[0]);
      const ok = existe(tabla, metodoPost ? "POST" : "GET", ruta) || existe(tabla, "GET", ruta) || existe(tabla, "POST", ruta);
      endpoints.push({ archivo: f, metodo: metodoPost ? "POST" : "GET", ruta, ok });
      if (!ok) problemas.push(`JS ${f}: llama a ${metodoPost ? "POST" : "GET"} ${ruta} y no existe en el enrutador`);
    }
    // Editor de nodos: llamar("/ruta"[, cuerpo]) → <data-api del flujo>/ruta (GET sin cuerpo, POST con cuerpo).
    if (f === "nodos.js") for (const m of js.matchAll(/llamar\(\s*"(\/[a-z-]+)"\s*(,)?/g)) {
      const ruta = `/api/motion/flujos/x1${m[1]}`, metodo = m[2] ? "POST" : "GET";
      if (endpoints.some((x) => x.archivo === f && x.ruta === ruta)) continue;
      const ok = existe(tabla, metodo, ruta);
      endpoints.push({ archivo: f, metodo, ruta, ok });
      if (!ok) problemas.push(`JS ${f}: llama a ${metodo} ${ruta} y no existe en el enrutador`);
    }
    // Cadenas «/api/...» sueltas (rutas guardadas en constantes).
    for (const m of js.matchAll(/["'`](\/api\/[a-z0-9\-/]*(?:\$\{[^}]*\}[a-z0-9\-/]*)*)/gi)) {
      const ruta = m[1].replace(/\$\{[^}]*\}/g, "x1").replace(/\/$/, "");
      if (vistos.has(ruta) || !ruta.startsWith("/api/") || endpoints.some((e) => e.archivo === f && ruta.startsWith(e.ruta))) continue;
      vistos.add(ruta);
      const ok = existe(tabla, "GET", ruta) || existe(tabla, "POST", ruta);
      endpoints.push({ archivo: f, metodo: "?", ruta, ok });
      if (!ok) problemas.push(`JS ${f}: la cadena ${ruta} no corresponde a ninguna ruta del enrutador`);
    }
  }
  return { fecha: new Date().toISOString().slice(0, 10), paginas, endpoints, problemas: [...new Set(problemas)], anchos: ANCHOS, rutasRegistradas: rutas.length };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Informe
// ---------------------------------------------------------------------------------------------------------------------------------
export function informeMarkdown(i: Informe, extra: { seguridad?: string[] } = {}): string {
  const total = (k: "enlaces" | "formularios" | "botones" | "campos") => i.paginas.reduce((a, p) => a + p[k], 0);
  const l: string[] = [];
  l.push(`> Última actualización: ${i.fecha} · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: informe (generado)`, "");
  l.push("# Auditoría automatizada de la interfaz del laboratorio", "");
  l.push("Generado por `scripts/auditoria/interfaz.ts` (lo invoca `test/lab/auditoria-interfaz.test.ts`; también se puede ejecutar con",
    "`node --experimental-strip-types scripts/auditoria/interfaz.ts`). Aplicación real en 127.0.0.1, datos temporales, ComfyUI y Ollama ausentes,",
    "Chromium real (Playwright), administración e invitado. Las rutas dinámicas se muestran con `:id`.", "");
  l.push("## Resumen", "");
  l.push(`- Pantallas recorridas: **${i.paginas.length}** (${i.paginas.filter((p) => p.rol === "admin").length} como administración, ${i.paginas.filter((p) => p.rol === "invitado").length} como invitado).`);
  l.push(`- Controles inventariados: **${total("enlaces")}** enlaces, **${total("formularios")}** formularios, **${total("botones")}** botones, **${total("campos")}** campos.`);
  l.push(`- Endpoints \`fetch()\` de los JS estáticos comprobados: **${i.endpoints.length}** (rutas registradas en el enrutador: ${i.rutasRegistradas}).`);
  l.push(`- Anchos revisados: ${i.anchos.join(", ")} px (computadora, tablet, teléfono).`);
  l.push(`- Problemas abiertos en esta ejecución: **${i.problemas.length}**.`, "");
  l.push("## Qué se comprueba en cada pantalla", "");
  l.push("1. Enlaces: destino distinto de 404/405/5xx; sin `href` vacío, `#` ni `javascript:`; con nombre accesible.");
  l.push("2. Formularios: la ruta existe en el enrutador con ese método; los POST llevan `_csrf` y, enviados sin token, se rechazan con 403/303 (no 404/405).");
  l.push("3. Botones: o envían un formulario o tienen manejador JS real (detectado envolviendo `addEventListener` antes de cargar el JS; los delegados deben ser identificables por id, `data-*` o clase propia en el JS); los deshabilitados deben dar su motivo.");
  l.push("4. Endpoints llamados por los JS estáticos existen en el enrutador (método incluido cuando se detecta).");
  l.push("5. Sin errores de consola, excepciones ni peticiones fallidas; sin desbordamiento horizontal; todos los campos y botones con nombre accesible.", "");
  l.push("## Corregido a raíz de esta auditoría", "");
  l.push(...(CORREGIDOS.length ? CORREGIDOS.map((c) => `- ${c}`) : ["- (nada)"]), "");
  l.push("## Problemas abiertos", "");
  l.push(...(i.problemas.length ? i.problemas.map((p) => `- ${p}`) : ["Ninguno."]), "");
  if (extra.seguridad?.length) { l.push("## Calidad y seguridad básicas (en la misma batería)", "", ...extra.seguridad.map((s) => `- ${s}`), ""); }
  l.push("## Pantallas", "", "| Rol | Ruta | HTTP | Enlaces | Formularios | Botones | Campos | Problemas |", "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const p of i.paginas) l.push(`| ${p.rol} | \`${p.ruta}\` | ${p.estado} | ${p.enlaces} | ${p.formularios} | ${p.botones} | ${p.campos} | ${p.problemas.length} |`);
  l.push("", "## Endpoints de los JS estáticos", "", "| Archivo | Método | Ruta | Existe |", "| --- | --- | --- | --- |");
  for (const e of i.endpoints) l.push(`| ${e.archivo} | ${e.metodo} | \`${e.ruta}\` | ${e.ok ? "sí" : "NO"} |`);
  return l.join("\n") + "\n";
}

export async function escribirInforme(i: Informe, extra: { seguridad?: string[] } = {}) {
  await mkdir(join(RAIZ, "docs/lab/cierre"), { recursive: true });
  await writeFile(RUTA_INFORME, informeMarkdown(i, extra), "utf8");
}

export function cargarChromium(): { launch(): Promise<any> } | null {
  try { return (require("playwright") as { chromium: { launch(): Promise<any> } }).chromium; } catch { return null; }
}

// Ejecución directa: node --experimental-strip-types scripts/auditoria/interfaz.ts
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const chromium = cargarChromium();
  if (!chromium) { console.error("Playwright/Chromium no disponible."); process.exit(2); }
  const entorno = await crearEntorno();
  try {
    const informe = await auditarInterfaz({ chromium, entorno });
    await escribirInforme(informe);
    console.log(`Pantallas ${informe.paginas.length}, problemas ${informe.problemas.length}. Informe: ${RUTA_INFORME}`);
    for (const p of informe.problemas) console.log(" - " + p);
    process.exitCode = informe.problemas.length ? 1 : 0;
  } finally { await entorno.cerrar(); }
}
