"use client";

// Visor a pantalla completa de una generación con todas sus acciones.

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Generation, Project } from "../../lib/contracts.ts";
import { api, errorText, generationFileUrl } from "../ui/api.ts";
import { Icon } from "../ui/icons.tsx";
import { ConfirmDialog, Notice } from "../ui/kit.tsx";
import { PROFILE_LABEL, STAGE_LABEL, formatBytes, formatDate, toolName } from "../ui/labels.ts";
import { routeForTool } from "../workspace/routes.ts";
import { mainOutput } from "./media.tsx";

export function Viewer({ generation, projects, modelName, onClose, onChange, onDelete, onPrev, onNext }: {
  generation: Generation | null; projects: Project[]; modelName: (id: string | null) => string;
  onClose: () => void; onChange: (g: Generation) => void; onDelete: (id: string) => void;
  onPrev: (() => void) | null; onNext: (() => void) | null;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = !!generation;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);
  useEffect(() => { setRenaming(false); setError(null); setTitle(generation?.title ?? ""); }, [generation?.id, generation?.title]);

  async function run<T>(fn: () => Promise<T>) {
    setBusy(true); setError(null);
    try { return await fn(); } catch (err) { setError(errorText(err)); return null; } finally { setBusy(false); }
  }

  const g = generation;
  const out = g ? mainOutput(g) : null;
  const url = g && out && out.kind !== "json" ? generationFileUrl(g.id, out.name) : null;
  const continueHref = g ? `${routeForTool(g.tool)}${routeForTool(g.tool).includes("?") ? "&" : "?"}from=${encodeURIComponent(g.id)}` : "/";

  return (
    <dialog
      ref={ref} className="viewer" aria-label={g ? `Generación: ${g.title}` : "Visor"}
      onClose={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onCancel={(e) => { if (e.target !== e.currentTarget) return; e.preventDefault(); onClose(); }}
      onKeyDown={(e) => {
        if (renaming || (e.target as HTMLElement).closest("input, select, textarea")) return;
        if (e.key === "ArrowLeft" && onPrev) { e.preventDefault(); onPrev(); }
        if (e.key === "ArrowRight" && onNext) { e.preventDefault(); onNext(); }
      }}
    >
      {g && (
        <div className="viewer-grid">
          <div className="viewer-stage">
            {url && out?.kind === "video" && <video key={url} src={url} controls autoPlay playsInline aria-label={g.title} />}
            {url && out?.kind === "image" && <img key={url} src={url} alt={g.title} />}
            {!url && (
              <div className="viewer-none">
                <Icon name={g.stage === "failed" ? "alert" : "sparkles"} size={36} />
                <p>{g.stage === "failed" ? "Esta generación falló y no tiene resultado." : "Esta generación todavía no tiene resultado."}</p>
              </div>
            )}
            {onPrev && <button type="button" className="viewer-nav viewer-prev" onClick={onPrev} aria-label="Anterior"><Icon name="chevronLeft" size={26} /></button>}
            {onNext && <button type="button" className="viewer-nav viewer-next" onClick={onNext} aria-label="Siguiente"><Icon name="chevronRight" size={26} /></button>}
          </div>

          <aside className="viewer-side">
            <div className="viewer-top">
              {renaming ? (
                <form className="rename" onSubmit={async (e) => {
                  e.preventDefault();
                  const name = title.trim();
                  if (!name) return;
                  const next = await run(() => api.patch<Generation>(`/api/generations/${encodeURIComponent(g.id)}`, { title: name }));
                  if (next) { onChange(next); setRenaming(false); }
                }}>
                  <label className="sr-only" htmlFor="rename-input">Nuevo nombre</label>
                  <input id="rename-input" className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} autoFocus />
                  <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>Guardar</button>
                  <button type="button" className="btn btn-quiet btn-sm" onClick={() => setRenaming(false)}>Cancelar</button>
                </form>
              ) : (
                <h2>{g.title}</h2>
              )}
              <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar visor"><Icon name="close" /></button>
            </div>

            <dl className="viewer-facts">
              <div><dt>Herramienta</dt><dd>{toolName(g.tool)}</dd></div>
              {g.modelId && <div><dt>Modelo</dt><dd>{modelName(g.modelId)}</dd></div>}
              {g.profile && <div><dt>Perfil</dt><dd>{PROFILE_LABEL[g.profile]}</dd></div>}
              <div><dt>Estado</dt><dd>{STAGE_LABEL[g.stage]}</dd></div>
              <div><dt>Creada</dt><dd>{formatDate(g.createdAt)}</dd></div>
              {out && <div><dt>Archivo</dt><dd>{formatBytes(out.bytes)}</dd></div>}
            </dl>
            {g.prompt && <div className="viewer-prompt"><h3>Instrucciones</h3><p>{g.prompt}</p></div>}
            {g.error && <Notice tone="danger" title="Motivo del error">{g.error}</Notice>}

            <label className="field">
              <span className="field-label">Proyecto</span>
              <select
                className="select" value={g.projectId ?? ""} disabled={busy}
                onChange={async (e) => {
                  const next = await run(() => api.patch<Generation>(`/api/generations/${encodeURIComponent(g.id)}`, { projectId: e.target.value || null }));
                  if (next) onChange(next);
                }}
              >
                <option value="">Sin proyecto</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>

            {error && <Notice tone="danger">{error}</Notice>}

            <div className="viewer-actions">
              <button type="button" className="btn btn-primary" onClick={() => router.push(continueHref)}><Icon name="wand" size={18} />Continuar editando</button>
              {url && out && <a className="btn btn-ghost" href={url} download={out.name}><Icon name="download" size={18} />Descargar</a>}
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={async () => {
                const next = await run(() => api.post<Generation>(`/api/generations/${encodeURIComponent(g.id)}/retry`));
                if (next) router.push("/cola");
              }}><Icon name="refresh" size={18} />Volver a generar</button>
              <button
                type="button" className={`btn btn-ghost ${g.favorite ? "is-fav" : ""}`} aria-pressed={g.favorite} disabled={busy}
                onClick={async () => { const next = await run(() => api.patch<Generation>(`/api/generations/${encodeURIComponent(g.id)}`, { favorite: !g.favorite })); if (next) onChange(next); }}
              ><Icon name={g.favorite ? "starFilled" : "star"} size={18} />{g.favorite ? "Favorito" : "Añadir a favoritos"}</button>
              <button type="button" className="btn btn-ghost" onClick={() => { setTitle(g.title); setRenaming(true); }}><Icon name="pencil" size={18} />Renombrar</button>
              <button type="button" className="btn btn-quiet btn-danger-text" onClick={() => setConfirm(true)}><Icon name="trash" size={18} />Eliminar</button>
            </div>
          </aside>
        </div>
      )}
      <ConfirmDialog
        open={confirm} title="¿Eliminar esta generación?" busy={busy}
        text="Se borrarán de tu computadora el resultado y sus archivos de referencia. No se puede deshacer."
        confirmLabel="Eliminar" onClose={() => setConfirm(false)}
        onConfirm={async () => {
          if (!g) return;
          const ok = await run(() => api.del<unknown>(`/api/generations/${encodeURIComponent(g.id)}`));
          setConfirm(false);
          if (ok !== null) onDelete(g.id);
        }}
      />
    </dialog>
  );
}
