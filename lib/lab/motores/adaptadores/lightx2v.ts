// Adaptador de LightX2V para la canalización (usa el cliente ya endurecido: lib/lab/motores/lightx2v-cliente.ts, sin tocarlo).
// Qué hace: envía la tarea (el cliente revisa el cuerpo: solo rutas dentro de las raíces permitidas, sin presigned_url), espera con
// sondeo (reloj inyectable), cancela en el servidor si se cancela el paso o vence el tiempo, y devuelve el archivo resultante
// SOLO si está dentro de la carpeta del trabajo. cargar() comprueba /health: sin servidor, ErrorBloqueado (no se simula).
// LightX2V NO sustituye a ComfyUI por sí mismo: quién ejecuta cada paso lo decide el selector (lib/lab/motores/selector.ts), que
// exige validación suficiente; este adaptador solo ejecuta los pasos que el plan le asigna.
// Sin verificar: servidor LightX2V real (Pendiente de GPU). Solo probado contra un servidor HTTP FALSO.
import { stat } from "node:fs/promises";
import { ErrorBloqueado } from "../canalizacion.ts";
import type { EjecutorMotor, PasoPlanificado } from "../canalizacion.ts";
import type { ClienteLightX2V, TipoTarea } from "../lightx2v-cliente.ts";
import { dentroDe } from "./comun.ts";

export type TareaLightX2V = { tipo: TipoTarea; cuerpo: Record<string, unknown> };
export type OpcionesLightX2V = {
  cliente: ClienteLightX2V;
  /** Carpeta del trabajo: el resultado debe quedar dentro (y debería ser también una raíz permitida del cliente). */
  dir: string;
  tareas: Record<string, (paso: PasoPlanificado, artefactos: Readonly<Record<string, string>>) => TareaLightX2V>;
  sondeoMs?: number;
  tiempoMaxMs?: number;
  dormir?: (ms: number, senal?: AbortSignal) => Promise<void>;
};

const dormirReal = (ms: number, senal?: AbortSignal) => new Promise<void>((ok) => {
  const t = setTimeout(ok, ms);
  senal?.addEventListener("abort", () => { clearTimeout(t); ok(); }, { once: true });
});

export function crearEjecutorLightX2V(o: OpcionesLightX2V): EjecutorMotor {
  const sondeoMs = o.sondeoMs ?? 1000;
  const tiempoMax = o.tiempoMaxMs ?? 60 * 60 * 1000;
  const dormir = o.dormir ?? dormirReal;
  return {
    async cargar() {
      const d = await o.cliente.comprobarDisponibilidad();
      if (!d.disponible) throw new ErrorBloqueado(`LightX2V no disponible: ${d.motivo}`);
    },
    async descargar() { /* el servidor gestiona su memoria; no hay endpoint de descarga */ },
    async ejecutar(paso, senal, artefactos) {
      const id = paso.paso.id;
      const construir = o.tareas[id];
      if (!construir) throw new ErrorBloqueado(`LightX2V: no hay tarea definida para el paso «${id}».`);
      if (paso.salidas.length !== 1) throw new Error(`LightX2V devuelve un solo archivo y el paso «${id}» declara ${paso.salidas.length} salidas.`);
      if (senal?.aborted) throw new Error("Ejecución cancelada.");
      const { tipo, cuerpo } = construir(paso, artefactos);
      const enviada = await o.cliente.enviarTarea(tipo, cuerpo);
      const taskId = enviada.task_id;
      const inicio = Date.now();
      const cancelarRemoto = async () => { try { await o.cliente.cancelar(taskId); } catch { /* mejor esfuerzo */ } };
      for (;;) {
        if (senal?.aborted) { await cancelarRemoto(); throw new Error("Ejecución cancelada."); }
        if (Date.now() - inicio > tiempoMax) { await cancelarRemoto(); throw new Error(`LightX2V no terminó en ${Math.round(tiempoMax / 1000)} s.`); }
        const e = await o.cliente.consultarEstado(taskId);
        if (e.status === "completed") {
          const ruta = e.save_result_path ?? enviada.save_result_path;
          if (!ruta) throw new Error("LightX2V terminó pero no indicó dónde guardó el resultado.");
          const seguro = dentroDe(o.dir, ruta);
          const st = await stat(seguro).catch(() => null);
          if (!st || !st.isFile() || st.size === 0) throw new Error("LightX2V terminó pero el archivo de resultado no existe o está vacío.");
          return { [paso.salidas[0]]: seguro };
        }
        if (e.status === "failed") throw new Error(`LightX2V falló: ${e.error ?? "sin detalle"}.`);
        if (e.status === "cancelled") throw new Error("La tarea de LightX2V fue cancelada en el servidor.");
        await dormir(sondeoMs, senal);
      }
    },
  };
}
