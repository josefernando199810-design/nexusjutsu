// [SIMULADO] Gestor de recursos de motores (lib/lab/recursos/motores.ts): motores falsos que registran cargas, liberaciones y
// memoria. No hay GPU, nvidia-smi, ComfyUI, LightX2V ni Ollama: lo que requiere hardware real queda en el informe (ver
// docs/lab/recursos/CONTRATO_GESTOR.md). Reloj falso para todo lo temporal; las esperas son por condición, nunca por tiempo fijo.
import test from "node:test";
import assert from "node:assert/strict";
import { GestorRecursos, type DefinicionMotor, type OpcionesGestor } from "../../lib/lab/recursos/motores.ts";
import { INACTIVIDAD_POR_DEFECTO_MS, normalizarConfig, inactividadDe, configPorDefecto, validarInactividadMs } from "../../lib/lab/recursos/inactividad.ts";
import { crearVigilancia } from "../../lib/lab/recursos/vigilancia.ts";
import type { GpuProcess } from "../../lib/lab/recursos/hardware.ts";
import { esperarCondicion } from "./ayudantes/esperar.ts";

const VRAM_TOTAL = 16000, RAM_TOTAL = 32000;
function entorno(extra: Partial<OpcionesGestor> = {}) {
  let t = 1_000_000;
  const reloj = { ahora: () => t, avanzar: (ms: number) => { t += ms; } };
  const mem = { vram: 0, ram: 0 };
  const eventos: string[] = [];
  const g = new GestorRecursos({ ahora: reloj.ahora, medir: async () => ({ ramAvailableMB: RAM_TOTAL - mem.ram, vramFreeMB: VRAM_TOTAL - mem.vram }), ...extra });
  const motor = (id: string, clase: DefinicionMotor["clase"], vramMB: number, ramMB: number, p: Partial<DefinicionMotor> = {}): DefinicionMotor => {
    const def: DefinicionMotor = {
      id, clase, vramMB, ramMB,
      cargar: async () => { eventos.push(`cargar:${id}`); mem.vram += vramMB; mem.ram += ramMB; },
      liberar: async () => { eventos.push(`liberar:${id}`); mem.vram -= vramMB; mem.ram -= ramMB; },
      ...p,
    };
    g.registrar(def); return def;
  };
  return { g, reloj, mem, eventos, motor };
}

test("registrar y consultar no carga nada: carga SOLO bajo demanda, y se reutiliza antes de vencer", async () => {
  const { g, eventos, motor, reloj } = entorno();
  motor("comfyui", "pesado-gpu", 12000, 8000);
  const e0 = g.estado();
  assert.equal(e0.motores[0].estado, "descargado");
  assert.deepEqual([e0.motores[0].ramMB, e0.motores[0].vramMB, e0.motores[0].ultimoUso, e0.motores[0].liberaEn], [null, null, null, null]);
  await g.disponibilidadPara("vision"); await g.estadoActual();
  assert.deepEqual(eventos, [], "ni estado() ni disponibilidadPara() cargan");
  const c = await g.usar("comfyui", { trabajoId: "t1", tipo: "crear-video" });
  assert.deepEqual(eventos, ["cargar:comfyui"]);
  assert.equal(g.estado().motores[0].estado, "en-uso");
  assert.equal(g.estado().motores[0].trabajosActivos, 1);
  c.liberar(); c.liberar(); // idempotente
  assert.equal(g.estado().motores[0].estado, "cargado");
  assert.equal(g.estado().motores[0].vramMB, 12000, "memoria ESTIMADA mientras está cargado");
  reloj.avanzar(60_000);
  const c2 = await g.usar("comfyui", { trabajoId: "t2" });
  c2.liberar();
  assert.deepEqual(eventos, ["cargar:comfyui"], "reutilización temporal: no vuelve a cargar");
  assert.ok(g.estado().historial.some((h) => h.tipo === "reutilizado"));
  await assert.rejects(g.usar("no-existe"), /no registrado/);
});

test("transición del ejemplo: asistente → imagen → vídeo → liberación progresiva por inactividad (con memoria)", async () => {
  const { g, eventos, mem, motor, reloj } = entorno();
  motor("asistente", "ligero-gpu", 6000, 2000);
  motor("imagen", "pesado-gpu", 10000, 6000);
  motor("video", "pesado-gpu", 12000, 8000);
  const a = await g.usar("asistente"); a.liberar();
  assert.equal(mem.vram, 6000);
  const i = await g.usar("imagen", { trabajoId: "img" });
  assert.deepEqual(eventos, ["cargar:asistente", "liberar:asistente", "cargar:imagen"], "se libera el asistente y se carga la imagen");
  assert.equal(mem.vram, 10000, "la VRAM del asistente se devolvió antes de cargar la imagen");
  i.liberar();
  const v = await g.usar("video", { trabajoId: "vid" });
  assert.deepEqual(eventos.slice(3), ["liberar:imagen", "cargar:video"], "al empezar vídeo se libera lo de imagen que ya no se necesita");
  assert.equal(mem.vram, 12000);
  v.liberar();
  // Liberación progresiva: nada antes de 3 min; luego se libera lo inactivo.
  reloj.avanzar(INACTIVIDAD_POR_DEFECTO_MS - 1); await g.mantenimiento();
  assert.equal(mem.vram, 12000);
  reloj.avanzar(1); await g.mantenimiento();
  assert.equal(mem.vram, 0); assert.equal(mem.ram, 0);
  assert.equal(eventos.at(-1), "liberar:video");
  assert.deepEqual(g.estado().motores.map((m) => m.estado), ["descargado", "descargado", "descargado"]);
});

test("el árbitro sigue: solo 1 pesado a la vez (configurable) y el segundo espera visible en la cola", async () => {
  const { g, motor } = entorno();
  motor("a", "pesado-gpu", 1000, 100); motor("b", "pesado-gpu", 1000, 100);
  const a = await g.usar("a", { trabajoId: "ta", tipo: "crear-imagen" });
  let b: Awaited<ReturnType<typeof g.usar>> | null = null;
  const pb = g.usar("b", { trabajoId: "tb", tipo: "crear-video" }).then((c) => { b = c; });
  await esperarCondicion("el segundo pesado en la cola", async () => g.estado().cola.length === 1);
  const e = g.estado();
  assert.equal(e.pesadosActivos, 1); assert.equal(e.maxPesados, 1);
  assert.deepEqual([e.cola[0].trabajoId, e.cola[0].tipo, e.cola[0].motor], ["tb", "crear-video", "b"]);
  assert.match(e.cola[0].motivo ?? "", /otro trabajo pesado/);
  assert.equal(b, null);
  a.liberar(); await pb;
  assert.ok(b);
  (b as unknown as { liberar(): void }).liberar();
  // Con maxPesados 2 pueden convivir (decisión explícita del usuario).
  await g.configurarMaxPesados(2);
  const [x, y] = await Promise.all([g.usar("a"), g.usar("b")]);
  assert.equal(g.estado().pesadosActivos, 2);
  x.liberar(); y.liberar();
  await assert.rejects(g.configurarMaxPesados(0), /entero/);
});

test("nunca se libera con una operación activa ni con ocupado(); la liberación manual es segura", async () => {
  const { g, eventos, motor, reloj } = entorno();
  let ocupado = true;
  motor("comfy", "pesado-gpu", 8000, 4000, { ocupado: () => ocupado });
  motor("lig", "ligero-gpu", 500, 200);
  const c = await g.usar("comfy");
  assert.deepEqual(await g.liberar("comfy"), { liberado: false, motivo: "tiene una operación activa; no se libera." });
  reloj.avanzar(5 * INACTIVIDAD_POR_DEFECTO_MS); c.renovar(); await g.mantenimiento();
  assert.ok(!eventos.includes("liberar:comfy"), "ni la vigilancia ni la liberación manual tocan un motor en uso");
  c.liberar();
  const l = await g.liberar("comfy");
  assert.equal(l.liberado, false); assert.match(l.motivo, /ocupado/, "ocupado() (p. ej. cola propia de ComfyUI) impide liberar");
  reloj.avanzar(10 * INACTIVIDAD_POR_DEFECTO_MS); await g.mantenimiento();
  assert.ok(!eventos.includes("liberar:comfy"));
  ocupado = false;
  (await g.usar("lig")).liberar();
  const r = await g.liberarInactivos();
  assert.deepEqual(r.liberados.sort(), ["comfy", "lig"]); assert.deepEqual(r.omitidos, []);
  assert.deepEqual(await g.liberar("comfy"), { liberado: false, motivo: "ya estaba descargado." });
  assert.equal((await g.liberar("no-existe")).liberado, false);
});

test("inactividad: 3 min por defecto, global y por motor configurables y persistidas; precedencia porMotor > propio > global", async () => {
  const guardados: unknown[] = [];
  const { g, eventos, motor, reloj } = entorno({ guardarConfig: async (c) => { guardados.push(c); } });
  motor("a", "ligero-gpu", 100, 100); motor("b", "ligero-gpu", 100, 100); motor("c", "cpu", 0, 100, { inactividadMs: 30_000 });
  for (const id of ["a", "b", "c"]) (await g.usar(id)).liberar();
  const est = g.estado().motores;
  assert.deepEqual(est.map((m) => m.inactividadMs), [180_000, 180_000, 30_000]);
  assert.equal(new Date(est[0].liberaEn!).getTime(), reloj.ahora() + 180_000);
  await g.configurarInactividad("a", 60_000);
  await g.configurarInactividad(null, 120_000);
  assert.deepEqual(g.estado().motores.map((m) => m.inactividadMs), [60_000, 120_000, 30_000]);
  assert.equal(guardados.length, 2);
  assert.deepEqual((guardados[1] as { inactividadMs: number; porMotor: object }).porMotor, { a: 60_000 });
  reloj.avanzar(30_000); await g.mantenimiento();
  assert.deepEqual(eventos.filter((e) => e.startsWith("liberar")), ["liberar:c"]);
  reloj.avanzar(30_000); await g.mantenimiento();
  assert.ok(eventos.includes("liberar:a")); assert.ok(!eventos.includes("liberar:b"));
  reloj.avanzar(60_000); await g.mantenimiento();
  assert.ok(eventos.includes("liberar:b"));
  await g.configurarInactividad("a", null); // quitar lo propio de a
  assert.equal(g.estado().motores[0].inactividadMs, 120_000);
  await assert.rejects(g.configurarInactividad(null, -1), /inactividad/);
  await assert.rejects(g.configurarInactividad("x", 1000), /no registrado/);
  // Persistencia: lo guardado se normaliza al arrancar otra instancia; lo corrupto se descarta con aviso.
  const { config } = normalizarConfig(guardados[1]);
  assert.equal(config.inactividadMs, 120_000); assert.equal(inactividadDe(config, "a"), 60_000);
  const mala = normalizarConfig({ inactividadMs: "mucho", maxPesados: 9, porMotor: { "ok": 5, "mal id!": 1, neg: -4 } });
  assert.equal(mala.config.inactividadMs, INACTIVIDAD_POR_DEFECTO_MS); assert.equal(mala.config.maxPesados, 1);
  assert.deepEqual(mala.config.porMotor, { ok: 5 }); assert.ok(mala.avisos.length >= 3);
  assert.deepEqual(normalizarConfig(null).config, configPorDefecto());
  assert.equal(validarInactividadMs(0), 0);
  const g2 = new GestorRecursos({ ahora: reloj.ahora, config });
  assert.equal(g2.configuracion().inactividadMs, 120_000);
});

test("falta de memoria para un ligero: se libera solo lo inactivo (el más antiguo primero) y solo si lo medido no basta", async () => {
  const { g, eventos, mem, motor, reloj } = entorno();
  motor("viejo", "ligero-gpu", 6000, 1000); motor("nuevo", "ligero-gpu", 6000, 1000); motor("whisper", "ligero-gpu", 6000, 1000);
  (await g.usar("viejo")).liberar(); reloj.avanzar(1000);
  (await g.usar("nuevo")).liberar(); reloj.avanzar(1000);
  assert.equal(mem.vram, 12000);
  // Libre = 16000-12000 = 4000, menos el margen de escritorio 1536 → 2464 < 6000 → hay que liberar.
  (await g.usar("whisper")).liberar();
  assert.deepEqual(eventos.slice(2), ["liberar:viejo", "cargar:whisper"], "solo el más antiguo; con eso ya cabe");
  // Con memoria de sobra no se libera nada (otro ligero pequeño).
  motor("peq", "cpu", 0, 100); (await g.usar("peq")).liberar();
  assert.ok(!eventos.includes("liberar:nuevo"));
});

test("aplicaciones externas en la GPU: se listan (sin cerrarlas ni contar las propias); sin nvidia-smi → null «sin dato»", async () => {
  const sin = entorno({ leerProcesosGpu: async () => null });
  assert.equal((await sin.g.estadoActual()).externos, null);
  assert.equal(entorno().g.estado().externos, null, "sin lector, sin dato (nunca inventado)");
  const lanza = entorno({ leerProcesosGpu: async () => { throw new Error("nvidia-smi no existe"); } });
  assert.equal((await lanza.g.estadoActual()).externos, null);
  const procs: GpuProcess[] = [{ pid: 4242, processName: "game.exe", usedMemoryMB: 3000 }, { pid: process.pid, processName: "node", usedMemoryMB: 500 }, { pid: 99, processName: "obs64.exe", usedMemoryMB: null }];
  const con = entorno({ leerProcesosGpu: async () => procs });
  const e = await con.g.estadoActual();
  assert.deepEqual(e.externos, [{ nombre: "game.exe", vramMB: 3000 }, { nombre: "obs64.exe", vramMB: null }]);
  // Con memoria medida que ya descuenta al juego (vram libre menor), un ligero libera lo propio antes de cargar.
  const juego = entorno({ medir: async () => ({ ramAvailableMB: 30000, vramFreeMB: 3000 }) });
  juego.motor("propio", "ligero-gpu", 1000, 100); juego.motor("otro", "ligero-gpu", 2500, 100);
  (await juego.g.usar("propio")).liberar(); (await juego.g.usar("otro")).liberar();
  assert.ok(juego.eventos.includes("liberar:propio"), "lo ajeno se respeta: se libera lo propio, nunca se cierra el juego");
});

test("margen dinámico para Windows: por defecto de las reservas, configurable y persistente", async () => {
  const guardados: unknown[] = [];
  const { g } = entorno({ guardarConfig: async (c) => { guardados.push(c); } });
  assert.deepEqual(g.estado().reservas.filter((r) => r.recurso === "ram" || r.recurso === "vram").map((r) => [r.recurso, r.valor, r.origen]), [["ram", 6144, "defecto"], ["vram", 1536, "defecto"]]);
  await g.configurarMargenes({ ramMB: 8192, vramMB: 2048 });
  assert.deepEqual(g.estado().reservas.filter((r) => r.recurso === "ram" || r.recurso === "vram").map((r) => [r.valor, r.origen]), [[8192, "configurada"], [2048, "configurada"]]);
  assert.equal((guardados[0] as { margenRamMB: number }).margenRamMB, 8192);
  await assert.rejects(g.configurarMargenes({ ramMB: -5 }), /margen/);
  await g.configurarMargenes({ ramMB: null });
  assert.equal(g.estado().reservas[0].origen, "defecto");
});

test("fallos: cargar() que falla libera el turno y queda «error»; liberar() que falla no lanza y queda «error»", async () => {
  const { g, motor, eventos } = entorno();
  let falla = true;
  motor("roto", "pesado-gpu", 100, 100, { cargar: async () => { if (falla) throw new Error("sin modelo"); } });
  await assert.rejects(g.usar("roto"), /sin modelo/);
  assert.equal(g.estado().motores[0].estado, "error"); assert.match(g.estado().motores[0].mensaje ?? "", /No se pudo cargar/);
  assert.equal(g.estado().pesadosActivos, 0, "el turno no se queda retenido");
  falla = false;
  (await g.usar("roto")).liberar();
  assert.equal(g.estado().motores[0].estado, "cargado", "tras un error, volver a pedirlo recarga");
  motor("terco", "ligero-gpu", 1, 1, { liberar: async () => { eventos.push("liberar:terco"); throw new Error("no suelta"); } });
  (await g.usar("terco")).liberar();
  const r = await g.liberar("terco");
  assert.equal(r.liberado, false); assert.match(r.motivo, /No se pudo liberar/);
  assert.equal(g.estado().motores.find((m) => m.id === "terco")!.estado, "error");
});

test("abortar la espera de un pesado no deja motor cargado ni turno retenido", async () => {
  const { g, motor, eventos } = entorno();
  motor("a", "pesado-gpu", 1, 1); motor("b", "pesado-gpu", 1, 1);
  const a = await g.usar("a");
  const ctl = new AbortController();
  const pb = g.usar("b", { signal: ctl.signal });
  await esperarCondicion("b en cola", async () => g.estado().cola.length === 1);
  ctl.abort();
  await assert.rejects(pb);
  a.liberar();
  assert.ok(!eventos.includes("cargar:b"));
  assert.equal(g.estado().pesadosActivos, 0);
});

test("vigilancia: sin latido la concesión se marca «bloqueada», se libera el turno, se aborta la señal y se intenta la parada amable", async () => {
  const { g, motor, eventos, reloj } = entorno();
  motor("comfy", "pesado-gpu", 8000, 4000, { latidoMs: 60_000, pararAmable: async () => { eventos.push("parar:comfy"); } });
  motor("otro", "pesado-gpu", 100, 100);
  const c = await g.usar("comfy", { trabajoId: "colgado" });
  let motivo: string | null = null; void c.alBloquear.then((m) => { motivo = m; });
  const siguiente = g.usar("otro", { trabajoId: "siguiente" });
  reloj.avanzar(59_000); c.renovar(); // un latido a tiempo reinicia el plazo
  await g.mantenimiento();
  assert.equal(c.bloqueada, false);
  reloj.avanzar(61_000); await g.mantenimiento();
  assert.equal(c.bloqueada, true); assert.equal(c.senal.aborted, true); assert.equal(c.liberada, true);
  await esperarCondicion("se avisa del bloqueo", async () => motivo);
  assert.match(motivo!, /latido|señales de vida/);
  const e = g.estado();
  assert.equal(e.motores.find((m) => m.id === "comfy")!.estado, "bloqueado");
  assert.ok(eventos.includes("parar:comfy"), "parada amable del motor PROPIO");
  assert.ok(e.historial.some((h) => h.tipo === "bloqueado" && h.motor === "comfy"));
  (await siguiente).liberar(); // el turno quedó libre para el siguiente trabajo
  // Un motor bloqueado se vuelve a cargar con normalidad cuando se pide de nuevo.
  const otra = await g.usar("comfy"); otra.liberar();
  assert.equal(g.estado().motores.find((m) => m.id === "comfy")!.estado, "cargado");
});

test("vigilancia: tiempo máximo por operación aunque haya latidos; la parada amable con tope no se cuelga", async () => {
  const { g, motor, reloj } = entorno({ paradaMaxMs: 30 });
  motor("lento", "ligero-gpu", 1, 1, { operacionMaxMs: 120_000, liberar: () => new Promise(() => { /* nunca responde */ }) });
  const c = await g.usar("lento");
  reloj.avanzar(100_000); c.renovar(); await g.mantenimiento();
  assert.equal(c.bloqueada, false);
  reloj.avanzar(30_000); c.renovar(); await g.mantenimiento();
  assert.equal(c.bloqueada, true);
  const m = g.estado().motores[0];
  assert.equal(m.estado, "bloqueado"); assert.match(m.mensaje ?? "", /tiempo máximo/); assert.match(m.mensaje ?? "", /no respondió a tiempo; no se matan procesos/);
  assert.equal(g.estado().pesadosActivos, 0);
});

test("la vigilancia periódica: programador inyectable, rondas que no se solapan, error contenido y apagado limpio", async () => {
  let f: (() => void) | null = null; let cancelada = false; let rondas = 0; let fallar = true;
  const v = crearVigilancia({ mantenimiento: async () => { rondas++; if (fallar) { fallar = false; throw new Error("boom"); } }, programar: (fn) => { f = fn; return { cancelar: () => { cancelada = true; } }; }, alError: () => undefined });
  v.iniciar(); v.iniciar();
  f!(); await esperarCondicion("ronda 1", async () => v.rondas === 1);
  f!(); await esperarCondicion("ronda 2 tras un fallo", async () => v.rondas === 2);
  assert.equal(rondas, 2); assert.equal(v.activa, true);
  await v.detener(); assert.equal(cancelada, true); assert.equal(v.activa, false);
  const { g } = entorno({ programar: (fn) => { f = fn; return { cancelar: () => undefined }; } });
  g.iniciarVigilancia(); await g.apagar();
});

test("disponibilidadPara: con un pesado activo el asistente recibe alternativa y NADA se interrumpe; sin pesado, ahora", async () => {
  const { g, motor, eventos } = entorno();
  motor("comfy", "pesado-gpu", 12000, 4000);
  const libre = await g.disponibilidadPara("asistente-gpu");
  assert.equal(libre.ahora, true); assert.equal(libre.alternativa, null);
  const c = await g.usar("comfy");
  const antes = [...eventos];
  const gpu = await g.disponibilidadPara("asistente-gpu");
  assert.deepEqual([gpu.ahora, gpu.alternativa], [false, "cpu"]); assert.match(gpu.motivo, /no se interrumpe/);
  assert.deepEqual([(await g.disponibilidadPara("vision")).alternativa, (await g.disponibilidadPara("whisper")).alternativa, (await g.disponibilidadPara("embeddings")).alternativa], ["modelo-ligero", "cpu", "cpu"]);
  assert.equal((await g.disponibilidadPara("asistente-cpu")).ahora, true, "la CPU no compite con la GPU");
  assert.deepEqual(eventos, antes, "consultar no carga ni libera nada");
  assert.equal(c.bloqueada, false);
  c.liberar();
  assert.equal((await g.disponibilidadPara("asistente-gpu")).ahora, true);
  // Sin VRAM libre medida (otra app): alternativa CPU; sin RAM: modelo ligero / esperar.
  const poca = entorno({ medir: async () => ({ ramAvailableMB: 30000, vramFreeMB: 1800 }) });
  assert.deepEqual([(await poca.g.disponibilidadPara("vision")).ahora, (await poca.g.disponibilidadPara("vision")).alternativa], [false, "cpu"]);
  const sinRam = entorno({ medir: async () => ({ ramAvailableMB: 6500, vramFreeMB: 15000 }) });
  assert.deepEqual([(await sinRam.g.disponibilidadPara("asistente-cpu")).alternativa, (await sinRam.g.disponibilidadPara("whisper")).alternativa], ["esperar", "modelo-ligero"]);
});

test("motores NO registrados se comportan como en el árbitro simple (compatibilidad) y los registrados no afectan a otros ligeros", async () => {
  const { g } = entorno();
  const c = await g.adquirir({ clase: "pesado", motor: "desconocido", trabajoId: "x" });
  assert.equal(c.motor, "desconocido"); assert.equal(g.estado().pesadosActivos, 1);
  c.liberar();
  assert.equal(g.estado().pesadosActivos, 0);
  assert.throws(() => g.registrar({ id: "mal id", clase: "cpu", cargar: async () => undefined, liberar: async () => undefined }), /no válido/);
  assert.throws(() => g.registrar({ id: "x", clase: "grande" as never, cargar: async () => undefined, liberar: async () => undefined }), /Clase/);
});

test("adaptadores de motores: se registran con su cargar()/descargar() y NO se cargan al registrar", async () => {
  const { registrarEjecutoresEnGestor, METADATOS_MOTORES } = await import("../../lib/lab/motores/registro-gestor.ts");
  const { crearEjecutoresReales } = await import("../../lib/lab/motores/adaptadores/index.ts");
  const { g } = entorno();
  const llamadas: string[] = [];
  const falso = (id: string) => ({ cargar: async () => { llamadas.push(`cargar:${id}`); }, descargar: async () => { llamadas.push(`descargar:${id}`); }, ejecutar: async () => ({}) });
  const ids = registrarEjecutoresEnGestor(g, { comfyui: falso("comfyui"), lightx2v: falso("lightx2v"), ffmpeg: falso("ffmpeg"), rife: falso("rife"), raro: falso("raro") });
  assert.deepEqual(ids, ["comfyui", "lightx2v", "ffmpeg", "rife", "raro"]);
  assert.deepEqual(llamadas, [], "registrar no carga nada");
  assert.deepEqual(g.estado().motores.map((m) => [m.id, m.clase]), [["comfyui", "pesado-gpu"], ["lightx2v", "pesado-gpu"], ["ffmpeg", "cpu"], ["rife", "ligero-gpu"], ["raro", "ligero-gpu"]]);
  (await g.usar("lightx2v")).liberar();
  assert.deepEqual(llamadas, ["cargar:lightx2v"]);
  (await g.usar("comfyui")).liberar();
  assert.deepEqual(llamadas, ["cargar:lightx2v", "descargar:lightx2v", "cargar:comfyui"], "pesado tras pesado: se descarga el anterior inactivo");
  assert.ok(METADATOS_MOTORES.seedvr2 && METADATOS_MOTORES.film);
  // Los ejecutores reales sin configurar están «bloqueados» (nunca simulan éxito): cargar() lanza y el gestor lo deja en «error», sin retener turno.
  const reales = crearEjecutoresReales({});
  const { g: g2 } = entorno();
  registrarEjecutoresEnGestor(g2, reales);
  await assert.rejects(g2.usar("lightx2v"), /no está configurado/);
  assert.equal(g2.estado().motores.find((m) => m.id === "lightx2v")!.estado, "error"); assert.equal(g2.estado().pesadosActivos, 0);
});

test("bloquearPesados: los pesados nuevos esperan con el motivo visible, lo en marcha no se interrumpe, los ligeros siguen y null lo levanta", async () => {
  const { g, motor } = entorno();
  motor("a", "pesado-gpu", 1, 1); motor("b", "pesado-gpu", 1, 1); motor("lig", "ligero-gpu", 1, 1);
  const a = await g.usar("a");
  g.bloquearPesados("GPU a 90 °C");
  assert.equal(a.bloqueada, false); assert.equal(g.estado().pesadosActivos, 1);
  let b: Awaited<ReturnType<typeof g.usar>> | null = null;
  const pb = g.usar("b", { trabajoId: "tb" }).then((c) => { b = c; });
  await esperarCondicion("b en cola", async () => g.estado().cola.length === 1);
  a.liberar(); // hay hueco, pero está bloqueado
  assert.equal(g.estado().cola[0].motivo, "GPU a 90 °C"); assert.equal(g.estado().bloqueoPesados, "GPU a 90 °C");
  (await g.usar("lig")).liberar();
  assert.equal(b, null);
  g.bloquearPesados(null);
  await pb;
  assert.ok(b); assert.equal(g.estado().bloqueoPesados, null);
  (b as unknown as { liberar(): void }).liberar();
});
