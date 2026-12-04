// Carpetas vigiladas — pruebas con DISCO REAL (carpetas temporales), almacén JSON real y la cola real con un ejecutor de prueba.
// Esperas por condición (ayudantes/esperar.ts), nunca tiempos fijos para afirmar que algo pasó.
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFile, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";
import type { Usuario } from "../../lib/lab/app/nucleo/sesion.ts";
import type { Ejecutor, TrabajoFila } from "../../lib/lab/app/nucleo/trabajos.ts";
import { TIPO_FLUJO } from "../../lib/lab/app/ejecutores/motion-flujo.ts";
import { TIPO_TRABAJO_FLUJO } from "../../lib/lab/automatizacion/servicio.ts";
import { crearAlmacenArchivo } from "../../lib/lab/app/nucleo/almacen.ts";
import { esperarCondicion } from "./ayudantes/esperar.ts";

const TIPO = "prueba-carpeta";
const RAPIDO = { sondeoMs: 20, antiReboteMs: 60, comprobacionesEstable: 2 };
const ejecutor = (vistos: TrabajoFila[]): Ejecutor => ({
  disponible: async () => null,
  validar: (p) => p,
  async ejecutar(t) { vistos.push(t); if ((t.parametros as { fallar?: boolean })?.fallar) throw new Error("falla de prueba"); return []; },
});

async function entorno(opciones: Partial<typeof RAPIDO & { ahora: () => number; usarFsWatch: boolean }> = {}, datosExistentes?: string) {
  const raiz = datosExistentes ?? await realpath(await mkdtemp(join(tmpdir(), "nx-carpetas-")));
  const datos = join(raiz, "datos");
  const vistos: TrabajoFila[] = [];
  const abiertos: Servicios[] = [];
  async function abrir(): Promise<Servicios> {
    const s = await crearServicios({ datos, recursos: false, arbitro: false, vigilarUbicaciones: false, ejecutores: () => ({ [TIPO]: ejecutor(vistos), [TIPO_FLUJO]: ejecutor(vistos) }), carpetasVigiladas: { ...RAPIDO, ...opciones } });
    abiertos.push(s);
    await s.arrancar();
    return s;
  }
  async function usuario(s: Servicios, nombre: string, rol: "admin" | "guest"): Promise<Usuario> {
    return (await s.sesiones.obtener(nombre)) ?? s.sesiones.crearUsuario({ nombre, rol, contrasena: "contrasena-larga-1" });
  }
  async function carpeta(nombre = "entrada"): Promise<string> { const d = join(raiz, nombre); await mkdir(d, { recursive: true }); return realpath(d); }
  return { raiz, datos, vistos, abrir, usuario, carpeta, async cerrar(borrar = true) { for (const s of abiertos) await s.trabajos.detener(); if (borrar) await rm(raiz, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); } };
}
const form = (c: Record<string, string | string[]>) => {
  const f = new URLSearchParams({ nombre: "Regla", destino: "trabajo", tipoTrabajo: TIPO, maxMb: "5", maxPorMinuto: "10", activa: "1" });
  for (const [k, v] of Object.entries(c)) { f.delete(k); for (const x of Array.isArray(v) ? v : [v]) f.append(k, x); }
  if (!f.has("extension")) f.append("extension", ".txt");
  return f;
};
const trabajos = (s: Servicios) => s.almacenes.trabajos.list();
const eventos = async (s: Servicios, reglaId: string) => (await s.almacenes.trabajos.list(), (await s.carpetas.eventos.list()).filter((e) => e.reglaId === reglaId));

test("un archivo copiado poco a poco solo se procesa cuando se estabiliza, con sus bytes completos", async () => {
  const e = await entorno({ antiReboteMs: 400 });
  try {
    const s = await e.abrir();
    const ana = await e.usuario(s, "ana", "admin");
    const dir = await e.carpeta();
    await s.carpetas.crear(ana, form({ carpeta: dir }));
    const destino = join(dir, "guion.txt");
    let total = 0;
    await writeFile(destino, "");
    for (let i = 0; i < 8; i++) {
      await appendFile(destino, "x".repeat(1000)); total += 1000;
      await new Promise((r) => setTimeout(r, 25));
      assert.equal((await trabajos(s)).length, 0, "no se procesa mientras crece");
    }
    const t = await esperarCondicion("trabajo encolado", async () => (await trabajos(s))[0]);
    const entrada = (t.parametros as { entrada: { bytes: number; nombre: string; archivoId: string } }).entrada;
    assert.equal(entrada.bytes, total);
    assert.equal(entrada.nombre, "guion.txt");
    assert.equal((await readFile(join(e.datos, "carpetas-vigiladas", "entradas", "ana", `${entrada.archivoId}.txt`))).length, total, "copia íntegra");
    assert.equal((await readFile(destino)).length, total, "el original sigue ahí");
  } finally { await e.cerrar(); }
});

test("ignora temporales, ocultos, extensiones no elegidas, carpetas y enlaces simbólicos", async () => {
  const e = await entorno();
  try {
    const s = await e.abrir();
    const ana = await e.usuario(s, "ana", "admin");
    const dir = await e.carpeta();
    const fuera = await e.carpeta("fuera");
    await writeFile(join(fuera, "secreto.txt"), "no debe leerse");
    await symlink(join(fuera, "secreto.txt"), join(dir, "enlace.txt"));
    await symlink(fuera, join(dir, "dir-enlace.txt"));
    await mkdir(join(dir, "subcarpeta.txt"));
    for (const n of ["descarga.txt.part", "~$oficina.txt", ".oculto.txt", "virus.exe", "temporal.txt~", "Thumbs.db"]) await writeFile(join(dir, n), "contenido");
    await writeFile(join(dir, "bueno.txt"), "contenido valido");
    await s.carpetas.crear(ana, form({ carpeta: dir }));
    await esperarCondicion("el archivo bueno se encola", async () => (await trabajos(s)).length >= 1);
    for (let i = 0; i < 6; i++) await s.carpetas.vigilante.tick();
    const lista = await trabajos(s);
    assert.equal(lista.length, 1, "solo el archivo bueno");
    assert.equal((lista[0].parametros as { entrada: { nombre: string } }).entrada.nombre, "bueno.txt");
    assert.equal(await readFile(join(fuera, "secreto.txt"), "utf8"), "no debe leerse");
  } finally { await e.cerrar(); }
});

test("sin duplicados tras reiniciar y con el mismo contenido en otra ruta", async () => {
  const e = await entorno();
  try {
    let s = await e.abrir();
    const ana = await e.usuario(s, "ana", "admin");
    const dir = await e.carpeta();
    await writeFile(join(dir, "a.txt"), "mismo contenido");
    const regla = await s.carpetas.crear(ana, form({ carpeta: dir }));
    await esperarCondicion("primer trabajo", async () => (await trabajos(s)).length === 1);
    await s.trabajos.detener();
    s = await e.abrir(); // reinicio: tablas leídas del disco de cero
    for (let i = 0; i < 6; i++) await s.carpetas.vigilante.tick();
    assert.equal((await trabajos(s)).length, 1, "el reinicio no repite el archivo");
    await writeFile(join(dir, "copia.txt"), "mismo contenido");
    await esperarCondicion("aviso de duplicado", async () => (await eventos(s, regla.id)).some((x) => x.tipo === "duplicado" && x.archivo === "copia.txt"));
    assert.equal((await trabajos(s)).length, 1, "mismo contenido en otra ruta: no se repite");
    assert.equal((await readdir(join(e.datos, "carpetas-vigiladas", "entradas", "ana"))).length, 1, "la copia del duplicado se descarta");
  } finally { await e.cerrar(); }
});

test("al arrancar procesa lo que llegó con la aplicación cerrada", async () => {
  const e = await entorno();
  try {
    let s = await e.abrir();
    const ana = await e.usuario(s, "ana", "admin");
    const dir = await e.carpeta();
    await s.carpetas.crear(ana, form({ carpeta: dir }));
    await esperarCondicion("regla vigilando", async () => s.carpetas.vigilante.estadoDe((await s.carpetas.listar(ana))[0].id)?.estado === "vigilando");
    await s.trabajos.detener();
    await writeFile(join(dir, "llego-cerrada-1.txt"), "uno");
    await writeFile(join(dir, "llego-cerrada-2.txt"), "dos distinto");
    s = await e.abrir();
    await esperarCondicion("backlog encolado", async () => (await trabajos(s)).length === 2);
  } finally { await e.cerrar(); }
});

test("carpeta que desaparece: «desconectada» con un solo aviso y se retoma al volver", async () => {
  const e = await entorno();
  try {
    const s = await e.abrir();
    const ana = await e.usuario(s, "ana", "admin");
    const dir = await e.carpeta("disco-externo");
    const regla = await s.carpetas.crear(ana, form({ carpeta: dir }));
    const estado = () => s.carpetas.vigilante.estadoDe(regla.id)?.estado;
    await esperarCondicion("vigilando", async () => estado() === "vigilando");
    const ausente = `${dir}-ausente`;
    await rename(dir, ausente);
    await esperarCondicion("desconectada", async () => estado() === "desconectada");
    for (let i = 0; i < 8; i++) await s.carpetas.vigilante.tick();
    assert.equal((await eventos(s, regla.id)).filter((x) => x.tipo === "estado" && /desconectada/i.test(x.mensaje)).length, 1, "un solo aviso, sin bucle de errores");
    assert.match(s.carpetas.vigilante.estadoDe(regla.id)!.motivo ?? "", /no está disponible/);
    await rename(ausente, dir);
    await writeFile(join(dir, "vuelve.txt"), "al volver");
    await esperarCondicion("de nuevo vigilando", async () => estado() === "vigilando");
    await esperarCondicion("archivo procesado al volver", async () => (await trabajos(s)).length === 1);
  } finally { await e.cerrar(); }
});

test("invitado: solo dentro de las raíces permitidas o de su área; enlaces que escapan se rechazan; revocar la raíz detiene la regla", async () => {
  const e = await entorno();
  try {
    const s = await e.abrir();
    const admin = await e.usuario(s, "ana", "admin");
    const beto = await e.usuario(s, "beto", "guest");
    const ajena = await e.carpeta("ajena");
    const permitida = await e.carpeta("permitida");
    const sub = join(permitida, "sub"); await mkdir(sub);
    await assert.rejects(s.carpetas.crear(beto, form({ carpeta: ajena })), /administración|área/);
    await assert.rejects(s.carpetas.crear(beto, form({ carpeta: "relativa/x" })), /absoluta/);
    await assert.rejects(s.carpetas.crear(beto, form({ carpeta: `${permitida}/../ajena` })), /\.\./);
    const area = await s.carpetas.asegurarArea(beto);
    await symlink(ajena, join(area, "escape"));
    await assert.rejects(s.carpetas.crear(beto, form({ carpeta: join(area, "escape") })), /administración|área/, "un enlace desde su área hacia fuera no vale");
    const enArea = await s.carpetas.crear(beto, form({ carpeta: area, nombre: "area" }));
    assert.equal(enArea.carpeta, area);
    await assert.rejects(s.carpetas.guardarRaicesInvitados(beto, permitida), /administración/);
    await s.carpetas.guardarRaicesInvitados(admin, permitida);
    const regla = await s.carpetas.crear(beto, form({ carpeta: sub, nombre: "sub" }));
    await esperarCondicion("vigilando", async () => s.carpetas.vigilante.estadoDe(regla.id)?.estado === "vigilando");
    await s.carpetas.guardarRaicesInvitados(admin, ""); // la administración revoca
    await esperarCondicion("regla en error por permiso", async () => s.carpetas.vigilante.estadoDe(regla.id)?.estado === "error");
    assert.match(s.carpetas.vigilante.estadoDe(regla.id)!.motivo ?? "", /administración/);
    await writeFile(join(sub, "tras-revocar.txt"), "x");
    for (let i = 0; i < 6; i++) await s.carpetas.vigilante.tick();
    assert.equal((await trabajos(s)).length, 0, "una regla sin permiso no procesa nada");
    // La administración sí puede vigilar cualquier carpeta válida.
    assert.ok((await s.carpetas.crear(admin, form({ carpeta: ajena, nombre: "admin" }))).id);
  } finally { await e.cerrar(); }
});

test("cada regla es de su dueño: otro usuario (incluida la administración) no la ve, edita, pausa ni elimina", async () => {
  const e = await entorno();
  try {
    const s = await e.abrir();
    const ana = await e.usuario(s, "ana", "admin");
    const beto = await e.usuario(s, "beto", "guest");
    const dir = await e.carpeta();
    const regla = await s.carpetas.crear(ana, form({ carpeta: dir }));
    for (const intento of [() => s.carpetas.obtener(beto, regla.id), () => s.carpetas.editar(beto, regla.id, form({ carpeta: dir })), () => s.carpetas.activar(beto, regla.id, false), () => s.carpetas.eliminar(beto, regla.id), () => s.carpetas.eventosDe(beto, regla.id)]) {
      await assert.rejects(intento(), (x: { codigo?: string }) => x.codigo === "no_encontrado");
    }
    const betoRegla = await s.carpetas.crear(beto, form({ carpeta: await s.carpetas.asegurarArea(beto) }));
    await assert.rejects(s.carpetas.obtener(ana, betoRegla.id), (x: { codigo?: string }) => x.codigo === "no_encontrado", "ni la administración");
    assert.deepEqual((await s.carpetas.listar(beto)).map((r) => r.id), [betoRegla.id]);
    assert.equal((await s.carpetas.obtener(ana, regla.id)).activa, true);
    // Un flujo ajeno no se puede usar como destino.
    await crearAlmacenArchivo<{ id: string; ownerId: string; nombre: string; json: string; actualizadoEn: string }>(join(e.datos, "tablas"), "flujos-motion").insert({ id: "f-ana", ownerId: "ana", nombre: "Flujo de Ana", json: "{}", actualizadoEn: "" });
    await assert.rejects(s.carpetas.crear(beto, form({ carpeta: await s.carpetas.asegurarArea(beto), destino: "flujo", flujoId: "f-ana" })), /flujo/);
    assert.equal(TIPO_TRABAJO_FLUJO, TIPO_FLUJO);
    const conFlujo = await s.carpetas.crear(ana, form({ carpeta: dir, nombre: "con flujo", destino: "flujo", flujoId: "f-ana" }));
    await writeFile(join(dir, "para-flujo.txt"), "datos");
    const t = await esperarCondicion("trabajo del flujo", async () => (await trabajos(s)).find((x) => x.tipo === TIPO_FLUJO));
    assert.equal((t.parametros as { flujoId: string }).flujoId, "f-ana");
    assert.ok(conFlujo.id);
  } finally { await e.cerrar(); }
});

test("el límite por minuto retiene el resto y lo libera al pasar el minuto", async () => {
  let reloj = Date.now();
  const e = await entorno({ ahora: () => reloj });
  try {
    const s = await e.abrir();
    const ana = await e.usuario(s, "ana", "admin");
    const dir = await e.carpeta();
    for (const n of ["1", "2", "3", "4"]) await writeFile(join(dir, `f${n}.txt`), `contenido ${n}`);
    const regla = await s.carpetas.crear(ana, form({ carpeta: dir, maxPorMinuto: "2" }));
    await esperarCondicion("dos encolados", async () => { reloj += 100; return (await trabajos(s)).length === 2; });
    await esperarCondicion("aviso de límite", async () => { reloj += 100; return (await eventos(s, regla.id)).some((x) => /Límite de 2/.test(x.mensaje)); });
    for (let i = 0; i < 6; i++) { reloj += 100; await s.carpetas.vigilante.tick(); }
    assert.equal((await trabajos(s)).length, 2, "no pasa de 2 dentro del minuto");
    reloj += 61_000;
    await esperarCondicion("el resto se encola al pasar el minuto", async () => { reloj += 100; return (await trabajos(s)).length === 4; });
  } finally { await e.cerrar(); }
});

test("mover a «procesados»/«errores» al terminar el trabajo, sin sobrescribir; eliminar la regla no borra archivos", async () => {
  const e = await entorno();
  try {
    const s = await e.abrir();
    const ana = await e.usuario(s, "ana", "admin");
    const dir = await e.carpeta();
    await mkdir(join(dir, "procesados"));
    await writeFile(join(dir, "procesados", "ok.txt"), "ya había uno");
    await writeFile(join(dir, "ok.txt"), "bien");
    const regla = await s.carpetas.crear(ana, form({ carpeta: dir, moverProcesados: "1", moverErrores: "1" }));
    await esperarCondicion("ok.txt movido sin pisar", async () => existsSync(join(dir, "procesados", "ok-1.txt")) && !existsSync(join(dir, "ok.txt")));
    assert.equal(await readFile(join(dir, "procesados", "ok.txt"), "utf8"), "ya había uno", "no se sobrescribe");
    assert.equal(await readFile(join(dir, "procesados", "ok-1.txt"), "utf8"), "bien");
    // Fallo: el ejecutor lanza → «errores».
    const dir2 = await e.carpeta("entrada2");
    await writeFile(join(dir2, "mal.txt"), "mal");
    const r2 = await s.carpetas.crear(ana, form({ carpeta: dir2, nombre: "falla", parametros: '{"fallar":true}', moverErrores: "1" }));
    await esperarCondicion("mal.txt en errores", async () => existsSync(join(dir2, "errores", "mal.txt")));
    assert.ok((await eventos(s, r2.id)).some((x) => x.tipo === "fallido" && /falla de prueba/.test(x.mensaje)));
    // Eliminar reglas: los archivos siguen ahí y no se vuelve a procesar nada.
    await writeFile(join(dir, "queda.txt"), "queda");
    await s.carpetas.eliminar(ana, regla.id);
    await s.carpetas.eliminar(ana, r2.id);
    assert.equal(await readFile(join(dir, "queda.txt"), "utf8"), "queda");
    assert.ok(existsSync(join(dir2, "errores", "mal.txt")) && existsSync(join(dir, "procesados", "ok-1.txt")));
    assert.equal((await s.carpetas.eventos.list()).length, 0, "el historial se va con la regla");
  } finally { await e.cerrar(); }
});

test("tamaño máximo: el archivo grande se omite una sola vez; imágenes se registran como subida del dueño", async () => {
  const e = await entorno();
  try {
    const s = await e.abrir();
    const ana = await e.usuario(s, "ana", "admin");
    const dir = await e.carpeta();
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
    await writeFile(join(dir, "foto.png"), png);
    await writeFile(join(dir, "grande.txt"), Buffer.alloc(1_200_000, 65));
    const regla = await s.carpetas.crear(ana, form({ carpeta: dir, extension: [".png", ".txt"], maxMb: "1" }));
    const t = await esperarCondicion("png encolado", async () => (await trabajos(s)).find((x) => (x.parametros as { entrada?: { ext: string } }).entrada?.ext === "png"));
    const entrada = (t.parametros as { entrada: { subidaId: string; tipo: string } }).entrada;
    assert.equal(entrada.tipo, "imagen");
    assert.equal((await s.subidas.obtener(ana, entrada.subidaId)).ownerId, "ana");
    await esperarCondicion("omitido por tamaño", async () => (await eventos(s, regla.id)).some((x) => x.tipo === "omitido" && x.archivo === "grande.txt"));
    for (let i = 0; i < 5; i++) await s.carpetas.vigilante.tick();
    assert.equal((await eventos(s, regla.id)).filter((x) => x.tipo === "omitido").length, 1);
    assert.equal((await trabajos(s)).length, 1);
  } finally { await e.cerrar(); }
});

test("validación de reglas: parámetros, extensiones, tipos desconocidos y límites", async () => {
  const e = await entorno();
  try {
    const s = await e.abrir();
    const ana = await e.usuario(s, "ana", "admin");
    const dir = await e.carpeta();
    await assert.rejects(s.carpetas.crear(ana, form({ carpeta: dir, parametros: "{no json" })), /JSON/);
    await assert.rejects(s.carpetas.crear(ana, form({ carpeta: dir, parametros: '{"entrada":1}' })), /reservada/);
    await assert.rejects(s.carpetas.crear(ana, form({ carpeta: dir, extension: [".exe"] })), /no permitida/);
    await assert.rejects(s.carpetas.crear(ana, form({ carpeta: dir, tipoTrabajo: "no-existe" })), /No existe el tipo/);
    await assert.rejects(s.carpetas.crear(ana, form({ carpeta: dir, maxPorMinuto: "0" })), /por minuto/);
    await assert.rejects(s.carpetas.crear(ana, form({ carpeta: join(dir, "no-existe") })), /no existe/);
    await assert.rejects(s.carpetas.crear(ana, form({ carpeta: "\\\\servidor\\compartida" })), /UNC|red/);
    await assert.rejects(s.carpetas.crear(ana, form({ carpeta: "C:carpeta" })), /relativa/);
    assert.equal((await s.carpetas.listar(ana)).length, 0);
  } finally { await e.cerrar(); }
});

test("detener() no deja vigilantes vivos y no procesa más; arrancar de nuevo los recupera", async () => {
  const e = await entorno();
  try {
    const s = await e.abrir();
    const ana = await e.usuario(s, "ana", "admin");
    const dir = await e.carpeta();
    const regla = await s.carpetas.crear(ana, form({ carpeta: dir }));
    await esperarCondicion("watcher y temporizador activos", async () => { const v = s.carpetas.vigilante.vivos(); return v.watchers === 1 && v.temporizadores >= 1; });
    await s.trabajos.detener();
    assert.deepEqual(s.carpetas.vigilante.vivos(), { watchers: 0, temporizadores: 0 });
    await writeFile(join(dir, "tras-parar.txt"), "x");
    for (let i = 0; i < 5; i++) await s.carpetas.vigilante.tick();
    await new Promise((r) => setTimeout(r, 200)); // margen para detectar un temporizador olvidado (la comprobación real es vivos())
    assert.equal((await trabajos(s)).length, 0, "parado: no encola");
    assert.deepEqual(s.carpetas.vigilante.vivos(), { watchers: 0, temporizadores: 0 });
    const s2 = await e.abrir();
    await esperarCondicion("tras reabrir procesa lo pendiente", async () => (await trabajos(s2)).length === 1);
    assert.ok(regla.id);
  } finally { await e.cerrar(); }
});

test("baja de usuario: sus reglas desaparecen y sus archivos de la carpeta siguen", async () => {
  const e = await entorno();
  try {
    const s = await e.abrir();
    const ana = await e.usuario(s, "ana", "admin");
    const beto = await e.usuario(s, "beto", "guest");
    const area = await s.carpetas.asegurarArea(beto);
    await writeFile(join(area, "de-beto.txt"), "mío");
    await s.carpetas.crear(beto, form({ carpeta: area }));
    await esperarCondicion("procesado", async () => (await trabajos(s)).length === 1);
    await s.eliminarUsuario(ana, "beto", "borrar");
    assert.equal((await s.carpetas.reglas.list()).length, 0);
    assert.equal(await readFile(join(area, "de-beto.txt"), "utf8"), "mío", "los archivos de la carpeta no se borran");
  } finally { await e.cerrar(); }
});
