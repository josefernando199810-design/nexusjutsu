"use client";

// Columna derecha del espacio de trabajo: vista previa, progreso real por etapas, resultado y comparación.

import { useEffect, useState } from "react";
import Link from "next/link";
import type { Generation, QueueEntry } from "../../lib/contracts.ts";
import { generationFileUrl, useRemote } from "../ui/api.ts";
import { Icon } from "../ui/icons.tsx";
import { Bar, DemoBadge } from "../ui/kit.tsx";
import { STAGE_FLOW, STAGE_LABEL, formatDuration, isActiveStage, percent, turnText } from "../ui/labels.ts";
import { mainInput, mainOutput } from "../library/media.tsx";
import type { DemoImage } from "../demo/images.ts";
import type { Reference } from "./Dropzone.tsx";

export function useElapsed(g: Generation | null): number {
  const [now, setNow] = useState(() => Date.now());
  const active = g ? isActiveStage(g.stage) : false;
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  if (!g) return 0;
  const start = Date.parse(g.startedAt ?? g.createdAt);
  const end = g.finishedAt ? Date.parse(g.finishedAt) : now;
  return Number.isFinite(start) ? Math.max(0, end - start) : 0;
}

export function StageSteps({ g }: { g: Generation }) {
  const failed = g.stage === "failed" || g.stage === "canceled";
  const currentIndex = STAGE_FLOW.indexOf(g.stage);
  return (
    <ol className="stages" aria-label="Etapas">
      {STAGE_FLOW.filter((s) => s !== "queued" || g.queuedAt).filter((s) => s !== "detecting-people" || g.stage === "detecting-people" || currentIndex > STAGE_FLOW.indexOf("detecting-people")).map((s) => {
        const i = STAGE_FLOW.indexOf(s);
        const state = failed ? (i === 0 ? "done" : "todo") : i < currentIndex ? "done" : i === currentIndex ? "now" : "todo";
        return (
          <li key={s} className={`stage stage-${state}`} aria-current={state === "now" ? "step" : undefined}>
            <span className="stage-dot" aria-hidden="true">{state === "done" ? <Icon name="check" size={13} /> : null}</span>
            <span>{STAGE_LABEL[s]}</span>
          </li>
        );
      })}
    </ol>
  );
}

function Media({ src, kind, alt }: { src: string; kind: "image" | "video"; alt: string }) {
  return kind === "video"
    ? <video src={src} controls playsInline preload="metadata" aria-label={alt} />
    : <img src={src} alt={alt} />;
}

export function Compare({ before, after, kind }: { before: string; after: string; kind: "image" | "video" }) {
  const [split, setSplit] = useState(50);
  return (
    <div className="compare" style={{ ["--split" as string]: `${split}%` }}>
      {kind === "video" ? <video src={after} muted loop autoPlay playsInline aria-label="Resultado" /> : <img src={after} alt="Resultado" />}
      <div className="compare-before" aria-hidden="true">
        {kind === "video" ? <video src={before} muted loop autoPlay playsInline /> : <img src={before} alt="" />}
      </div>
      <span className="compare-tag compare-tag-l">Original</span>
      <span className="compare-tag compare-tag-r">Resultado</span>
      <div className="compare-handle" aria-hidden="true"><Icon name="compare" size={18} /></div>
      <input
        type="range" min={0} max={100} value={split} onChange={(e) => setSplit(Number(e.target.value))}
        aria-label="Comparar original y resultado" aria-valuetext={`${split} % original`}
      />
    </div>
  );
}

export function ResultStage({ generation, reference, image, outputKind, onCancel, onRetry, busy, actionError }: {
  generation: Generation | null; reference: Reference | null; image: DemoImage; outputKind: "image" | "video";
  onCancel: () => void; onRetry: () => void; busy: boolean; actionError: string | null;
}) {
  const elapsed = useElapsed(generation);
  const [comparing, setComparing] = useState(false);
  // En espera: su turno real en la cola (fase 6), solo mientras espera.
  const queue = useRemote<QueueEntry[]>(generation?.stage === "queued" ? "/api/queue" : null, 2000);
  const entry = generation?.stage === "queued" ? queue.data?.find((item) => item.id === generation.id) : undefined;
  const turn = entry ? turnText(entry) : null;
  useEffect(() => { setComparing(false); }, [generation?.id]);

  if (!generation) {
    return (
      <div className="stage-card stage-idle">
        {reference ? (
          <div className="stage-media"><Media src={reference.url} kind={reference.kind === "video" ? "video" : "image"} alt="Referencia" /></div>
        ) : (
          <div className="stage-placeholder">
            <img src={image.src} alt="" aria-hidden="true" />
            <div className="stage-placeholder-copy">
              <span className="stage-placeholder-icon"><Icon name={outputKind === "video" ? "video" : "image"} size={28} /></span>
              <h2>Tu {outputKind === "video" ? "vídeo" : "imagen"} aparecerá aquí</h2>
              <p>Completa los pasos de la izquierda y pulsa Generar.</p>
            </div>
            <DemoBadge image={image} />
          </div>
        )}
      </div>
    );
  }

  const g = generation;
  const active = isActiveStage(g.stage);
  const out = mainOutput(g);
  const input = mainInput(g);
  const outUrl = out && out.kind !== "json" ? generationFileUrl(g.id, out.name) : null;
  const inUrl = input && input.kind !== "json" ? generationFileUrl(g.id, input.name) : reference?.url ?? null;
  const canCompare = !!(outUrl && inUrl && out && (input?.kind ?? reference?.kind) === out.kind);

  return (
    <div className="stage-card">
      <div className="stage-media">
        {outUrl && out && out.kind !== "json" ? (
          comparing && canCompare && inUrl
            ? <Compare before={inUrl} after={outUrl} kind={out.kind} />
            : <Media src={outUrl} kind={out.kind} alt={g.title} />
        ) : (
          <div className={`stage-progress ${g.stage === "failed" ? "is-failed" : ""}`}>
            {active && <div className="stage-aura" aria-hidden="true" />}
            <div className="stage-progress-copy">
              <h2>{active ? STAGE_LABEL[g.stage] : g.stage === "failed" ? "La generación no se pudo completar" : g.stage === "canceled" ? "Generación cancelada" : "Generación terminada sin archivo"}</h2>
              {g.stage === "queued"
                ? <p className="tabular">{turn ? `En espera: ${turn.charAt(0).toLowerCase()}${turn.slice(1)}` : "En espera de turno"}. Puedes cerrar la app; tu trabajo seguirá en la cola.</p>
                : <p className="tabular">{formatDuration(elapsed)} transcurridos</p>}
              {g.progress && active && (
                <div className="stage-bar">
                  <Bar value={percent(g.progress.value, g.progress.max)} label="Progreso" />
                  <span className="tabular">{Math.round(percent(g.progress.value, g.progress.max))} %</span>
                </div>
              )}
              {g.error && <p className="stage-error">{g.error}</p>}
            </div>
          </div>
        )}
      </div>
      <div className="stage-foot">
        <div className="stage-info">
          <strong>{g.title}</strong>
          <span className="tabular">{active ? `${STAGE_LABEL[g.stage]} · ${formatDuration(elapsed)}` : `${STAGE_LABEL[g.stage]} · ${formatDuration(elapsed)}`}</span>
        </div>
        <div className="stage-actions">
          {active && <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}><Icon name="stop" size={18} />Cancelar</button>}
          {canCompare && <button type="button" className={`btn btn-ghost ${comparing ? "is-on" : ""}`} aria-pressed={comparing} onClick={() => setComparing((v) => !v)}><Icon name="compare" size={18} />Comparar</button>}
          {outUrl && out && <a className="btn btn-ghost" href={outUrl} download={out.name}><Icon name="download" size={18} />Descargar</a>}
          {!active && <button type="button" className="btn btn-ghost" onClick={onRetry} disabled={busy}><Icon name="refresh" size={18} />Volver a generar</button>}
          {g.stage === "completed" && <Link className="btn btn-quiet" href={`/biblioteca?abrir=${encodeURIComponent(g.id)}`}>Ver en la biblioteca</Link>}
        </div>
      </div>
      {active && <StageSteps g={g} />}
      {actionError && <p className="field-error" role="alert">{actionError}</p>}
    </div>
  );
}
