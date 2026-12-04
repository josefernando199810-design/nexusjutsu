// Manejadores de las etapas de GENJUTSU que usan ComfyUI y/o preparan sus entradas con ffmpeg real:
// 2 seguimiento, 3 pose, 4 profundidad y cámara, 5 máscaras, 8 preparación, 9 movimiento, 12 sincronía labial, 14 interpolación y 15 restauración.
// (La 7 está en manejadores-instrucciones.ts, la 10 en motores/adaptadores/fragmento-comfy.ts, la 11/13/16 en manejadores-fragmentos/ffmpeg.ts.)
// Qué hace cada una (GPU = pasa por el ComfyUI conectado con una plantilla de lib/lab/genjutsu/workflows validada contra su /object_info;
// CPU = ffmpeg real sobre lo que dejaron las anteriores):
//   2  GPU: SAM 2 por personaje (un punto inicial cada uno) -> mask-<id>.mp4; CPU: cajas por fotograma de esas máscaras y seguimiento.ts
//          (pistas, oclusiones, avisos de intercambio) -> pistas.json, cajas.json.
//   3  GPU: DWPose (origen humano) o AnimalPose/AP-10K (origen cuadrúpedo) y/o flujo UniMatch (destinos sin esqueleto); CPU: asigna cada
//          persona detectada a su personaje por la caja, transfiere la pose al esqueleto de DESTINO (control-pose.ts) y lo dibuja -> poses.json,
//          poses.mp4 (+ flujo.mp4). Un animal nunca recibe un esqueleto humano, ni un humano uno de animal.
//   4  GPU: Depth Anything V2 -> profundidad.mp4. camara.json: la cámara NO se estima (no hay nodo verificado): se declara y se conserva
//          por construcción (el fondo original se mantiene en la etapa 9).
//   5  CPU: máscaras limpias (umbral + dilatación) por personaje y su unión -> mascaras.mp4, mascaras.json, mascara-<id>.mp4.
//   8  CPU: tamaño de generación (múltiplos de 16, área acotada) y montaje de las referencias en UNA imagen (VACE solo admite una) ->
//          condiciones.json, referencias.png.
//   9  CPU: vídeo de control para VACE = fotogramas originales fuera de la máscara y, dentro, el esqueleto de destino / el flujo enmascarado;
//          y la máscara de generación -> movimiento.mp4, mascara_control.mp4, movimiento.json.
//   12 GPU: une los fragmentos (como la 13) y LatentSync ajusta los labios al audio -> labios.mp4.   14 GPU: RIFE -> interpolado.mp4.
//   15 GPU: SeedVR2 -> restaurado.mp4.
// Sin ComfyUI (o sin un nodo/modelo): EtapaBloqueada con el motivo; nunca se simula un resultado. Las etapas CPU no necesitan ComfyUI.
// Sin verificar: ejecución real de los nodos (GPU, Windows: Codex), calidad del control con VACE, reorientación humano -> cuadrúpedo.
import { copyFile, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { aplicarTransferencia, TOPOLOGIAS, type Pose, type TopologiaId } from "../genjutsu/esqueletos.ts";
import { resolverControl, type ControlPersonaje } from "../genjutsu/control-pose.ts";
import { asignarPersonas, cajasDeMascaras, escribirRawPoses, parsearOpenposeJson, type EsqueletoDibujable } from "../genjutsu/poses.ts";
import { seguir, type Caja, type DeteccionesFotograma } from "../genjutsu/seguimiento.ts";
import { localPath } from "../video/ffmpeg.ts";
import { crearNucleoComfy, nombreSubida, tamanoGeneracion, type AsignacionComfy, type DepsComfy, type NucleoComfy } from "./comfy-ejecucion.ts";
import { EtapaBloqueada, type ContextoEtapa, type Manejador } from "./ejecutar.ts";
import { manejadoresFfmpegGenjutsu } from "./manejadores-ffmpeg.ts";

const json = (v: unknown) => JSON.stringify(v, null, 1);
const esObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const par2 = (v: number) => Math.max(2, Math.round(v / 2) * 2);
const redondear = (v: number, d = 4) => Math.round(v * 10 ** d) / 10 ** d;
const CRF = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "10", "-pix_fmt", "yuv420p"];
/** Ancho de las cajas por fotograma (miniatura de la máscara): suficiente para una caja y barato en memoria. */
const ANCHO_CAJAS = 160;

const idsArchivo = (a: AsignacionComfy) => a.origenId; // ya validado como [\w-]{1,64} en opcionesDePeticion
const archivoMascaraCruda = (a: AsignacionComfy) => `mask-${idsArchivo(a)}.mp4`;
const archivoMascara = (a: AsignacionComfy) => `mascara-${idsArchivo(a)}.mp4`;

type Bloque = { origenId: string; destinoId: string; anatomia: string; control: ControlPersonaje };

export function manejadoresComfyGenjutsu(deps: DepsComfy): Record<string, Manejador> {
  const n = crearNucleoComfy(deps);
  const topologiaDe = (ctx: ContextoEtapa): TopologiaId => {
    const t = deps.topologiaOrigen ?? (esObj(ctx.etapa.params) && typeof ctx.etapa.params.topologia === "string" ? ctx.etapa.params.topologia : "dwpose133");
    if (!(t in TOPOLOGIAS)) throw new Error(`Topología de pose desconocida: ${t}.`);
    return t as TopologiaId;
  };
  const controles = (ctx: ContextoEtapa): Bloque[] =>
    deps.asignaciones.map((a) => ({ origenId: a.origenId, destinoId: a.destinoId, anatomia: a.anatomia, control: resolverControl({ anatomia: a.anatomia, mapeo: a.mapeo }, topologiaDe(ctx)) }));
  const temporal = async (ctx: ContextoEtapa, nombre: string) => join(dirname(await ctx.rutaSalida("tmp-etapa.txt")), nombre);
  const videoDePrevia = async (ctx: ContextoEtapa): Promise<string> => {
    const [previa] = ctx.etapa.dependsOn;
    const v = ctx.archivosDe(previa).find((f) => f.path.endsWith(".mp4"));
    if (!v) throw new Error(`La etapa «${previa}» no dejó ningún vídeo (.mp4) de entrada.`);
    return ctx.rutaDe(previa, v.path.split("/").pop() as string);
  };
  const origen = async (ctx: ContextoEtapa) => n.sonda(ctx, deps.video);
  const gen = (p: { width: number; height: number }) => tamanoGeneracion(p.width, p.height, deps.maxPixelesGeneracion);
  const leerJson = async (ruta: string): Promise<unknown> => { try { return JSON.parse(await readFile(ruta, "utf8")); } catch { throw new Error("Un archivo de una etapa previa no se puede leer como JSON."); } };

  /** Sube el vídeo de origen y devuelve el nombre con el que lo referencia el grafo. */
  const subidaVideo = (ruta: string, ext = "mp4") => { const nombre = nombreSubida(ext); return { nombre, entradas: [{ nombre, ruta }] }; };

  return {
    // ======================================================================== 2 · seguimiento
    async seguimiento_personajes(ctx) {
      await n.info(ctx); // sin ComfyUI: bloqueada «No hay motor disponible» antes de pedir nada más
      const p = await origen(ctx);
      const maxOclusion = esObj(ctx.etapa.params) && typeof ctx.etapa.params.maxOclusion === "number" ? ctx.etapa.params.maxOclusion : 30;
      const avisos: string[] = [];
      const semillas = deps.asignaciones.map((a) => {
        const dadas = deps.semillas?.[a.origenId];
        if (dadas?.length) return { puntos: dadas, porDefecto: false };
        if (deps.asignaciones.length === 1) { avisos.push(`«${a.origenId}»: no se indicó dónde está; se usó el centro del encuadre como punto inicial de SAM 2 (revisa mask-${a.origenId}.mp4).`); return { puntos: [{ x: 0.5, y: 0.5 }], porDefecto: true }; }
        return null;
      });
      const faltan = deps.asignaciones.filter((_, i) => !semillas[i]).map((a) => a.origenId);
      if (faltan.length > 0) throw new EtapaBloqueada(`Para seguir a varios personajes hace falta un punto inicial de cada uno en el primer fotograma (SAM 2 no los distingue solo); faltan: ${faltan.join(", ")}.`);

      const aw = ANCHO_CAJAS, ah = par2((ANCHO_CAJAS * p.height) / p.width);
      const cajasPor: Array<Array<Caja | null>> = [];
      const archivos = [];
      for (const [i, a] of deps.asignaciones.entries()) {
        const sub = subidaVideo(deps.video);
        const pts = (semillas[i] as { puntos: Array<{ x: number; y: number }> }).puntos.map((q) => ({ x: Math.round(q.x * (p.width - 1)), y: Math.round(q.y * (p.height - 1)) }));
        const r = await n.correr(ctx, { plantilla: "seguimiento_sam2", paso: `sam2-${i}`, valores: { video: sub.nombre, fps: p.fps, prefijo: `nx-sam2-${i}`, puntos: JSON.stringify(pts) }, entradas: sub.entradas });
        const salida = await ctx.rutaSalida(archivoMascaraCruda(a));
        await copyFile(r.rutas[0], salida);
        await n.borrar(r.dirTmp);
        const raw = await n.leerGris(ctx, salida, aw, ah, await temporal(ctx, `tmp-gris-${i}.raw`));
        const cajas = cajasDeMascaras(raw, aw, ah);
        if (cajas.length === 0 || cajas.every((c) => c === null)) throw new Error(`SAM 2 no encontró a «${a.origenId}» en ningún fotograma (máscara vacía): revisa el punto inicial.`);
        cajasPor.push(cajas);
        archivos.push({ nombre: archivoMascaraCruda(a) });
      }
      const total = Math.max(...cajasPor.map((c) => c.length));
      // seguimiento.ts sobre las cajas de las máscaras: pistas con oclusiones y avisos (cada personaje ya viene identificado por SAM 2).
      const frames: DeteccionesFotograma[] = [];
      const indices: Array<Array<number>> = []; // por fotograma: personaje de cada detección
      for (let f = 0; f < total; f++) {
        const det: DeteccionesFotograma = { fotograma: f, detecciones: [] }, quien: number[] = [];
        cajasPor.forEach((c, i) => { const caja = c[f]; if (caja) { det.detecciones.push({ caja, confianza: 1 }); quien.push(i); } });
        frames.push(det); indices.push(quien);
      }
      const r = seguir(frames, { maxOclusion });
      const votos = deps.asignaciones.map(() => new Map<string, number>());
      for (const a of r.asignaciones) { const i = indices[a.fotograma]?.[a.indice]; if (i !== undefined) votos[i].set(a.pistaId, (votos[i].get(a.pistaId) ?? 0) + 1); }
      const personajes = deps.asignaciones.map((a, i) => {
        const pista = [...votos[i].entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? null;
        const vis = cajasPor[i].map((c, f) => (c ? f : -1)).filter((f) => f >= 0);
        return { origenId: a.origenId, destinoId: a.destinoId, pistaId: pista, mascara: archivoMascaraCruda(a), fotogramasVisibles: vis.length, primerFotograma: vis[0] ?? null, ultimoFotograma: vis[vis.length - 1] ?? null, puntoInicialPorDefecto: (semillas[i] as { porDefecto: boolean }).porDefecto };
      });
      for (const [i, pr] of personajes.entries()) if (votos[i].size > 1) avisos.push(`«${pr.origenId}» salió repartido en ${votos[i].size} pistas: puede haber oclusiones largas o intercambios (ver avisos del seguimiento).`);
      const cajasJson = { version: 1, fotogramas: total, fps: p.fps, cajaNormalizada: "x,y,w,h entre 0 y 1", personajes: Object.fromEntries(deps.asignaciones.map((a, i) => [a.origenId, cajasPor[i].map((c) => (c ? [redondear(c.x), redondear(c.y), redondear(c.w), redondear(c.h)] : null))])) };
      const pistasJson = {
        version: 1, fps: p.fps, fotogramas: total, ancho: p.width, alto: p.height,
        metodo: "SAM 2 (GPU, un recorrido por personaje con su punto inicial) + lib/lab/genjutsu/seguimiento.ts (CPU: pistas, oclusiones y avisos a partir de las cajas de las máscaras)",
        personajes, pistas: r.pistas.map((q) => ({ id: q.id, estado: q.estado, primerFotograma: q.primerFotograma, ultimoFotograma: q.ultimoFotograma, visibles: q.visibles, ocluidos: q.ocluidos })), avisosSeguimiento: r.avisos, avisos,
      };
      return { archivos: [{ nombre: "pistas.json", datos: json(pistasJson) }, { nombre: "cajas.json", datos: json(cajasJson) }, ...archivos] };
    },

    // ======================================================================== 3 · pose
    async extraccion_pose(ctx) {
      const topo = topologiaDe(ctx);
      const bloques = controles(ctx);
      const origenAnimal = TOPOLOGIAS[topo].familia === "cuadrupedo";
      const conEsqueleto = bloques.filter((b) => b.control.tipo === "esqueleto");
      const conFlujo = bloques.filter((b) => b.control.tipo === "flujo");
      const p = await origen(ctx);
      const g = gen(p);
      const total = p.frames;
      const avisos: string[] = [];
      const archivos: Array<{ nombre: string; datos?: string }> = [];
      const resolucion = Math.min(1024, Math.max(256, Math.round(Math.min(p.width, p.height) / 64) * 64));
      let posesPorFotograma: Array<{ personas: Pose[] }> = [];
      let videoDwpose: string | null = null;

      if (conEsqueleto.length > 0) {
        const sub = subidaVideo(deps.video);
        const r = await n.correr(ctx, { plantilla: origenAnimal ? "pose_animalpose" : "pose_dwpose", paso: origenAnimal ? "animalpose" : "dwpose", valores: { video: sub.nombre, fps: p.fps, prefijo: "nx-pose", resolucion }, entradas: sub.entradas });
        const bruto = esObj(r.ui["2"]) ? (r.ui["2"] as Record<string, unknown>).openpose_json : undefined;
        const texto = Array.isArray(bruto) ? (typeof bruto[0] === "string" ? bruto[0] : JSON.stringify(bruto)) : typeof bruto === "string" ? bruto : null;
        if (!texto) throw new EtapaBloqueada("El nodo de pose instalado no devolvió «openpose_json» (¿versión de comfyui_controlnet_aux sin esa salida?): no se puede asignar la pose a cada personaje.");
        posesPorFotograma = parsearOpenposeJson(texto, origenAnimal ? "animal" : "humano");
        videoDwpose = await temporal(ctx, "tmp-dwpose.mp4");
        await copyFile(r.rutas[0], videoDwpose);
        await n.borrar(r.dirTmp);
      }
      if (conFlujo.length > 0) {
        const sub = subidaVideo(deps.video);
        const r = await n.correr(ctx, { plantilla: "flujo_unimatch", paso: "flujo", valores: { video: sub.nombre, fps: p.fps, prefijo: "nx-flujo" }, entradas: sub.entradas });
        const salida = await ctx.rutaSalida("flujo.mp4");
        await n.ejecutarFfmpeg(ctx, ["-i", localPath(r.rutas[0]), "-vf", `scale=${g.ancho}:${g.alto}:flags=lanczos,tpad=stop=1:stop_mode=clone,setsar=1`, "-r", String(p.fps), ...CRF, localPath(salida)]);
        await n.borrar(r.dirTmp);
        archivos.push({ nombre: "flujo.mp4" });
      }

      // Asignación persona -> personaje por las cajas de la etapa 2, y transferencia al esqueleto de DESTINO.
      const cajas = (await leerJson(await ctx.rutaDe("seguimiento_personajes", "cajas.json"))) as { personajes?: Record<string, Array<number[] | null>> };
      const cajaDe = (id: string, f: number): Caja | null => { const c = cajas.personajes?.[id]?.[f]; return c && c.length === 4 ? { x: c[0], y: c[1], w: c[2], h: c[3] } : null; };
      const esqueletos: EsqueletoDibujable[][] = [];
      const porPersonaje = new Map<string, Array<Record<string, number[]> | null>>();
      for (const b of conEsqueleto) porPersonaje.set(b.origenId, []);
      for (let f = 0; f < total; f++) {
        const dib: EsqueletoDibujable[] = [];
        const personas = posesPorFotograma[f]?.personas ?? [];
        const asign = asignarPersonas(personas, Object.fromEntries(conEsqueleto.map((b) => [b.origenId, cajaDe(b.origenId, f)])));
        for (const b of conEsqueleto) {
          const c = b.control as Extract<ControlPersonaje, { tipo: "esqueleto" }>;
          const pose = asign[b.origenId];
          if (!pose) { porPersonaje.get(b.origenId)?.push(null); continue; }
          const t = aplicarTransferencia({ pares: c.pares }, pose);
          dib.push({ huesos: c.huesos, pose: t });
          porPersonaje.get(b.origenId)?.push(Object.fromEntries(Object.entries(t).filter(([, v]) => v).map(([k, v]) => [k, [redondear((v as { x: number }).x), redondear((v as { y: number }).y), redondear((v as { c: number }).c, 2)]])));
        }
        esqueletos.push(dib);
      }
      for (const b of conEsqueleto) {
        const lista = porPersonaje.get(b.origenId) ?? [];
        const con = lista.filter(Boolean).length;
        if (con === 0) throw new Error(`No se pudo asignar ninguna pose a «${b.origenId}»: el detector no encontró a nadie dentro de su máscara.`);
        if (con < lista.length * 0.5) avisos.push(`«${b.origenId}» tiene pose en solo ${con} de ${lista.length} fotogramas (oclusiones o detección débil).`);
        const c = b.control as Extract<ControlPersonaje, { tipo: "esqueleto" }>;
        if (c.avisos.length) avisos.push(...c.avisos.map((x) => `«${b.origenId}»: ${x}`));
      }
      // poses.mp4: el vídeo de DWPose tal cual si todos son humanos con la misma topología; si no, el esqueleto de destino dibujado.
      const salida = await ctx.rutaSalida("poses.mp4");
      const directa = conEsqueleto.length > 0 && !origenAnimal && conEsqueleto.every((b) => (b.control as { imagenDirecta?: boolean }).imagenDirecta === true) && videoDwpose !== null;
      if (directa) {
        await n.ejecutarFfmpeg(ctx, ["-i", localPath(videoDwpose as string), "-vf", `scale=${g.ancho}:${g.alto}:flags=lanczos,setsar=1`, "-r", String(p.fps), ...CRF, localPath(salida)]);
      } else if (conEsqueleto.length > 0) {
        // Se dibuja en un lienzo acotado (≤ 640×368: el RGB crudo de un vídeo largo a 720p ocuparía gigas en disco) y ffmpeg lo escala al tamaño de generación.
        const lienzo = tamanoGeneracion(p.width, p.height, 640 * 368);
        const raw = await temporal(ctx, "tmp-poses.raw");
        await escribirRawPoses(raw, lienzo.ancho, lienzo.alto, esqueletos);
        try { await n.ejecutarFfmpeg(ctx, ["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${lienzo.ancho}x${lienzo.alto}`, "-framerate", String(p.fps), "-i", localPath(raw), "-vf", `scale=${g.ancho}:${g.alto}:flags=bilinear`, ...CRF, localPath(salida)]); }
        finally { await n.borrar(raw); }
      } else {
        await n.ejecutarFfmpeg(ctx, ["-f", "lavfi", "-i", `color=c=black:s=${g.ancho}x${g.alto}:r=${p.fps}`, "-frames:v", String(Math.max(1, total)), ...CRF, localPath(salida)]);
        avisos.push("Ningún personaje se mueve con esqueleto: poses.mp4 va en negro y el movimiento sale del flujo (flujo.mp4).");
      }
      if (videoDwpose) await n.borrar(videoDwpose);
      const posesJson = {
        version: 1, fps: p.fps, fotogramas: total, ancho: g.ancho, alto: g.alto, topologiaOrigen: topo,
        detector: conEsqueleto.length === 0 ? null : origenAnimal ? "AnimalPosePreprocessor (AP-10K, comfyui_controlnet_aux)" : "DWPreprocessor (DWPose, comfyui_controlnet_aux)",
        poseDeOrigen: origenAnimal ? "animal (AP-10K)" : "humana (OpenPose-18 de DWPose)",
        nota: "Las coordenadas van normalizadas (0..1) y ya están en el esqueleto de DESTINO de cada personaje. No se reorientan los ejes (humano vertical, cuadrúpedo horizontal): se transfiere ritmo y fase.",
        personajes: bloques.map((b) => b.control.tipo === "esqueleto"
          ? { origenId: b.origenId, destinoId: b.destinoId, anatomia: b.anatomia, control: "esqueleto", modo: b.control.modo, topologiaDestino: b.control.topologiaDestino, avisos: b.control.avisos, poses: porPersonaje.get(b.origenId) }
          : { origenId: b.origenId, destinoId: b.destinoId, anatomia: b.anatomia, control: "flujo", motivo: b.control.motivo, avisos: b.control.avisos }),
        avisos,
      };
      return { archivos: [{ nombre: "poses.json", datos: json(posesJson) }, { nombre: "poses.mp4" }, ...archivos] };
    },

    // ======================================================================== 4 · profundidad y cámara
    async profundidad_camara(ctx) {
      const p = await origen(ctx);
      const g = gen(p);
      const sub = subidaVideo(deps.video);
      const resolucion = Math.min(1024, Math.max(256, Math.round(Math.min(p.width, p.height) / 64) * 64));
      const r = await n.correr(ctx, { plantilla: "profundidad_depthanything", paso: "profundidad", valores: { video: sub.nombre, fps: p.fps, prefijo: "nx-profundidad", resolucion }, entradas: sub.entradas });
      const salida = await ctx.rutaSalida("profundidad.mp4");
      await n.ejecutarFfmpeg(ctx, ["-i", localPath(r.rutas[0]), "-vf", `scale=${g.ancho}:${g.alto}:flags=lanczos,setsar=1`, "-r", String(p.fps), ...CRF, localPath(salida)]);
      await n.borrar(r.dirTmp);
      const quiereCamara = esObj(ctx.etapa.params) ? ctx.etapa.params.camara !== false : true;
      const camara = {
        version: 1, estimada: false, preservar: quiereCamara,
        motivo: "No hay un nodo de estimación de cámara verificado en el código oficial de ComfyUI/paquetes: la trayectoria NO se estima ni se inventa.",
        conservacion: "El movimiento de cámara se conserva por construcción: la etapa «movimiento» mantiene los fotogramas originales fuera de la máscara del personaje, así que el fondo y su cámara no se regeneran.",
        pendiente: "Estimar la cámara (p. ej. con un nodo de DepthCrafter/MegaSaM) solo hará falta si se quiere mover la cámara o cambiar el fondo.",
      };
      return { archivos: [{ nombre: "profundidad.mp4" }, { nombre: "camara.json", datos: json(camara) }] };
    },

    // ======================================================================== 5 · máscaras (CPU)
    async mascaras(ctx) {
      const p = await origen(ctx);
      const g = gen(p);
      const personajes = [];
      const salidas = [];
      for (const [i, a] of deps.asignaciones.entries()) {
        const entrada = await ctx.rutaDe("seguimiento_personajes", archivoMascaraCruda(a));
        const salida = await ctx.rutaSalida(archivoMascara(a));
        await n.ejecutarFfmpeg(ctx, ["-i", localPath(entrada), "-vf", `fps=${p.fps},scale=${g.ancho}:${g.alto}:flags=neighbor,format=gray,lut=y=if(gt(val\\,127)\\,255\\,0),dilation,dilation,format=yuv420p`, ...CRF, localPath(salida)]);
        const aw = 80, ah = par2((80 * g.alto) / g.ancho);
        const raw = await n.leerGris(ctx, salida, aw, ah, await temporal(ctx, `tmp-gris-${i}.raw`));
        const por = aw * ah, fr = Math.floor(raw.length / por);
        let blancos = 0, conMascara = 0;
        for (let f = 0; f < fr; f++) { let c = 0; for (let k = f * por; k < (f + 1) * por; k++) if (raw[k] > 127) c++; blancos += c; if (c > 0) conMascara++; }
        if (conMascara === 0) throw new Error(`La máscara de «${a.origenId}» está vacía en todos los fotogramas.`);
        personajes.push({ origenId: a.origenId, destinoId: a.destinoId, archivo: archivoMascara(a), fotogramasConMascara: conMascara, fotogramas: fr, coberturaMedia: redondear(blancos / (por * Math.max(1, fr))) });
        salidas.push({ nombre: archivoMascara(a) });
      }
      // Unión de todas las máscaras (el área que se regenera).
      const union = await ctx.rutaSalida("mascaras.mp4");
      const rutas = await Promise.all(deps.asignaciones.map(async (a) => localPath(await ctx.rutaSalida(archivoMascara(a)))));
      const args = rutas.flatMap((r) => ["-i", r]);
      let filtro: string;
      if (rutas.length === 1) filtro = "[0:v]format=gray,format=yuv420p[u]";
      else {
        const pre = rutas.map((_, i) => `[${i}:v]format=gray[g${i}]`);
        const mezcla: string[] = [];
        let acum = "g0";
        for (let i = 1; i < rutas.length; i++) { const sal = `m${i}`; mezcla.push(`[${acum}][g${i}]blend=all_mode=lighten:shortest=1[${sal}]`); acum = sal; }
        filtro = [...pre, ...mezcla, `[${acum}]format=yuv420p[u]`].join(";");
      }
      await n.ejecutarFfmpeg(ctx, [...args, "-filter_complex", filtro, "-map", "[u]", ...CRF, localPath(union)]);
      const info = {
        version: 1, fps: p.fps, ancho: g.ancho, alto: g.alto, personajes, union: "mascaras.mp4",
        procesado: ["umbral 127 (blanco = personaje)", "dilatación de 2 píxeles (cubre bordes y sombras para la regeneración)", "tamaño de generación (múltiplo de 16)"],
        origen: "SAM 2 (etapa «seguimiento_personajes»); aquí solo se limpian y se unen en CPU con ffmpeg.",
      };
      return { archivos: [{ nombre: "mascaras.mp4" }, { nombre: "mascaras.json", datos: json(info) }, ...salidas] };
    },

    // ======================================================================== 8 · preparación (CPU)
    async preparacion(ctx) {
      const p = await origen(ctx);
      const g = gen(p);
      const todas = [...new Set(deps.asignaciones.flatMap((a) => a.rutasReferencia))];
      if (todas.length === 0) throw new Error("No hay ninguna imagen de referencia del destino para preparar.");
      const MAX = 6;
      const usadas = todas.slice(0, MAX);
      const avisos: string[] = [];
      if (todas.length > MAX) avisos.push(`Hay ${todas.length} referencias y VACE solo recibe una imagen: se montan las ${MAX} primeras.`);
      if (g.reducido) avisos.push(`El vídeo (${p.width}×${p.height}) se genera a ${g.ancho}×${g.alto} para no pasar del área máxima; la restauración (etapa 15) puede devolverle detalle.`);
      if (g.ancho !== p.width || g.alto !== p.height) avisos.push(`Tamaño de generación ${g.ancho}×${g.alto} (múltiplo de 16 exigido por Wan); el original mide ${p.width}×${p.height}.`);
      const cols = Math.ceil(Math.sqrt(usadas.length)), filas = Math.ceil(usadas.length / cols);
      const cw = Math.floor(g.ancho / cols), ch = Math.floor(g.alto / filas);
      const salida = await ctx.rutaSalida("referencias.png");
      const args = usadas.flatMap((r) => ["-i", localPath(r)]);
      const celdas = usadas.map((_, i) => `[${i}:v]scale=${cw}:${ch}:force_original_aspect_ratio=decrease,pad=${cw}:${ch}:(ow-iw)/2:(oh-ih)/2:color=white,setsar=1[c${i}]`).join(";");
      const montaje = usadas.length === 1 ? `[c0]pad=${g.ancho}:${g.alto}:(ow-iw)/2:(oh-ih)/2:color=white[o]`
        : `${usadas.map((_, i) => `[c${i}]`).join("")}xstack=inputs=${usadas.length}:layout=${usadas.map((_, i) => `${(i % cols) * cw}_${Math.floor(i / cols) * ch}`).join("|")}:fill=white[x];[x]pad=${g.ancho}:${g.alto}:0:0:color=white[o]`;
      await n.ejecutarFfmpeg(ctx, [...args, "-filter_complex", `${celdas};${montaje}`, "-map", "[o]", "-frames:v", "1", localPath(salida)]);
      const bloques = controles(ctx).map((b) => ({ origenId: b.origenId, destinoId: b.destinoId, anatomia: b.anatomia, control: b.control.tipo === "esqueleto" ? { tipo: "esqueleto", modo: b.control.modo, topologiaDestino: b.control.topologiaDestino } : { tipo: "flujo", motivo: b.control.motivo }, referencias: deps.asignaciones.find((a) => a.origenId === b.origenId)?.referencias ?? [], mascara: archivoMascara(deps.asignaciones.find((a) => a.origenId === b.origenId) as AsignacionComfy) }));
      const condiciones = {
        version: 1, herramienta: deps.herramienta, fps: p.fps, fotogramasOrigen: p.frames, reglaFotogramas: "4k+1 por fragmento (Wan)",
        generacion: { ancho: g.ancho, alto: g.alto, reducido: g.reducido, origen: { ancho: p.width, alto: p.height }, maxPixeles: deps.maxPixelesGeneracion ?? 1280 * 720 },
        referencias: { montaje: "referencias.png", usadas: usadas.length, total: todas.length, cuadricula: `${cols}×${filas}`, nota: "VACE recibe UNA imagen de referencia: varias se montan en cuadrícula sobre fondo blanco con el aspecto exacto de la generación (el nodo recorta al centro si no coincide)." },
        personajes: bloques, avisos,
      };
      return { archivos: [{ nombre: "condiciones.json", datos: json(condiciones) }, { nombre: "referencias.png" }] };
    },

    // ======================================================================== 9 · movimiento (CPU)
    async movimiento(ctx) {
      const p = await origen(ctx);
      const g = gen(p);
      const bloques = controles(ctx);
      const flujo = bloques.filter((b) => b.control.tipo === "flujo");
      const hayFlujo = flujo.length > 0;
      const poses = await ctx.rutaDe("extraccion_pose", "poses.mp4");
      const union = await ctx.rutaDe("mascaras", "mascaras.mp4");
      const rutaFlujo = hayFlujo ? await ctx.rutaDe("extraccion_pose", "flujo.mp4") : null;
      const salidaControl = await ctx.rutaSalida("movimiento.mp4"), salidaMascara = await ctx.rutaSalida("mascara_control.mp4");
      const fps = p.fps, W = g.ancho, H = g.alto;
      const entradas: string[] = ["-i", localPath(deps.video), "-i", localPath(union), "-i", localPath(poses)];
      const partes: string[] = [
        `[0:v]fps=${fps},scale=${W}:${H}:flags=lanczos,setsar=1,format=gbrp[orig]`,
        `[1:v]fps=${fps},scale=${W}:${H}:flags=neighbor,format=gray[um]`,
        `[2:v]fps=${fps},scale=${W}:${H}:flags=lanczos,setsar=1,split=2[pa][pb]`,
        // Halo alrededor del esqueleto de destino: el área que VACE debe generar también donde el cuerpo nuevo no coincide con el original.
        `[pa]format=gray,gblur=sigma=${Math.max(4, Math.round(H / 40))},lut=y=if(gt(val\\,4)\\,255\\,0)[skm]`,
        `[um][skm]blend=all_mode=lighten:shortest=1,format=gray[gm0]`,
        `[gm0]split[gmA][gmB]`, `[gmB]format=gbrp[gmask]`,
        `[pb]format=gbrp[pose]`,
      ];
      if (hayFlujo) {
        // Flujo de movimiento (N-1 fotogramas, repetido el último en la etapa 3) enmascarado con la máscara de CADA personaje sin esqueleto.
        entradas.push("-i", localPath(rutaFlujo as string)); // entrada 3
        const rama = `[3:v]fps=${fps},scale=${W}:${H}:flags=lanczos,setsar=1,format=gbrp`;
        partes.push(flujo.length === 1 ? `${rama}[fl0]` : `${rama},split=${flujo.length}${flujo.map((_, k) => `[fl${k}]`).join("")}`);
        let acum = "";
        for (const [k, b] of flujo.entries()) {
          const a = deps.asignaciones.find((x) => x.origenId === b.origenId) as AsignacionComfy;
          entradas.push("-i", localPath(await ctx.rutaDe("mascaras", archivoMascara(a)))); // entrada 4 + k
          partes.push(`[${4 + k}:v]fps=${fps},scale=${W}:${H}:flags=neighbor,format=gbrp[fm${k}]`);
          partes.push(`color=c=black:s=${W}x${H}:r=${fps},format=gbrp[neg${k}]`);
          partes.push(`[neg${k}][fl${k}][fm${k}]maskedmerge[fo${k}]`);
          if (!acum) acum = `fo${k}`;
          else { partes.push(`[${acum}][fo${k}]blend=all_mode=lighten:shortest=1[ac${k}]`); acum = `ac${k}`; }
        }
        partes.push(`[pose][${acum}]blend=all_mode=lighten:shortest=1[pc]`);
      } else partes.push(`[pose]null[pc]`);
      partes.push(`[orig][pc][gmask]maskedmerge,format=yuv420p[c]`, `[gmA]format=yuv420p[m]`);
      const nFot = Math.max(1, p.frames);
      await n.ejecutarFfmpeg(ctx, [...entradas, "-filter_complex", partes.join(";"), "-map", "[c]", "-frames:v", String(nFot), ...CRF, "-r", String(fps), localPath(salidaControl), "-map", "[m]", "-frames:v", String(nFot), ...CRF, "-r", String(fps), localPath(salidaMascara)]);
      const sc = await n.sonda(ctx, salidaControl);
      const info = {
        version: 1, fps, fotogramas: sc.frames, ancho: W, alto: H, herramienta: deps.herramienta,
        control: {
          fuera: "fotogramas originales (se conservan: fondo, cámara y luz no se regeneran)",
          dentro: "esqueleto del destino dibujado (personajes con esqueleto) o flujo de movimiento enmascarado (personajes sin esqueleto)",
          mascara: "mascara_control.mp4: blanco = se genera (máscara del personaje + halo alrededor del esqueleto de destino)",
        },
        personajes: bloques.map((b) => ({ origenId: b.origenId, destinoId: b.destinoId, anatomia: b.anatomia, control: b.control.tipo, ...(b.control.tipo === "esqueleto" ? { modo: b.control.modo, topologiaDestino: b.control.topologiaDestino } : { motivo: b.control.motivo }) })),
        profundidad: { disponible: true, usadaEnControl: false, motivo: "La versión 1 del control VACE usa esqueleto/flujo; la profundidad queda como intermedio para variantes con control de profundidad (pendiente)." },
        avisos: bloques.flatMap((b) => b.control.avisos.map((x) => `«${b.origenId}»: ${x}`)),
      };
      return { archivos: [{ nombre: "movimiento.json", datos: json(info) }, { nombre: "movimiento.mp4" }, { nombre: "mascara_control.mp4" }] };
    },

    // ======================================================================== 12 · sincronía labial
    async sincronia_labial(ctx) {
      await n.info(ctx);
      const audio = ctx.archivosDe("audio").find((f) => f.path.endsWith("audio.wav"));
      if (!audio) throw new Error("La etapa «audio» no dejó audio.wav: no hay con qué sincronizar los labios.");
      // 1) Se une la línea de tiempo con la misma lógica que la etapa 13 (LatentSync necesita el vídeo ya unido).
      const ff = manejadoresFfmpegGenjutsu({ video: deps.video, ...(deps.ffmpegEtapas ?? {}) });
      await ff.union({ ...ctx, etapa: { ...ctx.etapa, dependsOn: ["continuidad"] } });
      const unido = await ctx.rutaSalida("union.mp4");
      const infoUnion = await n.sonda(ctx, unido);
      const sub = subidaVideo(unido), nombreAudio = nombreSubida("wav");
      const r = await n.correr(ctx, {
        plantilla: "sincronia_latentsync", paso: "latentsync",
        valores: { video: sub.nombre, audio: nombreAudio, fps: infoUnion.fps, semilla: 1247, labios: 1.5, pasos: 20, prefijo: "nx-labios" },
        entradas: [...sub.entradas, { nombre: nombreAudio, ruta: await ctx.rutaDe("audio", "audio.wav") }], tiempoMaxMs: 2 * 60 * 60 * 1000,
      });
      const salida = await ctx.rutaSalida("labios.mp4");
      await n.ejecutarFfmpeg(ctx, ["-i", localPath(r.rutas[0]), "-map", "0:v:0", "-an", "-vf", `scale=${infoUnion.width}:${infoUnion.height}:flags=lanczos,setsar=1`, "-r", String(infoUnion.fps), ...CRF, localPath(salida)]);
      await n.borrar(r.dirTmp);
      const sl = await n.sonda(ctx, salida);
      if (Math.abs(sl.frames - infoUnion.frames) > 2) throw new Error(`LatentSync devolvió ${sl.frames} fotogramas y la unión tiene ${infoUnion.frames}: no se acepta un vídeo desfasado.`);
      await n.borrar(unido, await ctx.rutaSalida("union.json"), join(dirname(unido), "tmp-union"));
      const informe = { version: 1, motor: "LatentSync 1.6 (ComfyUI-LatentSyncWrapper)", fps: sl.fps, fotogramas: sl.frames, fotogramasUnion: infoUnion.frames, audio: "audio.wav (etapa «audio»)", nota: "Solo se tocan los labios; el audio se mezcla en la exportación." };
      return { archivos: [{ nombre: "labios.mp4" }, { nombre: "sincronia.json", datos: json(informe) }] };
    },

    // ======================================================================== 14 · interpolación
    async interpolacion(ctx) {
      const entrada = await videoDePrevia(ctx);
      const pe = await n.sonda(ctx, entrada);
      const objetivo = esObj(ctx.etapa.params) && typeof ctx.etapa.params.fpsObjetivo === "number" ? ctx.etapa.params.fpsObjetivo : 60;
      const salida = await ctx.rutaSalida("interpolado.mp4");
      if (!(objetivo > pe.fps + 0.01)) {
        await n.ejecutarFfmpeg(ctx, ["-i", localPath(entrada), "-map", "0:v:0", "-c:v", "copy", localPath(salida)]);
        return { archivos: [{ nombre: "interpolado.mp4" }, { nombre: "interpolacion.json", datos: json({ version: 1, interpolado: false, motivo: `El objetivo (${objetivo} fps) no supera los ${pe.fps} fps del vídeo: no hay nada que interpolar.`, fps: pe.fps }) }] };
      }
      const multiplicador = Math.max(2, Math.ceil(objetivo / pe.fps - 1e-6));
      const sub = subidaVideo(entrada);
      const r = await n.correr(ctx, { plantilla: "interpolacion_rife", paso: "rife", motor: "rife", valores: { video: sub.nombre, fps_salida: redondear(pe.fps * multiplicador, 3), multiplicador, prefijo: "nx-rife" }, entradas: sub.entradas });
      await n.ejecutarFfmpeg(ctx, ["-i", localPath(r.rutas[0]), "-map", "0:v:0", "-an", ...CRF, localPath(salida)]);
      await n.borrar(r.dirTmp);
      const ps = await n.sonda(ctx, salida);
      const aviso = Math.abs(pe.fps * multiplicador - objetivo) > 0.01 ? `RIFE solo multiplica por un entero: el objetivo de ${objetivo} fps se cumple con ×${multiplicador} (${redondear(pe.fps * multiplicador, 3)} fps). No se remuestrea después para no perder suavidad.` : null;
      const informe = { version: 1, interpolado: true, motor: "RIFE VFI (ComfyUI-Frame-Interpolation)", fpsEntrada: pe.fps, fotogramasEntrada: pe.frames, multiplicador, fpsSalida: ps.fps, fotogramasSalida: ps.frames, objetivo, ...(aviso ? { aviso } : {}) };
      return { archivos: [{ nombre: "interpolado.mp4" }, { nombre: "interpolacion.json", datos: json(informe) }] };
    },

    // ======================================================================== 15 · restauración
    async restauracion(ctx) {
      const entrada = await videoDePrevia(ctx);
      const pe = await n.sonda(ctx, entrada);
      const sub = subidaVideo(entrada);
      const resolucion = par2(Math.min(pe.width, pe.height));
      const r = await n.correr(ctx, { plantilla: "restauracion_seedvr2", paso: "seedvr2", motor: "seedvr2", valores: { video: sub.nombre, fps: pe.fps, semilla: 42, resolucion, lote: 5, prefijo: "nx-seedvr2" }, entradas: sub.entradas, tiempoMaxMs: 2 * 60 * 60 * 1000 });
      const salida = await ctx.rutaSalida("restaurado.mp4");
      await n.ejecutarFfmpeg(ctx, ["-i", localPath(r.rutas[0]), "-map", "0:v:0", "-an", "-r", String(pe.fps), ...CRF, localPath(salida)]);
      await n.borrar(r.dirTmp);
      const ps = await n.sonda(ctx, salida);
      if (Math.abs(ps.frames - pe.frames) > 2) throw new Error(`SeedVR2 devolvió ${ps.frames} fotogramas y la entrada tiene ${pe.frames}: no se acepta un vídeo con otra duración.`);
      const informe = { version: 1, motor: "SeedVR2 3B (ComfyUI-SeedVR2_VideoUpscaler)", nivel: esObj(ctx.etapa.params) ? ctx.etapa.params.nivel ?? "estandar" : "estandar", resolucionObjetivo: resolucion, entrada: { ancho: pe.width, alto: pe.height, fotogramas: pe.frames }, salida: { ancho: ps.width, alto: ps.height, fotogramas: ps.frames }, lote: 5 };
      return { archivos: [{ nombre: "restaurado.mp4" }, { nombre: "restauracion.json", datos: json(informe) }] };
    },
  };
}

// Reexportado para quien monte los manejadores (genjutsu-etapas.ts) sin conocer el núcleo.
export type { DepsComfy, AsignacionComfy, NucleoComfy };
