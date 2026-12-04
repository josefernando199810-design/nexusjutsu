// Registro de ejecutores de la cola (tipo de trabajo → ejecutor). Cada archivo de ejecutores/ es de un solo dueño.
// Un ejecutor que necesita GPU/ComfyUI/modelos debe devolver un motivo en `disponible()` cuando falten: la cola lo deja
// «pendiente de validación» en vez de simular un resultado.
import type { Ejecutor } from "../nucleo/trabajos.ts";
import type { Motor } from "../nucleo/motor.ts";
import type { AjustesFila } from "../servicios.ts";
import { ejecutoresMotion } from "./motion.ts";
import { ejecutoresMotionFlujo } from "./motion-flujo.ts";
import { ejecutoresImagen } from "./imagen.ts";
import { ejecutoresVideo } from "./video.ts";
import { ejecutoresSecuencia } from "./secuencia.ts";
import type { BuscarPlantilla } from "./plantillas.ts";

export type ContextoEjecutores = {
  datos: string;
  ajustes: () => Promise<AjustesFila>;
  /** Estado real del motor (se inyecta después de crear los servicios). */
  motor: () => Motor;
  /** Ruta en disco de un archivo subido por el usuario (carpeta de subidas), comprobando dueño. */
  rutaSubida: (ownerId: string, id: string) => Promise<string>;
  /** Workflow ACTIVO de la Biblioteca para una herramienta (plantillas.ts); null si la persona no tiene ninguno. */
  plantilla?: BuscarPlantilla;
};

export function crearEjecutores(c: ContextoEjecutores): Record<string, Ejecutor> {
  return { ...ejecutoresMotion(c), ...ejecutoresMotionFlujo(c), ...ejecutoresImagen(c), ...ejecutoresVideo(c), ...ejecutoresSecuencia(c) };
}
