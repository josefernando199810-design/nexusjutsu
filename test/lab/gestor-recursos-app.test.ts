// [SIMULADO + servidor REAL en 127.0.0.1] Gestor de recursos integrado en los servicios y la cola de la aplicación de laboratorio.
// Sin GPU, nvidia-smi, ComfyUI ni Ollama reales: `liberarMotor`/`liberarAsistente` son dobles que cuentan llamadas.
// Cubre: navegar no carga ningún motor; el ejemplo asistente → imagen → vídeo por la cola real; persistencia de la configuración en
// el almacén de ajustes; vigilancia de un ejecutor colgado (trabajo recuperable); OOM con el registro nuevo; singleton por globalThis.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearServicios } from "../../lib/lab/app/servicios.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import type { Ejecutor } from "../../lib/lab/app/nucleo/trabajos.ts";
import { GestorRecursos } from "../../lib/lab/recursos/motores.ts";
import type { MemorySnapshot } from "../../lib/lab/recursos/snapshot.ts";
import { esperarCondicion } from "./ayudantes/esperar.ts";

const actor = { id: "u1", rol: "admin" } as const;
const ok: Ejecutor = { disponible: async () => null, validar: (p) => p, ejecutar: async () => [] };
const SNAP: MemorySnapshot = { ramInstalledNominalGB: 32, ramUsableMB: 32000, ramAvailableMB: 24000, gpuName: "GPU simulada", vramTotalMB: 16000, vramFreeMB: 15000, gpuSharedUsedMB: null, cpuLoadPct: 10, gpuTempC: 50, modelsDiskFreeMB: 500000 };
const tmp = () => mkdtemp(join(tmpdir(), "gestor-app-"));
const estadoDe = (s: { almacenes: { trabajos: { get(id: string): Promise<{ estado: string; mensaje: string | null } | null> } } }, id: string) => async () => (await s.almacenes.trabajos.get(id))?.estado;

test("navegar por la aplicación (servidor real) no carga ningún motor: 0 cargas, todos «descargado»", async () => {
  const s = await crearServicios({ datos: await tmp(), ejecutores: () => ({ "crear-video": ok, "crear-imagen": ok }), vigilarUbicaciones: false, carpetasVigiladas: false, motor: { exec: async () => ({ stdout: "", stderr: "", code: 1 }), fetch: (async () => { throw new Error("sin red"); }) as typeof fetch } });
  assert.ok(s.gestorRecursos instanceof GestorRecursos);
  await s.arrancar();
  const srv = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  const ir = (ruta: string, init: RequestInit = {}) => fetch(base + ruta, { redirect: "manual", ...init });
  try {
    const r = await ir("/bienvenida", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "nombre=admin&contrasena=contrasena-larga" });
    const galleta = r.headers.get("set-cookie")!.split(";")[0];
    const rutas = ["/", "/crear-imagen", "/crear-video", "/cola", "/recursos", "/modelos", "/workflows", "/motion-graphics", "/biblioteca/colecciones", "/api/trabajos", "/api/asistente/estado"];
    const estados: Record<string, number> = {};
    for (const ruta of rutas) estados[ruta] = (await ir(ruta, { headers: { cookie: galleta } })).status;
    assert.ok(Object.values(estados).filter((e) => e === 200).length >= 6, `varias pantallas deben abrir: ${JSON.stringify(estados)}`);
    const e = s.gestorRecursos!.estado();
    assert.ok(e.motores.length >= 2);
    assert.ok(e.motores.every((m) => m.estado === "descargado"), JSON.stringify(e.motores.map((m) => [m.id, m.estado])));
    assert.equal(e.historial.filter((h) => h.tipo === "cargando").length, 0, "navegar no carga nada");
    assert.equal(e.pesadosActivos, 0);
  } finally { srv.close(); await s.detener(); }
});

test("cola real: asistente → crear-video (libera el asistente) → liberación por inactividad (POST /free una vez); estado y cola visibles", async () => {
  const llamadas: string[] = [];
  const s = await crearServicios({
    datos: await tmp(), recursos: false, vigilarUbicaciones: false, carpetasVigiladas: false,
    liberarAsistente: async () => { llamadas.push("asistente"); }, liberarMotor: async () => { llamadas.push("comfyui"); },
    ejecutores: () => ({ "crear-video": ok }),
  });
  const g = s.gestorRecursos!;
  // T55: además de los dos motores base, servicios registra los del asistente (visión, embeddings, Whisper, Remotion).
  assert.deepEqual(g.motoresRegistrados().sort(), ["asistente", "comfyui", "embeddings", "remotion", "vision", "whisper"]);
  (await g.usar("asistente")).liberar(); // el asistente estaba en uso
  const t = await s.trabajos.encolar(actor, { tipo: "crear-video", titulo: "v", parametros: {} });
  await esperarCondicion("el trabajo termina", async () => (await estadoDe(s, t.id)()) === "completado");
  assert.deepEqual(llamadas, ["asistente"], "el asistente se descargó antes del pesado; ComfyUI aún no (acaba de usarse)");
  let e = g.estado();
  assert.deepEqual(e.motores.filter((m) => m.id === "comfyui" || m.id === "asistente").map((m) => [m.id, m.estado]), [["comfyui", "cargado"], ["asistente", "descargado"]]);
  assert.ok(e.motores.filter((m) => !["comfyui", "asistente"].includes(m.id)).every((m) => m.estado === "descargado"), "los motores del asistente no se cargan solos");
  assert.ok(e.historial.some((h) => h.motor === "asistente" && h.tipo === "liberando"));
  assert.equal(e.motores[0].inactividadMs, 180_000);
  assert.ok(e.motores[0].liberaEn);
  await g.configurarInactividad("comfyui", 0); // liberar en cuanto no se use
  await g.mantenimiento();
  assert.deepEqual(llamadas, ["asistente", "comfyui"]);
  e = g.estado();
  assert.equal(e.motores[0].estado, "descargado");
  assert.deepEqual(e.motores[0].ramMB, null);
  await s.detener();
});

test("la configuración del gestor se persiste en el almacén de ajustes existente y la lee el siguiente arranque; sin tocar los ajustes generales", async () => {
  const datos = await tmp();
  let s = await crearServicios({ datos, recursos: false, vigilarUbicaciones: false, carpetasVigiladas: false });
  await s.gestorRecursos!.configurarInactividad(null, 90_000);
  await s.gestorRecursos!.configurarInactividad("comfyui", 45_000);
  await s.gestorRecursos!.configurarMaxPesados(2);
  const general = await s.ajustes();
  assert.equal(general.comfyUrl, "http://127.0.0.1:8188");
  await s.detener();
  s = await crearServicios({ datos, recursos: false, vigilarUbicaciones: false, carpetasVigiladas: false });
  const c = s.gestorRecursos!.configuracion();
  assert.deepEqual([c.inactividadMs, c.porMotor.comfyui, c.maxPesados], [90_000, 45_000, 2]);
  assert.equal(s.gestorRecursos!.estado().maxPesados, 2);
  assert.deepEqual(s.gestorRecursos!.estado().motores.filter((m) => m.id === "comfyui" || m.id === "asistente").map((m) => m.inactividadMs), [45_000, 90_000]);
  // los motores del asistente siguen la inactividad global configurada (no traen una propia que la contradiga)
  assert.ok(s.gestorRecursos!.estado().motores.filter((m) => m.id !== "comfyui").every((m) => m.inactividadMs === 90_000));
  assert.equal((await s.ajustes()).comfyUrl, "http://127.0.0.1:8188");
  await s.detener();
});

test("vigilancia en la cola: un ejecutor colgado se bloquea, el trabajo queda «pendiente de validación» (recuperable) y Reintentar lo completa", async () => {
  let intento = 0; let paradas = 0;
  const colgable: Ejecutor = { disponible: async () => null, validar: (p) => p, ejecutar: async () => { intento++; if (intento === 1) await new Promise(() => { /* colgado: ignora la señal */ }); return []; } };
  const s = await crearServicios({ datos: await tmp(), recursos: false, vigilarUbicaciones: false, carpetasVigiladas: false, ejecutores: () => ({ "crear-video": colgable }), liberarAsistente: async () => undefined, liberarMotor: async () => { paradas++; } });
  const g = s.gestorRecursos!;
  g.registrar({ id: "comfyui", nombre: "ComfyUI", clase: "pesado-gpu", latidoMs: 40, cargar: async () => undefined, liberar: async () => { paradas++; } });
  const t = await s.trabajos.encolar(actor, { tipo: "crear-video", titulo: "v", parametros: {} });
  await esperarCondicion("el trabajo se bloquea y queda recuperable", async () => { await g.mantenimiento(); return (await estadoDe(s, t.id)()) === "pendiente-validacion"; });
  const fila = (await s.almacenes.trabajos.get(t.id))!;
  assert.match(fila.mensaje ?? "", /señales de vida|latido/); assert.match(fila.mensaje ?? "", /Reintentar/);
  assert.equal(fila.intentos, 0, "el intento bloqueado no cuenta contra el límite");
  assert.equal(g.estado().pesadosActivos, 0, "el turno quedó libre");
  assert.ok(g.estado().historial.some((h) => h.tipo === "bloqueado"));
  assert.ok(paradas >= 1, "parada amable del motor propio");
  g.registrar({ id: "comfyui", nombre: "ComfyUI", clase: "pesado-gpu", cargar: async () => undefined, liberar: async () => undefined }); // sin latido corto
  await s.trabajos.reintentar(actor, t.id);
  await esperarCondicion("el reintento completa", async () => (await estadoDe(s, t.id)()) === "completado");
  assert.equal(g.estado().motores[0].estado, "cargado", "tras el bloqueo el motor se volvió a cargar con normalidad");
  await s.detener();
});

test("OOM con el registro nuevo: la recuperación libera ComfyUI por el gestor (una vez), reintenta y el motor queda registrado y coherente", async () => {
  const llamadas: string[] = []; let n = 0;
  const oom: Ejecutor = { disponible: async () => null, validar: (p) => p, ejecutar: async () => { n++; if (n === 1) throw new Error("CUDA out of memory. Tried to allocate 2.00 GiB"); return []; } };
  const s = await crearServicios({
    datos: await tmp(), recursos: false, vigilarUbicaciones: false, carpetasVigiladas: false, ejecutores: () => ({ "crear-video": oom }),
    liberarAsistente: async () => undefined, liberarMotor: async () => { llamadas.push("free"); }, medirMemoria: async () => SNAP, esperar: async () => undefined,
  });
  const t = await s.trabajos.encolar(actor, { tipo: "crear-video", titulo: "v", parametros: {} });
  await esperarCondicion("el trabajo termina", async () => (await estadoDe(s, t.id)()) === "completado");
  const fila = (await s.almacenes.trabajos.get(t.id))!;
  assert.match(fila.mensaje ?? "", /1 reintento/);
  assert.equal(n, 2);
  assert.equal(llamadas.length, 1, "POST /free exactamente una vez (por el gestor), no duplicado");
  const e = s.gestorRecursos!.estado();
  assert.equal(e.pesadosActivos, 0);
  assert.ok(e.historial.some((h) => h.motor === "comfyui" && h.tipo === "liberando" && h.ok), "la liberación tras OOM consta en el historial");
  assert.equal(e.motores.find((m) => m.id === "comfyui")!.estado, "cargado", "al reintentar se volvió a cargar bajo demanda");
  await s.detener();
});

test("el gestor es el árbitro del proceso: globalThis[Symbol.for(\"nexusjutsu.arbitro\")] lo expone y se reutiliza entre servicios", async () => {
  const clave = Symbol.for("nexusjutsu.arbitro");
  const g = globalThis as unknown as Record<symbol, unknown>;
  const previo = g[clave]; delete g[clave];
  try {
    const a = await crearServicios({ datos: await tmp(), recursos: false, arbitro: "global", vigilarUbicaciones: false, carpetasVigiladas: false });
    const b = await crearServicios({ datos: await tmp(), recursos: false, arbitro: "global", vigilarUbicaciones: false, carpetasVigiladas: false });
    assert.ok(g[clave] instanceof GestorRecursos);
    assert.equal(a.gestorRecursos, g[clave]); assert.equal(b.gestorRecursos, g[clave]);
    assert.equal(a.arbitro, b.arbitro);
    await a.detener(); await b.detener();
  } finally { if (previo === undefined) delete g[clave]; else g[clave] = previo; }
});

test("con un árbitro simple inyectado (pruebas antiguas) o sin árbitro no hay gestor: la cola sigue igual", async () => {
  const { Arbitro } = await import("../../lib/lab/recursos/arbitro.ts");
  const a = await crearServicios({ datos: await tmp(), recursos: false, arbitro: new Arbitro({ ahora: Date.now }), vigilarUbicaciones: false, carpetasVigiladas: false });
  const b = await crearServicios({ datos: await tmp(), recursos: false, arbitro: false, vigilarUbicaciones: false, carpetasVigiladas: false });
  assert.equal(a.gestorRecursos, null); assert.equal(b.gestorRecursos, null);
  await a.detener(); await b.detener();
});
