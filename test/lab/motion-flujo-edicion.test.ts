// Edición de parámetros de nodo en Automatización (T14). PURO (lib/lab/motion/flujos/edicion.ts) + servidor HTTP REAL del laboratorio
// con servicios reales sobre carpeta temporal (sin ffmpeg ni GPU: aquí no se renderiza nada; el informe de un trabajo se escribe a mano).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";
import { tablaFlujos } from "../../lib/lab/app/ejecutores/motion-flujo.ts";
import { aplicarEdicion, camposEditables, cargarFlujo, guardarFlujo, nodoEditable, planificar, proponerFlujo, traducirFlujo, type Flujo } from "../../lib/lab/motion/flujos/index.ts";

const prop = (descripcion: string, herramienta: "historias" | "publicidad" | "creativa"): Flujo => proponerFlujo({ descripcion, herramienta, id: "t", creadoEn: "2026-12-04T00:00:00Z" }).flujo;
const PUB = { marca: "Aurora", producto: "Café de altura", precio: "9,90 €", cta: "Pídelo hoy" };

test("PURO: Publicidad se edita por campos (marca/producto/precio/cta…) y queda ejecutable; las demás líneas del guion se conservan", () => {
  const f = prop("Anuncio de un café, formato cuadrado.", "publicidad");
  const antes = guardarFlujo(f);
  const campos = camposEditables(f, "guion");
  assert.deepEqual(campos.map((c) => c.id), ["marca", "producto", "eslogan", "oferta", "precio", "precioAnterior", "moneda", "cta"]);
  assert.ok(campos.every((c) => c.valor === ""), "el borrador no trae datos de publicidad");
  assert.equal(traducirFlujo(f).problemas.length, 1, "sin datos: faltan marca, producto, precio y cta");

  const g = aplicarEdicion(f, "guion", { ...PUB, eslogan: "Despierta mejor", oferta: "2x1", precioAnterior: "12", moneda: "EUR" });
  assert.equal(guardarFlujo(f), antes, "el flujo original no cambia (inmutable)");
  const texto = String(g.nodos.find((n) => n.id === "guion")!.parametros.texto);
  assert.match(texto, /^marca: Aurora\nproducto: Café de altura\neslogan: Despierta mejor\noferta: 2x1\nprecio: 9,90 €\nprecio anterior: 12\nmoneda: EUR\ncta: Pídelo hoy\n/);
  assert.match(texto, /Anuncio de un café/, "la línea original del borrador se conserva");
  const tr = traducirFlujo(g, planificar(g));
  assert.deepEqual(tr.problemas, []);
  assert.equal(tr.render!.parametros.entrada.marca, "Aurora");
  assert.equal(tr.render!.parametros.entrada.precio, 9.9);
  assert.equal(tr.render!.parametros.entrada.precioAnterior, 12);
  assert.equal(tr.render!.parametros.entrada.cta, "Pídelo hoy");
  // Los valores actuales vuelven a salir en el formulario y se pueden reeditar sin duplicar líneas.
  assert.equal(camposEditables(g, "guion").find((c) => c.id === "precio")!.valor, "9,90 €");
  const h = aplicarEdicion(g, "guion", { marca: "Aurora Plus" });
  const t2 = String(h.nodos.find((n) => n.id === "guion")!.parametros.texto);
  assert.equal((t2.match(/^marca:/gm) ?? []).length, 1);
  assert.match(t2, /^marca: Aurora Plus\n/);
  assert.match(t2, /producto: Café de altura/);
  // Borrar un dato opcional lo quita; borrar uno obligatorio se rechaza.
  assert.ok(!/eslogan:/.test(String(aplicarEdicion(g, "guion", { eslogan: "" }).nodos.find((n) => n.id === "guion")!.parametros.texto)));
  assert.throws(() => aplicarEdicion(g, "guion", { marca: "" }), /Falta «Marca»/);
});

test("PURO: validaciones (precio, longitudes, catálogos, campos ajenos, nodos no editables, caracteres de control)", () => {
  const pub = prop("Anuncio", "publicidad");
  assert.throws(() => aplicarEdicion(pub, "guion", { precio: "caro" }), /«Precio» debe ser un número/);
  assert.throws(() => aplicarEdicion(pub, "guion", { marca: "x".repeat(201) }), /supera 200/);
  assert.throws(() => aplicarEdicion(pub, "guion", { texto: "libre" }), /Campo no editable/);
  assert.throws(() => aplicarEdicion(pub, "no-existe", { marca: "a" }), /no existe/);
  assert.throws(() => aplicarEdicion(pub, "animacion", { formato: "16:9" }), /no tiene campos editables/);
  assert.equal(nodoEditable(pub.nodos.find((n) => n.id === "animacion")!), false);
  assert.equal(nodoEditable(pub.nodos.find((n) => n.id === "guion")!), true);
  const limpio = aplicarEdicion(pub, "guion", { marca: "A\u0000u\u0007r\nora", producto: "p", precio: "1", cta: "c" });
  const textoLimpio = String(limpio.nodos.find((n) => n.id === "guion")!.parametros.texto);
  assert.match(textoLimpio, /^marca: Aur ora\n/, "control fuera y salto de línea convertido en espacio");
  assert.ok(!/[\u0000-\u0008]/.test(textoLimpio));

  const his = prop("Un cuento de noche", "historias");
  assert.throws(() => aplicarEdicion(his, "guion", { texto: "" }), /Falta «Texto del guion»/);
  assert.throws(() => aplicarEdicion(his, "guion", { texto: "x".repeat(20001) }), /supera 20000/);
  const g2 = aplicarEdicion(his, "guion", { texto: "# Inicio\nnarrador: Hola\n---\nnarrador: Adiós" });
  assert.equal(traducirFlujo(g2).render!.parametros.entrada.escenas instanceof Array, true);
  assert.equal(((traducirFlujo(g2).render!.parametros.entrada.escenas) as unknown[]).length, 2);
  assert.throws(() => aplicarEdicion(his, "estilo", { plantilla: "no-existe" }), /no existe para esta herramienta/);
  assert.equal(aplicarEdicion(his, "estilo", { plantilla: "aventura" }).nodos.find((n) => n.id === "estilo")!.parametros.plantilla, "aventura");
  assert.throws(() => aplicarEdicion(his, "estilo", { paleta: "fucsia-total" }), /paleta/);
  assert.throws(() => aplicarEdicion(his, "efectos", { transicion: "explosion" }), /transición/);
  assert.equal(aplicarEdicion(his, "efectos", { transicion: "cortina" }).nodos.find((n) => n.id === "efectos")!.parametros.transicion, "cortina");
  assert.throws(() => aplicarEdicion(his, "exportacion", { calidad: "ultra" }), /debe ser una de/);
  const fin = aplicarEdicion(his, "exportacion", { calidad: "final" });
  assert.equal(traducirFlujo(fin).render!.parametros.calidad, "final");
  assert.deepEqual(camposEditables(his, "exportacion")[0].opciones, ["borrador", "final"]);
  const pers = aplicarEdicion(his, "personajes", { lista: "Luna #ffc857\nZorro" });
  assert.equal((traducirFlujo(pers).render!.parametros.entrada.personajes as unknown[]).length, 2);
  // Cualquier resultado sigue siendo un flujo guardable y cargable.
  assert.doesNotThrow(() => cargarFlujo(guardarFlujo(pers)));
});

// ---- Servidor real --------------------------------------------------------------------------------------------------------
type Sesion = { cookie: string; csrf: string; id: string };
type Entorno = { dir: string; s: Servicios; base: string; cerrar(): Promise<void> };
async function entorno(): Promise<Entorno> {
  const dir = await mkdtemp(join(tmpdir(), "nx-flujo-ed-"));
  const s = await crearServicios({ datos: dir, ejecutores: () => ({}), motor: { fetch: (async () => { throw new Error("sin red"); }) as never, exec: (async () => { throw new Error("sin binarios"); }) as never } });
  await s.arrancar();
  const server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { dir, s, base, async cerrar() { server.closeAllConnections(); server.close(); await s.trabajos.detener(); await rm(dir, { recursive: true, force: true }); } };
}
async function entrar(e: Entorno, nombre: string, rol: "admin" | "guest"): Promise<Sesion> {
  const u = await e.s.sesiones.crearUsuario({ nombre, rol, contrasena: "contrasena-larga-1" });
  const { token } = await e.s.sesiones.entrar(nombre, "contrasena-larga-1");
  return { cookie: `nx_sesion=${token}`, csrf: (await e.s.sesiones.deToken(token))!.csrf, id: u.id };
}
const pedir = (e: Entorno, u: Sesion, ruta: string, cuerpo?: Record<string, string>) =>
  fetch(e.base + ruta, { method: cuerpo ? "POST" : "GET", redirect: "manual", headers: { cookie: u.cookie, ...(cuerpo ? { "content-type": "application/x-www-form-urlencoded" } : {}) }, body: cuerpo ? new URLSearchParams({ _csrf: u.csrf, ...cuerpo }) : undefined });
const flash = (r: Response) => decodeURIComponent((r.headers.getSetCookie().find((c) => c.startsWith("nx_flash=")) ?? "").split(";")[0].slice(9));
const B = "/motion-graphics/automatizacion";
async function guardar(e: Entorno, u: Sesion, descripcion: string, herramienta: string): Promise<string> {
  const r = await pedir(e, u, `${B}/guardar`, { descripcion, herramienta, nombre: "Flujo de prueba" });
  assert.equal(r.status, 303);
  return /\/flujo\/([\w-]+)/.exec(r.headers.get("location") ?? "")![1];
}
const jsonDe = async (e: Entorno, id: string) => (await tablaFlujos(e.dir).get(id))!.json;

test("REAL: el dueño edita un nodo desde la pantalla; se guarda validado y el flujo queda ejecutable", async () => {
  const e = await entorno();
  try {
    const ana = await entrar(e, "ana", "guest");
    const id = await guardar(e, ana, "Anuncio de un café, formato cuadrado.", "publicidad");
    const det = await (await pedir(e, ana, `${B}/flujo/${id}`)).text();
    assert.match(det, /<h2>Editar parámetros de los nodos<\/h2>/);
    assert.match(det, /<label for="ed-guion-marca">Marca<input id="ed-guion-marca" name="marca"/);
    assert.match(det, /action="\/motion-graphics\/automatizacion\/flujo\/[\w-]+\/nodo\/guion"/);
    assert.match(det, /datos de la publicidad/);
    assert.ok(!/action="[^"]*\/nodo\/animacion"/.test(det), "los nodos no editables no tienen formulario");
    assert.equal((det.match(/<h1>/g) ?? []).length, 1);

    const r = await pedir(e, ana, `${B}/flujo/${id}/nodo/guion`, { ...PUB, eslogan: "", oferta: "", precioAnterior: "", moneda: "" });
    assert.equal(r.status, 303);
    assert.equal(r.headers.get("location"), `${B}/flujo/${id}`);
    assert.match(flash(r), /Nodo guardado/);
    const guardado = cargarFlujo(await jsonDe(e, id));
    assert.deepEqual(traducirFlujo(guardado).problemas, []);
    assert.equal(planificar(guardado).bloqueados, 0);
    const det2 = await (await pedir(e, ana, `${B}/flujo/${id}`)).text();
    assert.match(det2, /name="marca" value="Aurora"/);
    assert.match(det2, /name="precio" value="9,90 €"/);
    assert.match(det2, /marca: Aurora/, "la tabla de nodos muestra el guion actualizado");

    // Estilo y exportación desde la pantalla.
    assert.equal((await pedir(e, ana, `${B}/flujo/${id}/nodo/estilo`, { plantilla: "elegante", paleta: "" })).status, 303);
    assert.equal(cargarFlujo(await jsonDe(e, id)).nodos.find((n) => n.id === "estilo")!.parametros.plantilla, "elegante");
    const mala = await pedir(e, ana, `${B}/flujo/${id}/nodo/estilo`, { plantilla: "no-existe", paleta: "" });
    assert.match(flash(mala), /no existe para esta herramienta/);
    assert.equal(cargarFlujo(await jsonDe(e, id)).nodos.find((n) => n.id === "estilo")!.parametros.plantilla, "elegante", "lo inválido no se guarda");
    assert.equal((await pedir(e, ana, `${B}/flujo/${id}/nodo/exportacion`, { calidad: "final" })).status, 303);
    assert.equal(cargarFlujo(await jsonDe(e, id)).nodos.find((n) => n.id === "exportacion")!.parametros.calidad, "final");
  } finally { await e.cerrar(); }
});

test("REAL: edición ajena o inválida rechazada sin cambiar nada (otro usuario, administración, nodo inexistente, precio no numérico)", async () => {
  const e = await entorno();
  try {
    const ana = await entrar(e, "ana", "guest"), luis = await entrar(e, "luis", "guest"), root = await entrar(e, "root", "admin");
    const id = await guardar(e, ana, "Anuncio de un café", "publicidad");
    const antes = await jsonDe(e, id);
    for (const intruso of [luis, root]) {
      const r = await pedir(e, intruso, `${B}/flujo/${id}/nodo/guion`, { marca: "Hackeada", producto: "p", precio: "1", cta: "c" });
      assert.equal(r.status, 303);
      assert.match(flash(r), /Flujo no encontrado/);
      assert.equal(await jsonDe(e, id), antes);
      assert.equal((await pedir(e, intruso, `${B}/flujo/${id}`)).status, 404, "ni siquiera pueden verlo");
    }
    for (const [nodo, campos, motivo] of [
      ["guion", { marca: "A", producto: "p", precio: "caro", cta: "c" }, /Precio/],
      ["guion", { marca: "", producto: "p", precio: "1", cta: "c" }, /Falta «Marca»/],
      ["guion", { texto: "x" }, /Campo no editable/],
      ["no-existe", { marca: "a" }, /no existe/],
      ["animacion", { formato: "16:9" }, /no tiene campos editables/],
    ] as [string, Record<string, string>, RegExp][]) {
      const r = await pedir(e, ana, `${B}/flujo/${id}/nodo/${nodo}`, campos);
      assert.equal(r.status, 303, nodo);
      assert.match(flash(r), motivo, nodo);
      assert.equal(await jsonDe(e, id), antes);
    }
    // Un flujo inexistente tampoco da pistas.
    assert.match(flash(await pedir(e, ana, `${B}/flujo/no-existe/nodo/guion`, { marca: "a" })), /Flujo no encontrado/);
  } finally { await e.cerrar(); }
});

test("REAL: lo escrito en un nodo se muestra escapado en la pantalla (sin HTML ni scripts)", async () => {
  const e = await entorno();
  try {
    const ana = await entrar(e, "ana", "guest");
    const id = await guardar(e, ana, "Un cuento corto de un zorro", "historias");
    const sucio = `# Título <script>alert(1)</script>\nnarrador: "comillas" & <img src=x onerror=alert(2)>`;
    assert.equal((await pedir(e, ana, `${B}/flujo/${id}/nodo/guion`, { texto: sucio })).status, 303);
    const det = await (await pedir(e, ana, `${B}/flujo/${id}`)).text();
    assert.ok(!det.includes("<script>alert(1)") && !det.includes("<img src=x"));
    assert.match(det, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.match(det, /<textarea id="ed-guion-texto" name="texto"[^>]*># Título &lt;script&gt;/);
  } finally { await e.cerrar(); }
});

test("REAL: el detalle muestra el informe-flujo.json del ÚLTIMO trabajo motion-flujo del dueño (no el de otros ni uno de otro flujo)", async () => {
  const e = await entorno();
  try {
    const ana = await entrar(e, "ana", "guest"), luis = await entrar(e, "luis", "guest");
    const id = await guardar(e, ana, "Un cuento corto de un zorro con voz narrada", "historias");
    const otro = await guardar(e, ana, "Otro cuento", "historias");
    const informe = (flujoId: string, marca: string) => ({ flujoId, nombre: "Flujo de prueba", herramienta: "historias", publica: false, sinRender: null, avisos: [`Aviso ${marca}`],
      nodos: [{ id: "voz", tipo: "voz", etiqueta: "Voz", estado: "bloqueado", detalle: `Requiere un motor de voz ${marca} <b>x</b>` }, { id: "animacion", tipo: "animacion-2d", etiqueta: "Animación 2D", estado: "ejecutado", detalle: "Render real con ffmpeg" }] });
    const trabajo = async (dueno: Sesion, flujoId: string, marca: string, cuando: string, contenido: unknown = informe(flujoId, marca)) => {
      const t = await e.s.almacenes.trabajos.insert({ ownerId: dueno.id, tipo: "motion-flujo", titulo: `Flujo ${marca}`, parametros: { flujoId }, estado: "completado", progreso: 1, etapa: null, mensaje: null,
        salidas: [{ nombre: "informe-flujo.json", mime: "application/json", bytes: 10 }], intentos: 1, queuedAt: cuando, iniciadoEn: cuando, terminadoEn: cuando, elementoId: null } as never);
      const dir = join(e.dir, "salidas", dueno.id, t.id);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "informe-flujo.json"), typeof contenido === "string" ? contenido : JSON.stringify(contenido));
      return t.id;
    };
    assert.ok(!(await (await pedir(e, ana, `${B}/flujo/${id}`)).text()).includes("Informe del último trabajo"), "sin trabajos no hay tarjeta");
    await trabajo(ana, id, "VIEJO", "2026-12-01T10:00:00.000Z");
    await trabajo(ana, id, "NUEVO", "2026-12-03T10:00:00.000Z");
    await trabajo(luis, id, "AJENO-SECRETO", "2026-12-04T10:00:00.000Z");
    await trabajo(ana, otro, "OTRO-FLUJO", "2026-12-04T11:00:00.000Z");
    const det = await (await pedir(e, ana, `${B}/flujo/${id}`)).text();
    assert.match(det, /<h2>Informe del último trabajo<\/h2>/);
    assert.match(det, /Aviso NUEVO/);
    assert.match(det, /Requiere un motor de voz NUEVO &lt;b&gt;x&lt;\/b&gt;/);
    assert.ok(!det.includes("<b>x</b>"));
    assert.ok(!/VIEJO|AJENO-SECRETO|OTRO-FLUJO/.test(det));
    assert.match(det, /Bloqueado/);
    // Informe corrupto o de otro flujo (nombre de archivo reutilizado): no se muestra nada.
    const e2 = await guardar(e, ana, "Tercer cuento", "historias");
    await trabajo(ana, e2, "MAL", "2026-12-04T12:00:00.000Z", "{no es json");
    await trabajo(ana, e2, "CRUZADO", "2026-12-04T13:00:00.000Z", informe(id, "CRUZADO"));
    const det3 = await (await pedir(e, ana, `${B}/flujo/${e2}`)).text();
    assert.ok(!det3.includes("Informe del último trabajo") && !det3.includes("CRUZADO"));
    // Editar después del trabajo avisa de que el informe puede estar desfasado.
    await pedir(e, ana, `${B}/flujo/${id}/nodo/guion`, { texto: "# Nuevo\nnarrador: Hola" });
    assert.match(await (await pedir(e, ana, `${B}/flujo/${id}`)).text(), /Has editado el flujo después de este trabajo/);
  } finally { await e.cerrar(); }
});
