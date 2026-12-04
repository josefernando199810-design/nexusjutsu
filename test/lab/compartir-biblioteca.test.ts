// Pruebas SIMULADAS (almacenes en memoria) del servicio de biblioteca compartida (Fase 14b): flujos, fugas y cortes de persistencia.
import test from "node:test";
import assert from "node:assert/strict";
import { crearAlmacenMemoria, type Almacen, type Fila } from "../../lib/lab/compartir/almacen.ts";
import {
  crearBibliotecaCompartida, ErrorBiblioteca,
  type AuditoriaFila, type Biblioteca, type ColeccionFila, type Dependencias, type ElementoFila, type OperacionFila,
} from "../../lib/lab/compartir/biblioteca.ts";
import type { Actor } from "../../lib/lab/compartir/permisos.ts";

const FECHA = "2026-12-03T10:00:00.000Z";
const admin: Actor = { id: "root", role: "admin" };
const ana: Actor = { id: "ana", role: "guest" };
const beto: Actor = { id: "beto", role: "guest" };
const carla: Actor = { id: "carla", role: "guest" };
const activos = new Set(["root", "ana", "beto", "carla"]);

class Corte extends Error { constructor() { super("corte simulado"); } }
type Datos = { elementos: Almacen<ElementoFila>; colecciones: Almacen<ColeccionFila>; auditorias: Almacen<AuditoriaFila>; operaciones: Almacen<OperacionFila> };
function datosNuevos(): Datos {
  return { elementos: crearAlmacenMemoria(), colecciones: crearAlmacenMemoria("c"), auditorias: crearAlmacenMemoria("a"), operaciones: crearAlmacenMemoria("o") };
}
let contadorClaves = 0; // global: cada servicio nuevo no repite claves de operaciones anteriores
function servicio(d: Datos, usuarios: ReadonlySet<string> = activos, extra: Partial<Dependencias> = {}): Biblioteca {
  return crearBibliotecaCompartida({ ...d, usuariosActivos: async () => usuarios, ahora: () => FECHA, nuevoId: () => `k${++contadorClaves}`, ...extra });
}
// Lanza Corte justo ANTES de la escritura número `cortarEn` (que no ocurre); cuenta todas las escrituras de los cuatro almacenes.
function conCortes(d: Datos, cortarEn: number) {
  const estado = { escrituras: 0 };
  const paso = () => { estado.escrituras++; if (estado.escrituras === cortarEn) throw new Corte(); };
  const envolver = <T extends Fila>(a: Almacen<T>): Almacen<T> => ({
    list: () => a.list(), get: (id) => a.get(id),
    async insert(x) { paso(); return a.insert(x); },
    async update(id, p) { paso(); return a.update(id, p); },
    async remove(id) { paso(); return a.remove(id); },
  });
  return { estado, d: { elementos: envolver(d.elementos), colecciones: envolver(d.colecciones), auditorias: envolver(d.auditorias), operaciones: envolver(d.operaciones) } };
}
async function codigo(p: Promise<unknown>): Promise<string> {
  try { await p; } catch (e) { if (e instanceof ErrorBiblioteca) return e.codigo; throw e; }
  return "ok";
}
const nuevo = (b: Biblioteca, a: Actor, nombre: string, extra: { tipo?: "generacion" | "personaje" | "proyecto" | "preset"; etiquetas?: string[] } = {}) =>
  b.crear(a, { tipo: extra.tipo ?? "generacion", nombre, etiquetas: extra.etiquetas, contenido: { secreto: `contenido de ${nombre}` } });

test("crear, editar y borrar: el dueño puede; otro invitado recibe no_encontrado en todo", async () => {
  const b = servicio(datosNuevos());
  const g = await nuevo(b, ana, "Mi foto", { etiquetas: ["Retrato", "retrato", " sol "] });
  assert.deepEqual(g.etiquetas, ["retrato", "sol"]);
  assert.equal(g.visibility, "privado");
  assert.equal((await b.actualizar(ana, g.id, { nombre: "Foto 2" })).nombre, "Foto 2");
  assert.equal(await codigo(b.obtener(beto, g.id)), "no_encontrado");
  assert.equal(await codigo(b.actualizar(beto, g.id, { nombre: "x" })), "no_encontrado");
  assert.equal(await codigo(b.borrar(beto, g.id)), "no_encontrado");
  assert.equal(await codigo(b.obtener(beto, "id-que-no-existe")), "no_encontrado");
  assert.equal(await codigo(b.crear(ana, { tipo: "generacion", nombre: "  " })), "invalido");
  await b.borrar(ana, g.id);
  assert.equal(await codigo(b.obtener(ana, g.id)), "no_encontrado");
});

test("compartir con personas concretas, retirar a una, dejar de compartir; los receptores no ven la lista", async () => {
  const b = servicio(datosNuevos());
  const g = await nuevo(b, ana, "Personaje", { tipo: "personaje" });
  assert.equal(await codigo(b.compartir(ana, g.id, ["fantasma"])), "invalido"); // usuario inexistente
  assert.equal(await codigo(b.compartir(ana, g.id, [])), "invalido");
  const v = await b.compartir(ana, g.id, ["beto", "carla"]);
  assert.deepEqual(v.sharedWith, ["beto", "carla"]);
  const vistaBeto = await b.obtener(beto, g.id);
  assert.equal(vistaBeto.sharedWith, undefined, "un receptor no debe ver quién más tiene acceso");
  assert.equal(vistaBeto.transferencia, undefined);
  assert.equal(await codigo(b.actualizar(beto, g.id, { nombre: "x" })), "sin_permiso"); // ya lo ve: sí puede saber que no edita
  assert.equal(await codigo(b.compartir(beto, g.id, ["carla"])), "sin_permiso");
  await b.dejarDeCompartir(ana, g.id, ["beto"]);
  assert.equal(await codigo(b.obtener(beto, g.id)), "no_encontrado");
  assert.equal((await b.obtener(carla, g.id)).id, g.id);
  await b.dejarDeCompartir(ana, g.id);
  assert.equal(await codigo(b.obtener(carla, g.id)), "no_encontrado");
  assert.equal((await b.obtener(ana, g.id)).visibility, "privado");
  await b.compartir(ana, g.id, "todos");
  assert.equal((await b.obtener(carla, g.id)).visibility, "todos");
});

test("transferir propiedad: solo dueño o administración proponen; solo el destinatario acepta; el anterior pierde acceso", async () => {
  const d = datosNuevos(); const b = servicio(d);
  const g = await nuevo(b, ana, "Proyecto", { tipo: "proyecto" });
  await b.compartir(ana, g.id, ["carla"]);
  assert.equal(await codigo(b.proponerTransferencia(carla, g.id, "carla")), "sin_permiso"); // carla ve pero no gestiona
  assert.equal(await codigo(b.proponerTransferencia(beto, g.id, "beto")), "no_encontrado");
  await b.proponerTransferencia(ana, g.id, "beto");
  assert.equal((await b.obtener(ana, g.id)).ownerId, "ana", "sin aceptación no cambia el dueño");
  assert.equal(await codigo(b.aceptarTransferencia(carla, g.id)), "no_encontrado");
  assert.equal(await codigo(b.aceptarTransferencia(ana, g.id)), "no_encontrado");
  assert.deepEqual((await b.transferenciasPendientes(beto)).map((x) => x.id), [g.id]);
  assert.deepEqual(await b.transferenciasPendientes(carla), []);
  const v = await b.aceptarTransferencia(beto, g.id);
  assert.equal(v.ownerId, "beto");
  assert.equal(v.visibility, "privado");
  assert.equal(await codigo(b.obtener(ana, g.id)), "no_encontrado");
  assert.equal(await codigo(b.obtener(carla, g.id)), "no_encontrado", "los autorizados anteriores se retiran");
  assert.equal((await b.obtener(admin, g.id)).exPropietario, "ana");
  // Rechazo y cancelación; la administración también puede proponer.
  await b.proponerTransferencia(admin, g.id, "carla");
  await b.rechazarTransferencia(carla, g.id);
  assert.equal((await b.obtener(beto, g.id)).transferencia, null);
  await b.proponerTransferencia(beto, g.id, "ana");
  await b.cancelarTransferencia(beto, g.id);
  assert.equal(await codigo(b.aceptarTransferencia(ana, g.id)), "no_encontrado");
  assert.deepEqual((await b.auditoria(beto, g.id)).map((a) => a.accion), [
    "compartir", "transferencia_propuesta", "transferencia_aceptada", "transferencia_propuesta", "transferencia_rechazada", "transferencia_propuesta", "transferencia_cancelada",
  ]);
});

test("copiar a mi biblioteca: copia independiente con procedencia, solo de lo visible", async () => {
  const b = servicio(datosNuevos());
  const p = await nuevo(b, ana, "Preset", { tipo: "preset" });
  assert.equal(await codigo(b.copiar(beto, p.id)), "no_encontrado");
  await b.compartir(ana, p.id, ["beto"]);
  const c = await b.copiar(beto, p.id);
  assert.notEqual(c.id, p.id);
  assert.equal(c.ownerId, "beto");
  assert.equal(c.visibility, "privado");
  assert.deepEqual(c.origen, { elementoId: p.id, propietarioOriginal: "ana", copiadoEn: FECHA });
  await b.actualizar(beto, c.id, { contenido: { cambiado: true } });
  assert.deepEqual((await b.obtener(ana, p.id)).contenido, { secreto: "contenido de Preset" });
  await b.dejarDeCompartir(ana, p.id);
  assert.equal((await b.obtener(beto, c.id)).nombre, "Preset", "la copia sigue siendo suya");
});

test("favoritos y colecciones: lo ajeno que deja de ser visible desaparece sin romper la colección y reaparece", async () => {
  const b = servicio(datosNuevos());
  const mio = await nuevo(b, beto, "Mío");
  const ajeno = await nuevo(b, ana, "Ajeno");
  assert.equal(await codigo(b.marcarFavorito(beto, ajeno.id, true)), "no_encontrado");
  await b.compartir(ana, ajeno.id, ["beto"]);
  const col = await b.crearColeccion(beto, "Inspiración");
  await b.agregarAColeccion(beto, col.id, mio.id);
  await b.agregarAColeccion(beto, col.id, ajeno.id);
  await b.marcarFavorito(beto, ajeno.id, true);
  assert.equal((await b.verColeccion(beto, col.id)).elementos.length, 2);
  assert.equal((await b.favoritos(beto)).length, 1);
  await b.dejarDeCompartir(ana, ajeno.id);
  assert.deepEqual((await b.verColeccion(beto, col.id)).elementos.map((e) => e.nombre), ["Mío"]);
  assert.deepEqual(await b.favoritos(beto), []);
  await b.compartir(ana, ajeno.id, ["beto"]);
  assert.equal((await b.verColeccion(beto, col.id)).elementos.length, 2);
  await b.borrar(ana, ajeno.id);
  assert.equal((await b.verColeccion(beto, col.id)).elementos.length, 1);
  await b.marcarFavorito(beto, mio.id, true); await b.marcarFavorito(beto, mio.id, false);
  assert.deepEqual(await b.favoritos(beto), []);
});

test("fugas: un invitado no ve, edita ni enumera lo ajeno por id, colección, búsqueda ni auditoría", async () => {
  const b = servicio(datosNuevos());
  const secreto = await nuevo(b, ana, "SECRETO-ANA", { etiquetas: ["clave"] });
  const compartido = await nuevo(b, ana, "para-beto", { etiquetas: ["clave"] });
  await b.compartir(ana, compartido.id, ["beto"]);
  const colAna = await b.crearColeccion(ana, "Coleccion de Ana");
  await b.agregarAColeccion(ana, colAna.id, secreto.id);

  // por id
  for (const op of [() => b.obtener(carla, secreto.id), () => b.actualizar(carla, secreto.id, { nombre: "x" }), () => b.borrar(carla, secreto.id),
    () => b.compartir(carla, secreto.id, ["carla"]), () => b.copiar(carla, secreto.id), () => b.proponerTransferencia(carla, secreto.id, "carla"),
    () => b.dejarDeCompartir(carla, secreto.id), () => b.cancelarTransferencia(carla, secreto.id), () => b.aceptarTransferencia(carla, secreto.id),
    () => b.rechazarTransferencia(carla, secreto.id), () => b.marcarFavorito(carla, secreto.id, true), () => b.auditoria(carla, secreto.id)]) {
    assert.equal(await codigo(op()), "no_encontrado");
  }
  assert.equal(await codigo(b.obtener(beto, "no-existe")), await codigo(b.obtener(beto, secreto.id)), "indistinguible de un id inexistente");
  // por colección ajena y por agregar lo ajeno
  assert.equal(await codigo(b.verColeccion(carla, colAna.id)), "no_encontrado");
  assert.equal(await codigo(b.verColeccion(admin, colAna.id)), "no_encontrado", "las colecciones son personales");
  assert.equal(await codigo(b.agregarAColeccion(carla, colAna.id, secreto.id)), "no_encontrado");
  const colCarla = await b.crearColeccion(carla, "mia");
  assert.equal(await codigo(b.agregarAColeccion(carla, colCarla.id, secreto.id)), "no_encontrado");
  // por búsqueda, con cualquier filtro
  for (const filtro of ["mios", "compartidos", "conmigo", "todos"] as const) {
    const r = JSON.stringify(await b.buscar(carla, { filtro, texto: "secreto", etiqueta: "clave" }));
    assert.equal(r, "[]", `filtro ${filtro}`);
    assert.ok(!JSON.stringify(await b.buscar(carla, { filtro })).includes("contenido de SECRETO"));
  }
  assert.deepEqual((await b.buscar(beto, { filtro: "todos" })).map((e) => e.nombre), ["para-beto"]);
  assert.equal(await codigo(b.auditoria(beto, compartido.id)), "no_encontrado"); // un receptor no ve el historial
  assert.deepEqual(await b.auditoriaGeneral(carla), []);
  assert.deepEqual(await b.auditoriaGeneral(beto), []);
  assert.equal(await codigo(b.migrar(carla)), "sin_permiso");
  assert.equal(await codigo(b.eliminarUsuario(carla, "ana", { privados: "borrar" })), "sin_permiso");
  // cuenta desactivada: nada, ni lo propio ni lo compartido
  const betoOff: Actor = { id: "beto", role: "guest", disabled: true };
  assert.equal(await codigo(b.obtener(betoOff, compartido.id)), "no_encontrado");
  assert.deepEqual(await b.buscar(betoOff, { filtro: "todos" }), []);
});

test("búsqueda y filtros: mío, compartido conmigo, compartidos, todos; por tipo y etiqueta", async () => {
  const b = servicio(datosNuevos());
  const m = await nuevo(b, beto, "mi-retrato", { tipo: "personaje", etiquetas: ["retrato"] });
  const s = await nuevo(b, ana, "de-ana-compartido", { etiquetas: ["retrato"] });
  const p = await nuevo(b, ana, "de-ana-publico", { tipo: "preset" });
  const x = await nuevo(b, ana, "de-ana-privado");
  await b.compartir(ana, s.id, ["beto"]); await b.compartir(ana, p.id, "todos");
  const nombres = async (f: Parameters<Biblioteca["buscar"]>[1]) => (await b.buscar(beto, f)).map((e) => e.nombre).sort();
  assert.deepEqual(await nombres({}), ["mi-retrato"]);
  assert.deepEqual(await nombres({ filtro: "conmigo" }), ["de-ana-compartido"]);
  assert.deepEqual(await nombres({ filtro: "compartidos" }), ["de-ana-compartido", "de-ana-publico"]);
  assert.deepEqual(await nombres({ filtro: "todos" }), ["de-ana-compartido", "de-ana-publico", "mi-retrato"]);
  assert.deepEqual(await nombres({ filtro: "todos", etiqueta: "Retrato" }), ["de-ana-compartido", "mi-retrato"]);
  assert.deepEqual(await nombres({ filtro: "todos", tipo: "preset" }), ["de-ana-publico"]);
  assert.deepEqual(await nombres({ filtro: "todos", texto: "PUBLICO" }), ["de-ana-publico"]);
  assert.ok(!(await nombres({ filtro: "todos" })).includes("de-ana-privado"));
  void m; void x;
});

test("migración: registros sin visibility pasan a privado, es idempotente y trae informe", async () => {
  const d = datosNuevos(); const b = servicio(d);
  const base = { tipo: "generacion", nombre: "viejo", contenido: null, createdAt: "2025-01-01", updatedAt: "2025-01-01" } as const;
  const a = await d.elementos.insert({ ...base, ownerId: "ana" } as Omit<ElementoFila, "id">);
  const sinDueno = await d.elementos.insert({ ...base } as Omit<ElementoFila, "id">);
  const raro = await d.elementos.insert({ ...base, ownerId: "ana", visibility: "inventada", sharedWith: ["beto"] } as unknown as Omit<ElementoFila, "id">);
  const ya = await nuevo(b, beto, "nuevo");
  assert.equal(await codigo(b.obtener(beto, a.id)), "no_encontrado"); // ya era privado antes de migrar
  const inf = await b.migrar(admin);
  assert.equal(inf.revisados, 4);
  assert.deepEqual(inf.idsMigrados.sort(), [a.id, sinDueno.id, raro.id].sort());
  assert.deepEqual(inf.sinDueno, [sinDueno.id]);
  assert.equal(inf.autorizacionesLimpiadas, 1);
  assert.equal(inf.yaActualizados, 1);
  const antes = JSON.stringify(await d.elementos.list());
  const inf2 = await b.migrar(admin);
  assert.deepEqual([inf2.migrados, inf2.yaActualizados, inf2.autorizacionesLimpiadas, inf2.idsMigrados], [0, 4, 0, []]);
  assert.equal(JSON.stringify(await d.elementos.list()), antes);
  assert.equal((await d.elementos.get(a.id))!.visibility, "privado");
  assert.equal(await codigo(b.obtener(beto, raro.id)), "no_encontrado");
  assert.equal((await b.obtener(admin, sinDueno.id)).id, sinDueno.id);
  void ya;
});

async function escenarioBaja(b: Biblioteca) {
  const priv = await nuevo(b, ana, "privado-de-ana");
  const comp = await nuevo(b, ana, "compartido-de-ana"); await b.compartir(ana, comp.id, ["beto"]);
  const pub = await nuevo(b, ana, "publico-de-ana"); await b.compartir(ana, pub.id, "todos");
  const deBeto = await nuevo(b, beto, "de-beto"); await b.compartir(beto, deBeto.id, ["ana"]);
  const deCarla = await nuevo(b, carla, "de-carla"); await b.compartir(carla, deCarla.id, ["ana", "beto"]);
  const oferta = await nuevo(b, carla, "oferta-a-ana"); await b.proponerTransferencia(carla, oferta.id, "ana");
  await b.crearColeccion(ana, "col-ana");
  await b.marcarFavorito(ana, deBeto.id, true);
  return { priv, comp, pub, deBeto, deCarla, oferta };
}
const sinAna = new Set(["root", "beto", "carla"]);

test("baja de usuario: privados reasignados al administrador, lo compartido queda gestionado, sin autorizaciones colgantes", async () => {
  const d = datosNuevos();
  const e = await escenarioBaja(servicio(d));
  const b = servicio(d, sinAna);
  assert.equal(await codigo(b.eliminarUsuario(admin, "ana", { privados: "x" as never })), "invalido");
  assert.equal(await codigo(b.eliminarUsuario(admin, "root", { privados: "borrar" })), "invalido");
  const inf = await b.eliminarUsuario(admin, "ana", { privados: "reasignar" });
  assert.deepEqual([inf.privadosAfectados, inf.gestionadosPorAdmin, inf.autorizacionesRetiradas, inf.coleccionesBorradas], [1, 2, 2, 2]);
  assert.equal((await b.obtener(admin, e.priv.id)).ownerId, "root");
  assert.equal((await b.obtener(admin, e.priv.id)).exPropietario, "ana");
  assert.equal((await b.obtener(beto, e.comp.id)).ownerId, "root"); // sigue visible para quien tenía acceso
  assert.equal((await b.obtener(carla, e.pub.id)).visibility, "todos");
  assert.equal(await codigo(b.obtener(carla, e.priv.id)), "no_encontrado");
  assert.equal(await codigo(b.aceptarTransferencia({ id: "ana", role: "guest" }, e.oferta.id)), "no_encontrado");
  for (const el of await d.elementos.list()) {
    assert.ok(!(el.sharedWith ?? []).includes("ana"), "autorización colgante");
    assert.notEqual(el.ownerId, "ana");
    assert.ok(!el.transferencia, "oferta colgante");
  }
  assert.deepEqual((await d.colecciones.list()).filter((c) => c.ownerId === "ana"), []);
  assert.equal((await b.eliminarUsuario(admin, "ana", { privados: "reasignar" })).privadosAfectados, 0, "idempotente");
  assert.ok((await b.auditoriaGeneral(admin)).some((a) => a.accion === "baja_usuario"));
  assert.ok(!(await b.auditoriaGeneral(beto)).some((a) => a.accion === "baja_usuario"), "un invitado no ve la baja");
});

test("baja de usuario con 'borrar': sus privados se eliminan, lo compartido se conserva", async () => {
  const d = datosNuevos();
  const e = await escenarioBaja(servicio(d));
  const b = servicio(d, sinAna);
  await b.eliminarUsuario(admin, "ana", { privados: "borrar" });
  assert.equal(await d.elementos.get(e.priv.id), null);
  assert.equal((await b.obtener(beto, e.comp.id)).ownerId, "root");
  assert.equal((await b.obtener(carla, e.pub.id)).id, e.pub.id);
});

test("auditoría: quién, qué y cuándo; visible para administración y dueño, no para otros", async () => {
  const b = servicio(datosNuevos());
  const g = await nuevo(b, ana, "G");
  await b.compartir(ana, g.id, ["beto"]);
  await b.dejarDeCompartir(ana, g.id, ["beto"]);
  const filas = await b.auditoria(ana, g.id);
  assert.deepEqual(filas.map((f) => [f.accion, f.actorId, f.sobreUsuarios, f.en]), [
    ["compartir", "ana", ["beto"], FECHA], ["dejar_de_compartir", "ana", ["beto"], FECHA],
  ]);
  assert.equal((await b.auditoria(admin, g.id)).length, 2);
  assert.equal((await b.auditoriaGeneral(ana)).length, 2);
  assert.equal(await codigo(b.auditoria(beto, g.id)), "no_encontrado");
  assert.ok(!("clave" in filas[0]));
  await b.borrar(ana, g.id);
  assert.equal((await b.auditoria(admin, g.id)).length, 2, "el historial sobrevive al borrado");
  assert.equal((await b.auditoria(ana, g.id)).length, 2);
  assert.equal(await codigo(b.auditoria(beto, g.id)), "no_encontrado");
});

// --- Interrupción en cada escritura ----------------------------------------------------------------------------------
async function foto(d: Datos) {
  const sinId = <T extends Fila>(f: T[]) => f.map((x) => { const { id: _i, clave: _c, ...r } = x as Fila & { clave?: string }; return r; });
  return JSON.stringify({
    elementos: (await d.elementos.list()), colecciones: await d.colecciones.list(),
    auditorias: sinId(await d.auditorias.list()), operaciones: await d.operaciones.list(),
  });
}
const ESCENARIOS: { nombre: string; preparar(b: Biblioteca): Promise<string>; operar(b: Biblioteca, id: string): Promise<unknown>; usuarios?: ReadonlySet<string> }[] = [
  { nombre: "compartir", preparar: async (b) => (await nuevo(b, ana, "G")).id, operar: (b, id) => b.compartir(ana, id, ["beto", "carla"]) },
  { nombre: "dejar de compartir", preparar: async (b) => { const g = await nuevo(b, ana, "G"); await b.compartir(ana, g.id, ["beto"]); return g.id; }, operar: (b, id) => b.dejarDeCompartir(ana, id) },
  {
    nombre: "transferir (aceptar)",
    preparar: async (b) => { const g = await nuevo(b, ana, "G"); await b.compartir(ana, g.id, ["carla"]); await b.proponerTransferencia(ana, g.id, "beto"); return g.id; },
    operar: (b, id) => b.aceptarTransferencia(beto, id),
  },
  { nombre: "transferir (proponer)", preparar: async (b) => (await nuevo(b, ana, "G")).id, operar: (b, id) => b.proponerTransferencia(ana, id, "beto") },
  { nombre: "eliminar usuario (reasignar)", preparar: async (b) => { await escenarioBaja(b); return ""; }, operar: (b) => b.eliminarUsuario(admin, "ana", { privados: "reasignar" }), usuarios: sinAna },
  { nombre: "eliminar usuario (borrar)", preparar: async (b) => { await escenarioBaja(b); return ""; }, operar: (b) => b.eliminarUsuario(admin, "ana", { privados: "borrar" }), usuarios: sinAna },
];

for (const esc of ESCENARIOS) {
  test(`interrupción en cada escritura de ${esc.nombre}: queda entera o no queda, sin restos`, async () => {
    const usuarios = esc.usuarios ?? activos;
    const ref = datosNuevos();
    const id0 = await esc.preparar(servicio(ref));
    const antes = await foto(ref);
    const medida = conCortes(ref, Number.POSITIVE_INFINITY);
    await esc.operar(servicio(medida.d, usuarios), id0);
    const despues = await foto(ref);
    const total = medida.estado.escrituras;
    assert.ok(total >= 3, `${esc.nombre} hace ${total} escrituras`);
    assert.notEqual(antes, despues);

    const resultados = new Set<string>();
    for (let n = 1; n <= total; n++) {
      const d = datosNuevos();
      const id = await esc.preparar(servicio(d));
      await assert.rejects(esc.operar(servicio(conCortes(d, n).d, usuarios), id), Corte, `corte en escritura ${n}`);
      const b = servicio(d, usuarios); // "reinicio"
      await b.recuperar();
      const ahora = await foto(d);
      assert.ok(ahora === antes || ahora === despues, `corte en escritura ${n} de ${esc.nombre}: estado intermedio visible\n${ahora}`);
      resultados.add(ahora === despues ? "despues" : "antes");
      for (const el of await d.elementos.list()) assert.ok(!el.intencion, "intención sin terminar");
      assert.equal((await d.operaciones.list()).length, 0, "operación sin terminar");
      const inf2 = await b.recuperar(); // segunda recuperación: no cambia nada
      assert.deepEqual([inf2.elementosCompletados, inf2.bajasCompletadas, inf2.auditoriasCreadas], [[], [], 0]);
      assert.equal(await foto(d), ahora);
    }
    assert.ok(resultados.has("despues"), "ningún corte se completó hacia delante");
    assert.ok(resultados.has("antes"), "ningún corte se deshizo");
  });
}

test("sin recuperar(): el primer acceso termina la operación interrumpida (no se ve un dueño a medias)", async () => {
  const d = datosNuevos();
  const b0 = servicio(d);
  const g = await nuevo(b0, ana, "G"); await b0.proponerTransferencia(ana, g.id, "beto");
  await assert.rejects(servicio(conCortes(d, 3).d).aceptarTransferencia(beto, g.id), Corte); // cortado tras aplicar, antes de auditar
  const b = servicio(d);
  assert.equal((await b.obtener(beto, g.id)).ownerId, "beto");
  assert.equal((await b.auditoria(beto, g.id)).at(-1)!.accion, "transferencia_aceptada");
});
