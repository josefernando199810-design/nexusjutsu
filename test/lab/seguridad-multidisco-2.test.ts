// Segunda revisión de seguridad del multidisco (M1, B1-B6). REAL: disco temporal, servidor HTTP y servicios reales. SIMULADO: volúmenes
// (huella inyectada), Windows (rutas D:\ en la función pura) y el control activo de la cola. Sin verificar: discos/unidades reales de Windows.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { constants } from "node:fs";
import { mkdir, mkdtemp, open, readFile, realpath, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { crearServicios } from "../../lib/lab/app/servicios.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { tablaRecursos } from "../../lib/lab/app/paginas/modelos.ts";
import { crearAlmacenArchivo } from "../../lib/lab/app/nucleo/almacen.ts";
import { crearTrabajos, ErrorTrabajo, type TrabajoFila } from "../../lib/lab/app/nucleo/trabajos.ts";
import { conGuardiaDeModelos } from "../../lib/lab/modelos/desconexion.ts";
import { crearServicioModelos } from "../../lib/lab/modelos/servicio.ts";
import { planCompartir } from "../../lib/lab/modelos/compartir-motores.ts";
import { crearGestorUbicaciones, MARCADOR, rutasSolapadas, sistemaArchivosReal, type UbicacionFila } from "../../lib/lab/modelos/ubicaciones.ts";
import type { HuellaVolumen } from "../../lib/lab/modelos/volumenes.ts";

const esPosix = process.platform !== "win32";
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function hasta<T>(f: () => Promise<T | null | undefined | false>, ms = 8000): Promise<T> {
  const fin = Date.now() + ms;
  for (;;) { const v = await f(); if (v) return v; if (Date.now() > fin) throw new Error("tiempo agotado"); await espera(20); }
}
function almacenMem<T extends { id: string }>() {
  const m = new Map<string, T>(); let n = 0;
  return {
    async list() { return [...m.values()].map((x) => ({ ...x })); },
    async get(id: string) { const x = m.get(id); return x ? { ...x } : null; },
    async insert(i: Omit<T, "id"> & { id?: string }) { const x = { ...i, id: i.id ?? `i${++n}` } as T; m.set(x.id, x); return { ...x }; },
    async update(id: string, p: Partial<Omit<T, "id">>) { const x = m.get(id); if (!x) return null; const y = { ...x, ...p } as T; m.set(id, y); return { ...y }; },
    async remove(id: string) { return m.delete(id); },
  };
}
const fuerte = (id: string): HuellaVolumen => ({ origen: "windows-serie", id, debil: false }) as HuellaVolumen;

// ---------- M1: fuga por disponibilidad() ----------
test("M1 HTTP: un invitado NO ve el disco ni el modelo del trabajo de otro en /cola, /recursos ni Motion; el trabajo de Ana sí queda pendiente con su motivo, visible solo para ella", async () => {
  const datos = await mkdtemp(join(tmpdir(), "nx-m1-"));
  const base = await realpath(await mkdtemp(join(tmpdir(), "nx-m1-d-")));
  const ssd = join(base, "ssd"); await mkdir(ssd);
  let soltar!: () => void; const bloqueo = new Promise<void>((r) => (soltar = r));
  let n = 0;
  const s = await crearServicios({ datos, motor: { cacheMs: 0 }, vigilarUbicaciones: false,
    ejecutores: () => ({ x: { disponible: async () => null, validar: (p: unknown) => p, ejecutar: async () => { if (n++ === 0) await bloqueo; return []; } } }) } as never);
  const srv = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  try {
    const reg = await s.ubicaciones.registrar({ ruta: ssd, tipo: "externa", etiqueta: "SSD Samsung de Ana", escribirMarcador: true });
    assert.ok(reg.ok);
    const rec = await tablaRecursos(s).insert({ ubicacionId: (reg as { ubicacion: { id: string } }).ubicacion.id, rutaRelativa: "loras/cara-de-ana-garcia.safetensors", nombreArchivo: "cara-de-ana-garcia.safetensors", name: "cara-de-ana-garcia.safetensors", inventory: "instalado", usage: "solo-manual" } as never);
    await s.modelosMultidisco.vigilante.tick();
    await rename(ssd, ssd + "-fuera");
    await s.modelosMultidisco.vigilante.tick(); // el disco ya se ve desconectado
    await s.sesiones.crearUsuario({ nombre: "ana", rol: "guest", contrasena: "contrasena-larga-1" });
    await s.sesiones.crearUsuario({ nombre: "beto", rol: "guest", contrasena: "contrasena-larga-1" });
    const ana = (await s.sesiones.listar()).find((u: { nombre: string }) => u.nombre === "ana")!;
    await s.trabajos.encolar({ id: ana.id, rol: "guest" }, { tipo: "x", titulo: "primero", parametros: {} });
    await espera(150);
    const t2 = await s.trabajos.encolar({ id: ana.id, rol: "guest" }, { tipo: "x", titulo: "con-modelo", parametros: { modeloId: rec.id } });
    const cookie = async (nombre: string) => `nx_sesion=${encodeURIComponent((await s.sesiones.entrar(nombre, "contrasena-larga-1")).token)}`;
    const cb = await cookie("beto"), ca = await cookie("ana");
    const ver = async (c: string, ruta: string) => (await fetch(url + ruta, { headers: { cookie: c } })).text();
    const SECRETOS = /SSD Samsung de Ana|cara-de-ana-garcia/;
    const rutas = ["/cola", "/recursos", "/motion-graphics"];
    let sondeos = 0; const comprobarReal = s.modelosMultidisco.gestor.comprobar; s.modelosMultidisco.gestor.comprobar = (async (...a: Parameters<typeof comprobarReal>) => { sondeos++; return comprobarReal(...a); }) as typeof comprobarReal;
    const antes = await Promise.all(rutas.map((r) => ver(cb, r)));
    assert.equal(sondeos, 0, "las pantallas públicas no lanzan comprobar() (cmd vol/PowerShell por unidad) en cada GET");
    antes.forEach((h, i) => assert.ok(!SECRETOS.test(h), `Beto ve datos de Ana en ${rutas[i]} (mientras el tipo está ocupado)`));
    soltar();
    const fila = await hasta(async () => { const x = await s.almacenes.trabajos.get(t2.id); return x && x.estado === "pendiente-validacion" ? x : null; });
    assert.match(fila.mensaje ?? "", /SSD Samsung de Ana/);
    assert.match(fila.mensaje ?? "", /cara-de-ana-garcia/);
    const despues = await Promise.all(rutas.map((r) => ver(cb, r)));
    despues.forEach((h, i) => assert.ok(!SECRETOS.test(h), `Beto ve datos de Ana en ${rutas[i]} (con su trabajo pendiente)`));
    assert.ok(!SECRETOS.test(JSON.stringify(await s.trabajos.disponibilidad())), "disponibilidad() pública sin datos ajenos");
    assert.equal((await s.trabajos.disponibilidad()).x, null, "el tipo no sale «no disponible» para todos por el trabajo de una persona");
    assert.match(await ver(ca, "/cola"), /SSD Samsung de Ana/, "Ana sí ve el motivo de su propio trabajo");
  } finally { soltar(); srv.closeAllConnections(); srv.close(); await s.trabajos.detener(); await rm(datos, { recursive: true, force: true }); await rm(base, { recursive: true, force: true }); }
});

test("M1 unidad: la guardia sin trabajo no consulta modelos ni revela nada; con trabajo sí da el motivo", async () => {
  let llamadas = 0;
  const g = { comprobar: async () => { llamadas++; return { ok: false as const, motivo: "El disco «SECRETO» no está conectado.", ubicacionId: "u", etiqueta: "SECRETO" }; }, clasificarFallo: async () => null,
    trabajoEnTurno: async () => ({ parametros: { modeloId: "m1" } }) };
  const ej = conGuardiaDeModelos({ disponible: async () => null as string | null, ejecutar: async () => [] }, "x", g as never);
  const disp = ej.disponible as unknown as (t?: { parametros: unknown }) => Promise<string | null>;
  assert.equal(await disp(), null);
  assert.equal(llamadas, 0, "sin trabajo no se comprueba nada (ni se mira la cola de otros)");
  assert.match((await disp({ parametros: { modeloId: "m1" } })) ?? "", /SECRETO/);
});

test("M1 frescura: con frescuraMs se reutiliza un sondeo reciente; por defecto (0) se sondea siempre antes de lanzar un trabajo (un disco recién desenchufado no cuenta como conectado)", async () => {
  const montar = (frescuraMs?: number) => {
    const c = { n: 0, t: 0 };
    const gestor = { plataforma: "linux" as NodeJS.Platform, listar: async () => [], comprobar: async () => { c.n++; return { estados: [], cambios: [], avisos: [] }; }, ultimoEstado: () => null, estados: () => new Map(), sondear: async () => ({}) };
    const sv = crearServicioModelos({ gestor: gestor as never, recursos: almacenMem() as never, vigilante: { ahora: () => c.t }, ...(frescuraMs === undefined ? {} : { frescuraMs }) });
    return { c, sv };
  };
  const a = montar(3000);
  await a.sv.comprobarModelos(["a"]); a.c.t += 1000; await a.sv.comprobarModelos(["a"]);
  assert.equal(a.c.n, 1, "dentro de la frescura no se vuelve a sondear");
  a.c.t += 4000; await a.sv.comprobarModelos(["a"]);
  assert.equal(a.c.n, 2);
  const b = montar();
  await b.sv.comprobarModelos(["a"]); b.c.t += 1; await b.sv.comprobarModelos(["a"]);
  assert.equal(b.c.n, 2, "por defecto siempre se vuelve a sondear");
});

// ---------- B1: ubicaciones anidadas y carpetas compartidas ----------
test("B1: no se registran ni reasocian ubicaciones anidadas (hija dentro de la madre, madre sobre la hija), pero sí hermanas con prefijo parecido", { skip: !esPosix }, async () => {
  const raiz = await realpath(await mkdtemp(join(tmpdir(), "nx-b1-")));
  try {
    await mkdir(join(raiz, "interna", "evaluar"), { recursive: true }); await mkdir(join(raiz, "interna2")); await mkdir(join(raiz, "otra"));
    const g = crearGestorUbicaciones({ almacen: almacenMem<UbicacionFila>() });
    const madre = await g.registrar({ ruta: join(raiz, "interna"), tipo: "interna", etiqueta: "Interna" });
    assert.ok(madre.ok);
    const hija = await g.registrar({ ruta: join(raiz, "interna", "evaluar"), tipo: "evaluacion", etiqueta: "Eval" });
    assert.ok(!hija.ok && /anidarse|dentro de la ubicación/.test(hija.motivo), "hija dentro de la madre");
    assert.ok((await g.registrar({ ruta: join(raiz, "interna2"), tipo: "externa", etiqueta: "Hermana" })).ok, "«interna2» no está dentro de «interna»");
    const otra = await g.registrar({ ruta: join(raiz, "otra"), tipo: "externa", etiqueta: "Otra" });
    assert.ok(otra.ok);
    const r = await g.reasociar((otra as { ubicacion: UbicacionFila }).ubicacion.id, join(raiz, "interna", "evaluar"), { forzar: true });
    assert.ok(!r.ok && /anidarse/.test(r.motivo), "reasociar dentro de otra");
    // Orden inverso: una carpeta que CONTIENE a una ya registrada.
    const g2 = crearGestorUbicaciones({ almacen: almacenMem<UbicacionFila>() });
    assert.ok((await g2.registrar({ ruta: join(raiz, "interna", "evaluar"), tipo: "evaluacion", etiqueta: "Eval" })).ok);
    const sup = await g2.registrar({ ruta: join(raiz, "interna"), tipo: "interna", etiqueta: "Madre" });
    assert.ok(!sup.ok && /anidarse|contiene|dentro/.test(sup.motivo), "madre sobre una hija ya registrada");
  } finally { await rm(raiz, { recursive: true, force: true }); }
});

test("B1 puro: rutasSolapadas en estilo Windows ignora mayúsculas y no confunde prefijos de nombre", () => {
  assert.equal(rutasSolapadas("D:\\Modelos", "d:\\modelos\\sub", "win32"), true);
  assert.equal(rutasSolapadas("D:\\Modelos\\sub", "d:\\MODELOS", "win32"), true);
  assert.equal(rutasSolapadas("D:\\Modelos", "D:\\Modelos2", "win32"), false);
  assert.equal(rutasSolapadas("/a/b", "/a/B/c", "linux"), false, "en Linux las mayúsculas cuentan");
});

test("B1: planCompartir avisa cuando una carpeta compartida contiene archivos rechazados o con registro dañado", () => {
  const u = { id: "u1", ruta: "/d/modelos", tipo: "interna", etiqueta: "Interna", prioridad: 10, soloLectura: false, uuid: null, volumen: null, firmaCarpeta: null, creadoEn: "", reasociada: null } as UbicacionFila;
  const est = { id: "u1", estado: "conectada" as const, motivo: null, ruta: u.ruta, avisos: [], comprobadaEn: "" };
  const reg = (id: string, rel: string, extra: Record<string, unknown> = {}) => ({ id, ubicacionId: "u1", rutaRelativa: rel, clase: "checkpoint", ...extra }) as never;
  const sinProblema = planCompartir([{ ubicacion: u, estado: est }], [reg("a", "ck/bueno.safetensors")], { plataforma: "linux" });
  assert.deepEqual(sinProblema.avisos, []);
  const plan = planCompartir([{ ubicacion: u, estado: est }], [reg("a", "ck/bueno.safetensors"), reg("b", "ck/malo.ckpt", { rechazado: true }), reg("c", "ck/roto.safetensors", { danado: true })], { plataforma: "linux" });
  assert.equal(plan.avisos.length, 1);
  assert.match(plan.avisos[0], /2 archivo\(s\) rechazado\(s\) o con registro dañado/);
  assert.match(plan.avisos[0], /se comparte por carpeta/);
});

// ---------- B2 ----------
test("B2: crearMarcador exige que el volumen actual de la ruta sea el registrado (otro disco con la misma ruta: no se escribe nada)", { skip: !esPosix }, async () => {
  const raiz = await realpath(await mkdtemp(join(tmpdir(), "nx-b2-")));
  try {
    await mkdir(join(raiz, "m"));
    let vol = "V1";
    const g = crearGestorUbicaciones({ almacen: almacenMem<UbicacionFila>(), volumen: async () => fuerte(vol) });
    const r = await g.registrar({ ruta: join(raiz, "m"), tipo: "externa", etiqueta: "Disco" });
    assert.ok(r.ok && r.ubicacion.uuid === null);
    vol = "V2"; // otro disco ocupa ahora la ruta
    const mal = await g.crearMarcador(r.ubicacion.id, true);
    assert.ok(!mal.ok && /volumen/.test(mal.motivo));
    assert.equal(await stat(join(raiz, "m", MARCADOR)).catch(() => null), null, "no se escribió el marcador en el disco equivocado");
    vol = "V1";
    assert.ok((await g.crearMarcador(r.ubicacion.id, true)).ok);
    assert.ok(await stat(join(raiz, "m", MARCADOR)));
  } finally { await rm(raiz, { recursive: true, force: true }); }
});

// ---------- B3 ----------
test("B3: leerTexto rechaza enlaces, archivos mayores que el máximo y tuberías; lee un marcador normal", { skip: !esPosix }, async () => {
  const raiz = await mkdtemp(join(tmpdir(), "nx-b3-"));
  try {
    const fs = sistemaArchivosReal();
    await writeFile(join(raiz, "ok.json"), "hola"); await writeFile(join(raiz, "grande.json"), "x".repeat(5000));
    await symlink(join(raiz, "ok.json"), join(raiz, "enlace.json"));
    assert.equal(await fs.leerTexto(join(raiz, "ok.json"), 4096), "hola");
    assert.equal(await fs.leerTexto(join(raiz, "no-existe.json"), 4096), null);
    await assert.rejects(fs.leerTexto(join(raiz, "grande.json"), 4096), /demasiado grande/);
    await assert.rejects(fs.leerTexto(join(raiz, "enlace.json"), 4096), /enlace/);
    assert.ok(spawnSync("mkfifo", [join(raiz, "tuberia.json")]).status === 0);
    await assert.rejects(Promise.race([fs.leerTexto(join(raiz, "tuberia.json"), 4096), espera(3000).then(() => { throw new Error("colgado"); })]), /regular/);
    assert.equal(typeof (constants.O_NOFOLLOW ?? 0), "number");
  } finally { await rm(raiz, { recursive: true, force: true }); }
});

// ---------- B4 ----------
test("B4: la reasociación automática por marcador exige también el mismo volumen fuerte; una copia del disco queda desconectada con aviso", { skip: !esPosix }, async () => {
  const raiz = await realpath(await mkdtemp(join(tmpdir(), "nx-b4-")));
  try {
    const A = join(raiz, "A"), B = join(raiz, "B");
    await mkdir(A);
    const volDe = new Map<string, string>([[A, "V1"], [B, "V2"]]);
    const g = crearGestorUbicaciones({ almacen: almacenMem<UbicacionFila>(), volumen: async (r) => fuerte(volDe.get(r) ?? "V9"), candidatas: async () => [B] });
    const r = await g.registrar({ ruta: A, tipo: "externa", etiqueta: "SSD", escribirMarcador: true });
    assert.ok(r.ok && r.ubicacion.uuid && r.ubicacion.volumen?.id === "V1");
    // «Copia»: la carpeta con el MISMO marcador aparece en B (otro volumen); A desaparece.
    await mkdir(B); await writeFile(join(B, MARCADOR), await readFile(join(A, MARCADOR), "utf8"));
    await rename(A, A + "-fuera");
    const c = await g.comprobar();
    assert.equal(c.estados[0].estado, "desconectada", "no se reasocia a una copia en otro volumen");
    assert.ok(c.avisos.some((a) => /posible copia del disco; reasócialo a mano/.test(a)), c.avisos.join("|"));
    assert.equal((await g.obtener(r.ubicacion.id))!.ruta, A);
    // Control: el mismo disco (mismo volumen) que cambia de ruta SÍ se reasocia sola.
    volDe.set(B, "V1");
    const c2 = await g.comprobar();
    assert.equal(c2.estados[0].estado, "conectada");
    assert.equal((await g.obtener(r.ubicacion.id))!.ruta, B);
  } finally { await rm(raiz, { recursive: true, force: true }); }
});

// ---------- B5 ----------
test("B5: el informe del flujo se lee como archivo regular y con tope de tamaño (una tubería no cuelga la página; uno enorme se descarta)", { skip: !esPosix }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-b5-"));
  const s = await crearServicios({ datos: dir, ejecutores: () => ({}), motor: { fetch: (async () => { throw new Error("sin red"); }) as never, exec: (async () => { throw new Error("sin binarios"); }) as never } } as never);
  await s.arrancar();
  const srv = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const fifos: string[] = [];
  try {
    const u = await s.sesiones.crearUsuario({ nombre: "ana", rol: "guest", contrasena: "contrasena-larga-1" });
    const { token } = await s.sesiones.entrar("ana", "contrasena-larga-1");
    const cookie = `nx_sesion=${token}`, csrf = (await s.sesiones.deToken(token))!.csrf;
    const g = await fetch(`${base}/motion-graphics/automatizacion/guardar`, { method: "POST", redirect: "manual", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf: csrf, descripcion: "Un cuento corto de un zorro con voz narrada", herramienta: "historias", nombre: "Flujo" }) });
    const flujoId = /\/flujo\/([\w-]+)/.exec(g.headers.get("location") ?? "")![1];
    const informe = (id: string) => JSON.stringify({ flujoId: id, nombre: "F", herramienta: "historias", publica: false, sinRender: null, avisos: ["Aviso BUENO"], nodos: [{ id: "voz", tipo: "voz", etiqueta: "Voz", estado: "bloqueado", detalle: "d" }] });
    const trabajo = async (cuando: string, preparar: (ruta: string) => Promise<void>) => {
      const t = await s.almacenes.trabajos.insert({ ownerId: u.id, tipo: "motion-flujo", titulo: "T", parametros: { flujoId }, estado: "completado", progreso: 1, etapa: null, mensaje: null,
        salidas: [{ nombre: "informe-flujo.json", mime: "application/json", bytes: 10 }], intentos: 1, queuedAt: cuando, iniciadoEn: cuando, terminadoEn: cuando, elementoId: null } as never);
      const d = join(dir, "salidas", u.id, t.id); await mkdir(d, { recursive: true });
      await preparar(join(d, "informe-flujo.json"));
    };
    const detalle = () => fetch(`${base}/motion-graphics/automatizacion/flujo/${flujoId}`, { headers: { cookie }, signal: AbortSignal.timeout(4000) }).then((r) => r.text());
    await trabajo("2026-12-01T10:00:00.000Z", (r) => writeFile(r, informe(flujoId)));
    assert.match(await detalle(), /Aviso BUENO/, "control: un informe normal se muestra");
    // Enorme: se descarta.
    await trabajo("2026-12-02T10:00:00.000Z", (r) => writeFile(r, informe(flujoId) + " ".repeat(1_000_100)));
    assert.ok(!(await detalle()).includes("Informe del último trabajo"), "informe > 1 MB: no se muestra");
    // Tubería (FIFO): el código anterior (stat + readFile) se quedaba colgado abriéndola.
    await trabajo("2026-12-03T10:00:00.000Z", async (r) => { assert.equal(spawnSync("mkfifo", [r]).status, 0); fifos.push(r); });
    assert.ok(!(await detalle()).includes("Informe del último trabajo"), "tubería: no se lee ni cuelga");
  } finally {
    for (const f of fifos) { try { const fh = await open(f, constants.O_WRONLY | constants.O_NONBLOCK); await fh.close(); } catch { /* sin lector */ } }
    srv.closeAllConnections(); srv.close(); await s.trabajos.detener(); await rm(dir, { recursive: true, force: true });
  }
});

// ---------- B6 ----------
function colaDePrueba(extra: { envolver?: (a: ReturnType<typeof crearAlmacenArchivo<TrabajoFila>>) => ReturnType<typeof crearAlmacenArchivo<TrabajoFila>> } = {}) {
  return mkdtemp(join(tmpdir(), "nx-b6-")).then((datos) => {
    const real = crearAlmacenArchivo<TrabajoFila>(join(datos, "cola"), "trabajos");
    return { datos, real, almacen: extra.envolver ? extra.envolver(real) : real };
  });
}
const dueno = { id: "u1", rol: "guest" as const };

test("B6: no se reinicia (ni se borra su carpeta) un trabajo que aún tiene control activo, aunque su estado ya sea «fallido»", async () => {
  const { datos, real } = await colaDePrueba();
  let soltarEj!: () => void; const gateEj = new Promise<void>((r) => (soltarEj = r));
  let soltarGate!: () => void; const gate = new Promise<void>((r) => (soltarGate = r));
  let aplicado!: () => void; const fueAplicado = new Promise<void>((r) => (aplicado = r));
  const almacen = { ...real, list: real.list.bind(real), get: real.get.bind(real), insert: real.insert.bind(real), remove: real.remove.bind(real),
    async update(id: string, p: Partial<TrabajoFila>) { const r = await real.update(id, p); if (p.estado === "fallido") { aplicado(); await gate; } return r; } } as typeof real;
  const cola = crearTrabajos({ almacen, dirSalidas: join(datos, "s"), ejecutores: { x: { disponible: async () => null, validar: (p) => p, ejecutar: async () => { await gateEj; throw new Error("fallo"); } } } });
  try {
    const t = await cola.encolar(dueno, { tipo: "x", titulo: "t", parametros: {} });
    await hasta(async () => (await real.get(t.id))?.estado === "ejecutando");
    const dir = join(datos, "s", "u1", t.id); await mkdir(dir, { recursive: true }); await writeFile(join(dir, "dato.txt"), "mío");
    soltarEj(); await fueAplicado; // estado «fallido» ya persistido, pero el control sigue activo
    assert.equal((await real.get(t.id))!.estado, "fallido");
    await assert.rejects(cola.reiniciar(dueno, t.id), (x: unknown) => x instanceof ErrorTrabajo && x.codigo === "estado" && /ejecutando/.test(x.message));
    assert.equal(await readFile(join(dir, "dato.txt"), "utf8"), "mío", "no se borró la carpeta del trabajo activo");
  } finally { soltarEj(); soltarGate(); await cola.detener(); await rm(datos, { recursive: true, force: true }); }
});

test("B6: si el estado cambia entre la comprobación y el borrado (reintentar + reiniciar casi a la vez), se vuelve a leer y no se borra nada", async () => {
  const { datos, real } = await colaDePrueba();
  const t0 = await real.insert({ ownerId: "u1", tipo: "x", titulo: "t", parametros: {}, estado: "fallido", progreso: null, etapa: null, mensaje: null, salidas: [], intentos: 1, queuedAt: "2026-12-04T00:00:00.000Z", iniciadoEn: null, terminadoEn: null, elementoId: null } as never);
  let lecturas = 0;
  const almacen = { ...real, list: real.list.bind(real), insert: real.insert.bind(real), update: real.update.bind(real), remove: real.remove.bind(real),
    async get(id: string) { const x = await real.get(id); lecturas++; return x && lecturas >= 2 ? { ...x, estado: "en-cola" } : x; } } as typeof real; // «reintentar» ganó la carrera
  const cola = crearTrabajos({ almacen, dirSalidas: join(datos, "s"), ejecutores: { x: { disponible: async () => "pausado", validar: (p) => p, ejecutar: async () => [] } } });
  try {
    const dir = join(datos, "s", "u1", t0.id); await mkdir(dir, { recursive: true }); await writeFile(join(dir, "dato.txt"), "mío");
    await assert.rejects(cola.reiniciar(dueno, t0.id), (x: unknown) => x instanceof ErrorTrabajo && x.codigo === "estado");
    assert.equal(await readFile(join(dir, "dato.txt"), "utf8"), "mío");
  } finally { await cola.detener(); await rm(datos, { recursive: true, force: true }); }
});


test("cmd.exe y powershell.exe se ejecutan por ruta absoluta de System32 (no se buscan en la carpeta de trabajo)", async () => {
  const { rutaProgramaSistema } = await import("../../lib/lab/modelos/volumenes.ts");
  assert.equal(rutaProgramaSistema("cmd.exe", "C:\\Windows"), "C:\\Windows\\System32\\cmd.exe");
  assert.equal(rutaProgramaSistema("powershell.exe", "C:\\Windows\\"), "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
  assert.equal(rutaProgramaSistema("cmd.exe", undefined), "cmd.exe", "sin SystemRoot se deja el nombre");
  assert.equal(rutaProgramaSistema("cmd.exe", "..\\malo"), "cmd.exe", "SystemRoot no absoluto: no se usa");
  assert.equal(rutaProgramaSistema("cmd.exe", "C:\\Win\"dows"), "cmd.exe", "caracteres peligrosos: no se usa");
  assert.equal(rutaProgramaSistema("otro.exe", "C:\\Windows"), "otro.exe");
});
