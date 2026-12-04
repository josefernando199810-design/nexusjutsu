// Pruebas de la base de la aplicación de laboratorio: almacén en disco (REAL), sesiones (REAL, scrypt), cola persistente con
// reinicio (REAL en disco; ejecutor de prueba que escribe un archivo) y reglas HTTP comunes (servidor REAL en 127.0.0.1).
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearAlmacenArchivo, limpiarTemporales } from "../../lib/lab/app/nucleo/almacen.ts";
import { crearSesiones, type SesionFila, type UsuarioFila } from "../../lib/lab/app/nucleo/sesion.ts";
import { crearTrabajos, type Ejecutor, type TrabajoFila } from "../../lib/lab/app/nucleo/trabajos.ts";
import { detectarFormato } from "../../lib/lab/app/nucleo/subidas.ts";
import { crearServicios } from "../../lib/lab/app/servicios.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";

const tmp = (p = "nx-app-") => mkdtemp(join(tmpdir(), p));
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function hasta(cond: () => Promise<boolean>, ms = 5000) {
  const fin = Date.now() + ms;
  while (Date.now() < fin) { if (await cond()) return; await espera(20); }
  throw new Error("tiempo agotado esperando la condición");
}

test("almacén (REAL disco): CRUD persiste entre instancias; un temporal a medias no corrompe y se limpia", async () => {
  const dir = await tmp();
  const a = crearAlmacenArchivo<{ id: string; n: number }>(dir, "cosas");
  const x = await a.insert({ n: 1 });
  await a.update(x.id, { n: 2 });
  await a.insert({ id: "fijo", n: 3 });
  await assert.rejects(a.insert({ id: "fijo", n: 4 }), /Ya existe/);
  await writeFile(join(dir, "cosas.json.00000000-0000-0000-0000-000000000000.tmp"), "[{roto");
  const b = crearAlmacenArchivo<{ id: string; n: number }>(dir, "cosas");
  assert.deepEqual((await b.list()).map((f) => f.n).sort(), [2, 3]);
  assert.equal(await limpiarTemporales(dir), 1);
  assert.deepEqual((await readdir(dir)).sort(), ["cosas.json"]);
  assert.equal(await b.remove("fijo"), true);
  assert.equal(await b.remove("fijo"), false);
  // Las copias devueltas no alteran el almacén.
  const l = await b.list(); l[0].n = 99;
  assert.equal((await b.get(x.id))!.n, 2);
  assert.throws(() => crearAlmacenArchivo(dir, "../fuera"), /no válido/);
});

test("almacén (REAL disco): escrituras concurrentes se serializan sin perder ninguna", async () => {
  const a = crearAlmacenArchivo<{ id: string; i: number }>(await tmp(), "c");
  await Promise.all(Array.from({ length: 40 }, (_, i) => a.insert({ i })));
  assert.equal((await a.list()).length, 40);
});

test("almacén: un archivo dañado se detecta con un mensaje claro (no se sobrescribe en silencio)", async () => {
  const dir = await tmp();
  await writeFile(join(dir, "c.json"), "{no es una lista}");
  await assert.rejects(crearAlmacenArchivo(dir, "c").list());
  await writeFile(join(dir, "c.json"), JSON.stringify([{ sinId: 1 }]));
  await assert.rejects(crearAlmacenArchivo(dir, "c").list(), /dañada/);
});

test("sesiones (REAL scrypt): primer admin, entrar, token no guardado en claro, bloqueo y desactivación", async () => {
  const dir = await tmp();
  const usuarios = crearAlmacenArchivo<UsuarioFila>(dir, "usuarios");
  const sesionesA = crearAlmacenArchivo<SesionFila>(dir, "sesiones");
  const s = crearSesiones({ usuarios, sesiones: sesionesA });
  await assert.rejects(s.crearPrimerAdmin("admin", "corta"), /10 caracteres/);
  await s.crearPrimerAdmin("admin", "contrasena-larga");
  await assert.rejects(s.crearPrimerAdmin("otro", "contrasena-larga"), /ya existe/);
  await s.crearUsuario({ nombre: "ana", rol: "guest", contrasena: "otra-contrasena" });
  const { token } = await s.entrar("ana", "otra-contrasena");
  const enDisco = await readFile(join(dir, "sesiones.json"), "utf8");
  assert.ok(!enDisco.includes(token), "el token de la cookie no está en disco");
  assert.equal((await s.deToken(token))!.usuario.nombre, "ana");
  for (let i = 0; i < 5; i++) await assert.rejects(s.entrar("ana", "mal"), /incorrectos/);
  await assert.rejects(s.entrar("ana", "otra-contrasena"), /Demasiados intentos/);
  await s.cambiarActivo("ana", false);
  assert.equal(await s.deToken(token), null, "desactivar cierra sus sesiones");
  await assert.rejects(s.cambiarActivo("admin", false), /última cuenta de administración/);
  assert.equal(s.csrfValido("abc", "abc"), true);
  assert.equal(s.csrfValido("abc", "abd"), false);
  assert.equal(s.csrfValido("abc", undefined), false);
});

function ejecutorArchivo(opciones: { bloquear?: Promise<void>; disponible?: string | null } = {}): Ejecutor & { veces: number } {
  const e = {
    veces: 0,
    async disponible() { return opciones.disponible ?? null; },
    validar(p: unknown) { if (!p || typeof p !== "object") throw new Error("Parámetros no válidos."); return p; },
    async ejecutar(_t: TrabajoFila, c: { dir: string; senal: AbortSignal; progreso: (f: number | null, e?: string) => void }) {
      e.veces++;
      c.progreso(0.5, "Mitad");
      if (opciones.bloquear) await Promise.race([opciones.bloquear, new Promise((_, mal) => { if (c.senal.aborted) mal(new Error("abortado")); c.senal.addEventListener("abort", () => mal(new Error("abortado"))); })]);
      await writeFile(join(c.dir, "salida.txt"), "hecho");
      return [{ nombre: "salida.txt", mime: "text/plain", bytes: 5 }];
    },
  };
  return e;
}

test("cola (REAL disco): ejecuta, publica eventos, aísla usuarios y no simula lo no disponible", async () => {
  const dir = await tmp();
  const almacen = crearAlmacenArchivo<TrabajoFila>(dir, "trabajos");
  const eventos: string[] = [];
  const cola = crearTrabajos({ almacen, dirSalidas: join(dir, "salidas"), ejecutores: { ok: ejecutorArchivo(), gpu: ejecutorArchivo({ disponible: "Necesita GPU." }) } });
  cola.suscribir((e) => eventos.push(e.estado));
  const ana = { id: "ana", rol: "guest" as const }, beto = { id: "beto", rol: "guest" as const };
  const t = await cola.encolar(ana, { tipo: "ok", titulo: "x", parametros: {} });
  await hasta(async () => (await cola.obtener(ana, t.id)).estado === "completado");
  assert.ok(eventos.includes("ejecutando") && eventos.includes("completado"));
  assert.equal(await readFile((await cola.rutaSalida(ana, t.id, "salida.txt")).ruta, "utf8"), "hecho");
  await assert.rejects(cola.obtener(beto, t.id), /no encontrado/);
  await assert.rejects(cola.rutaSalida(ana, t.id, "../trabajos.json"), /no encontrado/);
  const g = await cola.encolar(ana, { tipo: "gpu", titulo: "g", parametros: {} });
  await hasta(async () => (await cola.obtener(ana, g.id)).estado === "pendiente-validacion");
  assert.equal((await cola.obtener(ana, g.id)).mensaje, "Necesita GPU.");
  await assert.rejects(cola.encolar(ana, { tipo: "ok", titulo: "x", parametros: null }), /no válidos/);
  await assert.rejects(cola.encolar(ana, { tipo: "inexistente", titulo: "x", parametros: {} }), /desconocido/);
});

test("cola (REAL disco): reinicio a mitad → se reanuda y termina; agotar intentos → fallido", async () => {
  const dir = await tmp();
  const ana = { id: "ana", rol: "guest" as const };
  const nunca = new Promise<void>(() => {});
  let cola = crearTrabajos({ almacen: crearAlmacenArchivo<TrabajoFila>(dir, "trabajos"), dirSalidas: join(dir, "s"), ejecutores: { ok: ejecutorArchivo({ bloquear: nunca }) } });
  const t = await cola.encolar(ana, { tipo: "ok", titulo: "x", parametros: {} });
  await hasta(async () => (await cola.obtener(ana, t.id)).estado === "ejecutando");
  // "Corte": el proceso muere sin terminar; el disco queda con «ejecutando».
  await cola.detener();
  const almacen2 = crearAlmacenArchivo<TrabajoFila>(dir, "trabajos");
  assert.equal((await almacen2.get(t.id))!.estado, "ejecutando", "apagar no cancela: queda para reanudar");
  cola = crearTrabajos({ almacen: almacen2, dirSalidas: join(dir, "s"), ejecutores: { ok: ejecutorArchivo() } });
  assert.deepEqual(await cola.recuperar(), { reanudados: 1, fallidos: 0 });
  void cola.iniciar();
  await hasta(async () => (await cola.obtener(ana, t.id)).estado === "completado");
  // Intentos agotados
  await almacen2.update(t.id, { estado: "ejecutando", intentos: 3 });
  const cola3 = crearTrabajos({ almacen: crearAlmacenArchivo<TrabajoFila>(dir, "trabajos"), dirSalidas: join(dir, "s"), ejecutores: { ok: ejecutorArchivo() } });
  assert.deepEqual(await cola3.recuperar(), { reanudados: 0, fallidos: 1 });
});

test("cola (REAL disco): cancelar un trabajo en ejecución lo deja «cancelado»", async () => {
  const dir = await tmp();
  const ana = { id: "ana", rol: "guest" as const };
  const cola = crearTrabajos({ almacen: crearAlmacenArchivo<TrabajoFila>(dir, "trabajos"), dirSalidas: join(dir, "s"), ejecutores: { ok: ejecutorArchivo({ bloquear: new Promise(() => {}) }) } });
  const t = await cola.encolar(ana, { tipo: "ok", titulo: "x", parametros: {} });
  await hasta(async () => (await cola.obtener(ana, t.id)).estado === "ejecutando");
  await cola.cancelar(ana, t.id);
  await hasta(async () => (await cola.obtener(ana, t.id)).estado === "cancelado");
  await assert.rejects(cola.cancelar(ana, t.id), /ya terminó/);
  await cola.reintentar(ana, t.id);
  await hasta(async () => (await cola.obtener(ana, t.id)).estado === "ejecutando");
  assert.equal((await cola.obtener(ana, t.id)).intentos, 1, "reintentar reinicia el contador");
  await cola.detener();
});

test("subidas: el formato se decide por la firma, no por el nombre", () => {
  assert.equal(detectarFormato(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]))?.ext, "png");
  assert.equal(detectarFormato(new TextEncoder().encode("<script>alert(1)</script>")), null);
  assert.equal(detectarFormato(new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode("ftypmp42")]))?.tipo, "video");
});

test("servidor (REAL HTTP 127.0.0.1): bienvenida, sesión, CSRF, origen, 401/404 y recuperación al reiniciar", async () => {
  const datos = await tmp();
  let s = await crearServicios({ datos, motor: { exec: async () => ({ stdout: "", stderr: "", code: 1 }), fetch: (async () => { throw new Error("sin red"); }) as typeof fetch } });
  await s.arrancar();
  let srv = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = () => `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  const ir = (ruta: string, init: RequestInit = {}) => fetch(base() + ruta, { redirect: "manual", ...init });
  try {
    assert.equal((await ir("/")).headers.get("location"), "/bienvenida");
    const r = await ir("/bienvenida", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "nombre=admin&contrasena=contrasena-larga" });
    const galleta = r.headers.get("set-cookie")!.split(";")[0];
    const inicio = await ir("/", { headers: { cookie: galleta } });
    assert.equal(inicio.status, 200);
    const htmlInicio = await inicio.text();
    const csrf = /name="nx-csrf" content="([^"]+)"/.exec(htmlInicio)![1];
    assert.match(inicio.headers.get("content-security-policy")!, /script-src 'self'/);
    // POST sin CSRF → no cierra la sesión.
    await ir("/salir", { method: "POST", headers: { cookie: galleta, "content-type": "application/x-www-form-urlencoded" }, body: "" });
    assert.equal((await ir("/", { headers: { cookie: galleta } })).status, 200);
    // Origen ajeno → 403 aunque lleve el token.
    assert.equal((await ir("/salir", { method: "POST", headers: { cookie: galleta, origin: "http://malo.example", "x-csrf": csrf } })).status, 403);
    assert.equal((await ir("/api/subidas")).status, 401);
    assert.equal((await ir("/no-existe", { headers: { cookie: galleta } })).status, 404);
    assert.equal((await ir("/estatico/..%2Fservidor.ts")).status, 404);
    // Reinicio: la sesión sigue válida (persistida) y la cuenta existe.
    srv.close(); await s.trabajos.detener();
    s = await crearServicios({ datos, motor: { exec: async () => ({ stdout: "", stderr: "", code: 1 }), fetch: (async () => { throw new Error("sin red"); }) as typeof fetch } });
    await s.arrancar();
    srv = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
    assert.equal((await ir("/", { headers: { cookie: galleta } })).status, 200);
    // Salir con CSRF → la sesión deja de valer.
    await ir("/salir", { method: "POST", headers: { cookie: galleta, "x-csrf": csrf } });
    assert.equal((await ir("/", { headers: { cookie: galleta } })).headers.get("location"), "/entrar");
  } finally {
    srv.close();
    await s.trabajos.detener();
  }
});

test("servidor: escuchar fuera de 127.0.0.1 se rechaza", async () => {
  const s = await crearServicios({ datos: await tmp() });
  assert.throws(() => crearAplicacion(s).escuchar(0, "0.0.0.0"), /solo escucha/);
});

test("baja de usuario (REAL disco): borrar elimina sus trabajos, subidas y chats; reasignar los pasa al admin con sus archivos", async () => {
  const { access } = await import("node:fs/promises");
  const existe = (r: string) => access(r).then(() => true, () => false);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const s = await crearServicios({ datos: await tmp(), ejecutores: () => ({ ok: ejecutorArchivo() }) });
  await s.arrancar();
  const admin = await s.sesiones.crearPrimerAdmin("admin", "contrasena-larga");
  for (const [nombre, modo] of [["ana", "borrar"], ["beto", "reasignar"]] as const) {
    const u = await s.sesiones.crearUsuario({ nombre, rol: "guest", contrasena: "contrasena-larga" });
    const sub = await s.subidas.guardar(u, "a.png", png);
    const t = await s.trabajos.encolar({ id: u.id, rol: "guest" }, { tipo: "ok", titulo: "x", parametros: {} });
    await hasta(async () => (await s.trabajos.obtener({ id: u.id, rol: "guest" }, t.id)).estado === "completado");
    await s.conversaciones.create({ id: u.id, role: "guest" });
    const rutaSub = await s.subidas.rutaDeDueno(u.id, sub.id);
    const r = await s.eliminarUsuario(admin, u.id, modo);
    assert.equal(r.chats, 1);
    assert.equal(await s.sesiones.obtener(u.id), null);
    assert.equal((await s.almacenes.chats.list()).filter((c) => c.ownerId === u.id).length, 0);
    assert.equal(await existe(rutaSub), false, "la carpeta del usuario desaparece");
    if (modo === "borrar") {
      assert.equal(await s.almacenes.trabajos.get(t.id), null);
      assert.equal(await s.almacenes.subidas.get(sub.id), null);
    } else {
      const a = { id: admin.id, rol: "admin" as const };
      assert.equal((await s.trabajos.obtener(a, t.id)).ownerId, admin.id);
      assert.equal(await readFile((await s.trabajos.rutaSalida(a, t.id, "salida.txt")).ruta, "utf8"), "hecho");
      assert.ok(await existe(await s.subidas.rutaDeDueno(admin.id, sub.id)));
    }
  }
  await assert.rejects(s.eliminarUsuario(admin, admin.id, "borrar"), /propia cuenta/);
  await s.trabajos.detener();
});

test("cola (REAL disco): reintentar mientras el bucle hace su última vuelta no deja el trabajo huérfano «en cola»", async () => {
  const dir = await tmp();
  const ana = { id: "ana", rol: "guest" as const };
  const real = crearAlmacenArchivo<TrabajoFila>(dir, "trabajos");
  // La 2.ª lectura de la lista (la última vuelta tras el fallo) toma su foto y espera a que pase `reintentar`.
  let lecturas = 0, soltar!: () => void;
  const compuerta = new Promise<void>((ok) => (soltar = ok));
  const almacen = { ...real, async list() { const foto = await real.list(); if (++lecturas === 2) await compuerta; return foto; } };
  let veces = 0;
  const ej: Ejecutor = { async disponible() { return null; }, validar: (p) => p, async ejecutar() { if (++veces === 1) throw new Error("primer intento falla"); return []; } };
  const cola = crearTrabajos({ almacen, dirSalidas: join(dir, "s"), ejecutores: { x: ej } });
  const t = await cola.encolar(ana, { tipo: "x", titulo: "x", parametros: {} });
  await hasta(async () => (await cola.obtener(ana, t.id)).estado === "fallido" && lecturas === 2);
  await cola.reintentar(ana, t.id); // el bucle sigue «corriendo» (retenido en su última lectura)
  soltar();
  await hasta(async () => (await cola.obtener(ana, t.id)).estado === "completado");
  assert.equal(veces, 2);
  await cola.detener();
});
