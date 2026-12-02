// Páginas de creación y las herramientas (ToolId) que agrupa cada una.

import type { ToolId } from "../../lib/contracts.ts";
import { DEMO, type DemoImage } from "../demo/images.ts";

export type WorkspaceKind = "crear-imagen" | "crear-video" | "control-movimiento" | "sustituir-personajes" | "editar-imagen" | "editar-video";

export type WorkspaceRoute = {
  kind: WorkspaceKind;
  href: `/${WorkspaceKind}`;
  title: string;
  lead: string;
  tools: ToolId[];
  image: DemoImage;
};

export const WORKSPACES: Record<WorkspaceKind, WorkspaceRoute> = {
  "crear-imagen": {
    kind: "crear-imagen", href: "/crear-imagen", title: "Crear imagen",
    lead: "Describe lo que imaginas o parte de una foto.",
    tools: ["text-to-image", "image-to-image"], image: DEMO.imagenViaLactea,
  },
  "crear-video": {
    kind: "crear-video", href: "/crear-video", title: "Crear vídeo",
    lead: "Convierte una idea o una imagen en un plano en movimiento.",
    tools: ["text-to-video", "image-to-video"], image: DEMO.videoCineNeon,
  },
  "control-movimiento": {
    kind: "control-movimiento", href: "/control-movimiento", title: "Control de movimiento",
    lead: "Copia los movimientos de un vídeo y aplícalos a la persona de tu foto.",
    tools: ["motion-transfer", "music-to-dance"], image: DEMO.movimientoBailarina,
  },
  "sustituir-personajes": {
    kind: "sustituir-personajes", href: "/sustituir-personajes", title: "Sustituir personajes",
    lead: "Cambia quién aparece en un vídeo o una foto y conserva la escena.",
    tools: ["character-swap", "multi-character-swap", "image-person-swap"], image: DEMO.personajeRetrato,
  },
  "editar-imagen": {
    kind: "editar-imagen", href: "/editar-imagen", title: "Editar imagen",
    lead: "Cambia ropa, fondo, luz o detalles de una foto.",
    tools: ["image-edit", "image-outfit", "image-background", "image-object-remove", "image-upscale", "image-face-restore"],
    image: DEMO.editarModa,
  },
  "editar-video": {
    kind: "editar-video", href: "/editar-video", title: "Editar vídeo",
    lead: "Transforma, alarga, mejora o cambia el escenario de un vídeo.",
    tools: ["video-to-video", "video-object", "video-background", "video-extend", "video-upscale", "video-face-fix", "video-interpolate", "video-audio"],
    image: DEMO.editarClaqueta,
  },
};

/** Ruta de la interfaz donde se usa una herramienta (las heredadas abren el modo clásico). */
export function routeForTool(tool: string): string {
  for (const ws of Object.values(WORKSPACES)) {
    if ((ws.tools as string[]).includes(tool)) return `${ws.href}?tool=${tool}`;
  }
  return "/clasico";
}
