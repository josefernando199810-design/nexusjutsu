"use client";

// Zona para soltar o elegir archivos de referencia, con miniaturas y botón para quitar.

import { useId, useRef, useState } from "react";
import { Icon } from "../ui/icons.tsx";
import type { SlotSpec } from "./tool-specs.ts";

export type Reference =
  | { key: string; source: "file"; file: File; url: string; kind: "image" | "video" | "audio"; name: string }
  | { key: string; source: "generation"; generationId: string; fileName: string; url: string; kind: "image" | "video"; name: string };

const ACCEPT = {
  image: "image/png,image/jpeg,image/webp",
  video: "video/mp4,video/webm,video/quicktime",
  audio: "audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/wave,audio/mp4,audio/x-m4a,audio/aac,.mp3,.wav,.m4a",
};
const REJECTED = {
  image: "Solo se admiten imágenes (PNG, JPG o WebP).",
  video: "Solo se admiten vídeos (MP4, WebM o MOV).",
  audio: "Solo se admite audio MP3, WAV o M4A.",
};
const PICK = { image: "Arrastra una foto o haz clic", video: "Arrastra un vídeo o haz clic", audio: "Arrastra una canción o haz clic" };
const accepts = (slot: SlotSpec, file: File) =>
  file.type.startsWith(`${slot.accept}/`) || (slot.accept === "audio" && /\.(mp3|wav|m4a)$/i.test(file.name));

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
    const ok = [...list].filter((f) => accepts(slot, f));
    setRejected(ok.length < list.length ? REJECTED[slot.accept] : null);
    if (ok.length) onAdd(ok.slice(0, slot.max - items.length));
  }

  return (
    <div className="slot">
      <div className="slot-head">
        <span className="field-label" id={`${id}-label`}>{slot.label}{!slot.required && <span className="optional"> · opcional</span>}</span>
        {slot.max > 1 && <span className="field-hint">{items.length} de {slot.max}</span>}
      </div>
      <div className={`slot-body ${items.length ? "has-items" : ""} ${slot.accept === "audio" ? "is-audio" : ""}`}>
        {items.map((r) => r.kind === "audio" ? (
          <figure key={r.key} className="ref ref-audio">
            <span className="ref-audio-icon" aria-hidden="true"><Icon name="play" size={18} /></span>
            <figcaption>{r.name}</figcaption>
            <audio src={r.url} controls preload="metadata" aria-label={`Escuchar ${r.name}`} />
            <button type="button" className="ref-remove" onClick={() => onRemove(r.key)} aria-label={`Quitar ${r.name}`}><Icon name="close" size={16} /></button>
          </figure>
        ) : (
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
            <span className="drop-icon"><Icon name={slot.accept === "video" ? "video" : slot.accept === "audio" ? "play" : "upload"} size={22} /></span>
            {items.length === 0 ? (
              <span className="drop-copy">
                <strong>{PICK[slot.accept]}</strong>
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
