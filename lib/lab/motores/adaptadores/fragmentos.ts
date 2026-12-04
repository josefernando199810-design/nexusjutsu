// Adaptador «motor de fragmentos»: conecta cualquier EjecutorMotor de la canalización (ComfyUI, LightX2V…) con la etapa 10 de GENJUTSU.
// Qué hace: convierte una `SolicitudFragmento` (etapas/fragmentos-contrato.ts) en el paso «fragmento» que esperan los ejecutores
// (`PasoPlanificado`): los archivos de entrada van como artefactos (movimiento, imagen_inicial, ultimo_fotograma_anterior,
// referencias_continuidad y referencias_estaticas como JSON de rutas) y los parámetros (frames, fps, ancho, alto, semilla, prompt,
// modelo, tramo de movimiento) como JSON en el artefacto «parametros». El constructor de plantilla de ComfyUI
// (`plantillas["fragmento"]`) o de tarea de LightX2V (`tareas["fragmento"]`) los lee de ahí. Carga el motor una vez (`cargar()`:
// sin servidor/nodo/modelo lanza ErrorBloqueado, que la etapa convierte en «bloqueada» con su motivo; nunca se simula) y copia el
// resultado a `solicitud.salida`. `liberar()` descarga el motor al terminar la etapa.
// Depende de: ../canalizacion.ts (tipos), ../../etapas/fragmentos-contrato.ts. Sin verificar: motores reales (GPU, PENDIENTE en Codex);
// las plantillas/tareas «fragmento» concretas (grafo de Wan/VACE, cuerpo de LightX2V) aún no existen: sin ellas el motor devuelve
// «no hay plantilla/tarea para el paso fragmento» y la etapa queda bloqueada.
import { copyFile } from "node:fs/promises";
import type { EjecutorMotor, PasoPlanificado } from "../canalizacion.ts";
import type { Operacion } from "../declaracion.ts";
import type { MotorFragmentos, SolicitudFragmento } from "../../etapas/fragmentos-contrato.ts";

export const PASO_FRAGMENTO = "fragmento";
export const ARTEFACTO_FRAGMENTO = "fragmento_salida";

/** Artefactos (id lógico -> ruta o JSON) que recibe el ejecutor para una solicitud. */
export function artefactosDeSolicitud(s: SolicitudFragmento): Record<string, string> {
  const a: Record<string, string> = {
    movimiento: s.movimiento.ruta,
    parametros: JSON.stringify({
      id: s.id, indice: s.indice, frames: s.frames, fps: s.fps, ancho: s.ancho, alto: s.alto, semilla: s.semilla, prompt: s.prompt, modelo: s.modelo,
      continuaEscena: s.continuaEscena, solapamiento: s.solapamiento, inicioMovimiento: s.movimiento.inicioFotograma, fotogramasMovimiento: s.movimiento.fotogramas,
    }),
    referencias_continuidad: JSON.stringify(s.referenciasContinuidad),
    referencias_estaticas: JSON.stringify(s.referenciasEstaticas),
  };
  if (s.imagenInicial) a.imagen_inicial = s.imagenInicial;
  if (s.ultimoFotogramaAnterior) a.ultimo_fotograma_anterior = s.ultimoFotogramaAnterior;
  return a;
}

export type OpcionesMotorFragmentos = { motorId: string; /** Por defecto «video-a-video» (movimiento + referencias). */ operacion?: Operacion };

export function motorFragmentosDesdeEjecutor(ejecutor: EjecutorMotor, o: OpcionesMotorFragmentos): MotorFragmentos {
  let cargado = false;
  const motor: MotorFragmentos = async (s, senal) => {
    if (!cargado) { await ejecutor.cargar(); cargado = true; } // ErrorBloqueado si falta servidor/nodo/modelo
    const artefactos = artefactosDeSolicitud(s);
    const paso: PasoPlanificado = {
      paso: { id: PASO_FRAGMENTO, operacion: o.operacion ?? "video-a-video", entradas: Object.keys(artefactos), salidas: [ARTEFACTO_FRAGMENTO] },
      estado: "listo", motorId: o.motorId, entradas: Object.keys(artefactos), salidas: [ARTEFACTO_FRAGMENTO], motivo: "Generación de un fragmento de GENJUTSU.",
    };
    const salidas = await ejecutor.ejecutar(paso, senal, artefactos);
    const ruta = salidas[ARTEFACTO_FRAGMENTO];
    if (typeof ruta !== "string" || !ruta) throw new Error(`El motor ${o.motorId} no devolvió el vídeo del fragmento «${s.id}».`);
    await copyFile(ruta, s.salida);
  };
  motor.liberar = async () => { if (cargado) { cargado = false; await ejecutor.descargar(); } };
  return motor;
}
