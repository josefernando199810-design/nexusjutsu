"use client";

// Mis personajes: crear, editar y eliminar personajes con sus fotos, y usarlos en una generación.

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { Character } from "../../lib/contracts.ts";
import { api, characterPhotoUrl, errorText, useRemote } from "../ui/api.ts";
import { Icon } from "../ui/icons.tsx";
import { ConfirmDialog, Dialog, EmptyState, Notice, PageHeader } from "../ui/kit.tsx";
import { formatDate } from "../ui/labels.ts";
import { DEMO } from "../demo/images.ts";

type Kind = Character["photos"][number]["kind"];
type Pending = { key: string; file: File; url: string; kind: Kind; main: boolean };
type Group = { id: "main" | "extra" | "outfit"; title: string; hint: string; kind: Kind; max: number };
const GROUPS: Group[] = [
  { id: "main", title: "Foto principal", hint: "Cara de frente, bien iluminada", kind: "face", max: 1 },
  { id: "extra", title: "Fotos adicionales", hint: "Otros ángulos o de cuerpo entero", kind: "body", max: 8 },
  { id: "outfit", title: "Referencias de vestimenta", hint: "Prendas o conjuntos que suele llevar", kind: "outfit", max: 6 },
];
let counter = 0;

function mainPhoto(c: Character) {
  return c.photos.find((p) => p.main) ?? c.photos.find((p) => p.kind === "face") ?? c.photos[0] ?? null;
}
function groupOf(p: { kind: Kind; main: boolean }): Group["id"] {
  return p.main ? "main" : p.kind === "outfit" ? "outfit" : "extra";
}

function Editor({ character, onClose, onSaved }: { character: Character | "new"; onClose: () => void; onSaved: (c: Character | null) => void }) {
  const isNew = character === "new";
  const base = isNew ? null : character;
  const [name, setName] = useState(base?.name ?? "");
  const [description, setDescription] = useState(base?.description ?? "");
  const [pending, setPending] = useState<Pending[]>([]);
  const [removed, setRemoved] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputs = useRef<Record<string, HTMLInputElement | null>>({});

  useEffect(() => () => { pending.forEach((p) => URL.revokeObjectURL(p.url)); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const existing = (base?.photos ?? []).filter((p) => !removed.includes(p.file));
  const count = (g: Group) => existing.filter((p) => groupOf(p) === g.id).length + pending.filter((p) => groupOf(p) === g.id).length;

  function add(g: Group, files: FileList | null) {
    if (!files) return;
    const room = g.max - count(g);
    const list = [...files].filter((f) => f.type.startsWith("image/")).slice(0, Math.max(0, room));
    if (g.id === "main" && list.length) {
      // Solo hay una foto principal: la nueva sustituye a la anterior.
      setRemoved((r) => [...r, ...existing.filter((p) => p.main).map((p) => p.file)]);
      setPending((p) => p.filter((x) => !x.main));
    }
    setPending((p) => [...p, ...list.map((file) => ({ key: `p${++counter}`, file, url: URL.createObjectURL(file), kind: g.kind, main: g.id === "main" }))]);
  }

  async function save() {
    if (!name.trim()) { setError("Ponle un nombre a tu personaje."); return; }
    setBusy(true); setError(null);
    try {
      let saved: Character = isNew
        ? await api.post<Character>("/api/characters", { name: name.trim(), description: description.trim() })
        : (name.trim() !== base!.name || description.trim() !== base!.description)
          ? await api.patch<Character>(`/api/characters/${encodeURIComponent(base!.id)}`, { name: name.trim(), description: description.trim() })
          : base!;
      for (const file of removed) {
        await api.del<unknown>(`/api/characters/${encodeURIComponent(saved.id)}/photos/${encodeURIComponent(file)}`);
      }
      for (const p of pending) {
        const form = new FormData();
        form.set("photo", p.file, p.file.name);
        form.set("kind", p.kind);
        if (p.main) form.set("main", "true");
        saved = await api.post<Character>(`/api/characters/${encodeURIComponent(saved.id)}/photos`, form);
      }
      onSaved(saved);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title={isNew ? "Nuevo personaje" : `Editar a ${base!.name}`} wide>
      <div className="dialog-body char-editor">
        <div className="char-fields">
          <label className="field">
            <span className="field-label">Nombre</span>
            <input className="input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Ejemplo: Lucía" autoFocus />
          </label>
          <label className="field">
            <span className="field-label">Descripción</span>
            <textarea className="textarea" value={description} maxLength={500} rows={4} onChange={(e) => setDescription(e.target.value)} placeholder="Ejemplo: pelo castaño corto, gafas redondas, suele vestir chaqueta vaquera" />
            <span className="field-hint">Ayuda a mantener su aspecto en las generaciones.</span>
          </label>
        </div>
        {GROUPS.map((g) => {
          const shown = [
            ...existing.filter((p) => groupOf(p) === g.id).map((p) => ({ key: p.file, url: characterPhotoUrl(base!.id, p.file), onRemove: () => setRemoved((r) => [...r, p.file]) })),
            ...pending.filter((p) => groupOf(p) === g.id).map((p) => ({ key: p.key, url: p.url, onRemove: () => { URL.revokeObjectURL(p.url); setPending((list) => list.filter((x) => x.key !== p.key)); } })),
          ];
          return (
            <section key={g.id} className="char-group" aria-labelledby={`grp-${g.id}`}>
              <div className="slot-head"><h3 id={`grp-${g.id}`} className="field-label">{g.title}</h3><span className="field-hint">{g.hint}</span></div>
              <div className="char-photos">
                {shown.map((p) => (
                  <figure key={p.key} className={`char-photo ${g.id === "main" ? "is-main" : ""}`}>
                    <img src={p.url} alt="" />
                    <button type="button" className="ref-remove" onClick={p.onRemove} aria-label="Quitar foto"><Icon name="close" size={16} /></button>
                  </figure>
                ))}
                {shown.length < g.max && (
                  <button type="button" className={`char-add ${g.id === "main" ? "is-main" : ""}`} onClick={() => inputs.current[g.id]?.click()}>
                    <Icon name="plus" size={22} /><span>{g.id === "main" ? "Añadir foto" : "Añadir"}</span>
                  </button>
                )}
                <input ref={(el) => { inputs.current[g.id] = el; }} type="file" hidden accept="image/png,image/jpeg,image/webp" multiple={g.max > 1} onChange={(e) => { add(g, e.target.files); e.target.value = ""; }} />
              </div>
            </section>
          );
        })}
        {error && <Notice tone="danger">{error}</Notice>}
      </div>
      <footer className="dialog-foot">
        <button type="button" className="btn btn-ghost" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>{busy ? "Guardando…" : "Guardar personaje"}</button>
      </footer>
    </Dialog>
  );
}

export function Characters() {
  const { data, error, loading, reload } = useRemote<Character[]>("/api/characters");
  const [editing, setEditing] = useState<Character | "new" | null>(null);
  const [deleting, setDeleting] = useState<Character | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const list = data ?? [];

  return (
    <div className="page">
      <PageHeader
        title="Mis personajes" lead="Guarda a las personas que usas a menudo para ponerlas en cualquier escena."
        actions={<button type="button" className="btn btn-primary" onClick={() => setEditing("new")}><Icon name="plus" size={18} />Nuevo personaje</button>}
      />
      {actionError && <Notice tone="danger">{actionError}</Notice>}

      {loading && !data && !error ? (
        <div className="char-grid" aria-busy="true">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton char-skeleton" />)}</div>
      ) : error && !data ? (
        <EmptyState icon="character" title="Tus personajes todavía no están disponibles" text={error} image={DEMO.personajeRetrato}>
          <button type="button" className="btn btn-ghost" onClick={reload}><Icon name="refresh" size={18} />Reintentar</button>
        </EmptyState>
      ) : list.length === 0 ? (
        <EmptyState icon="character" title="Crea tu primer personaje" text="Sube una foto de su cara y, si quieres, otras de cuerpo entero o de su ropa." image={DEMO.personajeRetrato}>
          <button type="button" className="btn btn-primary" onClick={() => setEditing("new")}><Icon name="plus" size={18} />Nuevo personaje</button>
        </EmptyState>
      ) : (
        <div className="char-grid">
          {list.map((c) => {
            const photo = mainPhoto(c);
            const outfits = c.photos.filter((p) => p.kind === "outfit").length;
            return (
              <article key={c.id} className="char-card">
                <div className="char-cover">
                  {photo ? <img src={characterPhotoUrl(c.id, photo.file)} alt={`Foto de ${c.name}`} loading="lazy" /> : <span className="char-cover-empty"><Icon name="character" size={40} /></span>}
                  <div className="char-thumbs">
                    {c.photos.filter((p) => p !== photo).slice(0, 3).map((p) => <img key={p.file} src={characterPhotoUrl(c.id, p.file)} alt="" loading="lazy" />)}
                  </div>
                </div>
                <div className="char-body">
                  <div className="char-title">
                    <h2>{c.name}</h2>
                    <span>{c.photos.length} {c.photos.length === 1 ? "foto" : "fotos"}{outfits ? ` · ${outfits} de ropa` : ""} · {formatDate(c.updatedAt)}</span>
                  </div>
                  {c.description && <p>{c.description}</p>}
                  <div className="char-actions">
                    <Link href={`/sustituir-personajes?character=${encodeURIComponent(c.id)}`} className="btn btn-primary btn-sm"><Icon name="swap" size={18} />Usar en una generación</Link>
                    <button type="button" className="icon-btn" onClick={() => setEditing(c)} aria-label={`Editar a ${c.name}`}><Icon name="pencil" /></button>
                    <button type="button" className="icon-btn" onClick={() => setDeleting(c)} aria-label={`Eliminar a ${c.name}`}><Icon name="trash" /></button>
                  </div>
                </div>
              </article>
            );
          })}
          <button type="button" className="char-new" onClick={() => setEditing("new")}>
            <span className="empty-icon"><Icon name="plus" size={26} /></span>
            <strong>Nuevo personaje</strong>
          </button>
        </div>
      )}

      {editing && <Editor character={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
      <ConfirmDialog
        open={!!deleting} title={`¿Eliminar a ${deleting?.name ?? ""}?`} busy={busy} confirmLabel="Eliminar personaje"
        text="Se borrarán sus fotos de tu computadora. Las generaciones en las que aparece no se tocan."
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          setBusy(true); setActionError(null);
          try { await api.del<unknown>(`/api/characters/${encodeURIComponent(deleting.id)}`); reload(); }
          catch (err) { setActionError(errorText(err)); }
          finally { setBusy(false); setDeleting(null); }
        }}
      />
    </div>
  );
}
