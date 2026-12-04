// Panel /recursos y sección de recursos de /configuracion por HTTP REAL (servicios reales sobre carpeta temporal, servidor en
// 127.0.0.1) con un gestor de recursos SIMULADO (contrato de motores) y nvidia-smi SIMULADO. No hay GPU, ComfyUI ni Windows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios } from "../../lib/lab/app/servicios.ts";
import { esperarCondicion } from "./ayudantes/esperar.ts";

type MotorSim = { id: string; nombre: string; clase: string; estado: string; ramMB: number | null; vramMB: number | null; ultimoUso: string | null; liberaEn: string | null; inactividadMs: number; trabajosActivos: number };
function gestorSimulado(opciones: { conBloqueo?: boolean } = {}) {
  const motores: MotorSim[] = [
    { id: "comfyui", nombre: "ComfyUI", clase: "pesado-gpu", estado: "cargado", ramMB: 6000, vramMB: 11000, ultimoUso: new Date(Date.now() - 60_000).toISOString(), liberaEn: new Date(Date.now() + 120_000).toISOString(), inactividadMs: 180_000, trabajosActivos: 0 },
    { id: "ollama", nombre: "Asistente local", clase: "ligero-gpu", estado: "en-uso", ramMB: 1200, vramMB: 5000, ultimoUso: new Date().toISOString(), liberaEn: null, inactividadMs: 180_000, trabajosActivos: 1 },
    { id: "rife", nombre: "RIFE", clase: "cpu", estado: "descargado", ramMB: null, vramMB: null, ultimoUso: null, liberaEn: null, inactividadMs: 180_000, trabajosActivos: 0 },
  ];
  const llamadas: { fn: string; args: unknown[] }[] = [];
  let config = { inactividadMs: 180_000, porMotor: {} as Record<string, number> };
  const g: Record<string, unknown> = {
    estado: async () => ({ motores: motores.map((m) => ({ ...m })), cola: [{ trabajoId: "t1", tipo: "crear-video", motor: "comfyui", esperaDesde: new Date(Date.now() - 30_000).toISOString(), motivo: "Espera memoria" }], reservas: [{ recurso: "ram", valor: 6144, unidad: "MB", origen: "defecto" }], pesadosActivos: 1, maxPesados: 1, externos: null, historial: [{ en: new Date().toISOString(), motor: "comfyui", tipo: "error", motivo: "CUDA out of memory" }], config }),
    liberar: async (id: string) => { llamadas.push({ fn: "liberar", args: [id] }); const m = motores.find((x) => x.id === id)!; m.estado = "descargado"; m.ramMB = m.vramMB = null; return { liberado: true, motivo: "ok" }; },
    liberarInactivos: async () => { llamadas.push({ fn: "liberarInactivos", args: [] }); const l: string[] = []; for (const m of motores) if (m.estado === "cargado") { m.estado = "descargado"; l.push(m.id); } return { liberados: l, omitidos: [] }; },
    configurarInactividad: async (id: string | null, ms: number | null) => { llamadas.push({ fn: "configurarInactividad", args: [id, ms] }); if (id === null) config = { ...config, inactividadMs: ms! }; else { const p = { ...config.porMotor }; if (ms === null) delete p[id]; else p[id] = ms; config = { ...config, porMotor: p }; } return config; },
  };
  if (opciones.conBloqueo) g.bloquearPesados = async (m: string | null) => { llamadas.push({ fn: "bloquearPesados", args: [m] }); };
  return { g, llamadas, motores };
}

async function entorno(personalizar?: (s: Awaited<ReturnType<typeof crearServicios>>) => void) {
  const dir = await mkdtemp(join(tmpdir(), "nx-panel-"));
  const abrir = async () => {
    const s = await crearServicios({ datos: dir, motor: { fetch: (async () => { throw new Error("sin red"); }) as never, exec: (async () => { throw new Error("sin binarios"); }) as never } });
    personalizar?.(s);
    await s.arrancar();
    const srv: Server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
    const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
    return { s, srv, base, cerrar: async () => { srv.close(); await s.trabajos.detener(); } };
  };
  return { dir, abrir, limpiar: () => rm(dir, { recursive: true, force: true }) };
}
type Ent = Awaited<ReturnType<Awaited<ReturnType<typeof entorno>>["abrir"]>>;
async function sesion(e: Ent, nombre: string, contrasena: string) {
  const r = await fetch(`${e.base}/entrar`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ nombre, contrasena }) });
  const ck = r.headers.getSetCookie().map((x) => x.split(";")[0]).find((x) => x.startsWith("nx_sesion="))!;
  const get = (ruta: string) => fetch(`${e.base}${ruta}`, { redirect: "manual", headers: { cookie: ck } });
  const html = async (ruta: string) => (await get(ruta)).text();
  const csrf = async () => /name="nx-csrf" content="([^"]+)"/.exec(await html("/"))![1];
  const post = async (ruta: string, campos: Record<string, string>, conCsrf = true) =>
    fetch(`${e.base}${ruta}`, { method: "POST", redirect: "manual", headers: { cookie: ck, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ ...(conCsrf ? { _csrf: await csrf() } : {}), ...campos }) });
  const flash = async (r: Response) => decodeURIComponent((r.headers.getSetCookie().find((x) => x.startsWith("nx_flash=")) ?? "").split(";")[0].split("=").slice(1).join("="));
  return { get, html, post, ck, flash };
}
const NVIDIA_CALIENTE = async (_c: string, a: string[]) => (a[0].startsWith("--query-compute-apps") ? "" : "91, 97, 15000, 16303, 290.1\n");
const NVIDIA_NORMAL = async (_c: string, a: string[]) => (a[0].startsWith("--query-compute-apps") ? "999, comfy.exe, [N/A]\n" : "64, 30, 5120, 16303, 180.0\n");
const OS_SIM = () => { let i = 0; return { cpus: () => [{ model: "AMD Ryzen 7 7800X3D", times: { user: 100 * ++i, nice: 0, sys: 0, idle: 50 * i, irq: 0 } }], totalmem: () => 32 * 1024 ** 3, freemem: () => 10 * 1024 ** 3 }; };

test("panel: sensores con nvidia-smi simulado, motores, cola, historial, liberar seguro y permisos", async () => {
  const sim = gestorSimulado({ conBloqueo: true });
  const t = await entorno((s) => {
    (s as any).gestorRecursos = sim.g;
    (s as any).panelRecursosDeps = { runner: NVIDIA_NORMAL, os: OS_SIM(), plataforma: "win32", dormir: async () => {} };
  });
  const e = await t.abrir();
  try {
    await e.s.sesiones.crearPrimerAdmin("admin", "contrasena-larga-1");
    await e.s.sesiones.crearUsuario({ nombre: "invitada", rol: "guest", contrasena: "contrasena-larga-2" });
    const a = await sesion(e, "admin", "contrasena-larga-1");
    const g = await sesion(e, "invitada", "contrasena-larga-2");
    const rec = await a.html("/recursos");
    // sensores: valores simulados con su fuente; CPU de Windows «sin sensor»
    assert.match(rec, /Supervisión del equipo/);
    assert.match(rec, /64 °C/); assert.match(rec, /nvidia-smi/); assert.match(rec, /180,0 W/);
    assert.match(rec, /Windows no expone la temperatura de la CPU/);
    assert.match(rec, /sin sensor/);
    assert.match(rec, /comfy\.exe \(pid 999\)/);
    // motores / modelo cargado / cuándo se libera / cola / reservas / historial
    assert.match(rec, /Cargado ahora:<\/strong> ComfyUI \(Cargado\), Asistente local \(En uso\)/);
    assert.match(rec, /ComfyUI/); assert.match(rec, /5,9 GB/); assert.match(rec, /10,7 GB/);
    assert.match(rec, /en 1 min 5\d s|en 2 min 0 s|en 1 min 59 s/);
    assert.match(rec, /Trabajos esperando/); assert.match(rec, /crear-video/); assert.match(rec, /sin datos aún/);
    assert.match(rec, /ram 6144 MB \(por defecto\)/);
    assert.match(rec, /Historial de rendimiento/);
    assert.match(rec, /Perfil del hardware detectado/); assert.match(rec, /Reserva para Windows/);
    assert.ok(!/ampliaci[oó]n a 64 GB|pasara a 64 GB/i.test(rec), "32 GB son definitivos: el panel no habla de ampliar a 64 GB");
    assert.match(rec, /recursos\.js/); assert.match(rec, /id="rec-vivo"/);
    // botones: solo el motor cargado sin trabajos tiene «Liberar»; el que está en uso no
    assert.equal((rec.match(/action="\/recursos\/liberar"/g) ?? []).length, 1);
    assert.match(rec, /En uso: no se libera/); assert.match(rec, /Nada que liberar/);
    // fragmento vivo y JSON
    const vivo = await a.html("/recursos/vivo"); assert.ok(!vivo.includes("<html")); assert.match(vivo, /Supervisión del equipo/);
    const j = await (await a.get("/api/recursos/estado")).json() as any;
    assert.equal(j.sensores.gpu.tempC.valor, 64); assert.equal(j.sensores.cpu.tempC.valor, null); assert.equal(j.gestor.motores.length, 3);
    // invitado: nada de detalle; el JSON y el fragmento no se entregan
    const rg = await g.html("/recursos");
    assert.ok(!rg.includes("Supervisión del equipo") && !rg.includes("rec-vivo") && !rg.includes("Asistente local"));
    assert.equal((await g.get("/api/recursos/estado")).status, 403); assert.equal((await g.get("/recursos/vivo")).status, 404);
    assert.equal((await fetch(`${e.base}/api/recursos/estado`)).status, 401);
    // seguridad de liberar: sin CSRF no hace nada; invitado 403; motor en uso no se libera; el cargado sí
    assert.notEqual((await a.post("/recursos/liberar", { motor: "comfyui" }, false)).status, 200);
    assert.equal(sim.llamadas.filter((x) => x.fn === "liberar").length, 0);
    assert.match(await g.flash(await g.post("/recursos/liberar", { motor: "comfyui" })), /Solo la administración/); assert.equal(sim.llamadas.length, 0);
    const enUso = await a.post("/recursos/liberar", { motor: "ollama" });
    assert.match(await a.flash(enUso), /no se libera/); assert.equal(sim.llamadas.length, 0, "el gestor ni se toca para un motor en uso");
    assert.match(await a.flash(await a.post("/recursos/liberar", { motor: "inexistente" })), /no existe/);
    const ok = await a.post("/recursos/liberar", { motor: "comfyui" });
    assert.match(await a.flash(ok), /liberado de la memoria/); assert.deepEqual(sim.llamadas.map((x) => x.fn), ["liberar"]);
    assert.equal(sim.motores[1].estado, "en-uso", "lo que estaba en uso sigue intacto");
    // liberar todo lo inactivo: ya no hay nada cargado
    sim.motores[0].estado = "cargado";
    assert.match(await g.flash(await g.post("/recursos/liberar-inactivos", {})), /Solo la administración/); assert.equal(sim.motores[0].estado, "cargado");
    assert.match(await a.flash(await a.post("/recursos/liberar-inactivos", {})), /Liberados 1 motor/);
    assert.equal(sim.motores[1].estado, "en-uso");
    // historial persistido y acotado
    await e.s.trabajos.detener();
    await esperarCondicion("rendimiento.json con muestras", async () => { try { return JSON.parse(await readFile(join(t.dir, "rendimiento.json"), "utf8")).muestras.length >= 1; } catch { return false; } });
  } finally { await e.cerrar(); await t.limpiar(); }
});

test("panel: GPU a 91 °C muestra la pausa de pesados y la pide al gestor; sin gestor se dice «no disponible»", async () => {
  const sim = gestorSimulado({ conBloqueo: true });
  const t = await entorno((s) => { (s as any).gestorRecursos = sim.g; (s as any).panelRecursosDeps = { runner: NVIDIA_CALIENTE, os: OS_SIM(), plataforma: "linux", fsSensor: { listar: async () => [], leer: async () => null }, dormir: async () => {} }; });
  const e = await t.abrir();
  try {
    await e.s.sesiones.crearPrimerAdmin("admin", "contrasena-larga-1");
    const a = await sesion(e, "admin", "contrasena-larga-1");
    const rec = await a.html("/recursos");
    assert.match(rec, /Trabajos pesados nuevos en pausa/); assert.match(rec, /91 °C/); assert.match(rec, /Crítico/);
    assert.deepEqual(sim.llamadas.filter((x) => x.fn === "bloquearPesados").map((x) => typeof x.args[0]), ["string"]);
  } finally { await e.cerrar(); await t.limpiar(); }
  const t2 = await entorno((s) => { (s as any).gestorRecursos = null; (s as any).panelRecursosDeps = { runner: async () => { throw new Error("sin nvidia-smi"); }, os: OS_SIM(), plataforma: "linux", fsSensor: { listar: async () => [], leer: async () => null }, dormir: async () => {} }; });
  const e2 = await t2.abrir();
  try {
    await e2.s.sesiones.crearPrimerAdmin("admin", "contrasena-larga-1");
    const a = await sesion(e2, "admin", "contrasena-larga-1");
    const rec = await a.html("/recursos");
    assert.match(rec, /No disponible/); assert.match(rec, /gestor de recursos no está disponible|no informa de sus motores/);
    assert.match(rec, /Sin sensor de GPU/); assert.ok(!rec.includes('action="/recursos/liberar"'));
    assert.equal((await a.get("/recursos")).status, 200);
    assert.match(await a.flash(await a.post("/recursos/liberar", { motor: "x" })), /no está disponible/);
  } finally { await e2.cerrar(); await t2.limpiar(); }
});

test("configuración: inactividad global y por motor, umbrales y limpieza (validación, solo admin, persistencia)", async () => {
  const sim = gestorSimulado();
  const t = await entorno((s) => { (s as any).gestorRecursos = sim.g; (s as any).panelRecursosDeps = { runner: NVIDIA_NORMAL, os: OS_SIM(), plataforma: "linux", fsSensor: { listar: async () => [], leer: async () => null }, dormir: async () => {} }; });
  let e = await t.abrir();
  try {
    await e.s.sesiones.crearPrimerAdmin("admin", "contrasena-larga-1");
    await e.s.sesiones.crearUsuario({ nombre: "invitada", rol: "guest", contrasena: "contrasena-larga-2" });
    let a = await sesion(e, "admin", "contrasena-larga-1");
    const g = await sesion(e, "invitada", "contrasena-larga-2");
    const conf = await a.html("/configuracion");
    assert.match(conf, /Liberar motores por inactividad/); assert.match(conf, /name="inactividadGlobalMin"[^>]*value="3"/); assert.match(conf, /name="inact:comfyui"/);
    assert.match(conf, /por validar en el PC/i);
    assert.match(await g.html("/configuracion"), /Solo la administración puede verlos/);
    assert.match(await g.flash(await g.post("/configuracion/recursos", { inactividadGlobalMin: "5" })), /Solo la administración/); assert.equal(sim.llamadas.length, 0);
    const campos = (extra: Record<string, string>) => ({ inactividadGlobalMin: "5", "inact:comfyui": "2", "inact:ollama": "", "inact:rife": "", "u:gpuAvisoC": "82", "u:gpuBloqueoC": "87", "u:gpuReanudarC": "78", limpiezaActivada: "1", limpiezaHoras: "48", ...extra });
    const ok = await a.post("/configuracion/recursos", campos({}));
    assert.match(await a.flash(ok), /Ajustes de recursos guardados/);
    assert.deepEqual(sim.llamadas.filter((x) => x.fn === "configurarInactividad").map((x) => x.args), [[null, 300_000], ["comfyui", 120_000], ["ollama", null], ["rife", null]]);
    const conf2 = await a.html("/configuracion");
    assert.match(conf2, /name="inactividadGlobalMin"[^>]*value="5"/); assert.match(conf2, /name="u:gpuBloqueoC"[^>]*value="87"/); assert.match(conf2, /name="limpiezaHoras"[^>]*value="48"/); assert.match(conf2, /name="limpiezaActivada" value="1" checked/);
    // inválidos: se informa y no se aplica lo inválido
    sim.llamadas.length = 0;
    const mal = await a.post("/configuracion/recursos", campos({ inactividadGlobalMin: "0", "u:gpuBloqueoC": "70", limpiezaHoras: "0" }));
    const m = await a.flash(mal);
    assert.match(m, /entre 0,5 y 1440/); assert.match(m, /Umbrales/); assert.match(m, /antigüedad mínima/);
    assert.ok(!sim.llamadas.some((x) => x.fn === "configurarInactividad" && x.args[0] === null));
    assert.match(await a.html("/configuracion"), /name="u:gpuBloqueoC"[^>]*value="87"/, "los umbrales no válidos no se guardan");
    // persistencia tras reiniciar los servicios
    await e.cerrar();
    e = await t.abrir();
    a = await sesion(e, "admin", "contrasena-larga-1");
    const conf3 = await a.html("/configuracion");
    assert.match(conf3, /name="u:gpuAvisoC"[^>]*value="82"/); assert.match(conf3, /name="limpiezaHoras"[^>]*value="48"/);
    assert.deepEqual(JSON.parse(await readFile(join(t.dir, "recursos-panel.json"), "utf8")).limpieza, { activada: true, antiguedadMinHoras: 48 });
  } finally { await e.cerrar(); await t.limpiar(); }
});

test("limpieza por HTTP: vista previa, confirmación obligatoria, solo admin, desactivada y qué se conserva", async () => {
  const t = await entorno((s) => { (s as any).panelRecursosDeps = { runner: NVIDIA_NORMAL, os: OS_SIM(), plataforma: "linux", fsSensor: { listar: async () => [], leer: async () => null }, dormir: async () => {} }; });
  const e = await t.abrir();
  try {
    await e.s.sesiones.crearPrimerAdmin("admin", "contrasena-larga-1");
    await e.s.sesiones.crearUsuario({ nombre: "invitada", rol: "guest", contrasena: "contrasena-larga-2" });
    const a = await sesion(e, "admin", "contrasena-larga-1");
    const g = await sesion(e, "invitada", "contrasena-larga-2");
    const viejo = new Date(Date.now() - 72 * 3_600_000);
    const crear = async (ruta: string, n = 500) => { await mkdir(join(ruta, ".."), { recursive: true }); await writeFile(ruta, Buffer.alloc(n, 1)); await utimes(ruta, viejo, viejo); };
    await crear(join(t.dir, "tablas", "x.11111111-1111-1111-1111-111111111111.tmp"), 2048);
    await crear(join(t.dir, "cache", "miniaturas", "m.bin"), 4096);
    await crear(join(t.dir, "adjuntos", "chat", "foto.png")); await crear(join(t.dir, "subidas", "u", "mio.png"));
    assert.equal((await g.get("/recursos/limpieza")).status, 404);
    const prev = await a.html("/recursos/limpieza");
    assert.match(prev, /Vista previa de la limpieza/); assert.match(prev, /cache\/miniaturas/); assert.match(prev, /x\.11111111/); assert.match(prev, /4,0 GB|6\.0|MB|KB|GB/);
    assert.match(prev, /Desactivada/); assert.ok(!prev.includes('action="/recursos/limpieza/ejecutar"'), "desactivada: no hay botón de borrar");
    assert.match(prev, /Nunca modelos, LoRA, personajes, proyectos/);
    // activar y repetir
    await a.post("/configuracion/recursos", { limpiezaActivada: "1", limpiezaHoras: "24" });
    const prev2 = await a.html("/recursos/limpieza");
    const huella = /name="huella" value="([0-9a-f]{64})"/.exec(prev2)![1];
    assert.match(prev2, /Borrar lo de la vista previa/);
    assert.match(await g.flash(await g.post("/recursos/limpieza/ejecutar", { huella, confirmo: "1" })), /Solo la administración/);
    await readFile(join(t.dir, "cache", "miniaturas", "m.bin"));
    assert.notEqual((await a.post("/recursos/limpieza/ejecutar", { huella, confirmo: "1" }, false)).status, 200);
    assert.match(await a.flash(await a.post("/recursos/limpieza/ejecutar", { huella })), /Marca la confirmación/);
    assert.match(await a.flash(await a.post("/recursos/limpieza/ejecutar", { huella: "a".repeat(64), confirmo: "1" })), /cambió desde la vista previa/);
    await readFile(join(t.dir, "cache", "miniaturas", "m.bin")); // sigue ahí
    const fin = await a.post("/recursos/limpieza/ejecutar", { huella, confirmo: "1" });
    assert.match(await a.flash(fin), /Limpieza hecha: 2 elemento\(s\)/);
    await assert.rejects(readFile(join(t.dir, "cache", "miniaturas", "m.bin"))); await assert.rejects(readFile(join(t.dir, "tablas", "x.11111111-1111-1111-1111-111111111111.tmp")));
    await readFile(join(t.dir, "adjuntos", "chat", "foto.png")); await readFile(join(t.dir, "subidas", "u", "mio.png"));
    assert.match(await a.html("/recursos/limpieza"), /Nada que limpiar/);
    assert.match(await a.html("/recursos"), /Limpieza de temporales y residuos/);
  } finally { await e.cerrar(); await t.limpiar(); }
});
