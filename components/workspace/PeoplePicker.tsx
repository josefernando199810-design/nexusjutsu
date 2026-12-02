"use client";

// Detectar personas en el vídeo (SAM 3.1, en el motor local) y elegir a quién sustituir. Muestra el primer
// fotograma con cada persona numerada y su máscara, para revisarla antes de generar.

import { useEffect, useState, type CSSProperties } from "react";
import type { Character, Generation } from "../../lib/contracts.ts";
import type { Detection, DetectedPerson } from "../../lib/tools/aux-graphs.ts";
import { api, errorText, generationFileUrl } from "../ui/api.ts";
import { Icon } from "../ui/icons.tsx";
import { Bar, Notice } from "../ui/kit.tsx";
import { isActiveStage, percent, STAGE_LABEL } from "../ui/labels.ts";
import { Dropzone, type Reference } from "./Dropzone.tsx";
import type { SlotSpec } from "./tool-specs.ts";

export type DetectionState = { generation: Generation; data: Detection | null } | null;
export type PersonChoice = { file: Reference | null; characterId: string | null };

const box = (person: DetectedPerson, detection: Detection): CSSProperties | null => {
  const first = person.frames[0]?.box;
  if (!first) return null;
  const { width, height } = detection.size;
  return { left: `${(first.x / width) * 100}%`, top: `${(first.y / height) * 100}%`, width: `${(first.width / width) * 100}%`, height: `${(first.height / height) * 100}%` };
};

export function PeoplePicker({ mode, tool, video, settings, detection, onDetection, selected, onSelected, choices, onChoice, characters, onError }: {
  mode: "one" | "many";
  tool: string;
  video: Reference | null;
  settings: { format: string; quality: string; durationSeconds: number | null };
  detection: DetectionState;
  onDetection: (next: DetectionState) => void;
  selected: number[];
  onSelected: (next: number[]) => void;
  choices: Record<number, PersonChoice>;
  onChoice: (index: number, choice: PersonChoice) => void;
  characters: Character[];
  onError: (message: string | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const generation = detection?.generation ?? null;
  const data = detection?.data ?? null;

  // Seguimiento de la detección en curso y lectura del resultado (detection.json).
  useEffect(() => {
    if (!generation) return;
    let alive = true;
    if (isActiveStage(generation.stage)) {
      const timer = setTimeout(() => {
        api.get<Generation>(`/api/generations/${encodeURIComponent(generation.id)}`)
          .then((next) => { if (alive) onDetection({ generation: next, data: null }); })
          .catch(() => { if (alive) onDetection({ generation: { ...generation }, data: null }); });
      }, 1500);
      return () => { alive = false; clearTimeout(timer); };
    }
    if (generation.stage === "completed" && !data) {
      api.get<Detection>(generationFileUrl(generation.id, "detection.json"))
        .then((result) => { if (alive) onDetection({ generation, data: result }); })
        .catch((err) => { if (alive) onError(`No se pudo leer la detección: ${errorText(err)}`); });
    }
    return () => { alive = false; };
  }, [generation, data, onDetection, onError]);

  async function detect() {
    if (!video) return;
    setBusy(true);
    onError(null);
    onSelected([]);
    const form = new FormData();
    form.set("tool", tool);
    form.set("params", JSON.stringify({ format: settings.format, quality: settings.quality, ...(settings.durationSeconds ? { durationSeconds: settings.durationSeconds } : {}) }));
    if (video.source === "file") form.append("input.video", video.file, video.file.name);
    else form.append("ref.video", `${video.generationId}/${video.fileName}`);
    try {
      onDetection({ generation: await api.post<Generation>("/api/generations/detect", form), data: null });
    } catch (err) {
      onError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  function toggle(person: DetectedPerson) {
    if (!person.firstFrameVisible) return;
    if (mode === "one") onSelected(selected[0] === person.index ? [] : [person.index]);
    else onSelected(selected.includes(person.index) ? selected.filter((i) => i !== person.index) : [...selected, person.index].sort((a, b) => a - b));
  }

  const running = generation && isActiveStage(generation.stage);
  const frame = data && generation ? data.frameFiles[data.samples[0]] : null;
  const label = (index: number) => data?.people.find((p) => p.index === index)?.label ?? index + 1;

  return (
    <div className="people">
      <div className="people-head">
        <div>
          <strong>¿A quién {tool === "motion-transfer" ? "sigues" : "sustituyes"}?</strong>
          <span>{mode === "many" ? "Detecta a las personas y marca a las que quieres cambiar; las demás se conservan como en el original." : "Detecta a las personas y elige una. Sin detección se usa la persona más clara del vídeo."}</span>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={detect} disabled={!video || busy || !!running}>
          {busy || running ? <span className="spinner" aria-hidden="true" /> : <Icon name="search" size={18} />}
          {data ? "Detectar de nuevo" : "Detectar personas"}
        </button>
      </div>

      {!video && <p className="field-hint">Añade primero el vídeo.</p>}

      {running && generation && (
        <div className="inline-progress" aria-live="polite">
          <Bar value={generation.progress ? percent(generation.progress.value, generation.progress.max) : 0} label="Detección de personas" />
          <span>{STAGE_LABEL[generation.stage]}… SAM 3.1 analiza el vídeo en tu equipo.</span>
        </div>
      )}
      {generation?.stage === "failed" && <Notice tone="danger" title="No se pudo detectar">{generation.error ?? "Error desconocido."}</Notice>}

      {data && generation && (
        data.people.length === 0 ? (
          <Notice tone="warn" title="No se detectó a nadie">Prueba con otro tramo del vídeo o con más luz. Sin detección se sustituye a la persona más clara.</Notice>
        ) : (
          <>
            <div className="people-frame" style={{ aspectRatio: `${data.size.width} / ${data.size.height}` }}>
              {frame && <img src={generationFileUrl(generation.id, frame)} alt="Primer fotograma con las personas detectadas" />}
              {data.people.filter((p) => p.firstFrameVisible).map((person) => {
                const on = selected.includes(person.index);
                const mask = generationFileUrl(generation.id, person.frames[0].mask);
                return (
                  <span key={person.index}>
                    {on && <i className="people-mask" style={{ maskImage: `url("${mask}")`, WebkitMaskImage: `url("${mask}")` }} aria-hidden="true" />}
                    <button type="button" className={`people-box ${on ? "on" : ""}`} style={box(person, data) ?? undefined} aria-pressed={on} onClick={() => toggle(person)} aria-label={`Persona ${person.label}`}>
                      <b>{person.label}</b>
                    </button>
                  </span>
                );
              })}
            </div>
            <p className="field-hint">Las zonas resaltadas son la máscara que usará la generación. Revisa que cubra a la persona correcta.</p>
            {data.people.some((p) => !p.firstFrameVisible) && (
              <p className="field-hint">
                {data.people.filter((p) => !p.firstFrameVisible).map((p) => `Persona ${p.label}`).join(", ")}: aparece más tarde y no se puede elegir (SAM 3 necesita verla en el primer fotograma).
              </p>
            )}
          </>
        )
      )}

      {mode === "many" && data && selected.length > 0 && (
        <div className="people-choices">
          {selected.map((index) => {
            const choice = choices[index] ?? { file: null, characterId: null };
            const slot: SlotSpec = { id: `person_${index}`, label: `Persona ${label(index)} → foto nueva`, hint: "Foto clara de cuerpo entero", accept: "image", required: true, max: 1 };
            return (
              <div key={index} className="people-choice">
                <Dropzone
                  slot={slot} items={choice.file ? [choice.file] : []}
                  onAdd={([file]) => onChoice(index, { file: { key: `p-${index}-${Date.now()}`, source: "file", file, url: URL.createObjectURL(file), kind: "image", name: file.name }, characterId: null })}
                  onRemove={() => { if (choice.file?.source === "file") URL.revokeObjectURL(choice.file.url); onChoice(index, { file: null, characterId: choice.characterId }); }}
                  extra={!choice.file && characters.length > 0 ? (
                    <label className="field">
                      <span className="field-label">O uno de mis personajes</span>
                      <select className="input" value={choice.characterId ?? ""} onChange={(e) => onChoice(index, { file: null, characterId: e.target.value || null })}>
                        <option value="">Ninguno</option>
                        {characters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    </label>
                  ) : null}
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
