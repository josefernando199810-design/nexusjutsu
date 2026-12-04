// Pruebas del almacenamiento MULTIDISCO (lib/lab/modelos/{ubicaciones,volumenes,estado-modelo,descargas,desconexion,compartir-motores,lora-base}.ts).
// SIMULADO: Windows se simula desde Linux con un sistema de archivos falso (rutas D:\, E:\, F:\), una ejecución falsa de `vol` y un
// reloj/programador falsos; los archivos de modelo son cabeceras safetensors sintéticas mínimas en carpetas temporales reales
// (truncado real, enlaces simbólicos reales). Ningún comando real se ejecuta. Los discos reales y el PC con Windows quedan SIN verificar.
// Cifras de ejemplo del usuario (provisionales, no datos fijos): interna 115,01 GiB, SSD externo 233,65 GiB, evaluación 44,50 GiB.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, readdir, realpath, symlink, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearBloqueoDescargas, comprobarAntesDeDescargar, protegerDescarga, type EntornoDescargas } from "../../lib/lab/modelos/descargas.ts";
import { ErrorUbicacionDesconectada, clasificarFalloDeModelo, codigoDeDisco, conGuardiaDeModelos, idsDeParametros, reemplazarIds, type GuardiaModelos } from "../../lib/lab/modelos/desconexion.ts";
import { escribirExtraModelPaths, generarArgumentosForge, generarYamlComfy, planCompartir, tipoComfyDe, yamlDoble, type RegistroCompartible } from "../../lib/lab/modelos/compartir-motores.ts";
import { estadoDeRegistro, resolverModelo, verificarModelo, type RegistroModelo } from "../../lib/lab/modelos/estado-modelo.ts";
import { POLITICA_CONSERVACION, escanearInventario } from "../../lib/lab/modelos/inventario.ts";
import { compatibilidadFamilia, vistaLoraBase } from "../../lib/lab/modelos/lora-base.ts";
import {
  MARCADOR, crearGestorUbicaciones, crearVigilante, parsearMarcador, resolverDentroDeUbicacion, rutaRelativaSegura, sistemaArchivosReal,
  type AlmacenMin, type EstadoUbicacion, type SistemaArchivos, type UbicacionFila,
} from "../../lib/lab/modelos/ubicaciones.ts";
import { analizarSalidaGuid, analizarSalidaVol, obtenerIdVolumen, type EjecutarFijo } from "../../lib/lab/modelos/volumenes.ts";
import { dirTemporal, escribirSafetensors } from "./modelos-ayuda.ts";

const esPosix = process.platform !== "win32";
const UUID_A = "11111111-1111-4111-8111-111111111111";
const UUID_B = "22222222-2222-4222-8222-222222222222";

// ---------- Dobles ----------
function almacenMemoria<T extends { id: string }>(): AlmacenMin<T> {
  const m = new Map<string, T>();
  let n = 0;
  return {
    async list() { return [...m.values()].map((x) => structuredClone(x)); },
    async get(id) { const x = m.get(id); return x ? structuredClone(x) : null; },
    async insert(item) { const id = item.id ?? `x${++n}`; const x = { ...item, id } as T; m.set(id, x); return structuredClone(x); },
    async update(id, patch) { const x = m.get(id); if (!x) return null; const y = { ...x, ...patch } as T; m.set(id, y); return structuredClone(y); },
    async remove(id) { return m.delete(id); },
  };
}
const nr = (p: string) => p.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
/** Sistema de archivos falso de Windows: carpetas, archivos de texto, carpetas de solo lectura y sin permiso. */
function fsWindows(o: { dirs: string[]; archivos?: Record<string, string>; soloLectura?: string[]; sinPermiso?: string[] }) {
  const dirs = new Set(o.dirs.map(nr));
  const archivos = new Map(Object.entries(o.archivos ?? {}).map(([k, v]) => [nr(k), v]));
  const ro = new Set((o.soloLectura ?? []).map(nr));
  const sinPermiso = new Set((o.sinPermiso ?? []).map(nr));
  const escrituras: string[] = [];
  const fs: SistemaArchivos = {
    async estadoDir(r) { const k = nr(r); return sinPermiso.has(k) ? "permiso" : dirs.has(k) ? "ok" : "ausente"; },
    async leerTexto(r) { return archivos.get(nr(r)) ?? null; },
    async crearNuevo(r, t) {
      const k = nr(r);
      const carpeta = k.slice(0, k.lastIndexOf("\\"));
      if (ro.has(carpeta)) throw Object.assign(new Error("solo lectura"), { code: "EROFS" });
      if (archivos.has(k)) throw Object.assign(new Error("existe"), { code: "EEXIST" });
      archivos.set(k, t); escrituras.push(r);
    },
    async realpath(r) { if (dirs.has(nr(r)) || archivos.has(nr(r))) return r; throw Object.assign(new Error("no existe"), { code: "ENOENT" }); },
    async esDirectorio(r) { return dirs.has(nr(r)); },
    async identidad(r) { return dirs.has(nr(r)) ? { dev: nr(r).charCodeAt(0), ino: 1 } : null; },
    async espacio(r) { return dirs.has(nr(r)) ? { total: 233.65 * 2 ** 30, libre: 100 * 2 ** 30 } : null; },
  };
  return { fs, dirs, archivos, escrituras, sinPermiso };
}
/** `vol X:` falso: serie por letra. Registra cada llamada para comprobar que el comando es fijo. */
function volFalso(series: Record<string, string>) {
  const llamadas: { programa: string; args: readonly string[] }[] = [];
  const ejecutar: EjecutarFijo = async (programa, args) => {
    llamadas.push({ programa, args });
    const letra = String(args[args.length - 1]).replace(":", "");
    const serie = series[letra.toUpperCase()];
    return serie ? { stdout: ` Volume in drive ${letra} has no label.\r\n Volume Serial Number is ${serie}\r\n`, codigo: 0 } : { stdout: "", codigo: 1 };
  };
  return { ejecutar, llamadas };
}
const reloj = (inicio = Date.parse("2026-12-04T10:00:00Z")) => { let t = inicio; return { ahora: () => new Date(t), avanzar: (ms: number) => { t += ms; }, ms: () => t }; };
function gestorWin(fs: SistemaArchivos, series: Record<string, string>, extra: Partial<Parameters<typeof crearGestorUbicaciones>[0]> = {}) {
  const v = volFalso(series);
  const uuids = [UUID_A, UUID_B]; let ids = 0;
  const g = crearGestorUbicaciones({
    almacen: almacenMemoria<UbicacionFila>(), fs, plataforma: "win32", volumenDeps: { plataforma: "win32", ejecutar: v.ejecutar },
    uuid: () => uuids.shift() ?? "33333333-3333-4333-8333-333333333333", nuevoId: () => `ubi-${++ids}`, ahora: reloj().ahora,
    unidades: async () => ["C:", "D:", "E:", "F:"], ...extra,
  });
  return { g, v };
}

// ---------- Volúmenes ----------
test("volúmenes: Windows usa comandos FIJOS con letra validada (nada del usuario llega al comando); Linux usa stat().dev como huella débil", async () => {
  const v = volFalso({ E: "1A2B-3C4D" });
  const h = await obtenerIdVolumen("E:\\Modelos\\lora", { plataforma: "win32", ejecutar: v.ejecutar });
  assert.deepEqual(h, { origen: "windows-serie", id: "1A2B-3C4D", debil: false });
  assert.deepEqual(v.llamadas, [{ programa: "cmd.exe", args: ["/d", "/c", "vol", "E:"] }], "comando fijo sin shell, solo la letra validada");
  // Rutas que no son «letra:\»: no se ejecuta NADA.
  for (const mala of ["\\\\servidor\\share", "E:foo\\x; calc", "relativa", "1:\\x", "EE:\\x"]) {
    const w = volFalso({});
    assert.equal((await obtenerIdVolumen(mala, { plataforma: "win32", ejecutar: w.ejecutar })).id, null, mala);
    assert.equal(w.llamadas.length, 0, `no debe ejecutar nada para ${mala}`);
  }
  // Si `vol` falla, se prueba el GUID con PowerShell (también comando fijo).
  const llam: string[][] = [];
  const g = await obtenerIdVolumen("F:\\M", { plataforma: "win32", ejecutar: async (prog, args) => { llam.push([prog, ...args]); return prog === "cmd.exe" ? { stdout: "", codigo: 1 } : { stdout: "\\\\?\\Volume{0f8ddd8e-aaaa-4bbb-8ccc-0123456789ab}\\\r\n", codigo: 0 }; } });
  assert.deepEqual(g, { origen: "windows-guid", id: "0f8ddd8e-aaaa-4bbb-8ccc-0123456789ab", debil: false });
  assert.deepEqual(llam[1], ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "(Get-Volume -DriveLetter F).UniqueId"]);
  assert.equal(analizarSalidaVol("El número de serie del volumen es 9f3e-00AB"), "9F3E-00AB", "independiente del idioma");
  assert.equal(analizarSalidaGuid("basura"), null);
  const lin = await obtenerIdVolumen("/x", { plataforma: "linux", statDev: async () => 2049 });
  assert.deepEqual(lin, { origen: "dev", id: "2049", debil: true });
  assert.deepEqual(await obtenerIdVolumen("/x", { plataforma: "linux", statDev: async () => null }), { origen: "ninguna", id: null, debil: true });
});

// ---------- Marcador y registro ----------
test("marcador: se escribe SOLO al registrar con confirmación, nunca en solo lectura, nunca sobrescribe y es válido y acotado", async () => {
  const w = fsWindows({ dirs: ["C:\\", "E:\\", "E:\\Modelos", "D:\\Modelos", "D:\\Lectura", "E:\\Roto"], archivos: { "E:\\Roto\\.nexusjutsu-ubicacion.json": "{no es json" }, soloLectura: ["D:\\Lectura"] });
  const { g } = gestorWin(w.fs, { E: "1A2B-3C4D", D: "AAAA-0001" });
  // Sin confirmar: no se escribe nada.
  const sin = await g.registrar({ ruta: "D:\\Modelos", tipo: "interna", etiqueta: "Interno" });
  assert.ok(sin.ok && sin.ubicacion.uuid === null && !sin.marcadorEscrito && w.escrituras.length === 0, "sin confirmación no hay marcador");
  assert.match(sin.ok ? sin.avisos.join(" ") : "", /Sin marcador/);
  // Confirmado: marcador con UUID, etiqueta y fecha.
  const ok = await g.registrar({ ruta: "E:\\Modelos", tipo: "externa", etiqueta: "SSD externo", escribirMarcador: true });
  assert.ok(ok.ok && ok.marcadorEscrito && ok.ubicacion.uuid === UUID_A);
  assert.deepEqual(w.escrituras, ["E:\\Modelos\\.nexusjutsu-ubicacion.json"]);
  const mk = parsearMarcador(w.archivos.get(nr("E:\\Modelos\\.nexusjutsu-ubicacion.json")) ?? null);
  assert.equal(mk?.uuid, UUID_A); assert.equal(mk?.etiqueta, "SSD externo"); assert.match(mk?.creado ?? "", /^2026-12-04T/);
  assert.deepEqual(ok.ok && ok.ubicacion.volumen, { origen: "windows-serie", id: "1A2B-3C4D", debil: false });
  // Solo lectura: aunque se pida el marcador, NO se escribe y se usa la huella del volumen.
  const antes = w.escrituras.length;
  const ro = await g.registrar({ ruta: "D:\\Lectura", tipo: "evaluacion", etiqueta: "Evaluación", soloLectura: true, escribirMarcador: true });
  assert.ok(ro.ok && ro.ubicacion.uuid === null && !ro.marcadorEscrito && w.escrituras.length === antes, "el marcador no se escribe en solo lectura");
  assert.equal(ro.ok && ro.ubicacion.volumen?.id, "AAAA-0001");
  assert.equal((await g.crearMarcador(ro.ok ? ro.ubicacion.id : "", true)).ok, false, "tampoco con crearMarcador");
  // Un marcador ilegible existente no se toca ni se sobrescribe.
  const roto = await g.registrar({ ruta: "E:\\Roto", tipo: "externa", etiqueta: "Roto", escribirMarcador: true });
  assert.ok(roto.ok && roto.ubicacion.uuid === null && !roto.marcadorEscrito);
  assert.equal(w.archivos.get(nr("E:\\Roto\\.nexusjutsu-ubicacion.json")), "{no es json");
  // Crear marcador posterior: exige confirmación y no repite.
  assert.equal((await g.crearMarcador(sin.ok ? sin.ubicacion.id : "", false)).ok, false);
  assert.equal((await g.crearMarcador(sin.ok ? sin.ubicacion.id : "", true)).ok, true);
  assert.equal((await g.crearMarcador(sin.ok ? sin.ubicacion.id : "", true)).ok, false, "ya tiene marcador");
  // Duplicados y datos inválidos.
  assert.equal((await g.registrar({ ruta: "e:\\modelos", tipo: "externa", etiqueta: "otra vez" })).ok, false, "misma carpeta (mayúsculas distintas)");
  assert.equal((await g.registrar({ ruta: "E:\\Modelos", tipo: "rara", etiqueta: "x" })).ok, false);
  assert.equal((await g.registrar({ ruta: "\\\\srv\\share", tipo: "externa", etiqueta: "x" })).ok, false);
  assert.equal((await g.registrar({ ruta: "E:", tipo: "externa", etiqueta: "x" })).ok, false);
  assert.equal((await g.registrar({ ruta: "E:\\Modelos", tipo: "externa", etiqueta: "x\ny" })).ok, false);
  // parsearMarcador rechaza basura, uuid mal formado y tamaños absurdos.
  for (const m of [null, "", "[]", "{}", JSON.stringify({ version: 1, uuid: "no-uuid", etiqueta: "x", creado: "x" }), JSON.stringify({ version: 2, uuid: UUID_A, etiqueta: "x", creado: "x" }), JSON.stringify({ version: 1, uuid: UUID_A, etiqueta: "x".repeat(81), creado: "x" }), "x".repeat(5000)]) assert.equal(parsearMarcador(m), null);
});

// ---------- Cambio de letra ----------
test("una ubicación que cambia de letra (E: → F:) se reasocia sola por su marcador y se avisa; las rutas relativas siguen valiendo", async () => {
  const w = fsWindows({ dirs: ["C:\\", "D:\\", "E:\\", "E:\\Modelos", "E:\\Modelos\\loras"] });
  const { g } = gestorWin(w.fs, { E: "1A2B-3C4D", F: "1A2B-3C4D" });
  const r = await g.registrar({ ruta: "E:\\Modelos", tipo: "externa", etiqueta: "SSD externo", escribirMarcador: true });
  assert.ok(r.ok);
  const id = r.ok ? r.ubicacion.id : "";
  assert.equal((await g.comprobar()).estados[0].estado, "conectada");
  // Windows le da ahora la letra F: al disco (el marcador viaja con él); E: desaparece.
  w.dirs.delete(nr("E:\\Modelos")); w.dirs.delete(nr("E:\\Modelos\\loras")); w.dirs.delete(nr("E:\\"));
  const marcador = w.archivos.get(nr("E:\\Modelos\\.nexusjutsu-ubicacion.json"))!;
  w.archivos.delete(nr("E:\\Modelos\\.nexusjutsu-ubicacion.json"));
  w.dirs.add(nr("F:\\")); w.dirs.add(nr("F:\\Modelos")); w.dirs.add(nr("F:\\Modelos\\loras"));
  w.archivos.set(nr("F:\\Modelos\\.nexusjutsu-ubicacion.json"), marcador);
  w.archivos.set(nr("F:\\Modelos\\loras\\a.safetensors"), "x");
  const c = await g.comprobar();
  assert.equal(c.estados[0].estado, "conectada");
  assert.equal(c.estados[0].ruta, "F:\\Modelos");
  assert.match(c.avisos[0], /SSD externo.*F:\\Modelos.*antes E:\\Modelos.*marcador/);
  const u = (await g.obtener(id))!;
  assert.equal(u.ruta, "F:\\Modelos"); assert.deepEqual(u.reasociada && { de: u.reasociada.de, a: u.reasociada.a }, { de: "E:\\Modelos", a: "F:\\Modelos" });
  // Una referencia de modelo es (id de ubicación + ruta RELATIVA): sigue resolviendo tras el cambio de letra.
  const res = await resolverDentroDeUbicacion(u, "loras\\a.safetensors", w.fs, "win32");
  assert.ok(res.ok && res.absoluta === "F:\\Modelos\\loras\\a.safetensors");
  assert.equal(rutaRelativaSegura("loras/a.safetensors", "win32"), "loras\\a.safetensors");
});

test("otro disco con la misma letra NO se confunde con la ubicación (marcador distinto); sin permiso se distingue de desconectada", async () => {
  const w = fsWindows({ dirs: ["E:\\", "E:\\Modelos", "D:\\", "D:\\M"] });
  const { g } = gestorWin(w.fs, {});
  await g.registrar({ ruta: "E:\\Modelos", tipo: "externa", etiqueta: "SSD externo", escribirMarcador: true });
  const interno = await g.registrar({ ruta: "D:\\M", tipo: "interna", etiqueta: "Interno" });
  assert.ok(interno.ok);
  // Otro disco ocupa E:\Modelos con su propio marcador.
  w.archivos.set(nr("E:\\Modelos\\.nexusjutsu-ubicacion.json"), JSON.stringify({ version: 1, uuid: UUID_B, etiqueta: "Pendrive ajeno", creado: "2026-01-01T00:00:00Z" }));
  w.sinPermiso.add(nr("D:\\M"));
  const c = await g.comprobar();
  const porEtiqueta = new Map((await g.listar()).map((u) => [u.etiqueta, c.estados.find((e) => e.id === u.id)!]));
  assert.equal(porEtiqueta.get("SSD externo")?.estado, "desconectada");
  assert.match(porEtiqueta.get("SSD externo")?.motivo ?? "", /otra ubicación.*Pendrive ajeno/);
  assert.equal(porEtiqueta.get("Interno")?.estado, "sin-permiso");
  assert.deepEqual(c.cambios.map((x) => x.ahora).sort(), ["desconectada", "sin-permiso"]);
});

test("ubicación SIN marcador (solo lectura): se reasocia por el volumen FUERTE (y solo si coincide); con huella débil no se adivina", async () => {
  const w = fsWindows({ dirs: ["D:\\", "D:\\Eval"] });
  const series: Record<string, string> = { D: "AAAA-0001", F: "ZZZZ-9999" };
  const { g } = gestorWin(w.fs, series);
  const r = await g.registrar({ ruta: "D:\\Eval", tipo: "evaluacion", etiqueta: "Evaluación 44,50 GiB", soloLectura: true });
  assert.ok(r.ok && r.ubicacion.uuid === null && r.ubicacion.volumen?.id === "AAAA-0001");
  w.dirs.delete(nr("D:\\Eval")); w.dirs.delete(nr("D:\\"));
  w.dirs.add(nr("F:\\")); w.dirs.add(nr("F:\\Eval"));
  // F: es OTRO volumen: no se reasocia.
  let c = await g.comprobar();
  assert.equal(c.estados[0].estado, "desconectada"); assert.equal(c.avisos.length, 0);
  // El mismo volumen vuelve con otra letra: se reasocia y se avisa.
  series.F = "AAAA-0001";
  c = await g.comprobar();
  assert.equal(c.estados[0].estado, "conectada"); assert.equal(c.estados[0].ruta, "F:\\Eval"); assert.match(c.avisos[0], /Evaluación 44,50 GiB.*F:\\Eval.*volumen/);
  assert.equal((await g.comprobar()).cambios.length, 0, "sin cambios la segunda vez");
  // Huella débil (Linux, stat().dev): sin marcador no se reasocia aunque haya candidatas.
  if (!esPosix) return;
  const base = await realpath(await dirTemporal());
  await mkdir(join(base, "a"));
  const lin = crearGestorUbicaciones({ almacen: almacenMemoria<UbicacionFila>(), plataforma: "linux", candidatas: async () => [join(base, "b")] });
  const reg1 = await lin.registrar({ ruta: join(base, "a"), tipo: "externa", etiqueta: "Montaje" });
  assert.ok(reg1.ok && reg1.ubicacion.uuid === null && reg1.ubicacion.volumen?.debil === true);
  await (await import("node:fs/promises")).rename(join(base, "a"), join(base, "b"));
  const l = await lin.comprobar();
  assert.equal(l.estados[0].estado, "desconectada"); assert.equal(l.avisos.length, 0, "huella débil: no se adivina");
});

// ---------- Vigilante ----------
test("vigilancia periódica con reloj y sondeo FALSOS: detecta desconexión y conexión, no se solapa y se refresca antes de usar un modelo", async () => {
  const rel = reloj();
  let presente = true; let sondeos = 0;
  const estado = (): EstadoUbicacion => ({ id: "u1", estado: presente ? "conectada" : "desconectada", motivo: presente ? null : "El disco «SSD» no está conectado.", ruta: "E:\\M", avisos: [], comprobadaEn: rel.ahora().toISOString() });
  let antes: EstadoUbicacion["estado"] | null = null;
  let programado: (() => void) | null = null; let cancelado = 0;
  const avisos: string[] = [];
  const v = crearVigilante({
    comprobar: async () => { sondeos++; const e = estado(); const cambios = antes !== e.estado ? [{ id: "u1", antes, ahora: e.estado, aviso: e.motivo }] : []; antes = e.estado; return { estados: [e], cambios, avisos: [] }; },
    intervaloMs: 15_000, ahora: rel.ms, programar: (f, ms) => { assert.equal(ms, 15_000); programado = f; return () => { cancelado++; programado = null; }; },
    alCambiar: (r) => { avisos.push(r.cambios[0].ahora); },
  });
  assert.equal(v.activo, false); v.iniciar(); v.iniciar(); assert.equal(v.activo, true);
  programado!(); await v.tick(); // el temporizador falso dispara una comprobación
  assert.deepEqual(avisos, ["conectada"], "primer sondeo = primer estado conocido");
  // Frescura: dentro de 5 s no vuelve a sondear; pasado ese tiempo, sí.
  const n = sondeos;
  await v.asegurarFresco(5000); assert.equal(sondeos, n, "reciente: no se sondea");
  rel.avanzar(6000); presente = false;
  const r = await v.asegurarFresco(5000);
  assert.equal(sondeos, n + 1); assert.equal(r?.estados[0].estado, "desconectada");
  assert.deepEqual(avisos, ["conectada", "desconectada"]);
  // Sin solaparse: dos ticks simultáneos comparten una sola comprobación.
  const a = v.tick(), b = v.tick(); await Promise.all([a, b]); assert.equal(sondeos, n + 2);
  presente = true; await v.tick(); assert.deepEqual(avisos.slice(-1), ["conectada"], "reconexión detectada");
  v.detener(); assert.equal(cancelado, 1); assert.equal(v.activo, false);
  // Un sondeo que falla no mata el vigilante.
  const malo = crearVigilante({ comprobar: async () => { throw new Error("EIO"); } });
  assert.equal(await malo.tick(), null); assert.equal(malo.errores, 1);
});

// ---------- Estados de modelo ----------
const ubic = (id: string, tipo: UbicacionFila["tipo"], prioridad: number, extra: Partial<UbicacionFila> = {}): UbicacionFila => ({
  id, ruta: id === "ssd" ? "E:\\Modelos" : "D:\\Modelos", tipo, etiqueta: id === "ssd" ? "SSD externo" : "Interno", prioridad, soloLectura: false, uuid: null, volumen: null, firmaCarpeta: null, creadoEn: "x", reasociada: null, ...extra,
});
const est = (id: string, estado: EstadoUbicacion["estado"]): EstadoUbicacion => ({ id, estado, motivo: null, ruta: "x", avisos: [], comprobadaEn: "x" });
const reg = (id: string, ubicacionId: string | null, extra: Partial<RegistroModelo> = {}): RegistroModelo & { clase?: string; familiaId?: string | null } => ({ id, nombreArchivo: `${id}.safetensors`, ubicacionId, rutaRelativa: `${id}.safetensors`, sizeBytes: 1000, mtimeMs: 5, sha256Calculado: null, ...extra });

test("estados de modelo: disponible, desconectado, pendiente de verificar y dañado (reglas puras)", () => {
  const u = ubic("ssd", "externa", 20);
  assert.equal(estadoDeRegistro(reg("a", "ssd", { sha256Calculado: "h" }), u, est("ssd", "conectada")).estado, "disponible");
  const d = estadoDeRegistro(reg("a", "ssd", { sha256Calculado: "h" }), u, est("ssd", "desconectada"));
  assert.equal(d.estado, "desconectado"); assert.match(d.motivo ?? "", /disco «SSD externo» no está conectado/);
  assert.equal(estadoDeRegistro(reg("a", "ssd", { sha256Calculado: "h" }), u, est("ssd", "sin-permiso")).estado, "desconectado");
  assert.equal(estadoDeRegistro(reg("a", "ssd", { sha256Calculado: "h" }), undefined, undefined).estado, "desconectado", "ubicación quitada del registro");
  assert.equal(estadoDeRegistro(reg("a", "ssd"), u, est("ssd", "conectada")).estado, "pendiente-de-verificar", "nuevo sin hash");
  assert.equal(estadoDeRegistro(reg("a", "ssd", { sha256Calculado: "aa", sha256: "bb" }), u, est("ssd", "conectada")).estado, "danado", "hash distinto del registrado");
  assert.equal(estadoDeRegistro(reg("a", "ssd", { rechazado: "Cabecera no válida: truncado" }), u, est("ssd", "conectada")).estado, "danado");
  assert.equal(estadoDeRegistro(reg("a", "ssd", { rechazado: "Formato inseguro (.ckpt)" }), u, est("ssd", "conectada")).estado, "pendiente-de-verificar");
  assert.equal(estadoDeRegistro(reg("a", null, { sha256Calculado: "h" }), undefined, undefined).estado, "disponible", "carpetas heredadas (sin ubicación) no se desconectan");
  assert.equal(estadoDeRegistro(reg("a", "ssd", { sha256Calculado: "h", danado: "daño previo" }), u, est("ssd", "conectada")).estado, "danado");
});

test("verificación REAL de archivos: truncado → dañado; cambio de tamaño → pendiente; hash distinto → dañado; error de disco ≠ dañado; nada se modifica", async () => {
  if (!esPosix) return;
  const dir = await realpath(await dirTemporal());
  const t = (n: string) => ({ nombre: n, dtype: "F16", shape: [16, 16] });
  await escribirSafetensors(join(dir, "bueno.safetensors"), [t("a.weight"), t("b.weight")]);
  await escribirSafetensors(join(dir, "truncado.safetensors"), [t("a.weight"), t("b.weight")]);
  const tamTrunc = (await readFile(join(dir, "truncado.safetensors"))).length;
  await truncate(join(dir, "truncado.safetensors"), tamTrunc - 100); // corta los datos de los tensores
  const u = ubic("int", "interna", 10, { ruta: dir });
  const fs = sistemaArchivosReal();
  const ver = async (id: string, extra: Partial<RegistroModelo> = {}, conHash = false) => {
    const b = await readFile(join(dir, `${id}.safetensors`));
    return verificarModelo({ id, ubicacionId: "int", rutaRelativa: `${id}.safetensors`, sizeBytes: b.length, mtimeMs: (await import("node:fs/promises").then((m) => m.stat(join(dir, `${id}.safetensors`)))).mtimeMs, sha256Calculado: null, ...extra }, { ubicacion: u, fs, plataforma: "linux", conHash });
  };
  const bueno = await ver("bueno");
  assert.equal(bueno.estado, "pendiente-de-verificar"); assert.match(bueno.motivo ?? "", /SHA-256/);
  const trunc = await ver("truncado");
  assert.equal(trunc.estado, "danado"); assert.match(trunc.motivo ?? "", /truncado/i); assert.match(trunc.parche.danado ?? "", /truncado/i);
  // Con hash: coincide → disponible; cambia el contenido → dañado.
  const conH = await ver("bueno", {}, true);
  assert.equal(conH.estado, "disponible"); assert.match(conH.parche.sha256Calculado ?? "", /^[0-9a-f]{64}$/);
  const mal = await ver("bueno", { sha256Calculado: "0".repeat(64) }, true);
  assert.equal(mal.estado, "danado"); assert.match(mal.motivo ?? "", /no coincide/);
  // Tamaño/fecha distintos sin hash → pendiente (no dañado).
  const camb = await ver("bueno", { sizeBytes: 12345, sha256Calculado: "a".repeat(64) });
  assert.equal(camb.estado, "pendiente-de-verificar"); assert.match(camb.motivo ?? "", /Cambió el tamaño o la fecha/);
  // Archivo que ya no está con la ubicación conectada → faltante (no dañado).
  assert.equal((await verificarModelo({ id: "x", ubicacionId: "int", rutaRelativa: "no-esta.safetensors", sizeBytes: 1, sha256Calculado: null }, { ubicacion: u, fs, plataforma: "linux" })).estado, "faltante");
  // Un EIO al leer es desconexión, no daño.
  const eio = await verificarModelo({ id: "bueno", ubicacionId: "int", rutaRelativa: "bueno.safetensors", sizeBytes: 1, sha256Calculado: null }, { ubicacion: u, fs, plataforma: "linux", stat: async () => { throw Object.assign(new Error("Input/output error"), { code: "EIO" }); } });
  assert.equal(eio.estado, "desconectado"); assert.equal(eio.desconexion, true); assert.equal(eio.parche.danado, null);
  assert.equal((await readdir(dir)).sort().join(), "bueno.safetensors,truncado.safetensors", "no se creó, movió ni borró nada");
});

// ---------- Resolución ----------
test("resolverModelo: interna primero si hay copia idéntica por hash; sin el SSD usa la copia interna; sin copia da el motivo del disco", () => {
  const interna = ubic("int", "interna", 10), ssd = ubic("ssd", "externa", 20);
  const H = "a".repeat(64);
  const ext = reg("ext", "ssd", { sha256Calculado: H });
  const int = reg("int1", "int", { sha256Calculado: H });
  const solo = reg("solo", "ssd", { sha256Calculado: "b".repeat(64) });
  const otroTam = reg("otro", "int", { sha256Calculado: H, sizeBytes: 999 });
  const registros = [ext, int, solo, otroTam];
  const con = new Map([["int", est("int", "conectada")], ["ssd", est("ssd", "conectada")]]);
  // Todo conectado: pedir la copia del SSD devuelve la interna (prioridad 10 < 20) porque es idéntica.
  const a = resolverModelo("ext", { registros, ubicaciones: [interna, ssd], estados: con, plataforma: "win32" });
  assert.ok(a.ok && a.registro.id === "int1" && a.esCopia && a.rutaAbsoluta === "D:\\Modelos\\int1.safetensors");
  assert.match(a.ok ? a.avisos.join(" ") : "", /mayor prioridad/);
  // Sin SSD: la interna sigue sirviendo y se avisa por qué.
  const sinSsd = new Map([["int", est("int", "conectada")], ["ssd", est("ssd", "desconectada")]]);
  const b = resolverModelo("ext", { registros, ubicaciones: [interna, ssd], estados: sinSsd, plataforma: "win32" });
  assert.ok(b.ok && b.registro.id === "int1" && b.esCopia);
  // Un modelo que solo existe en el SSD y el SSD no está: motivo claro, sin copia equivalente (otro tamaño no cuenta).
  const c = resolverModelo("solo", { registros, ubicaciones: [interna, ssd], estados: sinSsd, plataforma: "win32" });
  assert.ok(!c.ok && c.estado === "desconectado" && /disco «SSD externo» no está conectado/.test(c.motivo) && c.ubicacionEtiqueta === "SSD externo");
  // Invierte prioridades: el SSD primero (prioridad configurable) y a igualdad gana la interna.
  const ssdPrimero = ubic("ssd", "externa", 1);
  assert.equal((resolverModelo("int1", { registros, ubicaciones: [interna, ssdPrimero], estados: con, plataforma: "win32" }) as { registro: { id: string } }).registro.id, "ext");
  const iguales = [ubic("int", "interna", 5), ubic("ssd", "externa", 5)];
  assert.equal((resolverModelo("ext", { registros, ubicaciones: iguales, estados: con, plataforma: "win32" }) as { registro: { id: string } }).registro.id, "int1", "a igualdad de prioridad, interna antes que externa");
  // Sin hash no hay copia equivalente.
  const sinH = [reg("p", "ssd"), reg("q", "int")];
  const d = resolverModelo("p", { registros: sinH, ubicaciones: [interna, ssd], estados: sinSsd, plataforma: "win32" });
  assert.ok(!d.ok && d.estado === "desconectado");
  assert.equal(resolverModelo("nada", { registros, ubicaciones: [], estados: new Map() }).ok, false);
});

// ---------- Descargas ----------
test("duplicados: por SHA-256 (también en discos desconectados, con aviso) y por nombre+tamaño (posible); bloqueo de descargas simultáneas", async () => {
  const H = "c".repeat(64);
  const registros: RegistroModelo[] = [
    reg("wan", "ssd", { nombreArchivo: "wan2.2_14b.safetensors", sizeBytes: 28_000, sha256Calculado: H }),
    reg("lora", "int", { nombreArchivo: "estilo.safetensors", sizeBytes: 500, sha256Calculado: null }),
    reg("viejo", "int", { nombreArchivo: "modelo.safetensors", sizeBytes: 700, sha256Calculado: "d".repeat(64) }),
  ];
  const env: EntornoDescargas = { registros, ubicaciones: [ubic("int", "interna", 10), ubic("ssd", "externa", 20)], estados: new Map([["int", est("int", "conectada")], ["ssd", est("ssd", "desconectada")]]) };
  const a = comprobarAntesDeDescargar({ nombre: "OTRO-NOMBRE.safetensors", tamano: 28_000, sha256: H.toUpperCase() }, env);
  assert.equal(a.accion, "ya-existe"); assert.equal(a.coincidencias[0].criterio, "sha256"); assert.equal(a.coincidencias[0].estadoUbicacion, "desconectada");
  assert.match(a.avisos.join(" "), /DESCONECTADA/); assert.match(a.mensaje, /SSD externo/);
  const b = comprobarAntesDeDescargar({ nombre: "C:\\descargas\\Estilo.safetensors", tamano: 500 }, env);
  assert.equal(b.accion, "posible-duplicado"); assert.equal(b.coincidencias[0].criterio, "nombre+tamano");
  assert.equal(comprobarAntesDeDescargar({ nombre: "estilo.safetensors", tamano: 501 }, env).accion, "descargar");
  assert.match(comprobarAntesDeDescargar({ nombre: "estilo.safetensors", tamano: 501 }, env).avisos.join(" "), /mismo nombre pero distinto tamaño/);
  // Mismo nombre y tamaño pero hash conocido DISTINTO ⇒ otra versión, no duplicado.
  const c = comprobarAntesDeDescargar({ nombre: "modelo.safetensors", tamano: 700, sha256: "e".repeat(64) }, env);
  assert.equal(c.accion, "descargar"); assert.match(c.avisos.join(" "), /otro SHA-256/);
  assert.equal(comprobarAntesDeDescargar({ nombre: "x", tamano: -1 }, env).accion, "descargar", "consulta inválida: informa, no rompe");
  assert.match(comprobarAntesDeDescargar({ nombre: "x", tamano: 1, sha256: "zz" }, env).mensaje, /SHA-256/);
  // Bloqueo: la segunda descarga del mismo archivo (mismo nombre o mismo hash) se rechaza mientras la primera siga; se libera siempre.
  const bloqueo = crearBloqueoDescargas();
  let soltar!: () => void;
  const larga = new Promise<void>((r) => { soltar = r; });
  let ejecuciones = 0;
  const p1 = protegerDescarga({ nombre: "nuevo.safetensors", tamano: 10, sha256: "f".repeat(64) }, { bloqueo, entorno: () => env }, async () => { ejecuciones++; await larga; return "ok"; });
  await new Promise((r) => setImmediate(r));
  const p2 = await protegerDescarga({ nombre: "NUEVO.safetensors", tamano: 10 }, { bloqueo, entorno: () => env }, async () => { ejecuciones++; return "no"; });
  assert.ok(!p2.ejecutada && p2.comprobacion.accion === "en-curso" && /en curso/.test(p2.comprobacion.mensaje));
  const p3 = await protegerDescarga({ nombre: "otro-nombre.safetensors", tamano: 10, sha256: "f".repeat(64) }, { bloqueo, entorno: () => env }, async () => "no");
  assert.ok(!p3.ejecutada && p3.comprobacion.accion === "en-curso", "el mismo hash bajo otro nombre también se bloquea");
  soltar(); assert.equal((await p1).ejecutada, true); assert.equal(ejecuciones, 1); assert.equal(bloqueo.activas, 0);
  // Un duplicado confirmado nunca se descarga; el posible solo con `forzar`; y la reserva se libera.
  assert.equal((await protegerDescarga({ nombre: "z", tamano: 28_000, sha256: H }, { bloqueo, entorno: () => env }, async () => "x")).ejecutada, false);
  assert.equal((await protegerDescarga({ nombre: "estilo.safetensors", tamano: 500 }, { bloqueo, entorno: () => env }, async () => "x")).ejecutada, false);
  assert.equal((await protegerDescarga({ nombre: "estilo.safetensors", tamano: 500 }, { bloqueo, entorno: () => env, forzar: true }, async () => "x")).ejecutada, true);
  assert.equal(bloqueo.activas, 0);
});

// ---------- Desconexión ----------
test("clasificación de errores de disco: ENOENT/EIO/ENODEV (Node, Python/ComfyUI, WinError) → «ubicación desconectada», no fallo del modelo ni dañado", async () => {
  assert.equal(codigoDeDisco(Object.assign(new Error("x"), { code: "EIO" })), "EIO");
  assert.equal(codigoDeDisco(new Error("OSError: [Errno 5] Input/output error: 'E:\\\\Modelos\\\\a.safetensors'")), "EIO");
  assert.equal(codigoDeDisco(new Error("FileNotFoundError: [Errno 2] No such file or directory")), "ENOENT");
  assert.equal(codigoDeDisco(new Error("[WinError 21] El dispositivo no está listo")), "ENODEV");
  assert.equal(codigoDeDisco(new Error("CUDA out of memory")), null);
  assert.equal(codigoDeDisco("ENODEV: no such device"), "ENODEV");
  const ssd = ubic("ssd", "externa", 20), int = ubic("int", "interna", 10);
  const sondear = (cae: string) => async (u: UbicacionFila) => est(u.id, u.id === cae ? "desconectada" : "conectada");
  const c = await clasificarFalloDeModelo(new Error("[Errno 2] No such file or directory: 'E:\\\\Modelos\\\\a.safetensors'"), [int, ssd], sondear("ssd"));
  assert.equal(c.clase, "ubicacion-desconectada"); assert.match(c.clase === "ubicacion-desconectada" ? c.mensaje : "", /disco «SSD externo» no está conectado.*no está dañado/);
  // ENOENT con todos los discos conectados = archivo realmente ausente (fallo normal).
  const d = await clasificarFalloDeModelo(new Error("[Errno 2] No such file or directory"), [int, ssd], sondear("ninguno"));
  assert.equal(d.clase, "otro");
  assert.match(d.clase === "otro" ? (d.nota ?? "") : "", /no existe aunque los discos siguen conectados/);
  // Sin contexto de trabajo (gancho global): un ENOENT solo cuenta si cita la ruta de la ubicación desconectada.
  const e = await clasificarFalloDeModelo(new Error("[Errno 2] No such file or directory: 'D:\\\\otra\\\\cosa'"), [int, ssd], sondear("ssd"), { exigirRutaEnENOENT: true });
  assert.equal(e.clase, "otro");
  const f = await clasificarFalloDeModelo(new Error("[Errno 2] No such file or directory: 'E:\\\\Modelos\\\\x'"), [int, ssd], sondear("ssd"), { exigirRutaEnENOENT: true });
  assert.equal(f.clase, "ubicacion-desconectada");
  assert.equal((await clasificarFalloDeModelo(new Error("otra cosa"), [ssd], sondear("ssd"))).clase, "otro");
});

test("guardia de modelos en ejecutores: pendiente con motivo antes de lanzar, sustitución por copia idéntica y ENOENT a mitad → «ubicación desconectada»", async () => {
  let ejecutado: unknown = null;
  let falla: Error | null = null;
  const base = { async disponible() { return null as string | null; }, validar: (p: unknown) => p, async ejecutar(t: { parametros: unknown }, _c: unknown) { ejecutado = t.parametros; if (falla) throw falla; return ["salida"]; } };
  let estado: "ok" | "sin-ssd" | "copia" = "sin-ssd";
  const g: GuardiaModelos = {
    comprobar: async (ids) => estado === "sin-ssd" ? { ok: false, motivo: "El disco «SSD externo» no está conectado. Modelo necesario: «wan.safetensors». Conéctalo y reintenta el trabajo.", ubicacionId: "ssd", etiqueta: "SSD externo" }
      : { ok: true, sustituciones: estado === "copia" ? new Map(ids.map((i) => [i, `${i}-int`])) : new Map(), avisos: estado === "copia" ? ["Se usa la copia interna."] : [] },
    clasificarFallo: async (e) => (/Errno 5/.test((e as Error).message) ? new ErrorUbicacionDesconectada("Ubicación desconectada: el disco «SSD externo» no está conectado (error EIO).", { ubicacionId: "ssd", etiqueta: "SSD externo", codigo: "EIO" }) : null),
  };
  const ej = conGuardiaDeModelos(base, "crear-video", g);
  const disp = ej.disponible as unknown as (t?: { parametros: unknown }) => Promise<string | null>;
  // 1) Antes de lanzar: el motivo sale de disponible() (la cola lo deja «pendiente-validacion», no fallido).
  assert.equal(await ej.disponible(), null, "sin trabajo (vista pública) no se revela ningún disco ni modelo");
  assert.match((await disp({ parametros: { modeloId: "wan", loras: [{ id: "l1", peso: 1 }] } })) ?? "", /disco «SSD externo» no está conectado/);
  assert.match((await disp({ parametros: { modeloId: "wan" } })) ?? "", /Conéctalo y reintenta/);
  assert.equal(await disp({ parametros: { prompt: "sin modelos" } }), null, "sin ids de modelo no interviene");
  // 2) Si aun así se llega a ejecutar: error tipado, el ejecutor real ni se llama.
  await assert.rejects(ej.ejecutar({ parametros: { modeloId: "wan" } } as never, {} as never), (e: Error) => e instanceof ErrorUbicacionDesconectada && /Ubicación desconectada/.test(e.message));
  assert.equal(ejecutado, null);
  // 3) Sustitución por copia idéntica (modelo y LoRA) sin tocar el trabajo guardado.
  estado = "copia";
  const original = { modeloId: "wan", loras: [{ id: "l1", peso: 0.8 }], prompt: "x" };
  await ej.ejecutar({ parametros: original } as never, {} as never);
  assert.deepEqual(ejecutado, { modeloId: "wan-int", loras: [{ id: "l1-int", peso: 0.8 }], prompt: "x" });
  assert.equal(original.modeloId, "wan", "los parámetros originales no se modifican");
  // 4) Error de disco a mitad de ejecución: se reclasifica; un error ajeno pasa tal cual.
  estado = "ok"; falla = new Error("[Errno 5] Input/output error");
  await assert.rejects(ej.ejecutar({ parametros: { modeloId: "wan" } } as never, {} as never), (e: Error) => e instanceof ErrorUbicacionDesconectada && e.codigo === "EIO" && e.etiqueta === "SSD externo");
  falla = new Error("CUDA out of memory");
  await assert.rejects(ej.ejecutar({ parametros: { modeloId: "wan" } } as never, {} as never), /CUDA out of memory/);
  assert.deepEqual(idsDeParametros({ modeloId: "a", loras: [{ id: "b" }, { id: "no valido!" }], otro: { modeloId: "c" } }), ["a", "b"]);
  assert.equal((reemplazarIds({ modeloId: "a" }, new Map())) !== null, true);
});

// ---------- Compartir con ComfyUI / Forge Neo ----------
/** Intérprete mínimo del YAML que genera Nexusjutsu: mapas de un nivel con escalares entre comillas dobles (con escapes). */
function parsearYamlSimple(texto: string): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  let sec: string | null = null;
  for (const l of texto.split("\n")) {
    if (!l.trim() || l.trimStart().startsWith("#")) continue;
    let m = /^([A-Za-z0-9_]+):$/.exec(l);
    if (m) { sec = m[1]; out[sec] = {}; continue; }
    m = /^ {2}([A-Za-z0-9_]+): "((?:[^"\\]|\\.)*)"$/.exec(l);
    assert.ok(m && sec, `línea no reconocida: ${l}`);
    out[sec!][m![1]] = m![2].replace(/\\(u[0-9a-f]{4}|.)/g, (_x, c: string) => (c === "n" ? "\n" : c === "\\" ? "\\" : c === '"' ? '"' : String.fromCharCode(parseInt(c.slice(1), 16))));
  }
  return out;
}
const regC = (id: string, ubicacionId: string, clase: string, rel: string, extra: Partial<RegistroCompartible> = {}): RegistroCompartible => ({ id, ubicacionId, clase, rutaRelativa: rel, sizeBytes: 10, nombreArchivo: rel.split("\\").pop(), sha256Calculado: id, ...extra });

test("ComfyUI: extra_model_paths.yaml solo con ubicaciones conectadas, rutas de Windows con espacios y «\\» bien escapadas, parseable (también con PyYAML si está)", async () => {
  const ssd = ubic("ssd", "externa", 20, { ruta: "E:\\Mis Modelos ñ\\IA \"x\"", etiqueta: "SSD externo (233,65 GiB)" });
  const int = ubic("int", "interna", 10, { ruta: "D:\\Modelos internos", etiqueta: "Interno" });
  const evalu = ubic("eva", "evaluacion", 30, { ruta: "F:\\Eval", etiqueta: "Evaluación" });
  const off = ubic("off", "externa", 25, { ruta: "G:\\Apagado", etiqueta: "Apagado" });
  const registros = [
    regC("c1", "ssd", "checkpoint", "ckpt\\sdxl.safetensors"), regC("l1", "ssd", "lora", "lora\\estilos\\a.safetensors"), regC("l2", "ssd", "lora", "lora\\b.safetensors"),
    regC("l3", "ssd", "lora", "lora\\estilos\\hondo\\c.safetensors"), regC("t1", "int", "codificador-texto", "text encoders\\umt5.safetensors"), regC("cv", "int", "codificador-texto", "clip_vision\\h.safetensors", { familiaId: "clip-vision-h" }),
    regC("v1", "int", "vae", "vae\\ae.safetensors"), regC("d1", "int", "modelo-video", "unet\\wan.gguf"), regC("n1", "int", "controlnet", "cn\\x.safetensors"), regC("u1", "int", "restaurador", "up\\x4.safetensors"),
    regC("w", "int", "workflow", "wf.json"), regC("rech", "int", "lora", "malo\\x.safetensors", { rechazado: "Formato inseguro" }), regC("e1", "eva", "lora", "e.safetensors"), regC("o1", "off", "vae", "v.safetensors"),
  ];
  const estados = [{ ubicacion: ssd, estado: est("ssd", "conectada") }, { ubicacion: int, estado: est("int", "conectada") }, { ubicacion: evalu, estado: est("eva", "conectada") }, { ubicacion: off, estado: est("off", "desconectada") }];
  const plan = planCompartir(estados, registros, { plataforma: "win32" });
  assert.deepEqual(plan.secciones.map((s) => s.ubicacion.id), ["int", "ssd"], "orden por prioridad; ni evaluación ni desconectadas");
  assert.deepEqual(plan.omitidas.map((o) => o.etiqueta).sort(), ["Apagado", "Evaluación"]);
  const sSsd = plan.secciones[1].carpetas;
  assert.deepEqual(sSsd.loras, ["E:\\Mis Modelos ñ\\IA \"x\"\\lora"], "las carpetas anidadas se colapsan en la superior");
  assert.deepEqual(sSsd.checkpoints, ["E:\\Mis Modelos ñ\\IA \"x\"\\ckpt"]);
  const sInt = plan.secciones[0].carpetas;
  assert.deepEqual(sInt.text_encoders, ["D:\\Modelos internos\\text encoders"]); assert.deepEqual(sInt.clip_vision, ["D:\\Modelos internos\\clip_vision"]);
  assert.deepEqual(sInt.diffusion_models, ["D:\\Modelos internos\\unet"]); assert.deepEqual(sInt.upscale_models, ["D:\\Modelos internos\\up"]); assert.deepEqual(sInt.controlnet, ["D:\\Modelos internos\\cn"]);
  assert.equal(sInt.loras, undefined, "un LoRA rechazado (pickle) no se comparte");
  assert.equal(plan.secciones.flatMap((s) => Object.values(s.carpetas).flat()).some((p) => p?.includes("wf")), false, "los workflows no son una carpeta de modelos");
  const yaml = generarYamlComfy(plan);
  assert.match(yaml, /D:\\\\Modelos internos\\\\text encoders/, "las barras invertidas van escapadas");
  assert.match(yaml, /\\"x\\"/, "las comillas van escapadas");
  assert.doesNotMatch(yaml, /Apagado|Evaluación\n/);
  const p = parsearYamlSimple(yaml);
  assert.equal(Object.keys(p).length, 2);
  const secInt = Object.entries(p).find(([k]) => k.includes("interno"))![1], secSsd = Object.entries(p).find(([k]) => k.includes("ssd"))![1];
  assert.equal(secInt.text_encoders, "D:\\Modelos internos\\text encoders");
  assert.equal(secSsd.loras, "E:\\Mis Modelos ñ\\IA \"x\"\\lora");
  assert.equal(secSsd.checkpoints.split("\n")[0], "E:\\Mis Modelos ñ\\IA \"x\"\\ckpt");
  // Varias carpetas del mismo tipo se separan con «\n» (una por línea, como lee ComfyUI: conf[x].split("\n")).
  const dos = generarYamlComfy({ secciones: [{ ubicacion: int, carpetas: { loras: ["D:\\a b", "D:\\c"] } }], omitidas: [], avisos: [] });
  assert.deepEqual(Object.values(parsearYamlSimple(dos))[0].loras.split("\n"), ["D:\\a b", "D:\\c"]);
  // Referencia real: PyYAML (la librería que usa ComfyUI) debe leer lo mismo, si hay python3 con yaml.
  const dir = await dirTemporal();
  await writeFile(join(dir, "extra_model_paths.yaml"), yaml);
  let py: Record<string, Record<string, string>> | null = null;
  try { py = JSON.parse(execFileSync("python3", ["-I", "-c", "import sys,yaml,json;print(json.dumps(yaml.safe_load(open(sys.argv[1],encoding='utf-8'))))", join(dir, "extra_model_paths.yaml")], { encoding: "utf8", timeout: 20000 })); } catch { py = null; }
  if (py) assert.deepEqual(py, p, "PyYAML interpreta exactamente lo mismo");
  assert.equal(yamlDoble("a\\b\"c\nd\u2028"), '"a\\\\b\\"c\\nd\\u2028"');
  assert.equal(tipoComfyDe({ clase: "audio" }), null);
  // Sin ninguna ubicación conectada el archivo es válido y vacío de secciones.
  assert.deepEqual(parsearYamlSimple(generarYamlComfy({ secciones: [], omitidas: [], avisos: [] })), {});
  // Con evaluación incluida a petición.
  assert.equal(planCompartir(estados, registros, { plataforma: "win32", incluirEvaluacion: true }).secciones.length, 3);
});

test("Forge Neo: argumentos verificados (--ckpt-dirs, --lora-dirs, --vae-dirs, --text-encoder-dirs) y el resto «sin verificar»; rutas peligrosas se omiten", () => {
  const u = ubic("ssd", "externa", 20, { ruta: "E:\\Mis Modelos" });
  const plan = planCompartir([{ ubicacion: u, estado: est("ssd", "conectada") }], [
    regC("c", "ssd", "checkpoint", "ck\\a.safetensors"), regC("l", "ssd", "lora", "lo\\b.safetensors"), regC("v", "ssd", "vae", "va\\c.safetensors"), regC("t", "ssd", "codificador-texto", "te\\d.safetensors"),
    regC("n", "ssd", "controlnet", "cn\\e.safetensors"), regC("m", "ssd", "modelo-imagen", "un\\f.safetensors"), regC("x", "ssd", "restaurador", "up\\g.safetensors"), regC("p", "ssd", "lora", "50%\\h.safetensors"),
  ], { plataforma: "win32" });
  const f = generarArgumentosForge(plan);
  assert.deepEqual(f.argumentos.map((a) => a.opcion).sort(), ["--ckpt-dirs", "--esrgan-models-path", "--lora-dirs", "--text-encoder-dirs", "--vae-dirs"]);
  assert.ok(f.argumentos.every((a) => a.verificado));
  assert.deepEqual(f.sinArgumento.map((x) => x.tipo).sort(), ["controlnet", "diffusion_models"]);
  assert.ok(f.sinArgumento.every((x) => /SIN VERIFICAR/.test(x.nota)));
  assert.match(f.lineaComandos, /--ckpt-dirs "E:\\Mis Modelos\\ck"/);
  assert.doesNotMatch(f.lineaComandos, /50%/); assert.match(f.avisos.join(" "), /50%/);
  assert.deepEqual(f.argumentos.find((a) => a.opcion === "--lora-dirs")!.valores, ["E:\\Mis Modelos\\lo"]);
});

test("escritura de extra_model_paths.yaml: exige confirmación; nunca sobrescribe sin copia .bak (y nunca pisa una .bak anterior); no sigue enlaces; exige ComfyUI", async () => {
  if (!esPosix) return;
  const dir = await realpath(await dirTemporal());
  await writeFile(join(dir, "main.py"), "# comfy");
  const yaml1 = "# uno\n", yaml2 = "# dos\n", yaml3 = "# tres\n";
  const base = { carpetaComfy: dir, plataforma: "linux" as const };
  // Sin confirmar: no pasa nada.
  assert.equal((await escribirExtraModelPaths({ ...base, contenido: yaml1, confirmado: false })).ok, false);
  assert.deepEqual((await readdir(dir)).sort(), ["main.py"]);
  // Primera escritura: crea sin copia.
  const a = await escribirExtraModelPaths({ ...base, contenido: yaml1, confirmado: true });
  assert.ok(a.ok && a.creado && a.copia === null); assert.equal(await readFile(join(dir, "extra_model_paths.yaml"), "utf8"), yaml1);
  // Archivo del usuario existente: se copia a .bak ANTES de escribir.
  await writeFile(join(dir, "extra_model_paths.yaml"), "# MÍO, del usuario\nmi_seccion:\n  loras: x\n");
  const b = await escribirExtraModelPaths({ ...base, contenido: yaml2, confirmado: true });
  assert.ok(b.ok && !b.creado && b.copia === join(dir, "extra_model_paths.yaml.bak"));
  assert.equal(await readFile(join(dir, "extra_model_paths.yaml.bak"), "utf8"), "# MÍO, del usuario\nmi_seccion:\n  loras: x\n", "la copia conserva lo del usuario");
  assert.equal(await readFile(join(dir, "extra_model_paths.yaml"), "utf8"), yaml2);
  // Otra vez con contenido distinto: la .bak anterior NO se pisa; se crea otra con fecha.
  const c = await escribirExtraModelPaths({ ...base, contenido: yaml3, confirmado: true, ahora: () => new Date("2026-12-04T11:22:33Z") });
  assert.ok(c.ok && c.copia?.includes(".bak.20261204112233"));
  assert.equal(await readFile(join(dir, "extra_model_paths.yaml.bak"), "utf8"), "# MÍO, del usuario\nmi_seccion:\n  loras: x\n", "la primera copia sigue intacta");
  assert.equal(await readFile(c.ok && c.copia ? c.copia : "", "utf8"), yaml2);
  // Mismo contenido: no se toca nada.
  const d = await escribirExtraModelPaths({ ...base, contenido: yaml3, confirmado: true });
  assert.ok(d.ok && d.sinCambios);
  // Destino que es un enlace simbólico: se niega.
  const dir2 = await realpath(await dirTemporal());
  await writeFile(join(dir2, "main.py"), "");
  await writeFile(join(dir2, "ajeno.txt"), "no tocar");
  await symlink(join(dir2, "ajeno.txt"), join(dir2, "extra_model_paths.yaml"));
  const e = await escribirExtraModelPaths({ carpetaComfy: dir2, plataforma: "linux", contenido: yaml1, confirmado: true });
  assert.ok(!e.ok && /enlace/.test(e.motivo)); assert.equal(await readFile(join(dir2, "ajeno.txt"), "utf8"), "no tocar");
  // Carpeta sin main.py, relativa, inexistente: se rechazan.
  const dir3 = await realpath(await dirTemporal());
  assert.match((await escribirExtraModelPaths({ carpetaComfy: dir3, plataforma: "linux", contenido: yaml1, confirmado: true }) as { motivo: string }).motivo, /main\.py/);
  assert.equal((await escribirExtraModelPaths({ carpetaComfy: dir3, plataforma: "linux", contenido: yaml1, confirmado: true, exigirComfy: false })).ok, true);
  assert.equal((await escribirExtraModelPaths({ carpetaComfy: "relativa", plataforma: "linux", contenido: yaml1, confirmado: true })).ok, false);
  assert.equal((await escribirExtraModelPaths({ carpetaComfy: join(dir3, "no-existe"), plataforma: "linux", contenido: yaml1, confirmado: true })).ok, false);
  // Si la copia de seguridad falla, no se escribe nada.
  const io = { tipoDe: async (r: string) => (r.endsWith("main.py") ? "archivo" as const : r.endsWith(".yaml") ? "archivo" as const : "carpeta" as const), leer: async () => "viejo", copiarSinSobrescribir: async () => { throw Object.assign(new Error("disco lleno"), { code: "ENOSPC" }); }, escribirAtomico: async () => { throw new Error("no debía escribir"); } };
  const f = await escribirExtraModelPaths({ carpetaComfy: "/x/comfy", plataforma: "linux", contenido: "nuevo", confirmado: true, io });
  assert.ok(!f.ok && /copia de seguridad/.test(f.motivo));
});

// ---------- LoRA ↔ base ----------
test("vista LoRA ↔ base: avisa si un LoRA no tiene base en NINGUNA ubicación (conectada o no); nunca propone borrar; la política de conservación es explícita", () => {
  const ubics = [ubic("int", "interna", 10), ubic("ssd", "externa", 20)];
  const estados = new Map([["int", est("int", "conectada")], ["ssd", est("ssd", "desconectada")]]);
  const R = (id: string, ubicacionId: string, clase: string, familiaId: string | null, extra: Partial<RegistroModelo> = {}) => ({ ...reg(id, ubicacionId, { sha256Calculado: id, ...extra }), clase, familiaId, familiaEtiqueta: familiaId ?? undefined });
  const registros = [
    R("lx", "int", "lora", "sdxl"), R("lf", "int", "lora", "flux1"), R("lw", "int", "lora", "wan2.1"), R("lp", "int", "lora", "sdxl-pony"), R("lz", "int", "lora", null), R("lq", "int", "lora", "qwen-image"),
    R("bx", "int", "checkpoint", "sdxl"), R("bf", "ssd", "modelo-imagen", "flux1"), R("bw", "ssd", "modelo-video", "wan"), R("bq", "int", "modelo-imagen", "qwen-image", { rechazado: "Formato inseguro" }),
  ];
  const v = new Map(vistaLoraBase(registros, ubics, estados).map((f) => [f.lora.id, f]));
  assert.equal(v.get("lx")?.estado, "con-base");
  assert.equal(v.get("lf")?.estado, "base-solo-desconectada"); assert.match(v.get("lf")?.aviso ?? "", /SSD externo/);
  assert.equal(v.get("lw")?.estado, "base-solo-desconectada", "wan genérico sirve para wan2.1");
  assert.equal(v.get("lp")?.estado, "base-parcial", "Pony con solo SDXL genérico: base parcial");
  assert.equal(v.get("lz")?.estado, "familia-desconocida");
  assert.equal(v.get("lq")?.estado, "sin-base"); assert.match(v.get("lq")?.aviso ?? "", /No lo borres/);
  assert.equal(compatibilidadFamilia("wan2.1", "wan2.2"), 0); assert.equal(compatibilidadFamilia("sdxl-pony", "sdxl-illustrious"), 0);
  for (const f of v.values()) assert.equal(Object.keys(f).sort().join(), "aviso,bases,estado,lora", "la vista no tiene ninguna acción destructiva");
  assert.match(POLITICA_CONSERVACION, /Nada se propone para borrar.*LoRA.*bases compatibles/);
});

// ---------- Enlaces simbólicos ----------
test("enlaces simbólicos: no se siguen fuera de la ubicación ni hacia OTRA ubicación; la ruta relativa no puede escapar", async () => {
  if (!esPosix) return;
  const base = await realpath(await dirTemporal());
  const A = join(base, "A"), B = join(base, "B"), fuera = join(base, "fuera");
  for (const d of [A, B, fuera]) await mkdir(d);
  const t = { nombre: "x.weight", dtype: "F16", shape: [2, 2] };
  await escribirSafetensors(join(fuera, "secreto.safetensors"), [t]);
  await escribirSafetensors(join(B, "de-b.safetensors"), [t]);
  await escribirSafetensors(join(A, "propio.safetensors"), [t]);
  await symlink(join(fuera, "secreto.safetensors"), join(A, "enlace-fuera.safetensors"));
  await symlink(fuera, join(A, "carpeta-fuera"));
  await symlink(join(B, "de-b.safetensors"), join(A, "enlace-a-otra-ubicacion.safetensors"));
  const inv = await escanearInventario({ raices: [A, B], hash: "ninguno" });
  assert.deepEqual(inv.entradas.map((e) => e.ruta.replace(base, "")).sort(), ["/A/propio.safetensors", "/B/de-b.safetensors"], "ningún archivo entra por un enlace");
  assert.equal(inv.omitidos.length, 3, "los tres enlaces se omiten con motivo");
  const u = ubic("a", "externa", 20, { ruta: A });
  const fs = sistemaArchivosReal();
  assert.ok((await resolverDentroDeUbicacion(u, "propio.safetensors", fs, "linux")).ok);
  for (const rel of ["enlace-fuera.safetensors", "carpeta-fuera/secreto.safetensors", "enlace-a-otra-ubicacion.safetensors"]) {
    const r = await resolverDentroDeUbicacion(u, rel, fs, "linux");
    assert.ok(!r.ok && /fuera de la ubicación/.test(r.motivo), rel);
  }
  for (const rel of ["../B/de-b.safetensors", "/etc/passwd", "a/../../x", "", "C:\\x", "a\0b"]) assert.equal(rutaRelativaSegura(rel, "linux"), null, JSON.stringify(rel));
  assert.ok(!(await resolverDentroDeUbicacion(u, "../B/de-b.safetensors", fs, "linux")).ok);
  assert.equal(await realpath(A), A);
  assert.equal((await readdir(A)).length, 4, "no se creó ni borró nada (1 modelo + 3 enlaces)");
  assert.equal(MARCADOR, ".nexusjutsu-ubicacion.json");
});
