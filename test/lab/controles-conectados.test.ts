// Auditoría automática de controles: cada <form action>, <a href> interno y data-turno de TODAS las pantallas del menú
// (administración e invitado) debe apuntar a una ruta atendida. REAL: servidor HTTP en 127.0.0.1:0, disco temporal, sin ffmpeg
// ni GPU. GET: estado distinto de 404/405/500. POST con CSRF válido y cuerpo vacío: distinto de 404/405/500 (303/400/403 de
// validación son correctos). Un destino roto NO se oculta: el caso falla con el control y la pantalla de origen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearEjecutores } from "../../lib/lab/app/ejecutores/index.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";

type Sesion = { cookie: string; csrf: string; id: string };
type Control = { tipo: "form" | "enlace" | "turno"; metodo: "GET" | "POST"; destino: string; origen: string; etiqueta: string };

async function entorno() {
  const dir = await mkdtemp(join(tmpdir(), "nx-controles-"));
  const s: Servicios = await crearServicios({ datos: dir, ejecutores: crearEjecutores });
  await s.arrancar();
  const app = crearAplicacion(s, { registro: () => {} });
  const server = await app.escuchar(0);
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { dir, s, app, base, async cerrar() { server.close(); await s.trabajos.detener(); await rm(dir, { recursive: true, force: true }); } };
}
async function entrar(s: Servicios, nombre: string, rol: "admin" | "guest"): Promise<Sesion> {
  const u = await s.sesiones.crearUsuario({ nombre, rol, contrasena: "contrasena-larga-1" });
  const { token } = await s.sesiones.entrar(nombre, "contrasena-larga-1");
  return { cookie: `nx_sesion=${token}`, csrf: (await s.sesiones.deToken(token))!.csrf, id: u.id };
}
const get = (base: string, u: Sesion, ruta: string) => fetch(base + ruta, { redirect: "manual", headers: { cookie: u.cookie } });
const post = (base: string, u: Sesion, ruta: string, cuerpo: Record<string, string> = {}) =>
  fetch(base + ruta, { method: "POST", redirect: "manual", headers: { cookie: u.cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf: u.csrf, ...cuerpo }) });
const atributo = (tag: string, n: string) => new RegExp(`\\s${n}\\s*=\\s*"([^"]*)"`, "i").exec(tag)?.[1]?.replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"');
const sinTexto = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);

/** Extrae los controles que navegan o envían: formularios, enlaces internos y data-turno. */
function extraer(html: string, origen: string): Control[] {
  const r: Control[] = [];
  for (const m of html.matchAll(/<form\b[^>]*>/gi)) {
    const accion = atributo(m[0], "action"), metodo = (atributo(m[0], "method") ?? "GET").toUpperCase();
    r.push({ tipo: "form", metodo: metodo === "POST" ? "POST" : "GET", destino: accion ?? origen, origen, etiqueta: "form" });
  }
  for (const m of html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = atributo(m[0], "href");
    if (href === undefined) r.push({ tipo: "enlace", metodo: "GET", destino: "(sin href)", origen, etiqueta: sinTexto(m[1]) });
    else if (href.startsWith("/") && !href.startsWith("//")) r.push({ tipo: "enlace", metodo: "GET", destino: href, origen, etiqueta: sinTexto(m[1]) });
  }
  for (const m of html.matchAll(/\sdata-turno="(\/[^"]*)"/gi)) r.push({ tipo: "turno", metodo: "POST", destino: m[1], origen, etiqueta: "data-turno" });
  return r;
}

const DESTRUCTIVO = /\/(borrar|eliminar|quitar|cancelar|activo|contrasena|migrar|salir|dejar-de-compartir|rechazar|descartar)(\/|$)/;
const normalizar = (d: string) => d.split("#")[0];
const sinConsulta = (d: string) => d.split("?")[0];

async function sembrar(e: Awaited<ReturnType<typeof entorno>>, admin: Sesion) {
  const intentos: [string, Record<string, string>][] = [
    ["/personajes/crear", { nombre: "Zorro", descripcion: "Un zorro" }],
    ["/proyectos/crear", { nombre: "Proyecto A", descripcion: "x" }],
    ["/colecciones/crear", { nombre: "Coleccion A" }],
    ["/creacion-prompts/nueva", { titulo: "Chat A" }],
    ["/motion-graphics/automatizacion/guardar", { descripcion: "Un cuento de noche sobre un zorro", herramienta: "historias", nombre: "Flujo A" }],
    ["/genjutsu-control/nuevo", { nombre: "Escena A" }],
    ["/editar-imagen/nueva", { nombre: "Imagen A" }],
  ];
  for (const [ruta, cuerpo] of intentos) await post(e.base, admin, ruta, cuerpo);
}

async function recorrer(e: Awaited<ReturnType<typeof entorno>>, u: Sesion) {
  const inicio = await (await get(e.base, u, "/")).text();
  const menu = [...new Set([...inicio.matchAll(/<a class="nx-nav__enlace" href="([^"]+)"/g)].map((m) => m[1]))];
  const vistas = new Map<string, number>(), controles: Control[] = [], cola = [...menu, "/"];
  const paginas = new Set<string>();
  while (cola.length && paginas.size < 400) {
    const ruta = normalizar(cola.shift()!);
    if (paginas.has(ruta) || /\/(descargar|archivo|imagen|salida|miniatura|adjunto|fotograma)(\/|$)/.test(sinConsulta(ruta)) || ruta.startsWith("/api/") || ruta.startsWith("/salidas/") || ruta.startsWith("/subidas/")) continue;
    paginas.add(ruta);
    const res = await get(e.base, u, ruta);
    vistas.set(ruta, res.status);
    if (res.status !== 200 || !(res.headers.get("content-type") ?? "").includes("text/html")) continue;
    for (const c of extraer(await res.text(), ruta)) {
      controles.push(c);
      if (c.metodo === "GET" && c.tipo !== "turno" && c.destino.startsWith("/")) cola.push(c.destino);
    }
  }
  return { menu, vistas, controles };
}

for (const rol of ["admin", "guest"] as const) {
  test(`controles conectados (${rol}): ningún enlace ni formulario apunta a una ruta sin atender`, async () => {
    const e = await entorno();
    try {
      const admin = await entrar(e.s, "ana", "admin");
      await sembrar(e, admin);
      const u = rol === "admin" ? admin : await entrar(e.s, "beto", "guest");
      if (rol === "guest") await sembrar(e, u);
      const { menu, vistas, controles } = await recorrer(e, u);

      // Todas las entradas del menú responden 200 (o redirección legítima), nunca 404/405/500.
      assert.ok(menu.length >= 15, `el menú debería tener ≥15 entradas, tiene ${menu.length}`);
      const rotas: string[] = [];
      for (const [ruta, estado] of vistas) if ([404, 405, 500].includes(estado)) rotas.push(`GET ${ruta} → ${estado}`);

      // Enlaces sin destino (decorativos) y destinos únicos.
      for (const c of controles) if (c.destino === "(sin href)") rotas.push(`enlace sin href «${c.etiqueta}» en ${c.origen}`);
      const unicos = new Map<string, Control>();
      for (const c of controles) if (c.destino !== "(sin href)") unicos.set(`${c.metodo} ${normalizar(c.destino)}`, c);

      // GET no visitados por el rastreo (p. ej. descargas) y todos los POST, destructivos al final.
      const pendientes = [...unicos.entries()].filter(([k, c]) => c.metodo === "POST" || !vistas.has(normalizar(c.destino)));
      pendientes.sort(([a], [b]) => Number(DESTRUCTIVO.test(a)) - Number(DESTRUCTIVO.test(b)) || Number(a.includes("/salir")) - Number(b.includes("/salir")));
      for (const [k, c] of pendientes) {
        let estado: number;
        try { estado = (c.metodo === "POST" ? await post(e.base, u, c.destino) : await get(e.base, u, c.destino)).status; } catch (err) { rotas.push(`${k} (desde ${c.origen}) → error de red ${err}`); continue; }
        if ([404, 405, 500].includes(estado)) rotas.push(`${k} (desde ${c.origen}, control «${c.etiqueta}») → ${estado}`);
      }
      assert.deepEqual(rotas, [], `Controles con destino roto (${rotas.length}):\n${rotas.join("\n")}`);
      console.log(`[controles ${rol}] pantallas=${vistas.size} controles=${controles.length} destinos únicos=${unicos.size}`);
    } finally { await e.cerrar(); }
  });
}

test("el JavaScript de las pantallas solo llama a rutas API registradas", async () => {
  const e = await entorno();
  try {
    const rutas = e.app.rutas();
    const patrones = rutas.map((r) => { const [m, p] = r.split(" "); return { m, re: new RegExp("^" + p.replace(/:[a-z]+/gi, "[^/]+") + "$") }; });
    const atendida = (m: string, p: string) => patrones.some((x) => x.m === m && x.re.test(p));
    const dir = new URL("../../lib/lab/app/estatico/", import.meta.url);
    const fallos: string[] = [];
    for (const f of ["cliente.js", "prompts.js", "biblioteca.js", "cola.js", "genjutsu.js", "imagen.js", "modelos.js", "motion.js", "video.js", "workflows.js"]) {
      const js = await readFile(new URL(f, dir), "utf8");
      for (const m of js.matchAll(/["'`](\/api\/[^"'`?\s]*(?:\$\{[^}`]*\}[^"'`?\s]*)*)/gi)) {
        const ruta = m[1].replace(/\$\{[^}]*\}/g, "x").replace(/\$\{.*$/, "").replace(/\/$/, ""); // ${id} simple → segmento; expresiones complejas se recortan
        if (!atendida("GET", ruta) && !atendida("POST", ruta)) fallos.push(`${f}: ${ruta} no está registrada`);
      }
    }
    assert.deepEqual(fallos, []);
  } finally { await e.cerrar(); }
});

test("cada ruta registrada responde sin error interno ni 405 con id inexistente y cuerpo vacío (POST con CSRF, GET)", async () => {
  const e = await entorno();
  try {
    const admin = await entrar(e.s, "ana", "admin");
    const fallos: string[] = [];
    const rutas = e.app.rutas().filter((r) => !/^(GET|POST) \/(salir|bienvenida|entrar)$/.test(r) && r !== "GET /api/trabajos/eventos");
    // Destructivas globales al final (no afectan: ids inexistentes), «salir» se omite para no cerrar la sesión.
    for (const r of rutas) {
      const [metodo, patron] = r.split(" ");
      const ruta = patron.replace(/:[a-z]+/gi, "x1");
      const res = metodo === "POST" ? await post(e.base, admin, ruta) : await get(e.base, admin, ruta);
      const cuerpo = await res.text();
      if ([405, 500].includes(res.status)) fallos.push(`${r} (${ruta}) → ${res.status}`);
      // «No encontrado.» exacto en una API = el enrutador no la conoce (los errores de servicio llevan otro texto).
      if (res.status === 404 && patron.startsWith("/api/") && /"error":"No encontrado\.?"/.test(cuerpo)) fallos.push(`${r} → 404 del enrutador`);
    }
    assert.deepEqual(fallos, [], `Rutas con fallo (${fallos.length}):\n${fallos.join("\n")}`);
  } finally { await e.cerrar(); }
});

test("cada <script src> y <link href> de las pantallas del menú existe en /estatico/ (nada de recursos 404 que dejen botones sin JS)", async () => {
  const e = await entorno();
  try {
    const admin = await entrar(e.s, "ana", "admin");
    const inicio = await (await get(e.base, admin, "/")).text();
    const menu = [...new Set([...inicio.matchAll(/<a class="nx-nav__enlace" href="([^"]+)"/g)].map((m) => m[1]))];
    const recursos = new Set<string>(), fallos: string[] = [];
    for (const ruta of ["/", ...menu, "/motion-graphics/automatizacion", "/modelos/ubicaciones", "/entrar"]) {
      const res = await get(e.base, admin, ruta);
      const html = await res.text();
      for (const m of html.matchAll(/<(?:script[^>]*\ssrc|link[^>]*\shref)="(\/[^"]+)"/g)) recursos.add(m[1]);
    }
    for (const r of recursos) { const res = await fetch(e.base + r); await res.body?.cancel(); if (res.status !== 200) fallos.push(`${r} → ${res.status}`); }
    assert.ok(recursos.size >= 10, `recursos estáticos referenciados: ${recursos.size}`);
    assert.deepEqual(fallos, []);
  } finally { await e.cerrar(); }
});
