// Manejadores REALES de las etapas 10 «fragmentos» y 11 «continuidad» de GENJUTSU (lo que no necesita GPU es ffmpeg real).
// Etapa 10: parte el vídeo en fragmentos con `planLongVideo` (cortes de escena de la etapa 1, regla 4k+1, solape solo si la escena continúa),
// y para cada fragmento llama al MOTOR inyectado (`MotorFragmentos`; adaptadores ComfyUI/LightX2V en motores/adaptadores/fragmentos.ts).
// Continuidad al generar: antes de cada fragmento que continúa la escena se extrae, con ffmpeg, el último fotograma del anterior (y los
// del solapamiento, `planContinuidad`) y se le pasan al motor como referencia. Cada fragmento se escribe como `frag-NNN.mp4` (nombre
// versionado por el manifiesto: sha256) tras comprobar con ffprobe que trae EXACTAMENTE los fotogramas, fps y tamaño pedidos; un
// fragmento mal formado no se acepta. Escribe `fragmentos.json` (contrato de la etapa 13, fragmentos-contrato.ts), `fragmentos.mp4`
// (vista previa en bruto) y `progreso.json`.
// Recuperación: tras cada fragmento se anota en el manifiesto (`ctx.conservar`). Al reanudar solo se repiten los fragmentos cuyo
// archivo falta, está dañado (sha256 distinto) o cuyos parámetros cambiaron (el hash incluye el sha256 del vídeo de movimiento y del
// fragmento anterior: cambiar el movimiento invalida todos; rehacer uno invalida los siguientes de su escena).
// Sin motor (no se pasa `motor`) o si el motor lanza un error «bloqueado» (falta motor, nodo o modelo): etapa «bloqueada» con el motivo,
// sin escribir nada: NUNCA se simula un resultado.
// Etapa 11: sobre los fragmentos ya hechos mide cada costura (SSIM/luma del solape frente al final del anterior), prepara el plan de color
// (color.ts) y de recortes de solape/final (lo que la etapa 13 ejecuta de verdad), calcula los fotogramas esperados tras unir y deja
// `continuidad.json` y `referencias_cont.png` (los últimos fotogramas usados como referencia). No toca los fragmentos.
// Al integrarse: ejecutores/genjutsu-etapas.ts (`motorFragmentos`). Sin verificar: motores reales (GPU, PENDIENTE en Codex); vídeos
// largos (solo clips sintéticos de pocos fotogramas en pruebas).
import { readFile, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { esErrorBloqueado } from "../motores/canalizacion.ts";
import { execFfmpegReal } from "../motores/adaptadores/ffmpeg.ts";
import { planLongVideo } from "../largos/escenas.ts";
import { extractReferenceFrames, planContinuidad } from "../continuidad/plan.ts";
import { measureFragmentSeam } from "../continuidad/costura.ts";
import { planColorChain, type FragmentoColor } from "../continuidad/color.ts";
import { rangosDeSalida } from "../continuidad/regeneracion.ts";
import { medirSalida } from "../continuidad/union-completa.ts";
import { sha256Archivo } from "../modelos/hash.ts";
import { localPath, type Exec } from "../video/ffmpeg.ts";
import { EtapaBloqueada, type ContextoEtapa, type Manejador } from "./ejecutar.ts";
import { hashParams, writeFileAtomic } from "./manifiesto.ts";
import {
  leerFragmentosJson, leerProgreso, type FragmentoListado, type ListaFragmentosArchivo, type MotorFragmentos, type ProgresoFragmentos, type SolicitudFragmento,
} from "./fragmentos-contrato.ts";

export type OpcionesFragmentos = {
  /** Motor de vídeo por fragmento. Sin él la etapa 10 queda bloqueada con el motivo (no se simula). */
  motor?: MotorFragmentos;
  ffmpeg?: string;
  ffprobe?: string;
  exec?: (cmd: string, args: string[], senal: AbortSignal) => ReturnType<typeof execFfmpegReal>;
  /** Prompt común; por defecto la instrucción de la etapa 7 si está en el manifiesto. */
  prompt?: string;
  /** SSIM mínimo del solape por debajo del cual la costura se marca «revisar» (por defecto 0,6). */
  umbralSsim?: number;
};

export const SIN_MOTOR_FRAGMENTOS = "No hay motor de generación de vídeo configurado (LightX2V o ComfyUI con el modelo de vídeo): los fragmentos no se generan ni se simulan.";
const BASE = ["-hide_banner", "-loglevel", "error", "-y"];
const json = (v: unknown) => JSON.stringify(v, null, 1);
const esObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const MAX_REF_MONTAJE = 16;

async function leerJson(ruta: string): Promise<unknown> {
  try { return JSON.parse(await readFile(ruta, "utf8")); } catch { throw new Error("Un archivo de una etapa previa no se puede leer como JSON."); }
}
async function leerTextoOpcional(ruta: string): Promise<string | undefined> {
  try { return await readFile(ruta, "utf8"); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw e; }
}

type ParamsFragmentos = { modelo: { nombre: string; version: string }; semilla: number; maxFrames: number; solapamiento: number; fps: number };
function leerParams(p: unknown): ParamsFragmentos {
  const q = esObj(p) ? p : {};
  const m = esObj(q.modelo) ? q.modelo : {};
  const num = (v: unknown, que: string, min: number): number => { if (typeof v !== "number" || !Number.isFinite(v) || v < min) throw new Error(`El parámetro «${que}» de la etapa fragmentos no es válido.`); return v; };
  const maxFrames = num(q.maxFrames, "maxFrames", 5), solapamiento = num(q.solapamiento, "solapamiento", 0), fps = num(q.fps, "fps", 0.001);
  if (!Number.isInteger(maxFrames) || (maxFrames - 1) % 4 !== 0) throw new Error(`El máximo de fotogramas por fragmento (${maxFrames}) debe cumplir la regla 4k+1.`);
  if (!Number.isInteger(solapamiento)) throw new Error("El solapamiento debe ser un número entero de fotogramas.");
  return { modelo: { nombre: typeof m.nombre === "string" ? m.nombre : "sin-definir", version: typeof m.version === "string" ? m.version : "0" }, semilla: Math.trunc(num(q.semilla ?? 0, "semilla", 0)), maxFrames, solapamiento, fps };
}

/** Convierte cualquier error «bloqueado» (de motores, de la etapa o de regeneración) en una etapa bloqueada con el mismo motivo. */
function comoBloqueo(e: unknown): unknown {
  if (e instanceof EtapaBloqueada) return e;
  if (esErrorBloqueado(e) || (typeof e === "object" && e !== null && (e as { bloqueada?: unknown }).bloqueada === true)) return new EtapaBloqueada((e as Error).message);
  return e;
}

export function manejadoresFragmentosGenjutsu(o: OpcionesFragmentos = {}): Record<string, Manejador> {
  const ffmpeg = o.ffmpeg ?? "ffmpeg", ffprobe = o.ffprobe ?? "ffprobe";
  const real = o.exec ?? execFfmpegReal;
  const execDe = (ctx: ContextoEtapa): Exec => async (cmd, args) => {
    const r = await real(cmd, args, ctx.senal);
    if (r.noEncontrado) throw new EtapaBloqueada(`falta el programa ${cmd} en el PATH.`);
    return { stdout: r.stdout, stderr: r.stderr, code: r.code };
  };
  const ejecutar = async (ctx: ContextoEtapa, args: string[]) => {
    const r = await execDe(ctx)(ffmpeg, args);
    if (ctx.senal.aborted) throw new Error("cancelada");
    if (r.code !== 0) throw new Error(`ffmpeg falló: ${r.stderr.trim().split("\n").slice(-2).join(" ") || "sin detalle"}`);
  };
  const archivoDe = (ctx: ContextoEtapa, etapa: string, nombre: string) => ctx.archivosDe(etapa).find((f) => f.path === `${etapa}/${nombre}`);

  return {
    // ---------------------------------------------------------------- etapa 10
    async fragmentos(ctx) {
      if (!o.motor) throw new EtapaBloqueada(SIN_MOTOR_FRAGMENTOS);
      const motor = o.motor;
      try {
        return await generar(ctx, motor);
      } catch (e) {
        throw comoBloqueo(e);
      } finally {
        await motor.liberar?.().catch(() => undefined); // descargar el motor al terminar, también si falló
      }
    },

    // ---------------------------------------------------------------- etapa 11
    async continuidad(ctx) {
      const exec = execDe(ctx);
      const lista = leerFragmentosJson(await readFile(await ctx.rutaDe("fragmentos", "fragmentos.json"), "utf8"));
      const params = (esObj(ctx.etapa.params) ? ctx.etapa.params : {}) as { igualarColor?: boolean; politicaSemilla?: string; maxFotogramasReferencia?: number };
      const umbral = o.umbralSsim ?? 0.6;
      const rutas = new Map<string, string>();
      for (const f of lista.fragmentos) {
        const ruta = await ctx.rutaDe("fragmentos", f.archivo);
        const hash = await sha256Archivo(ruta).catch(() => undefined);
        if (hash !== f.sha256) throw new Error(`El fragmento «${f.id}» falta o está dañado (sha256 distinto): hay que regenerarlo antes de aplicar la continuidad.`);
        rutas.set(f.id, ruta);
      }
      const advertencias: string[] = [];
      const costuras: Array<Record<string, unknown>> = [];
      for (let i = 1; i < lista.fragmentos.length; i++) {
        const prev = lista.fragmentos[i - 1], cur = lista.fragmentos[i];
        if (!cur.continuesScene || cur.overlapFrames < 1) { costuras.push({ entre: [prev.id, cur.id], tipo: "corte-de-escena", medida: false }); continue; }
        const n = Math.min(cur.overlapFrames, 6, prev.usefulFrames);
        // El solape del fragmento actual repite el final ÚTIL del anterior: sus primeros fotogramas se comparan con los últimos del anterior.
        const aStart = prev.usefulFrames - cur.overlapFrames;
        const m = await measureFragmentSeam(exec, { fileA: rutas.get(prev.id) as string, aStart, fileB: rutas.get(cur.id) as string, bStart: 0, count: n }, ffmpeg);
        const revisar = m.ssimMin < umbral;
        if (revisar) advertencias.push(`La costura entre «${prev.id}» y «${cur.id}» se parece poco (SSIM mínimo ${m.ssimMin.toFixed(2)} < ${umbral}): conviene revisarla o regenerar «${cur.id}».`);
        costuras.push({ entre: [prev.id, cur.id], tipo: "solape", medida: true, fotogramasComparados: n, ssimMedio: m.ssimMean, ssimMin: m.ssimMin, saltoLumaMedio: m.lumaDiffMean, saltoLumaMax: m.lumaDiffMax, estado: revisar ? "revisar" : "correcta" });
      }
      const color: Array<{ id: string; aplicado: boolean; motivo: string }> = [];
      if (params.igualarColor !== false) {
        const fc: FragmentoColor[] = lista.fragmentos.map((f) => ({ id: f.id, file: rutas.get(f.id) as string, frames: f.frames, overlapFrames: f.overlapFrames, continuesScene: f.continuesScene }));
        const reg = await planColorChain(exec, fc, {}, ffmpeg);
        reg.forEach((r, i) => { if (r) color.push({ id: lista.fragmentos[i].id, aplicado: r.aplicado, motivo: r.motivo }); });
      }
      const usables = lista.fragmentos.map((f) => ({ usefulFrames: f.usefulFrames, overlapFrames: f.continuesScene ? f.overlapFrames : 0, transicion: f.continuesScene ? (f.transicion ?? "fundido") : ("corte" as const) }));
      const rangos = rangosDeSalida(usables, lista.fps);
      const recortes = lista.fragmentos.map((f, i) => ({
        id: f.id,
        recortarInicio: i > 0 && f.continuesScene && f.transicion === "corte" ? f.overlapFrames : 0,
        fundeSolape: i > 0 && f.continuesScene && f.transicion !== "corte" ? f.overlapFrames : 0,
        recortarFinal: f.frames - f.usefulFrames,
      }));
      // Referencias: último fotograma de cada fragmento (los que condicionan al siguiente), en una tira de miniaturas.
      const muestra = lista.fragmentos.slice(0, MAX_REF_MONTAJE);
      const nombres: string[] = [];
      for (const [i, f] of muestra.entries()) {
        const tmp = await ctx.rutaSalida(`rc_${String(i + 1).padStart(3, "0")}.png`);
        await ejecutar(ctx, [...BASE, "-i", localPath(rutas.get(f.id) as string), "-vf", `select=eq(n\\,${f.frames - 1}),scale=160:-2`, "-frames:v", "1", "-fps_mode", "passthrough", localPath(tmp)]);
        nombres.push(`rc_${String(i + 1).padStart(3, "0")}.png`);
      }
      const montaje = await ctx.rutaSalida("referencias_cont.png");
      const patron = join(dirname(montaje), "rc_%03d.png");
      await ejecutar(ctx, [...BASE, "-framerate", "1", "-i", localPath(patron), "-vf", `tile=${nombres.length}x1`, "-frames:v", "1", localPath(montaje)]);
      for (const n of nombres) await rm(await ctx.rutaSalida(n), { force: true });
      const informe = {
        version: 1, fps: lista.fps,
        politica: { igualarColor: params.igualarColor !== false, politicaSemilla: lista.continuidad.politicaSemilla, maxFotogramasReferencia: lista.continuidad.maxFotogramasReferencia, umbralSsim: umbral,
          nota: "La imagen inicial y los fotogramas de referencia se aplicaron al GENERAR (etapa 10); aquí se mide la costura y se prepara lo que la unión (etapa 13) ejecuta: recorte de solapes, fundidos y color." },
        fragmentos: lista.fragmentos.map((f, i) => ({ escenaContinua: f.continuesScene, transicion: f.transicion ?? null, rango: rangos[i], ...recortes[i] })),
        costuras, color,
        fotogramasEsperadosTrasUnir: rangos[rangos.length - 1].finFotograma, duracionEsperadaSeg: rangos[rangos.length - 1].finSeg,
        miniaturas: nombres.length, advertencias,
      };
      return { archivos: [{ nombre: "continuidad.json", datos: json(informe) }, { nombre: "referencias_cont.png" }] };
    },
  };

  // ------------------------------------------------------------------ generación (etapa 10)
  async function generar(ctx: ContextoEtapa, motor: MotorFragmentos) {
    const p = leerParams(ctx.etapa.params);
    const meta = await leerJson(await ctx.rutaDe("analisis_escena", "metadatos.json")) as { duracionSeg?: number };
    const escenas = await leerJson(await ctx.rutaDe("analisis_escena", "escenas.json")) as { cortesSeg?: number[] };
    if (typeof meta.duracionSeg !== "number" || !(meta.duracionSeg > 0)) throw new Error("metadatos.json de la etapa de análisis no trae la duración del vídeo.");
    const movFile = archivoDe(ctx, "movimiento", "movimiento.mp4");
    if (!movFile) throw new Error("La etapa «movimiento» no dejó movimiento.mp4: no hay con qué generar los fragmentos.");
    const movRuta = await ctx.rutaDe("movimiento", "movimiento.mp4");
    const mov = await medirSalida(execDe(ctx), movRuta, ffprobe);
    const plan = planLongVideo({
      duration: meta.duracionSeg, fps: p.fps, cuts: Array.isArray(escenas.cortesSeg) ? escenas.cortesSeg.filter((c) => typeof c === "number") : [],
      modelLimits: { model: p.modelo.nombre, version: p.modelo.version, maxFrames: p.maxFrames, overlapFrames: p.solapamiento },
      memoryProfile: "alto", baseSeed: p.semilla, hasAudio: false,
    });
    if (plan.fragments.length > 200) throw new Error(`El plan tiene ${plan.fragments.length} fragmentos; el máximo es 200.`);
    if (mov.fotogramas < plan.totalFrames - 1) throw new Error(`El vídeo de movimiento tiene ${mov.fotogramas} fotogramas y el plan necesita ${plan.totalFrames}.`);
    if (Math.abs(mov.fps - p.fps) > 0.01) throw new Error(`El vídeo de movimiento va a ${mov.fps} fps y el plan a ${p.fps}.`);
    const contratos = planContinuidad(plan.fragments, { politicaSemilla: "derivada", maxFotogramasReferencia: 4, prompt: o.prompt ?? (await promptDeInstrucciones(ctx)) });
    const refsEstaticas: string[] = [];
    const refFile = archivoDe(ctx, "preparacion", "referencias.png");
    if (refFile) refsEstaticas.push(await ctx.rutaDe("preparacion", "referencias.png"));

    const rutaProgreso = await ctx.rutaSalida("progreso.json");
    const progreso: ProgresoFragmentos = leerProgreso(await leerTextoOpcional(rutaProgreso));
    const nuevo: ProgresoFragmentos = { version: 1, ultimaEjecucion: [], fragmentos: {} };
    const rutaFragmento = new Map<string, string>();
    const hechos: string[] = [];
    let shaPrevio: string | null = null;
    const exec = execDe(ctx);

    for (const [i, f] of plan.fragments.entries()) {
      if (ctx.senal.aborted) throw new Error("cancelada");
      const c = contratos[i];
      const nombre = `${f.id}.mp4`;
      const ruta = await ctx.rutaSalida(nombre);
      const continua = c.modo === "continuar";
      const hash = hashParams({
        id: f.id, start: f.startFrame, frames: f.frames, useful: f.usefulFrames, overlap: f.overlapFrames, continua, semilla: c.semilla, prompt: c.prompt,
        modelo: p.modelo, fps: p.fps, ancho: mov.ancho, alto: mov.alto, movimiento: movFile.sha256, estaticas: refFile?.sha256 ?? null, anterior: continua ? shaPrevio : null,
        refs: c.referencias.map((r) => r.indiceLocal),
      });
      // ¿Sirve el resultado anterior? Solo si el hash de parámetros coincide Y el archivo está íntegro (sha256 real).
      const previo = progreso.fragmentos[f.id];
      let motivo = "Sin resultado previo.";
      if (previo) {
        if (previo.paramsHash !== hash) motivo = "Cambiaron sus parámetros o el fragmento anterior/el movimiento del que depende.";
        else {
          const real = await sha256Archivo(ruta).catch(() => undefined);
          if (real === previo.sha256) {
            rutaFragmento.set(f.id, ruta); hechos.push(nombre); nuevo.fragmentos[f.id] = previo; shaPrevio = previo.sha256;
            nuevo.ultimaEjecucion.push({ id: f.id, accion: "reutilizado", motivo: "Íntegro (sha256 verificado): no se repite." });
            continue;
          }
          motivo = real === undefined ? "El archivo del fragmento no está." : "El archivo del fragmento está dañado (sha256 distinto).";
        }
      }
      // Continuidad: fotogramas del anterior extraídos con ffmpeg y pasados al motor.
      const refAbs: string[] = [];
      let ultimoAnterior: string | null = null;
      if (continua && c.referencias.length > 0) {
        const destinos = new Map<string, string>();
        for (const r of c.referencias) destinos.set(r.archivo, await ctx.rutaSalida(r.archivo));
        await extractReferenceFrames(exec, c, (id) => rutaFragmento.get(id) as string, (n) => destinos.get(n) as string, ffmpeg);
        for (const r of c.referencias) refAbs.push(destinos.get(r.archivo) as string);
        ultimoAnterior = refAbs[refAbs.length - 1];
      }
      const salidaTmp = await ctx.rutaSalida(`${f.id}.tmp.mp4`);
      await rm(salidaTmp, { force: true });
      const sol: SolicitudFragmento = {
        id: f.id, indice: i, frames: f.frames, fps: p.fps, ancho: mov.ancho, alto: mov.alto, semilla: c.semilla, prompt: c.prompt, modelo: p.modelo,
        continuaEscena: continua, solapamiento: c.solapamiento,
        movimiento: { ruta: movRuta, inicioFotograma: f.startFrame, fotogramas: Math.min(f.frames, mov.fotogramas - f.startFrame) },
        imagenInicial: refAbs[0] ?? null, referenciasContinuidad: refAbs, ultimoFotogramaAnterior: ultimoAnterior, referenciasEstaticas: refsEstaticas, salida: salidaTmp,
      };
      ctx.progreso(`Generando ${f.id} (${i + 1}/${plan.fragments.length})`);
      await motor(sol, ctx.senal);
      if (ctx.senal.aborted) throw new Error("cancelada");
      // Validación del resultado: un fragmento mal formado NO se acepta ni se anota.
      const st = await stat(salidaTmp).catch(() => null);
      if (!st || !st.isFile() || st.size === 0) throw new Error(`El motor terminó pero no dejó el vídeo del fragmento «${f.id}» (archivo ausente o vacío).`);
      const med = await medirSalida(exec, salidaTmp, ffprobe).catch((e) => { throw new Error(`El vídeo que devolvió el motor para «${f.id}» no se puede leer (${e instanceof Error ? e.message.slice(0, 120) : "error"}).`); });
      if (med.fotogramas !== f.frames) throw new Error(`El motor devolvió ${med.fotogramas} fotogramas para «${f.id}» y se pedían ${f.frames}.`);
      if (Math.abs(med.fps - p.fps) > 0.01) throw new Error(`El motor devolvió «${f.id}» a ${med.fps} fps y se pedían ${p.fps}.`);
      if (med.ancho !== mov.ancho || med.alto !== mov.alto) throw new Error(`El motor devolvió «${f.id}» a ${med.ancho}×${med.alto} y se pedían ${mov.ancho}×${mov.alto}.`);
      await rename(salidaTmp, ruta);
      const sha = await sha256Archivo(ruta);
      const reg = { paramsHash: hash, archivo: nombre, sha256: sha, bytes: (await stat(ruta)).size, frames: f.frames, version: (previo?.version ?? 0) + 1 };
      rutaFragmento.set(f.id, ruta); hechos.push(nombre); nuevo.fragmentos[f.id] = reg; shaPrevio = sha;
      nuevo.ultimaEjecucion.push({ id: f.id, accion: previo ? "regenerado" : "generado", motivo: previo ? motivo : "Primera generación." });
      // Punto de recuperación tras cada fragmento: queda en el manifiesto aunque la etapa falle después.
      await writeFileAtomic(rutaProgreso, json({ ...nuevo, fragmentos: { ...nuevo.fragmentos } }));
      await ctx.conservar([...hechos, "progreso.json"]);
    }
    await writeFileAtomic(rutaProgreso, json(nuevo));

    const listado: FragmentoListado[] = plan.fragments.map((f, i) => ({
      id: f.id, indice: i, archivo: `${f.id}.mp4`, frames: f.frames, usefulFrames: f.usefulFrames, overlapFrames: contratos[i].modo === "continuar" ? f.overlapFrames : 0,
      continuesScene: contratos[i].modo === "continuar",
      ...(i > 0 ? { transicion: (contratos[i].modo === "continuar" && f.overlapFrames >= 1 ? "fundido" : "corte") as "fundido" | "corte" } : {}),
      semilla: contratos[i].semilla, sha256: nuevo.fragmentos[f.id].sha256, inicioFotograma: f.startFrame, escena: f.sceneIndex,
    }));
    const archivo: ListaFragmentosArchivo = { version: 1, fps: p.fps, ancho: mov.ancho, alto: mov.alto, modelo: p.modelo, continuidad: { politicaSemilla: "derivada", maxFotogramasReferencia: 4 }, fragmentos: listado };
    leerFragmentosJson(json(archivo)); // el contrato que lee la etapa 13 se valida también al escribirlo
    // Vista previa en bruto (sin recortar solapes): concatena los fragmentos tal cual.
    const previa = await ctx.rutaSalida("fragmentos.mp4");
    const entradas = plan.fragments.flatMap((f) => ["-i", localPath(rutaFragmento.get(f.id) as string)]);
    const filtro = plan.fragments.map((_, i) => `[${i}:v]scale=${mov.ancho}:${mov.alto},setsar=1[v${i}]`).join(";") + `;${plan.fragments.map((_, i) => `[v${i}]`).join("")}concat=n=${plan.fragments.length}:v=1:a=0[v]`;
    await ejecutar(ctx, [...BASE, ...entradas, "-filter_complex", filtro, "-map", "[v]", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", localPath(previa)]);
    return {
      archivos: [
        { nombre: "fragmentos.json", datos: json(archivo) }, { nombre: "fragmentos.mp4" }, ...hechos.map((nombre) => ({ nombre })), { nombre: "progreso.json" },
      ],
    };
  }

  async function promptDeInstrucciones(ctx: ContextoEtapa): Promise<string> {
    if (!archivoDe(ctx, "instrucciones", "instrucciones.json")) return "";
    try {
      const d = await leerJson(await ctx.rutaDe("instrucciones", "instrucciones.json"));
      return esObj(d) && typeof d.instruccion === "string" ? d.instruccion.slice(0, 2000) : "";
    } catch { return ""; }
  }
}
