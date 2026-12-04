// Punto de ensamblaje de los adaptadores de motores (lib/lab/motores/adaptadores/).
// Qué hace: `crearEjecutoresReales` devuelve el `Record<motorId, EjecutorMotor>` que espera `ejecutarCanalizacion`. Todo motor
// sin configuración recibe un ejecutor «bloqueado» con su motivo (nunca un éxito simulado ni una excepción suelta).
// Al integrarse: la app construye cada parte con sus clientes reales (clienteComfy, crearClienteLightX2V, ruta de ffmpeg).
export { crearEjecutorFfmpeg, execFfmpegReal, extraerAudioWav, mezclarAudio, unirSegmentos } from "./ffmpeg.ts";
export type { AccionFfmpeg, ConstructorAccion, ExecConSenal, OpcionesFfmpeg } from "./ffmpeg.ts";
export { crearEjecutorComfyui, crearEjecutorMotorComfy, nodosDesdeObjectInfo, NODOS_MOTOR } from "./comfyui.ts";
export type { ConstructorPlantilla, OpcionesComfyui, PlantillaComfy } from "./comfyui.ts";
export { crearEjecutorLightX2V } from "./lightx2v.ts";
export type { OpcionesLightX2V, TareaLightX2V } from "./lightx2v.ts";
export { ARTEFACTO_FRAGMENTO, PASO_FRAGMENTO, artefactosDeSolicitud, motorFragmentosDesdeEjecutor } from "./fragmentos.ts";
export type { OpcionesMotorFragmentos } from "./fragmentos.ts";
export { dentroDe, ejecutorBloqueado, nombreSeguro } from "./comun.ts";
import type { EjecutorMotor } from "../canalizacion.ts";
import { ejecutorBloqueado } from "./comun.ts";
import { crearEjecutorComfyui, crearEjecutorMotorComfy, type OpcionesComfyui } from "./comfyui.ts";
import { crearEjecutorFfmpeg, type OpcionesFfmpeg } from "./ffmpeg.ts";
import { crearEjecutorLightX2V, type OpcionesLightX2V } from "./lightx2v.ts";

export type ConfiguracionAdaptadores = {
  ffmpeg?: OpcionesFfmpeg;
  /** Opciones de ComfyUI; también sirven para rife/film/seedvr2 (mismo cliente, cada uno exige su nodo). */
  comfyui?: OpcionesComfyui;
  lightx2v?: OpcionesLightX2V;
};

export function crearEjecutoresReales(c: ConfiguracionAdaptadores): Record<string, EjecutorMotor> {
  const sinComfy = "ComfyUI no está configurado.";
  return {
    ffmpeg: c.ffmpeg ? crearEjecutorFfmpeg(c.ffmpeg) : ejecutorBloqueado("ffmpeg", "no está configurado."),
    comfyui: c.comfyui ? crearEjecutorComfyui(c.comfyui) : ejecutorBloqueado("comfyui", sinComfy),
    lightx2v: c.lightx2v ? crearEjecutorLightX2V(c.lightx2v) : ejecutorBloqueado("lightx2v", "el servidor de LightX2V no está configurado (Pendiente de GPU)."),
    rife: c.comfyui ? crearEjecutorMotorComfy("rife", c.comfyui) : ejecutorBloqueado("rife", sinComfy),
    film: c.comfyui ? crearEjecutorMotorComfy("film", c.comfyui) : ejecutorBloqueado("film", sinComfy),
    seedvr2: c.comfyui ? crearEjecutorMotorComfy("seedvr2", c.comfyui) : ejecutorBloqueado("seedvr2", sinComfy),
  };
}
