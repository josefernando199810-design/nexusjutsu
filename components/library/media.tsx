"use client";

// Miniaturas y visores de los archivos reales de una generación.

import type { Generation, GenerationFile } from "../../lib/contracts.ts";
import { generationFileUrl } from "../ui/api.ts";
import { Icon } from "../ui/icons.tsx";

export function mainOutput(g: Generation): GenerationFile | null {
  return g.outputs.find((f) => f.kind === "video") ?? g.outputs.find((f) => f.kind === "image") ?? null;
}
export function mainInput(g: Generation): GenerationFile | null {
  return g.inputs.find((f) => f.kind === "video") ?? g.inputs.find((f) => f.kind === "image") ?? null;
}
export function mediaKind(g: Generation): "image" | "video" | null {
  const f = mainOutput(g);
  return f && (f.kind === "image" || f.kind === "video") ? f.kind : null;
}

/** Miniatura de una generación: imagen, o vídeo con preload="metadata" (muestra el primer fotograma). */
export function GenerationThumb({ g, hoverPlay = false, eager = false }: { g: Generation; hoverPlay?: boolean; eager?: boolean }) {
  const out = mainOutput(g);
  const fallback = out ?? mainInput(g);
  if (!fallback || fallback.kind === "json") {
    return (
      <div className={`thumb-empty ${g.stage === "failed" ? "is-failed" : ""}`}>
        <Icon name={g.stage === "failed" ? "alert" : "sparkles"} size={26} />
        <span>{g.stage === "failed" ? "Sin resultado" : "Sin vista previa"}</span>
      </div>
    );
  }
  const src = generationFileUrl(g.id, fallback.name);
  if (fallback.kind === "video") {
    return (
      <video
        className="thumb-media" src={`${src}#t=0.1`} preload="metadata" muted playsInline loop
        onMouseEnter={hoverPlay ? (e) => { e.currentTarget.play().catch(() => {}); } : undefined}
        onMouseLeave={hoverPlay ? (e) => { e.currentTarget.pause(); } : undefined}
        aria-label={g.title}
      />
    );
  }
  return <img className="thumb-media" src={src} alt={g.title} loading={eager ? "eager" : "lazy"} decoding="async" />;
}
