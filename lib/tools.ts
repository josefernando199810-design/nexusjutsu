import { catalogPath } from "./models/env.ts";
import { installedModelIds } from "./models/state.ts";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { TOOL_IDS, type ModelEntry, type Region, type ToolId, type ToolInfo } from "./contracts.ts";
import { allowedInRegion, H3_BLOCKED_MESSAGE, h3Blocked, jobKindUsesH3 } from "./licensing.ts";
import { getSettings } from "./settings.ts";
import { hasBinding } from "./tools/bindings.ts";
import { getEngineStatus } from "./engine/status.ts";

export const INTEGRATING = "Se está integrando el modelo";

type Definition = { name: string; category: ToolInfo["category"]; description: string; legacy?: string };

export const TOOL_DEFINITIONS: Record<ToolId, Definition> = {
  "text-to-image": { name: "Texto a imagen", category: "image", description: "Crea una imagen nueva a partir de una descripción escrita." },
  "image-to-image": { name: "Imagen a imagen", category: "image", description: "Transforma una imagen existente siguiendo una instrucción." },
  "image-edit": { name: "Editar imagen", category: "image", description: "Cambia partes de una imagen describiendo el cambio con palabras." },
  "image-person-swap": { name: "Cambiar persona en imagen", category: "image", description: "Sustituye a una persona de la imagen por la de tus fotos de referencia." },
  "image-outfit": { name: "Cambiar vestuario", category: "image", description: "Pone otra ropa a la persona de la imagen." },
  "image-background": { name: "Cambiar fondo de imagen", category: "image", description: "Sustituye o describe de nuevo el fondo de una imagen." },
  "image-object-remove": { name: "Quitar objetos de imagen", category: "image", description: "Borra objetos o personas de una imagen y rellena el hueco." },
  "image-upscale": { name: "Ampliar imagen", category: "image", description: "Aumenta la resolución de una imagen conservando el detalle." },
  "image-face-restore": { name: "Restaurar rostros", category: "image", description: "Recupera nitidez y detalle en los rostros de una imagen." },
  "text-to-video": { name: "Texto a vídeo", category: "video", description: "Crea un vídeo a partir de una descripción escrita." },
  "image-to-video": { name: "Imagen a vídeo", category: "video", description: "Anima una imagen para convertirla en un vídeo." },
  "video-to-video": { name: "Vídeo a vídeo", category: "video", description: "Transforma un vídeo existente siguiendo una instrucción o un estilo." },
  "motion-transfer": { name: "Transferir movimiento", category: "video", description: "Aplica el movimiento de un vídeo a una persona de una imagen." },
  "character-swap": { name: "Cambiar personaje", category: "video", description: "Sustituye a la persona de un vídeo por tu personaje manteniendo el movimiento.", legacy: "simple" },
  "multi-character-swap": { name: "Cambiar varios personajes", category: "video", description: "Sustituye a varias personas de un vídeo por distintos personajes.", legacy: "advanced" },
  "video-object": { name: "Editar objetos del vídeo", category: "video", description: "Cambia, quita o añade objetos en un vídeo.", legacy: "object" },
  "video-background": { name: "Cambiar fondo de vídeo", category: "video", description: "Sustituye el fondo de un vídeo manteniendo a las personas." },
  "video-extend": { name: "Alargar vídeo", category: "video", description: "Continúa un vídeo para que dure más." },
  "video-upscale": { name: "Ampliar vídeo", category: "video", description: "Aumenta la resolución de un vídeo." },
  "video-face-fix": { name: "Corregir rostros del vídeo", category: "video", description: "Mejora o sustituye los rostros de un vídeo.", legacy: "face" },
  "video-interpolate": { name: "Más fluidez (interpolar)", category: "video", description: "Añade fotogramas intermedios para que el movimiento sea más fluido." },
  "video-audio": { name: "Audio para vídeo", category: "video", description: "Genera o añade sonido y voz a un vídeo." },
  "music-to-dance": { name: "Baile desde música", category: "video", description: "Anima a un personaje bailando al ritmo de una canción." },
};

type CatalogLike = Pick<ModelEntry, "id" | "tasks"> & { license: Pick<ModelEntry["license"], "excludedRegions"> };
export type ToolInputs = {
  region: Region;
  catalog: CatalogLike[];
  installed: ReadonlySet<string> | null;
  /** ¿Hay un flujo implementado (lib/tools/bindings.ts) para esa herramienta con ese modelo? */
  bound?: (tool: ToolId, modelId: string) => boolean;
  /** ¿Responde el motor (ComfyUI)? Sin motor nada se puede generar de verdad. */
  engineReady?: boolean;
};

export const NOT_CONNECTED = "Todavía no hay un flujo de generación conectado y validado para esta herramienta.";
export const ENGINE_DOWN = "El motor de generación (ComfyUI) no está en marcha. Arráncalo desde Ajustes para usar esta herramienta.";
// Motivos concretos de las herramientas sin flujo (docs/arquitectura/TOOL_WORKFLOWS.md).
const UNCONNECTED_REASON: Partial<Record<ToolId, string>> = {
  "video-object": "Solo se puede seguir y enmascarar el objeto (SAM 3.1); cambiarlo o quitarlo con IA necesita un modelo que no está permitido o no cabe en tu equipo.",
  "video-background": "Solo se puede recortar a la persona (SAM 3.1); regenerar el fondo con IA aún no está conectado.",
  "video-face-fix": "Sin modelo local con licencia adecuada para corregir caras en vídeo.",
  "video-audio": "No hay un modelo local permitido para añadir audio a un vídeo.",
  "video-to-video": "La plantilla de Wan 2.2 Fun Control aún no está convertida ni validada.",
  "video-extend": "Alargar vídeo necesita extraer el último fotograma; aún no está conectado.",
};

// Disponibilidad pura: región + catálogo + modelos instalados. Sin catálogo para una herramienta se queda en
// "unavailable" (o "blocked-region" si lo único que la ejecutaría es un trabajo heredado que depende de H3).
export function computeTools({ region, catalog, installed, bound = () => true, engineReady = true }: ToolInputs): ToolInfo[] {
  return TOOL_IDS.map((id): ToolInfo => {
    const definition = TOOL_DEFINITIONS[id];
    const base = { id, name: definition.name, category: definition.category, description: definition.description };
    const candidates = catalog.filter((model) => model.tasks.includes(id));
    if (candidates.length === 0) {
      if (definition.legacy && jobKindUsesH3(definition.legacy) && h3Blocked(region)) {
        return { ...base, availability: "blocked-region", reason: H3_BLOCKED_MESSAGE, models: [] };
      }
      return { ...base, availability: "unavailable", reason: UNCONNECTED_REASON[id] ?? INTEGRATING, models: [] };
    }
    const allowed = candidates.filter((model) => allowedInRegion(model.license, region));
    if (allowed.length === 0) return { ...base, availability: "blocked-region", reason: "La licencia de los modelos de esta herramienta no permite usarlos en tu región.", models: [] };
    const connected = allowed.filter((model) => bound(id, model.id));
    if (connected.length === 0) return { ...base, availability: "unavailable", reason: UNCONNECTED_REASON[id] ?? NOT_CONNECTED, models: [] };
    const models = connected.map((model) => model.id);
    if (!installed?.size || !connected.some((model) => installed.has(model.id))) return { ...base, availability: "needs-model", reason: "Instala un modelo compatible desde el catálogo.", models };
    if (!engineReady) return { ...base, availability: "unavailable", reason: ENGINE_DOWN, models };
    return { ...base, availability: "available", reason: null, models };
  });
}

async function readCatalog(): Promise<CatalogLike[]> {
  try {
    const data = JSON.parse(await readFile(catalogPath(), "utf8"));
    const items = Array.isArray(data) ? data : Array.isArray(data?.models) ? data.models : [];
    return items.filter((item: CatalogLike) => typeof item?.id === "string" && Array.isArray(item.tasks) && Array.isArray(item.license?.excludedRegions));
  } catch {
    return [];
  }
}

// Modelos instalados según el administrador de modelos.
async function readInstalled(): Promise<Set<string> | null> {
  try {
    return new Set<string>(await installedModelIds());
  } catch {
    return null;
  }
}

export async function getTools(): Promise<ToolInfo[]> {
  const [settings, catalog, installed, engine] = await Promise.all([getSettings(), readCatalog(), readInstalled(), getEngineStatus().catch(() => null)]);
  const engineReady = engine?.state === "ready" || engine?.state === "external";
  return computeTools({ region: settings.region, catalog, installed, bound: hasBinding, engineReady });
}
