"use client";

// Cola de generación: trabajos en curso y terminados recientemente (GET /api/queue cada 2 s).

import { useState } from "react";
import Link from "next/link";
import type { Generation } from "../../lib/contracts.ts";
import { api, errorText, useRemote } from "../ui/api.ts";
import { Icon } from "../ui/icons.tsx";
import { Bar, Chip, EmptyState, LinkButton, Notice, PageHeader } from "../ui/kit.tsx";
import { STAGE_LABEL, formatDate, formatDuration, isActiveStage, percent, toolName } from "../ui/labels.ts";
import { GenerationThumb } from "../library/media.tsx";
import { StageSteps, useElapsed } from "../workspace/ResultStage.tsx";

function Row({ g, onCancel, onRetry, busy }: { g: Generation; onCancel: () => void; onRetry: () => void; busy: boolean }) {
  const elapsed = useElapsed(g);
  const active = isActiveStage(g.stage);
  const tone = g.stage === "completed" ? "ok" : g.stage === "failed" ? "danger" : g.stage === "canceled" ? "muted" : "info";
  return (
    <li className={`job ${active ? "is-active" : ""}`}>
      <div className="job-thumb"><GenerationThumb g={g} /></div>
      <div className="job-main">
        <div className="job-title">
          <strong>{g.title}</strong>
          <span>{toolName(g.tool)} · {formatDate(g.createdAt)}</span>
        </div>
        <div className="job-status">
          <Chip tone={tone} dot>{STAGE_LABEL[g.stage]}</Chip>
          <span className="job-time tabular"><Icon name="clock" size={16} />{formatDuration(elapsed)}</span>
        </div>
        {active && g.progress && (
          <div className="job-bar">
            <Bar value={percent(g.progress.value, g.progress.max)} label={`Progreso de ${g.title}`} />
            <span className="tabular">{Math.round(percent(g.progress.value, g.progress.max))} %</span>
          </div>
        )}
        {active && <StageSteps g={g} />}
        {g.error && <p className="field-error">{g.error}</p>}
      </div>
      <div className="job-actions">
        {active && <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}><Icon name="stop" size={18} />Cancelar</button>}
        {g.stage === "completed" && <Link href={`/biblioteca?abrir=${encodeURIComponent(g.id)}`} className="btn btn-primary"><Icon name="arrowRight" size={18} />Abrir resultado</Link>}
        {!active && <button type="button" className="btn btn-ghost" onClick={onRetry} disabled={busy}><Icon name="refresh" size={18} />Repetir</button>}
      </div>
    </li>
  );
}

export function Queue() {
  const { data, error, loading, reload } = useRemote<Generation[]>("/api/queue", 2000);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const list = data ?? [];
  const running = list.filter((g) => isActiveStage(g.stage));
  const done = list.filter((g) => !isActiveStage(g.stage)).sort((a, b) => (b.finishedAt ?? b.updatedAt).localeCompare(a.finishedAt ?? a.updatedAt));

  async function act(g: Generation, action: "cancel" | "retry") {
    setBusy(g.id); setActionError(null);
    try { await api.post<Generation>(`/api/generations/${encodeURIComponent(g.id)}/${action}`); reload(); }
    catch (err) { setActionError(errorText(err)); }
    finally { setBusy(null); }
  }

  return (
    <div className="page">
      <PageHeader title="Cola de generación" lead="Tus trabajos se procesan de uno en uno en tu computadora. Puedes seguir creando mientras tanto." />
      {actionError && <Notice tone="danger">{actionError}</Notice>}
      {error && data && <Notice tone="warn">No se pudo actualizar la cola: {error}</Notice>}

      {loading && !data && !error ? (
        <div className="queue-list" aria-busy="true">{[0, 1, 2].map((i) => <div key={i} className="skeleton" style={{ height: 120 }} />)}</div>
      ) : error && !data ? (
        <EmptyState icon="queue" title="La cola todavía no está disponible" text={error}>
          <button type="button" className="btn btn-ghost" onClick={reload}><Icon name="refresh" size={18} />Reintentar</button>
        </EmptyState>
      ) : list.length === 0 ? (
        <EmptyState icon="queue" title="No hay nada en la cola" text="Cuando generes una imagen o un vídeo, verás aquí cómo avanza.">
          <LinkButton href="/crear-video" icon="arrowRight">Crear un vídeo</LinkButton>
          <LinkButton href="/crear-imagen" variant="ghost">Crear una imagen</LinkButton>
        </EmptyState>
      ) : (
        <>
          <section className="section" aria-labelledby="q-running">
            <div className="section-head"><h2 id="q-running">En curso</h2><span className="field-hint">{running.length === 0 ? "Nada en marcha ahora mismo" : `${running.length} ${running.length === 1 ? "trabajo" : "trabajos"}`}</span></div>
            {running.length > 0 && (
              <ul className="queue-list">{running.map((g) => <Row key={g.id} g={g} busy={busy === g.id} onCancel={() => act(g, "cancel")} onRetry={() => act(g, "retry")} />)}</ul>
            )}
          </section>
          {done.length > 0 && (
            <section className="section" aria-labelledby="q-done">
              <div className="section-head"><h2 id="q-done">Terminados recientemente</h2></div>
              <ul className="queue-list">{done.map((g) => <Row key={g.id} g={g} busy={busy === g.id} onCancel={() => act(g, "cancel")} onRetry={() => act(g, "retry")} />)}</ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
