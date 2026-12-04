// Auditoría automatizada de TODA la interfaz del laboratorio (punto 15 del encargo del usuario: «cada pantalla, botón y conexión»).
// REAL: servidor HTTP en 127.0.0.1:0, disco temporal, ComfyUI/Ollama ausentes, Chromium real (Playwright; si no está, el caso del navegador
// se OMITE y lo dice). La inspección vive en scripts/auditoria/interfaz.ts (reutilizable) y genera docs/lab/cierre/AUDITORIA_INTERFAZ.md.
// Además: pruebas básicas de calidad/seguridad (sin sesión → entrar, invitado sin rutas de administración, cabeceras de seguridad).
// Complementa a controles-conectados.test.ts (que rastrea con fetch sin navegador) y app-navegador.test.ts (contraste, foco, 1 solo h1).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { MENU } from "../../lib/lab/interfaz/menu.ts";
import { auditarInterfaz, cargarChromium, crearEntorno, escribirInforme, type Entorno } from "../../scripts/auditoria/interfaz.ts";

let e: Entorno;
const seguridad: string[] = [];
before(async () => { e = await crearEntorno(); });
after(async () => { await e?.cerrar(); });

const ruta = (patron: string) => patron.replace(/:[a-z]+/gi, "x1");
const conSesion = (u: "admin" | "invitado", extra: Record<string, string> = {}) => ({ cookie: e.sesiones[u].cookie, ...extra });

test("sin sesión: toda pantalla (GET) redirige a /entrar y toda API responde 401; los POST no ejecutan nada", async () => {
  const fallos: string[] = [];
  let n = 0;
  for (const r of e.rutas) {
    const [metodo, patron] = r.split(" ");
    if (["/entrar", "/bienvenida"].includes(patron)) continue; // públicas por diseño
    const api = patron.startsWith("/api/");
    const res = await fetch(e.base + ruta(patron), { method: metodo, redirect: "manual", headers: metodo === "POST" ? { "content-type": "application/x-www-form-urlencoded" } : {}, body: metodo === "POST" ? "" : undefined });
    await res.body?.cancel().catch(() => {});
    n++;
    if (api) { if (res.status !== 401) fallos.push(`${r} sin sesión → ${res.status} (debe ser 401)`); continue; }
    const destino = res.headers.get("location") ?? "";
    if (![302, 303].includes(res.status) || !destino.startsWith("/entrar")) fallos.push(`${r} sin sesión → ${res.status} ${destino} (debe redirigir a /entrar)`);
  }
  assert.deepEqual(fallos, [], fallos.join("\n"));
  seguridad.push(`Sin sesión: ${n} rutas (GET y POST, páginas y API) comprobadas; todas redirigen a /entrar o responden 401.`);
});

test("invitado: no ve ni ejecuta rutas de administración (404) y su menú no las enumera", async () => {
  const soloAdmin = MENU.flatMap((s) => s.entradas).filter((x) => x.soloAdmin).map((x) => x.ruta);
  assert.ok(soloAdmin.length >= 3, "el menú declara rutas solo para administración");
  const prefijos = [...soloAdmin, "/api/modelos"];
  const u = e.sesiones.invitado, fallos: string[] = [];
  let n = 0;
  for (const r of e.rutas) {
    const [metodo, patron] = r.split(" ");
    if (!prefijos.some((p) => patron === p || patron.startsWith(p + "/"))) continue;
    const res = await fetch(e.base + ruta(patron), { method: metodo, redirect: "manual", headers: { ...conSesion("invitado"), "content-type": "application/x-www-form-urlencoded", "x-csrf": u.csrf }, body: metodo === "POST" ? new URLSearchParams({ _csrf: u.csrf }) : undefined });
    await res.body?.cancel().catch(() => {});
    n++;
    if (![403, 404].includes(res.status)) fallos.push(`${r} como invitado → ${res.status} (debe ser 403/404)`);
  }
  assert.ok(n >= 30, `se esperaban ≥30 rutas de administración, hay ${n}`);
  const inicio = await (await fetch(e.base + "/", { headers: conSesion("invitado") })).text();
  for (const p of soloAdmin) if (inicio.includes(`href="${p}"`)) fallos.push(`el menú del invitado enlaza ${p}`);
  assert.deepEqual(fallos, [], fallos.join("\n"));
  seguridad.push(`Invitado: ${n} rutas de administración (${soloAdmin.join(", ")} y /api/modelos) responden 403/404 y no aparecen en su menú.`);
});

test("cabeceras de seguridad presentes en páginas y API; Host ajeno rechazado (421); POST sin token CSRF rechazado", async () => {
  const fallos: string[] = [];
  for (const r of ["/", "/configuracion", "/crear-imagen", "/api/trabajos", "/entrar"]) {
    const res = await fetch(e.base + r, { redirect: "manual", headers: r === "/entrar" ? {} : conSesion("admin") });
    await res.body?.cancel().catch(() => {});
    const h = res.headers;
    if (h.get("x-content-type-options") !== "nosniff") fallos.push(`${r}: falta x-content-type-options: nosniff`);
    if (h.get("referrer-policy") !== "same-origin") fallos.push(`${r}: referrer-policy ≠ same-origin`);
    const csp = h.get("content-security-policy") ?? "";
    for (const d of ["default-src 'self'", "script-src 'self'", "frame-ancestors 'none'", "form-action 'self'", "base-uri 'none'"]) if (!csp.includes(d)) fallos.push(`${r}: la CSP no contiene «${d}»`);
    if (csp.includes("unsafe-eval") || /script-src[^;]*unsafe-inline/.test(csp)) fallos.push(`${r}: la CSP permite scripts inseguros`);
    if (h.get("cache-control") !== "no-store") fallos.push(`${r}: cache-control ≠ no-store`);
  }
  // DNS rebinding: otro Host nunca llega a la aplicación.
  const estado = await new Promise<number>((ok, mal) => {
    const u = new URL(e.base);
    const q = request({ host: u.hostname, port: u.port, path: "/", headers: { host: "evil.example" } }, (res) => { res.resume(); ok(res.statusCode ?? 0); });
    q.on("error", mal); q.end();
  });
  if (estado !== 421) fallos.push(`Host ajeno → ${estado} (debe ser 421)`);
  // CSRF: con sesión pero sin token, un POST no hace nada (303 con aviso o 403) y no existe 404/405.
  const sinToken = await fetch(e.base + "/personajes/crear", { method: "POST", redirect: "manual", headers: { ...conSesion("admin"), "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ nombre: "Intruso" }) });
  if (![303, 403].includes(sinToken.status)) fallos.push(`POST sin CSRF → ${sinToken.status}`);
  assert.ok(!(await (await fetch(e.base + "/personajes", { headers: conSesion("admin") })).text()).includes("Intruso"), "el POST sin CSRF no debe crear nada");
  const apiSinToken = await fetch(e.base + "/api/subidas/x1/borrar", { method: "POST", headers: conSesion("admin") });
  if (apiSinToken.status !== 403) fallos.push(`POST API sin CSRF → ${apiSinToken.status} (debe ser 403)`);
  assert.deepEqual(fallos, [], fallos.join("\n"));
  seguridad.push("Cabeceras: nosniff, referrer-policy same-origin, CSP (default/script/form-action 'self', frame-ancestors/base-uri none, sin unsafe-eval ni scripts inline) y no-store en 5 respuestas; Host ajeno → 421; POST sin token CSRF → 303/403 sin efecto.");
});

test("Chromium real: todas las pantallas del menú y subpáginas alcanzables, como administración e invitado — sin controles rotos ni decorativos", { timeout: 900_000 }, async (t) => {
  const chromium = cargarChromium();
  if (!chromium) { t.skip("Playwright/Chromium no disponible: auditoría visual NO ejecutada"); return; }
  const informe = await auditarInterfaz({ chromium, entorno: e });
  await escribirInforme(informe, { seguridad });
  const total = (k: "enlaces" | "formularios" | "botones" | "campos") => informe.paginas.reduce((a, p) => a + p[k], 0);
  console.log(`[auditoría interfaz] pantallas=${informe.paginas.length} enlaces=${total("enlaces")} formularios=${total("formularios")} botones=${total("botones")} campos=${total("campos")} endpoints JS=${informe.endpoints.length} problemas=${informe.problemas.length}`);

  // Cobertura mínima: todo el menú de administración y de invitado, y las subpáginas con datos.
  const vistas = (rol: string) => new Set(informe.paginas.filter((p) => p.rol === rol).map((p) => p.ruta.split("?")[0]));
  const admin = vistas("admin"), invitado = vistas("invitado");
  const menu = MENU.flatMap((s) => s.entradas.flatMap((x) => [x, ...(x.hijos ?? [])]));
  for (const x of menu) {
    assert.ok(admin.has(x.ruta), `la auditoría no recorrió ${x.ruta} (administración)`);
    if (!x.soloAdmin) assert.ok(invitado.has(x.ruta), `la auditoría no recorrió ${x.ruta} (invitado)`);
  }
  for (const sub of ["/secuencia-cinematografica/:id", "/personajes/:id", "/proyectos/:id", "/biblioteca/:id", "/workflows/:id", "/editar-imagen/:id", "/creacion-prompts/:id", "/modelos/ubicaciones", "/motion-graphics/automatizacion/flujo/:id", "/carpetas-vigiladas", "/recursos", "/cola", "/configuracion", "/usuarios"])
    assert.ok(admin.has(sub), `la auditoría no llegó a ${sub}`);
  assert.ok(informe.paginas.length >= 60 && total("botones") >= 500, "inventario demasiado pequeño: el rastreo no funciona");
  assert.ok(informe.endpoints.length >= 20, `endpoints de JS detectados: ${informe.endpoints.length}`);

  assert.deepEqual(informe.problemas, [], `Problemas de interfaz (${informe.problemas.length}):\n${informe.problemas.join("\n")}`);
});
