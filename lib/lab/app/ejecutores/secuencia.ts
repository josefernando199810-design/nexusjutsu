// Aplicación de laboratorio — ejecutores de la cola para «Secuencia cinematográfica» (bloque S1).
//   "secuencia-imagenes": genera las escenas UNA A UNA (nunca varias en GPU a la vez; el gestor de recursos concede un solo pesado al
//     trabajo entero). Cada imagen se guarda en <datos>/secuencias/... en cuanto termina (versión nueva, nunca se sobrescribe) y se copia a
//     la carpeta del trabajo para que aparezca en «Mis generaciones». Si el trabajo se corta (reinicio, pausa, OOM), al reanudarse
//     continúa en la siguiente escena sin repetir lo que ESE trabajo ya guardó. Las escenas aprobadas no se tocan.
//   "secuencia-mejora": escala y refina (denoise bajo) la imagen original de cada escena a Medio/Ultra, conservando la composición y la
//     versión original (secuencia/mejora.ts).
//   "secuencia-video": lo implementa el bloque S2 (secuencia-montaje.ts, import tolerante en secuencia/puente-montaje.ts); si aún no
//     existe, el tipo queda registrado y «disponible()» explica el motivo (la cola lo deja «pendiente de validación»).
// REUTILIZA sin modificar: clienteComfy/recolectorEstrategia/leerRecursos/dimensiones y los grafos de imagen.ts (vía secuencia/referencias.ts).
// Honestidad: sin ComfyUI/modelo el trabajo queda pendiente de validación; los avisos (referencias no aplicadas, escalado sin modelo…)
//   se guardan en las notas de cada versión y en «avisos-secuencia.txt». Sin verificar: ejecución con ComfyUI/GPU reales.
import { copyFile, mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ArchivoSalida, Ejecutor, TrabajoFila } from "../nucleo/trabajos.ts";
import { clienteComfy, type ClienteComfy, type OpcionesComfy } from "./comfy.ts";
import type { ContextoEjecutores } from "./index.ts";
import { recolectorEstrategia } from "./video.ts";
import { dimensiones, leerRecursos } from "./imagen.ts";
import { aplicarValidacion, puenteMontaje } from "../../secuencia/puente-montaje.ts";
import { agregarVersion, leer, leerVersion, modificar, rutaArchivo, MIME_EXT } from "../../secuencia/almacen.ts";
import { objetivosGenerar, promptEfectivo, fijarEstado } from "../../secuencia/escenas.ts";
import { promptDeEscena, semillaEscena } from "../../secuencia/guia.ts";
import { construirGrafoMejora, fuenteDeMejora, planificarMejora, yaTieneCalidad } from "../../secuencia/mejora.ts";
import { arquitecturaDe, condicionarReferencias, construirGrafoEscena, ErrorBloqueo, negativoPara, resolucionEscena, resolverModeloSecuencia, reunirReferencias, type ModeloResuelto } from "../../secuencia/referencias.ts";
import { validarParamsImagenes, validarParamsMejora, RANGO_CALIDAD, type Calidad, type Escena, type Secuencia } from "../../secuencia/tipos.ts";

const pad = (n: number) => String(n).padStart(2, "0");
const cancelado = () => new Error("cancelado");

async function motivoComfy(c: ContextoEjecutores): Promise<string | null> {
  const e = await c.motor().estado();
  if (!e.comfy.ok) return `Necesita ComfyUI en marcha: ${e.comfy.motivo}`;
  const recursos = await leerRecursos(c.datos);
  if (!recursos.some((r) => (r.kind === "checkpoint" || r.kind === "diffusion-image") && (r.inventory === "instalado" || r.inventory === "verificado"))) return "No hay ningún modelo de imagen (checkpoint) instalado en la biblioteca de Modelos.";
  return null;
}
async function vramLibre(c: ContextoEjecutores): Promise<number | null> {
  const e = await c.motor().estado();
  if (e.comfy.ok) { const v = e.comfy.dispositivos.map((d) => d.vramLibreMB).find((x): x is number => typeof x === "number"); if (v !== undefined) return v; }
  return Array.isArray(e.gpu) && e.gpu.length ? e.gpu[0].vramLibreMB : null;
}

type Entorno = { cx: { datos: string; rutaSubida: ContextoEjecutores["rutaSubida"] }; recursos: Awaited<ReturnType<typeof leerRecursos>>; esquema: Record<string, unknown> | undefined; resuelto: ModeloResuelto; vram: number | null };

/** Prepara modelo/LoRA y esquema UNA vez por trabajo (mismo modelo para todas las escenas). Un problema de configuración bloquea las escenas objetivo. */
async function prepararEntorno(c: ContextoEjecutores, sec: Secuencia): Promise<Entorno> {
  const recursos = await leerRecursos(c.datos);
  const vram = await vramLibre(c);
  const motor = c.motor();
  await motor.estado(true);
  const resuelto = resolverModeloSecuencia(recursos, sec.guia, sec.promptGeneral || sec.titulo, sec.estiloVisual, vram);
  if (resuelto.automatico && !sec.guia.modeloId) {
    // Se fija el modelo elegido para que TODOS los trabajos posteriores de esta secuencia usen el mismo (consistencia entre escenas).
    await modificar(c.datos, sec.ownerId, sec.id, (s) => { if (!s.guia.modeloId) s.guia.modeloId = resuelto.modelo.id; });
  }
  return { cx: { datos: c.datos, rutaSubida: c.rutaSubida }, recursos, esquema: motor.esquema(), resuelto, vram };
}
async function bloquear(c: ContextoEjecutores, sec: Secuencia, ids: string[], motivo: string) {
  await modificar(c.datos, sec.ownerId, sec.id, (s) => { for (const e of s.escenas) if (ids.includes(e.id) && e.estado !== "aprobada") fijarEstado(e, "bloqueada", motivo); });
}
async function liberarGenerando(c: ContextoEjecutores, ownerId: string, id: string, escenaId: string, estado: "pendiente" | "error", motivo?: string) {
  await modificar(c.datos, ownerId, id, (s) => {
    const e = s.escenas.find((x) => x.id === escenaId);
    if (e && e.estado === "generando") fijarEstado(e, e.versionActual !== null && estado === "pendiente" ? "lista" : estado, motivo);
  });
}

async function copiarSalidas(c: ContextoEjecutores, t: TrabajoFila, dir: string, sec: Secuencia, mejora: boolean, avisos: string[]): Promise<ArchivoSalida[]> {
  const salidas: ArchivoSalida[] = [];
  await mkdir(dir, { recursive: true });
  for (const e of sec.escenas) {
    const v = [...e.versiones].reverse().find((x) => x.trabajoId === t.id && (mejora ? x.origen === "mejorada" : x.origen !== "mejorada" || x.calidad !== "Normal"));
    if (!v) continue;
    const ext = v.archivo.split(".").pop()!;
    const nombre = `escena-${pad(e.orden)}-v${v.n}.${ext}`;
    await copyFile(rutaArchivo(c.datos, sec.ownerId, sec.id, v.archivo), join(dir, nombre));
    salidas.push({ nombre, mime: MIME_EXT[ext], bytes: (await stat(join(dir, nombre))).size });
  }
  if (avisos.length) {
    const texto = avisos.join("\n") + "\n";
    await writeFile(join(dir, "avisos-secuencia.txt"), texto);
    salidas.push({ nombre: "avisos-secuencia.txt", mime: "text/plain", bytes: Buffer.byteLength(texto) });
  }
  return salidas;
}

export function ejecutoresSecuencia(c: ContextoEjecutores, deps: { cliente?: (url: string) => ClienteComfy } = {}): Record<string, Ejecutor> {
  const cliente = deps.cliente ?? ((u: string) => clienteComfy(u));

  /** Mejora UNA escena (escalado + refinado) y guarda la versión «mejorada»; la original queda intacta. */
  async function mejorarEscena(o: { t: TrabajoFila; dir: string; senal: AbortSignal; env: Entorno; sec: Secuencia; escena: Escena; calidad: "Medio" | "Ultra"; api: ClienteComfy; opciones: (o: OpcionesComfy) => OpcionesComfy; progreso: (f: number | null, etapa?: string) => void; avisos: string[] }): Promise<boolean> {
    const fuente = fuenteDeMejora(o.escena);
    if (!fuente) return false;
    const leida = await leerVersion(c.datos, o.sec.ownerId, o.sec.id, o.escena, fuente.n);
    if (!leida) throw new Error(`Falta el archivo de la versión ${fuente.n} de la escena ${o.escena.orden}.`);
    const entrada = join(o.dir, `entrada-${o.escena.id.slice(0, 8)}.${leida.ext}`);
    await writeFile(entrada, leida.bytes);
    const dims = fuente.ancho && fuente.alto ? { w: fuente.ancho, h: fuente.alto } : await dimensiones(entrada, o.senal);
    const plan = planificarMejora(o.calidad, { ancho: dims.w, alto: dims.h }, o.env.recursos, o.env.esquema);
    const semilla = semillaEscena(o.sec.guia, o.escena);
    const arq = arquitecturaDe(o.env.resuelto.modelo);
    const grafo = construirGrafoMejora({
      modelo: o.env.resuelto.modelo, loras: o.env.resuelto.loras, prompt: promptDeEscena(promptEfectivo(o.escena), o.sec.guia, o.sec.estiloVisual), negativo: negativoPara(arq, o.sec.guia),
      semilla, entrada: `entrada-${o.escena.id.slice(0, 8)}.${leida.ext}`, plan, prefijo: `nexus-lab/secuencia-mejora-${o.calidad.toLowerCase()}`,
    });
    const res = await o.api.ejecutar(grafo, o.opciones({ senal: o.senal, entradas: [{ nombre: `entrada-${o.escena.id.slice(0, 8)}.${leida.ext}`, ruta: entrada }], progreso: o.progreso }));
    const im = res.find((r) => r.mime.startsWith("image/"));
    if (!im) throw new Error("ComfyUI no devolvió ninguna imagen al mejorar la escena.");
    const notas = [`Mejorada desde la versión ${fuente.n} (original conservada).`, ...plan.notas];
    o.avisos.push(...plan.notas.filter((n) => /lanczos|reducida/i.test(n)).map((n) => `Escena ${o.escena.orden}: ${n}`));
    const v = await agregarVersion(c.datos, o.sec.ownerId, o.sec.id, o.escena.id, im.datos, {
      calidad: o.calidad, origen: "mejorada", semilla, modelo: o.env.resuelto.modelo.name, loras: o.env.resuelto.loras.map((l) => l.nombre), notas, trabajoId: o.t.id, ancho: plan.ancho, alto: plan.alto,
    }, (e) => { const m = e.motivo; if (e.estado !== "aprobada") { fijarEstado(e, "lista"); if (m) e.motivo = m; } }); // conserva el aviso de la base
    return v !== null;
  }

  const imagenes: Ejecutor = {
    disponible: () => motivoComfy(c),
    validar: validarParamsImagenes,
    async ejecutar(t, ctx) {
      const p = validarParamsImagenes(t.parametros);
      const sec0 = await leer(c.datos, t.ownerId, p.secuenciaId);
      if (!sec0) throw new Error("La secuencia ya no existe.");
      const nuevos = objetivosGenerar(sec0, p.escenas);
      // Reanudación tras un corte ENTRE la base y la mejora: la escena ya está «lista» (versión base de ESTE trabajo) pero no tiene la calidad
      // pedida; no entra en los objetivos de generar, así que se añade para que se ejecute solo su mejora (nunca se da por hecha en Normal).
      const faltaMejora = RANGO_CALIDAD[p.calidad] > 0 ? sec0.escenas.filter((e) => e.estado === "lista" && e.trabajoId === t.id && e.versiones.some((v) => v.trabajoId === t.id) && !yaTieneCalidad(e, p.calidad as Calidad) && (!p.escenas || p.escenas.includes(e.id)) && !nuevos.some((x) => x.id === e.id)) : [];
      const objetivos = [...nuevos, ...faltaMejora].sort((a, b) => a.orden - b.orden);
      if (!objetivos.length) { ctx.progreso(1, "No hay escenas pendientes"); return []; }
      const a = await c.ajustes();
      const api = cliente(a.comfyUrl);
      const memoria = recolectorEstrategia(ctx);
      const ids = objetivos.map((e) => e.id);
      let env: Entorno, arq: ReturnType<typeof arquitecturaDe>, res: { ancho: number; alto: number; avisos: string[] };
      try {
        env = await prepararEntorno(c, sec0);
        arq = arquitecturaDe(env.resuelto.modelo);
        res = resolucionEscena(arq, sec0.aspecto, env.resuelto.modelo);
      } catch (e) {
        if (e instanceof ErrorBloqueo) { await bloquear(c, sec0, ids, e.message); throw e; }
        throw e;
      }
      const avisos: string[] = res.avisos.map((x) => `Resolución: ${x}`);
      let hechas = 0;
      for (const [i, objetivo] of objetivos.entries()) {
        if (ctx.senal.aborted) throw cancelado();
        const sec = await leer(c.datos, t.ownerId, p.secuenciaId);
        if (!sec) throw new Error("La secuencia se eliminó mientras se generaba.");
        const e0 = sec.escenas.find((x) => x.id === objetivo.id);
        if (!e0 || e0.estado === "aprobada") continue; // eliminada o aprobada entretanto: no se toca
        const tieneBase = e0.estado === "lista" && e0.trabajoId === t.id && e0.versiones.some((v) => v.trabajoId === t.id);
        if (tieneBase) {
          // Reanudación: lo que ESTE trabajo ya guardó no se regenera (ni se duplica la versión base). Pero si se pidió Medio/Ultra y la
          // escena aún no tiene esa calidad (corte entre la base y la mejora), se ejecuta SOLO la mejora: nunca se da por hecho Normal.
          if (RANGO_CALIDAD[p.calidad] > 0 && !yaTieneCalidad(e0, p.calidad as Calidad)) {
            const base = i / objetivos.length, parte = 1 / objetivos.length;
            const etiqueta = `Escena ${e0.orden} de ${sec.escenas.length} (${i + 1}/${objetivos.length})`;
            ctx.progreso(base, `${etiqueta} · mejora ${p.calidad}`);
            try {
              await mejorarEscena({ t, dir: ctx.dir, senal: ctx.senal, env, sec, escena: e0, calidad: p.calidad as "Medio" | "Ultra", api, opciones: memoria.opciones, avisos, progreso: (f, et) => ctx.progreso(f === null ? null : base + parte * f, et ? `${etiqueta} · mejora ${p.calidad}: ${et}` : `${etiqueta} · mejora ${p.calidad}`) });
            } catch (err) { if (ctx.senal.aborted) throw cancelado(); throw err; } // la base queda guardada: «Reanudar» solo repite la mejora
          }
          hechas++; continue;
        }
        const r1 = await modificar(c.datos, t.ownerId, p.secuenciaId, (s) => {
          const e = s.escenas.find((x) => x.id === objetivo.id)!;
          if (!(e.estado === "generando" && e.trabajoId === t.id)) e.intentos++;
          fijarEstado(e, "generando"); e.trabajoId = t.id;
        });
        if (!r1) throw new Error("La secuencia se eliminó mientras se generaba.");
        const sec2 = r1.secuencia, escena = sec2.escenas.find((x) => x.id === objetivo.id)!;
        const base = i / objetivos.length, parte = 1 / objetivos.length;
        const etiqueta = `Escena ${escena.orden} de ${sec2.escenas.length} (${i + 1}/${objetivos.length})`;
        ctx.progreso(base, etiqueta);
        try {
          const refs = await reunirReferencias(env.cx, sec2, escena);
          const cond = condicionarReferencias(refs.usar, arq, env.esquema);
          const entradas = [...cond.entradas];
          let baseGrafo: { nombre: string; denoise: number } | undefined;
          if (escena.base) {
            const ruta = await c.rutaSubida(t.ownerId, escena.base.subidaId).catch(() => null);
            const ext = ruta ? /\.(png|jpg|webp)$/.exec(ruta)?.[1] : null;
            if (!ruta || !ext) throw new ErrorBloqueo("La imagen que se debía transformar ya no existe o no es PNG, JPEG o WebP.");
            baseGrafo = { nombre: `base.${ext}`, denoise: escena.base.denoise };
            entradas.push({ nombre: baseGrafo.nombre, ruta });
          }
          const semilla = semillaEscena(sec2.guia, escena);
          const grafo = construirGrafoEscena({
            modelo: env.resuelto.modelo, loras: env.resuelto.loras, prompt: promptDeEscena(promptEfectivo(escena), sec2.guia, sec2.estiloVisual), negativo: negativoPara(arq, sec2.guia), semilla,
            ancho: res.ancho, alto: res.alto, ...(cond.referencias ? { referencias: cond.referencias } : {}), ...(baseGrafo ? { base: baseGrafo } : {}), prefijo: `nexus-lab/secuencia-${pad(escena.orden)}`,
          });
          const salida = await api.ejecutar(grafo, memoria.opciones({ senal: ctx.senal, entradas, progreso: (f, et) => ctx.progreso(f === null ? null : base + parte * f * (p.calidad === "Normal" ? 1 : 0.6), et ? `${etiqueta}: ${et}` : etiqueta) }));
          const im = salida.find((x) => x.mime.startsWith("image/"));
          if (!im) throw new Error("ComfyUI no devolvió ninguna imagen.");
          const notas = [...refs.avisos, ...cond.avisos, ...cond.aplicadas.map((x) => `Aplicada: ${x}`), ...(env.resuelto.loras.length ? [`LoRA: ${env.resuelto.loras.map((l) => `${l.nombre} (${l.peso})`).join(", ")}`] : [])];
          for (const n of [...refs.avisos, ...cond.avisos]) avisos.push(`Escena ${escena.orden}: ${n}`);
          const v = await agregarVersion(c.datos, t.ownerId, p.secuenciaId, escena.id, im.datos, {
            calidad: "Normal", origen: baseGrafo ? "transformada" : "generada", semilla, modelo: env.resuelto.modelo.name, loras: env.resuelto.loras.map((l) => l.nombre), notas, trabajoId: t.id, ancho: res.ancho, alto: res.alto,
          }, (e) => {
            fijarEstado(e, "lista"); e.trabajoId = t.id;
            // Un aviso (referencia que no se pudo usar…) se ve en el estado de la escena de la página, no solo en las notas de la versión.
            const av = [...refs.avisos, ...cond.avisos].join(" ").slice(0, 400);
            if (av) e.motivo = av;
          });
          if (!v) continue; // la eliminaron mientras se generaba: no se guarda nada
          hechas++;
          if (RANGO_CALIDAD[p.calidad] > 0) {
            // Calidad pedida > Normal: se genera la base y se mejora en el mismo trabajo (la elegida se respeta; nunca se baja).
            const sec3 = (await leer(c.datos, t.ownerId, p.secuenciaId))!, e3 = sec3.escenas.find((x) => x.id === escena.id);
            if (e3) await mejorarEscena({ t, dir: ctx.dir, senal: ctx.senal, env, sec: sec3, escena: e3, calidad: p.calidad as "Medio" | "Ultra", api, opciones: memoria.opciones, avisos, progreso: (f, et) => ctx.progreso(f === null ? null : base + parte * (0.6 + 0.4 * f), et ? `${etiqueta} · mejora ${p.calidad}: ${et}` : `${etiqueta} · mejora ${p.calidad}`) });
          }
          ctx.progreso((i + 1) / objetivos.length, `${etiqueta}: guardada`);
        } catch (e) {
          if (ctx.senal.aborted) { await liberarGenerando(c, t.ownerId, p.secuenciaId, escena.id, "pendiente", "Pausada o cancelada: se generará al reanudar."); throw cancelado(); }
          if (e instanceof ErrorBloqueo) { await modificar(c.datos, t.ownerId, p.secuenciaId, (s) => { const x = s.escenas.find((y) => y.id === escena.id); if (x) fijarEstado(x, "bloqueada", e.message); }); avisos.push(`Escena ${escena.orden}: ${e.message}`); continue; }
          await liberarGenerando(c, t.ownerId, p.secuenciaId, escena.id, "error", (e as Error).message?.slice(0, 300) || "Error al generar la escena.");
          throw e; // la cola decide (fallo o reintento tras falta de memoria); lo ya guardado se conserva y se reanuda
        }
      }
      if (hechas === 0 && avisos.length) throw new Error(`No se generó ninguna escena: ${avisos[avisos.length - 1]}`);
      const final = (await leer(c.datos, t.ownerId, p.secuenciaId)) ?? sec0;
      const salidas = await copiarSalidas(c, t, ctx.dir, final, false, avisos);
      salidas.push(...(await memoria.salidas(ctx.dir)));
      ctx.progreso(1, "Terminado");
      return salidas;
    },
  };

  const mejora: Ejecutor = {
    disponible: () => motivoComfy(c),
    validar: validarParamsMejora,
    async ejecutar(t, ctx) {
      const p = validarParamsMejora(t.parametros);
      const sec0 = await leer(c.datos, t.ownerId, p.secuenciaId);
      if (!sec0) throw new Error("La secuencia ya no existe.");
      const objetivos = sec0.escenas.filter((e) => {
        if (e.versionActual === null) return false;
        if (p.escenas !== "todas" && !p.escenas.includes(e.id)) return false;
        if (e.estado === "aprobada" && p.escenas === "todas" && !p.incluirAprobadas) return false; // sin autorización no se toca lo aprobado
        return true;
      });
      const api = cliente((await c.ajustes()).comfyUrl);
      const memoria = recolectorEstrategia(ctx);
      const env = await prepararEntorno(c, sec0);
      const avisos: string[] = [];
      for (const [i, o] of objetivos.entries()) {
        if (ctx.senal.aborted) throw cancelado();
        const sec = await leer(c.datos, t.ownerId, p.secuenciaId);
        const e = sec?.escenas.find((x) => x.id === o.id);
        if (!sec || !e) continue;
        const base = i / objetivos.length, parte = 1 / objetivos.length;
        const etiqueta = `Mejorando escena ${e.orden} a ${p.calidad} (${i + 1}/${objetivos.length})`;
        if (e.versiones.some((v) => v.trabajoId === t.id && v.origen === "mejorada")) continue; // reanudación
        if (yaTieneCalidad(e, p.calidad as Calidad)) { avisos.push(`Escena ${e.orden}: ya tenía calidad ${e.versiones.find((v) => v.n === e.versionActual)!.calidad} o superior; no se repite.`); continue; }
        ctx.progreso(base, etiqueta);
        try {
          await mejorarEscena({ t, dir: ctx.dir, senal: ctx.senal, env, sec, escena: e, calidad: p.calidad, api, opciones: memoria.opciones, avisos, progreso: (f, et) => ctx.progreso(f === null ? null : base + parte * f, et ? `${etiqueta}: ${et}` : etiqueta) });
        } catch (err) {
          if (ctx.senal.aborted) throw cancelado();
          throw err; // lo ya mejorado queda guardado; «Reanudar» continúa en la siguiente
        }
      }
      const final = (await leer(c.datos, t.ownerId, p.secuenciaId)) ?? sec0;
      const salidas = await copiarSalidas(c, t, ctx.dir, final, true, avisos);
      salidas.push(...(await memoria.salidas(ctx.dir)));
      ctx.progreso(1, "Terminado");
      return salidas;
    },
  };

  // Montaje de vídeo: lo aporta S2; si no está, el tipo existe pero «disponible()» da el motivo (pendiente de validación, nunca simulado).
  const video: Record<string, Ejecutor> = puenteMontaje.ejecutores ? puenteMontaje.ejecutores(c) : {
    "secuencia-video": {
      disponible: async () => puenteMontaje.motivo ?? "El montaje de vídeo de la secuencia aún no está instalado.",
      validar: (x) => {
        const o = x as { secuenciaId?: unknown; plan?: unknown } | null;
        if (!o || typeof o !== "object" || typeof o.secuenciaId !== "string" || !o.plan || typeof o.plan !== "object") throw new Error("Faltan la secuencia o el plan de montaje.");
        return { secuenciaId: o.secuenciaId, plan: puenteMontaje.validarPlan ? aplicarValidacion(puenteMontaje.validarPlan, o.plan) : o.plan };
      },
      ejecutar: async () => { throw new Error("El montaje de vídeo no está disponible."); },
    },
  };
  return { "secuencia-imagenes": imagenes, "secuencia-mejora": mejora, ...video };
}
