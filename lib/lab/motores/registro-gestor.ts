// Registro de los motores de la canalización en el gestor de recursos (Fase 5, recursos).
// Qué hace: `registrarEjecutoresEnGestor` da de alta en el gestor (recursos/motores.ts) cada ejecutor de motor
//   (ComfyUI, LightX2V, FFmpeg, RIFE/FILM, SeedVR2…): su `cargar()` y `descargar()` pasan a ser el cargar()/liberar() del
//   gestor, de modo que la carga solo ocurre al conceder el turno y la liberación al vencer la inactividad o cuando otro pesado
//   necesita la memoria. NO modifica los adaptadores ni ejecuta nada al registrar. Las cifras de METADATOS_MOTORES son ESTIMADAS
//   (sin medir en la RTX 5070 Ti): se sustituyen por los picos medidos del historial/benchmark.
// Los motores del asistente (Ollama chat/visión/embeddings), Whisper y Remotion los registra quien los integra con la misma API
//   (`gestor.registrar({...})`); ver docs/lab/recursos/CONTRATO_GESTOR.md.
// Falta verificar: el cierre real de LightX2V/ComfyUI en Windows (descargar() de LightX2V hoy no hace nada: el servidor gestiona su memoria).
import type { ClaseMotor, DefinicionMotor, GestorRecursos } from "../recursos/motores.ts";
import type { EjecutorMotor } from "./canalizacion.ts";

export type MetadatosMotor = { nombre: string; clase: ClaseMotor; ramMB: number; vramMB: number };
export const METADATOS_MOTORES: Readonly<Record<string, MetadatosMotor>> = Object.freeze({
  comfyui: { nombre: "ComfyUI", clase: "pesado-gpu", ramMB: 8192, vramMB: 12288 },
  lightx2v: { nombre: "LightX2V", clase: "pesado-gpu", ramMB: 8192, vramMB: 14336 },
  seedvr2: { nombre: "SeedVR2 (restaurador)", clase: "pesado-gpu", ramMB: 6144, vramMB: 10240 },
  rife: { nombre: "RIFE (interpolador)", clase: "ligero-gpu", ramMB: 1024, vramMB: 1536 },
  film: { nombre: "FILM (interpolador)", clase: "ligero-gpu", ramMB: 1536, vramMB: 2048 },
  ffmpeg: { nombre: "FFmpeg", clase: "cpu", ramMB: 512, vramMB: 0 },
});

/** Da de alta los ejecutores en el gestor. Devuelve los ids registrados; los que no tienen metadatos se registran como «ligero-gpu» sin cifras. */
export function registrarEjecutoresEnGestor(gestor: GestorRecursos, ejecutores: Readonly<Record<string, EjecutorMotor>>, extra: Readonly<Record<string, Partial<DefinicionMotor>>> = {}): string[] {
  const ids: string[] = [];
  for (const [id, ej] of Object.entries(ejecutores)) {
    const meta = METADATOS_MOTORES[id];
    gestor.registrar({
      id, nombre: meta?.nombre ?? id, clase: meta?.clase ?? "ligero-gpu", ramMB: meta?.ramMB ?? null, vramMB: meta?.vramMB ?? null,
      cargar: () => ej.cargar(), liberar: () => ej.descargar(), ...(extra[id] ?? {}),
    });
    ids.push(id);
  }
  return ids;
}
