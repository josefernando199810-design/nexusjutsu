"use client";

// Cola de generación: en curso, en espera por turnos (fase 6) y terminados recientemente (GET /api/queue cada 2 s).
// La administración ve los trabajos de todos, con su dueño, y puede adelantarlos o cancelarlos.

import { useState } from "react";
import Link from "next/link";
import type { QueueEntry } from "../../lib/contracts.ts";
import { api, errorText, useRemote } from "../ui/api.ts";
import { Icon } from "../ui/icons.tsx";
import { Bar, Chip, EmptyState, LinkButton, Notice, PageHeader } from "../ui/kit.tsx";
import { STAGE_LABEL, formatDate, formatDuration, isActiveStage, percent, toolName, turnText } from "../ui/labels.ts";
import { GenerationThumb } from "../library/media.tsx";
import { StageSteps, useElapsed } from "../workspace/ResultStage.tsx";
import type { Me } from "../shell/AccountMenu.tsx";

type Action = "cancel" | "retry" | "adelantar";

function Row({ g, admin, onAct, busy }: { g: QueueEntry; admin: boolean; onAct: (action: Action) => void; busy: boolean }) {
  const elapsed = useElapsed(g);
  const active = isActiveStage(g.stage);
  const waiting = g.stage === "queued";
  const tone = g.stage === "completed" ? "ok" : g.stage === "failed" ? "danger" : g.stage === "canceled" ? "muted" : waiting ? "brand" : "info";
  const turn = turnText(g);
  return (
    <li className={`job ${active && !waiting ? "is-active" : ""}`}>
      <div className="job-thumb"><GenerationThumb g={g} /></div>
      <div className="job-main">
        <div className="job-title">
          <strong>{g.title}</strong>
          <span>{toolName(g.tool)} · {formatDate(g.createdAt)}{admin && ` · ${g.ownerName ?? "Administración"}`}</span>
        </div>
        <div className="job-status">
          <Chip tone={tone} dot>{STAGE_LABEL[g.stage]}</Chip>
          {waiting && turn
            ? <span className="job-time tabular"><Icon name="queue" size={16} />{turn}</span>
            : !waiting && <span className="job-time tabular"><Icon name="clock" size={16} />{formatDuration(elapsed)}</span>}
        </div>
        {active && g.progress && (
          <div className="job-bar">
            <Bar value={percent(g.progress.value, g.progress.max)} label={`Progreso de ${g.title}`} />
            <span className="tabular">{Math.round(percent(g.progress.value, g.progress.max))} %</span>
          </div>
        )}
        {active && !waiting && <StageSteps g={g} />}
        {g.error && <p className="field-error">{g.error}</p>}
      </div>
      <div className="job-actions">
        {waiting && admin && <button type="button" className="btn btn-ghost" onClick={() => onAct("adelantar")} disabled={busy || g.position === 1}><Icon name="arrowRight" size={18} />Adelantar</button>}
        {active && <button type="button" className="btn btn-ghost" onClick={() => onAct("cancel")} disabled={busy}><Icon name="stop" size={18} />Cancelar</button>}
        {g.stage === "completed" && <Link href={`/biblioteca?abrir=${encodeURIComponent(g.id)}`} className="btn btn-primary"><Icon name="arrowRight" size={18} />Abrir resultado</Link>}
        {!active && <button type="button" className="btn btn-ghost" onClick={() => onAct("retry")} disabled={busy}><Icon name="refresh" size={18} />Repetir</button>}
      </div>
    </li>
  );
}

export function Queue() {
  const { data, error, loading, reload } = useRemote<QueueEntry[]>("/api/queue", 2000);
  const me = useRemote<Me>("/api/auth/me");
  const admin = me.data?.principal.role === "admin";
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const list = data ?? [];
  const running = list.filter((g) => isActiveStage(g.stage) && g.stage !== "queued");
  const waiting = list.filter((g) => g.stage === "queued");
  const done = list.filter((g) => !isActiveStage(g.stage)).sort((a, b) => (b.finishedAt ?? b.updatedAt).localeCompare(a.finishedAt ?? a.updatedAt));

  async function act(g: QueueEntry, action: Action) {
    setBusy(g.id); setActionError(null);
    const path = action === "adelantar" ? `/api/queue/${encodeURIComponent(g.id)}/adelantar` : `/api/generations/${encodeURIComponent(g.id)}/${action}`;
    try { await api.post(path); reload(); }
    catch (err) { setActionError(errorText(err)); }
    finally { setBusy(null); }
  }
  const row = (g: QueueEntry) => <Row key={g.id} g={g} admin={admin} busy={busy === g.id} onAct={(action) => act(g, action)} />;

  return (
    <div className="page">
      <PageHeader title="Cola de generación" lead="Los trabajos se procesan de uno en uno, por turnos entre las personas que usan este equipo. Puedes seguir creando mientras tanto." />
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
            {running.length > 0 && <ul className="queue-list">{running.map(row)}</ul>}
          </section>
          {waiting.length > 0 && (
            <section className="section" aria-labelledby="q-waiting">
              <div className="section-head"><h2 id="q-waiting">En espera</h2><span className="field-hint">{`${waiting.length} ${waiting.length === 1 ? "trabajo" : "trabajos"} · el tiempo es aproximado`}</span></div>
              <Notice tone="info">Puedes cerrar la app; tu trabajo seguirá en la cola.</Notice>
              <ul className="queue-list">{waiting.map(row)}</ul>
            </section>
          )}
          {done.length > 0 && (
            <section className="section" aria-labelledby="q-done">
              <div className="section-head"><h2 id="q-done">Terminados recientemente</h2></div>
              <ul className="queue-list">{done.map(row)}</ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
