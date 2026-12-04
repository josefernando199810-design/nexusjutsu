// Aplicación de laboratorio — guardián de recursos de la cola (conecta lib/lab/recursos con la cola real).
// Qué hace: antes de que un trabajo empiece, mide el equipo (recursos/hardware.ts: nvidia-smi con argumentos en array,
// RAM de node:os, disco con statfs) y pregunta a recursos/admision.ts. «admitir» → sigue; «esperar» (RAM/VRAM ocupada,
// GPU caliente, disco temporal justo, procesos externos en la GPU) → espera ANTES de cargar nada, con la etapa visible y
// cancelable, sin matar procesos ni tocar límites; «rechazar» (solo cabría bajando la calidad, o disco imposible) → el
// trabajo queda «pendiente de validación» con el motivo y el remedio. Nunca baja la calidad pedida.
// Sin GPU NVIDIA detectada no se puede medir la VRAM: los trabajos pesados no se bloquean por eso (el ejecutor ya decide si
// su motor está disponible) y se anota el aviso. Necesidades de memoria por tipo: ESTIMADAS y mínimas a propósito (solo
// filtran por estado actual y reservas); deben sustituirse por los picos medidos del historial/benchmark en el PC.
// Al integrarse en Codex: runner = lib/system/commands.ts; reservas desde Ajustes; necesidades desde el benchmark.
import { statfs as statfsNode } from "node:fs/promises";
import { execFile } from "node:child_process";
import { admitir, type DecisionAdmision, type TrabajoAdmision } from "../../recursos/admision.ts";
import { construirInventario, inventarioASnapshot, type InventarioHardware, type Runner, type StatFs } from "../../recursos/hardware.ts";
import { RESERVAS_POR_DEFECTO, type Reservas } from "../../recursos/reservas.ts";
import type { ToolNeeds } from "../../recursos/perfiles.ts";

export type NecesidadTipo = { clase: "pesado" | "ligero"; needs?: ToolNeeds; discoTemporalMB?: number };

/** ESTIMADO (sin medir): solo para filtrar por estado actual; la estrategia fina la decide el motor. */
const PESADO_MINIMO: ToolNeeds = { weightsVramMB: 2048, offloadRamMB: 4096, allowedPrecisions: ["native"] };
export const NECESIDADES_POR_TIPO: Record<string, NecesidadTipo> = {
  "crear-imagen": { clase: "pesado", needs: PESADO_MINIMO, discoTemporalMB: 512 },
  "editar-imagen-ia": { clase: "pesado", needs: PESADO_MINIMO, discoTemporalMB: 512 },
  "crear-video": { clase: "pesado", needs: PESADO_MINIMO, discoTemporalMB: 4096 },
  "editar-video-ia": { clase: "pesado", needs: PESADO_MINIMO, discoTemporalMB: 4096 },
  genjutsu: { clase: "pesado", needs: PESADO_MINIMO, discoTemporalMB: 4096 },
  // Secuencia cinematográfica: generar y mejorar usan ComfyUI (una escena a la vez dentro del trabajo); el montaje es ligero (ffmpeg/Remotion).
  "secuencia-imagenes": { clase: "pesado", needs: PESADO_MINIMO, discoTemporalMB: 1024 },
  "secuencia-mejora": { clase: "pesado", needs: PESADO_MINIMO, discoTemporalMB: 2048 },
  "secuencia-video": { clase: "ligero", discoTemporalMB: 4096 },
};
const LIGERO: NecesidadTipo = { clase: "ligero", discoTemporalMB: 1024 };

/**
 * Clase y necesidades de un tipo de trabajo (misma fuente que la admisión): lo no listado es «ligero». Las cifras de
 * NECESIDADES_POR_TIPO son ESTIMADAS (ver arriba); el árbitro solo usa la clase, la recuperación tras OOM usa `needs`.
 */
export function clasificarTipo(tipo: string, necesidades: Record<string, NecesidadTipo> = NECESIDADES_POR_TIPO): NecesidadTipo {
  return necesidades[tipo] ?? LIGERO;
}

export const runnerNodo: Runner = (cmd, args) =>
  new Promise((res, rej) => execFile(cmd, args, { timeout: 10_000, windowsHide: true, maxBuffer: 1 << 20 }, (e, out) => (e ? rej(e) : res(String(out)))));

export type GuardianRecursos = {
  /** null = puede empezar; texto = no se ejecuta (rechazo con motivo y remedio). Espera mientras la decisión sea «esperar». */
  antes(tipo: string, senal: AbortSignal, avisar: (etapa: string) => void): Promise<string | null>;
  /** Última medición y decisión, para la pantalla «Motores y recursos». */
  estado(): { inventario: InventarioHardware | null; ultima: (DecisionAdmision & { tipo: string; en: string }) | null; reservas: Reservas };
  medir(): Promise<InventarioHardware>;
};

export function crearGuardianRecursos(o: {
  dirTemporal: string; dirSalida: string;
  runner?: Runner; statfs?: StatFs; reservas?: Reservas;
  necesidades?: Record<string, NecesidadTipo>;
  esperaMs?: number; maxEsperaMs?: number;
  dormir?: (ms: number, senal: AbortSignal) => Promise<void>;
}): GuardianRecursos {
  const reservas = o.reservas ?? RESERVAS_POR_DEFECTO;
  const necesidades = o.necesidades ?? NECESIDADES_POR_TIPO;
  const esperaMs = o.esperaMs ?? 15_000;
  const maxEsperaMs = o.maxEsperaMs ?? 60 * 60_000;
  // El oyente de «abort» se quita al vencer el temporizador: si no, una espera larga acumula un oyente por vuelta.
  const dormir = o.dormir ?? ((ms, senal) => new Promise<void>((res) => {
    const alAbortar = () => { clearTimeout(t); res(); };
    const t = setTimeout(() => { senal.removeEventListener("abort", alAbortar); res(); }, ms);
    senal.addEventListener("abort", alAbortar, { once: true });
  }));
  let inventario: InventarioHardware | null = null;
  let ultima: ReturnType<GuardianRecursos["estado"]>["ultima"] = null;

  async function medir() {
    inventario = await construirInventario({ runner: o.runner ?? runnerNodo, statfs: o.statfs ?? (statfsNode as unknown as StatFs), rutaTemporal: o.dirTemporal, rutaSalida: o.dirSalida, ownPids: [process.pid] });
    return inventario;
  }

  return {
    medir,
    estado: () => ({ inventario, ultima, reservas }),
    async antes(tipo, senal, avisar) {
      const nec = necesidades[tipo] ?? LIGERO;
      const inicio = Date.now();
      let enfriando = false;
      for (;;) {
        if (senal.aborted) return null; // la cola convierte el aborto en «cancelado»
        const inv = await medir();
        if (nec.clase === "pesado" && !inv.gpu) return null; // sin nvidia-smi no hay VRAM que medir (ver cabecera)
        const trabajo: TrabajoAdmision = { id: tipo, clase: nec.clase, needs: nec.needs, discoTemporalMB: nec.discoTemporalMB, dynamicVram: true };
        const d = admitir(trabajo, {
          snapshot: inventarioASnapshot(inv), procesosExternosGpu: inv.procesosExternosGpu, pesadosActivos: 0,
          discoTemporalLibreMB: inv.discoTemporal?.freeMB ?? null, discoTemporalTotalMB: inv.discoTemporal?.totalMB ?? null, enfriando,
        }, reservas);
        ultima = { ...d, tipo, en: new Date().toISOString() };
        if (d.decision === "admitir") return null;
        if (d.decision === "rechazar") return `${d.motivo} ${d.remedio}`.trim();
        if (Date.now() - inicio > maxEsperaMs) return `Se esperó demasiado a que hubiera recursos libres: ${d.motivo} ${d.remedio}`.trim();
        enfriando = d.codigo === "gpu-caliente";
        avisar(`Esperando recursos: ${d.motivo}`);
        await dormir(esperaMs, senal);
      }
    },
  };
}
