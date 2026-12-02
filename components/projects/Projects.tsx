"use client";

// Mis proyectos: carpetas para agrupar generaciones (crear, renombrar, eliminar) y su contenido.

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { Generation, Project } from "../../lib/contracts.ts";
import { api, errorText, useRemote } from "../ui/api.ts";
import { Icon } from "../ui/icons.tsx";
import { ConfirmDialog, Dialog, EmptyState, LinkButton, Notice, PageHeader } from "../ui/kit.tsx";
import { formatDate, toolName } from "../ui/labels.ts";
import { GenerationThumb } from "../library/media.tsx";

export function Projects() {
  const params = useSearchParams();
  const router = useRouter();
  const projects = useRemote<Project[]>("/api/projects");
  const gens = useRemote<Generation[]>("/api/generations?limit=500");
  const [naming, setNaming] = useState<Project | "new" | null>(null);
  const [name, setName] = useState("");
  const [deleting, setDeleting] = useState<Project | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const list = [...(projects.data ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const selectedId = params.get("proyecto") ?? list[0]?.id ?? null;
  const selected = list.find((p) => p.id === selectedId) ?? null;
  const all = gens.data ?? [];
  const inProject = selected ? all.filter((g) => g.projectId === selected.id) : [];
  const countFor = (id: string) => all.filter((g) => g.projectId === id).length;
  const coverFor = (id: string) => all.find((g) => g.projectId === id && g.outputs.length > 0) ?? null;

  function select(id: string) { router.replace(`/proyectos?proyecto=${encodeURIComponent(id)}`, { scroll: false }); }

  async function submitName() {
    const value = name.trim();
    if (!value) return;
    setBusy(true); setError(null);
    try {
      const saved = naming === "new"
        ? await api.post<Project>("/api/projects", { name: value })
        : await api.patch<Project>(`/api/projects/${encodeURIComponent((naming as Project).id)}`, { name: value });
      setNaming(null);
      projects.reload();
      select(saved.id);
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  }

  const openNew = () => { setName(""); setError(null); setNaming("new"); };

  return (
    <div className="page">
      <PageHeader title="Mis proyectos" lead="Agrupa tus generaciones en carpetas: una campaña, un vídeo musical, una historia." actions={<button type="button" className="btn btn-primary" onClick={openNew}><Icon name="plus" size={18} />Nuevo proyecto</button>} />
      {error && !naming && <Notice tone="danger">{error}</Notice>}

      {projects.loading && !projects.data && !projects.error ? (
        <div className="proj-layout" aria-busy="true"><div className="skeleton" style={{ height: 320 }} /><div className="skeleton" style={{ height: 480 }} /></div>
      ) : projects.error && !projects.data ? (
        <EmptyState icon="folder" title="Tus proyectos todavía no están disponibles" text={projects.error}>
          <button type="button" className="btn btn-ghost" onClick={projects.reload}><Icon name="refresh" size={18} />Reintentar</button>
        </EmptyState>
      ) : list.length === 0 ? (
        <EmptyState icon="folder" title="Todavía no tienes proyectos" text="Crea una carpeta y mueve a ella tus generaciones desde Mis generaciones.">
          <button type="button" className="btn btn-primary" onClick={openNew}><Icon name="plus" size={18} />Crear proyecto</button>
        </EmptyState>
      ) : (
        <div className="proj-layout">
          <nav className="proj-list" aria-label="Proyectos">
            {list.map((p) => {
              const cover = coverFor(p.id);
              return (
                <button key={p.id} type="button" className={`proj-item ${p.id === selectedId ? "is-current" : ""}`} aria-current={p.id === selectedId ? "true" : undefined} onClick={() => select(p.id)}>
                  <span className="proj-cover">{cover ? <GenerationThumb g={cover} /> : <Icon name="folder" size={22} />}</span>
                  <span className="proj-meta"><strong>{p.name}</strong><span>{countFor(p.id)} elementos · {formatDate(p.updatedAt)}</span></span>
                </button>
              );
            })}
          </nav>
          {selected && (
            <section className="proj-content" aria-labelledby="proj-title">
              <div className="proj-head">
                <h2 id="proj-title">{selected.name}</h2>
                <div className="page-actions">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setName(selected.name); setError(null); setNaming(selected); }}><Icon name="pencil" size={18} />Renombrar</button>
                  <button type="button" className="btn btn-quiet btn-sm btn-danger-text" onClick={() => setDeleting(selected)}><Icon name="trash" size={18} />Eliminar</button>
                </div>
              </div>
              {gens.error ? (
                <Notice tone="info" title="No se pudo leer la biblioteca">{gens.error}</Notice>
              ) : inProject.length === 0 ? (
                <EmptyState icon="move" title="Este proyecto está vacío" text="Abre una generación en Mis generaciones y elige este proyecto para moverla aquí.">
                  <LinkButton href="/biblioteca" variant="ghost" icon="arrowRight">Ir a Mis generaciones</LinkButton>
                </EmptyState>
              ) : (
                <div className="proj-grid">
                  {inProject.map((g) => (
                    <Link key={g.id} href={`/biblioteca?abrir=${encodeURIComponent(g.id)}`} className="recent-card">
                      <div className="recent-media"><GenerationThumb g={g} hoverPlay /></div>
                      <div className="recent-meta"><strong>{g.title}</strong><span>{toolName(g.tool)} · {formatDate(g.createdAt)}</span></div>
                    </Link>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      <Dialog open={!!naming} onClose={() => setNaming(null)} title={naming === "new" ? "Nuevo proyecto" : "Renombrar proyecto"}>
        <form onSubmit={(e) => { e.preventDefault(); submitName(); }}>
          <div className="dialog-body">
            <label className="field">
              <span className="field-label">Nombre del proyecto</span>
              <input className="input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Ejemplo: Videoclip de verano" autoFocus />
            </label>
            {error && <Notice tone="danger">{error}</Notice>}
          </div>
          <footer className="dialog-foot">
            <button type="button" className="btn btn-ghost" onClick={() => setNaming(null)}>Cancelar</button>
            <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>{busy ? "Guardando…" : "Guardar"}</button>
          </footer>
        </form>
      </Dialog>
      <ConfirmDialog
        open={!!deleting} title={`¿Eliminar «${deleting?.name ?? ""}»?`} busy={busy} confirmLabel="Eliminar proyecto"
        text="Solo se elimina la carpeta. Sus generaciones seguirán en Mis generaciones."
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          setBusy(true); setError(null);
          try { await api.del<unknown>(`/api/projects/${encodeURIComponent(deleting.id)}`); router.replace("/proyectos"); projects.reload(); }
          catch (err) { setError(errorText(err)); }
          finally { setBusy(false); setDeleting(null); }
        }}
      />
    </div>
  );
}
