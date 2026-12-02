"use client";

// Zona para soltar o elegir archivos de referencia, con miniaturas y botón para quitar.

import { useId, useRef, useState } from "react";
import { Icon } from "../ui/icons.tsx";
import type { SlotSpec } from "./tool-specs.ts";

export type Reference =
  | { key: string; source: "file"; file: File; url: string; kind: "image" | "video"; name: string }
  | { key: string; source: "generation"; generationId: string; fileName: string; url: string; kind: "image" | "video"; name: string };

const ACCEPT = { image: "image/png,image/jpeg,image/webp", video: "video/mp4,video/webm,video/quicktime" };

export function Dropzone({ slot, items, onAdd, onRemove, extra }: {
  slot: SlotSpec; items: Reference[]; onAdd: (files: File[]) => void; onRemove: (key: string) => void; extra?: React.ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [rejected, setRejected] = useState<string | null>(null);
  const id = useId();
  const full = items.length >= slot.max;

  function take(list: FileList | null) {
    if (!list) return;
    const ok = [...list].filter((f) => f.type.startsWith(`${slot.accept}/`));
    setRejected(ok.length < list.length ? (slot.accept === "image" ? "Solo se admiten imágenes (PNG, JPG o WebP)." : "Solo se admiten vídeos (MP4, WebM o MOV).") : null);
    if (ok.length) onAdd(ok.slice(0, slot.max - items.length));
  }

  return (
    <div className="slot">
      <div className="slot-head">
        <span className="field-label" id={`${id}-label`}>{slot.label}{!slot.required && <span className="optional"> · opcional</span>}</span>
        {slot.max > 1 && <span className="field-hint">{items.length} de {slot.max}</span>}
      </div>
      <div className={`slot-body ${items.length ? "has-items" : ""}`}>
        {items.map((r) => (
          <figure key={r.key} className={`ref ref-${r.kind}`}>
            {r.kind === "video"
              ? <video src={r.url} muted playsInline preload="metadata" aria-label={r.name} />
              : <img src={r.url} alt={r.name} />}
            <figcaption>{r.source === "generation" ? "De tu biblioteca" : r.name}</figcaption>
            <button type="button" className="ref-remove" onClick={() => onRemove(r.key)} aria-label={`Quitar ${r.name}`}><Icon name="close" size={16} /></button>
          </figure>
        ))}
        {!full && (
          <button
            type="button" className={`drop ${over ? "is-over" : ""} ${items.length ? "is-compact" : ""}`} aria-describedby={`${id}-hint`}
            aria-labelledby={`${id}-label`}
            onClick={() => input.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files); }}
          >
            <span className="drop-icon"><Icon name={slot.accept === "video" ? "video" : "upload"} size={22} /></span>
            {items.length === 0 ? (
              <span className="drop-copy">
                <strong>{slot.accept === "video" ? "Arrastra un vídeo o haz clic" : "Arrastra una foto o haz clic"}</strong>
                <span id={`${id}-hint`}>{slot.hint}</span>
              </span>
            ) : <span className="drop-copy" id={`${id}-hint`}><strong>Añadir</strong></span>}
          </button>
        )}
        <input ref={input} type="file" hidden accept={ACCEPT[slot.accept]} multiple={slot.max > 1} onChange={(e) => { take(e.target.files); e.target.value = ""; }} />
      </div>
      {extra}
      {rejected && <p className="field-error" role="alert">{rejected}</p>}
    </div>
  );
}
