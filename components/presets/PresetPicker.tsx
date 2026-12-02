"use client";

// Selector compacto de configuraciones con nombre (fase 5). Cada herramienta lo monta con sus parámetros actuales y
// una función que los aplica; el servidor decide qué ve y qué puede tocar cada cuenta (lib/user-presets.ts).

import { useEffect, useId, useState } from "react";
import type { ToolId } from "../../lib/contracts.ts";
import type { PresetView } from "../../lib/user-presets.ts";
import { api, errorText, useRemote } from "../ui/api.ts";
import { Icon } from "../ui/icons.tsx";
import { ConfirmDialog, Dialog } from "../ui/kit.tsx";

type Listing = { role: "admin" | "guest"; presets: PresetView[] };

export type PresetPickerProps = {
  tool: ToolId;
  /** Parámetros técnicos actuales (modelo, calidad, formato…): lo que se guarda. */
  params: Record<string, unknown>;
  /** Instrucciones actuales; si se pasan, se ofrece guardarlas con la configuración (opcional). */
  prompt?: string;
  /** Aplica una configuración; `null` pide los valores por defecto de la herramienta. */
  onApply: (params: Record<string, unknown> | null) => void;
};

const label = (p: PresetView, admin: boolean) =>
  `${p.name}${admin && !p.mine && p.ownerName ? ` · ${p.ownerName}` : ""}${admin && p.submittedToAdmin && !p.recommended ? " · enviada" : ""}${!admin && p.submittedToAdmin ? " · enviada" : ""}`;

export function PresetPicker({ tool, params, prompt, onApply }: PresetPickerProps) {
  const list = useRemote<Listing>(`/api/configuraciones?tool=${encodeURIComponent(tool)}`);
  const [selectedId, setSelectedId] = useState("");
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [withPrompt, setWithPrompt] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const selectId = useId();
  const nameId = useId();

  useEffect(() => { setSelectedId(""); setMessage(null); }, [tool]);

  const admin = list.data?.role === "admin";
  const presets = list.data?.presets ?? [];
  const selected = presets.find((p) => p.id === selectedId) ?? null;
  const canEdit = Boolean(selected && (admin || selected.mine));
  const groups = [
    { title: "Recomendadas", items: presets.filter((p) => p.recommended) },
    { title: "Mías", items: presets.filter((p) => !p.recommended && p.mine) },
    ...(admin ? [
      { title: "Enviadas por invitados", items: presets.filter((p) => !p.recommended && !p.mine && p.submittedToAdmin) },
      { title: "De otros usuarios", items: presets.filter((p) => !p.recommended && !p.mine && !p.submittedToAdmin) },
    ] : []),
  ].filter((g) => g.items.length > 0);

  const currentParams = (keepPrompt: boolean) => ({ ...params, ...(keepPrompt && prompt?.trim() ? { prompt: prompt.trim() } : {}) });

  async function run(action: () => Promise<string | void>) {
    setBusy(true);
    setMessage(null);
    try {
      const text = await action();
      if (text) setMessage({ tone: "ok", text });
    } catch (error) {
      setMessage({ tone: "error", text: errorText(error) });
    } finally {
      setBusy(false);
    }
  }

  function choose(id: string) {
    setSelectedId(id);
    setMessage(null);
    const preset = presets.find((p) => p.id === id);
    if (preset) onApply(preset.params);
  }

  const save = () => run(async () => {
    const created = await api.post<PresetView>("/api/configuraciones", { tool, name, params: currentParams(withPrompt) });
    setSaving(false);
    setName("");
    await list.reload();
    setSelectedId(created.id);
    return `Configuración «${created.name}» guardada.`;
  });

  const updateSelected = () => run(async () => {
    if (!selected) return;
    const keepPrompt = typeof selected.params.prompt === "string";
    await api.patch(`/api/configuraciones/${selected.id}`, { params: currentParams(keepPrompt) });
    list.reload();
    return `«${selected.name}» actualizada con los valores actuales.`;
  });

  const removeSelected = () => run(async () => {
    if (!selected) return;
    await api.del(`/api/configuraciones/${selected.id}`);
    setDeleting(false);
    setSelectedId("");
    list.reload();
    return `«${selected.name}» eliminada.`;
  });

  const restore = () => {
    setMessage(null);
    const recommended = presets.filter((p) => p.recommended).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    if (recommended) {
      setSelectedId(recommended.id);
      onApply(recommended.params);
      setMessage({ tone: "ok", text: `Se aplicó la recomendada «${recommended.name}».` });
    } else {
      setSelectedId("");
      onApply(null);
      setMessage({ tone: "ok", text: "No hay una recomendada para esta herramienta: se restauraron los valores por defecto." });
    }
  };

  const sendToAdmin = () => run(async () => {
    if (!selected) return;
    await api.post(`/api/configuraciones/${selected.id}/enviar`);
    list.reload();
    return `«${selected.name}» enviada al administrador.`;
  });

  const toggleRecommended = () => run(async () => {
    if (!selected) return;
    if (selected.recommended) {
      await api.del(`/api/configuraciones/${selected.id}/recomendar`);
      await list.reload();
      return `«${selected.name}» ya no es recomendada.`;
    }
    const result = await api.post<PresetView>(`/api/configuraciones/${selected.id}/recomendar`);
    await list.reload();
    setSelectedId(result.id);
    return `«${selected.name}» ahora es recomendada para todos.`;
  });

  return (
    <div className="ws-block preset-picker">
      <label className="ws-step" htmlFor={selectId}>Configuraciones</label>
      {list.error ? (
        <p className="field-hint">No se pudieron leer las configuraciones: {list.error}</p>
      ) : (
        <>
          <select id={selectId} className="select" value={selectedId} onChange={(e) => choose(e.target.value)} disabled={list.loading || busy}>
            <option value="">{presets.length ? "Elige una configuración…" : "Todavía no hay configuraciones"}</option>
            {groups.map((g) => (
              <optgroup key={g.title} label={g.title}>
                {g.items.map((p) => <option key={p.id} value={p.id}>{label(p, Boolean(admin))}</option>)}
              </optgroup>
            ))}
          </select>
          <div className="preset-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setName(""); setWithPrompt(false); setSaving(true); }} disabled={busy}><Icon name="plus" size={16} />Guardar como…</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={updateSelected} disabled={busy || !canEdit}><Icon name="check" size={16} />Actualizar</button>
            <button type="button" className="btn btn-ghost btn-sm btn-danger-text" onClick={() => setDeleting(true)} disabled={busy || !canEdit}><Icon name="trash" size={16} />Eliminar</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={restore} disabled={busy || list.loading}><Icon name="refresh" size={16} />Restaurar recomendada</button>
            {!admin && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={sendToAdmin} disabled={busy || !canEdit || !selected || selected.submittedToAdmin}><Icon name="upload" size={16} />Enviar al administrador</button>
            )}
            {admin && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={toggleRecommended} disabled={busy || !selected}><Icon name="star" size={16} />{selected?.recommended ? "Quitar de recomendadas" : "Marcar como recomendada"}</button>
            )}
          </div>
          {message && <p className={message.tone === "error" ? "field-error" : "field-hint"} role={message.tone === "error" ? "alert" : "status"}>{message.text}</p>}
        </>
      )}

      <Dialog open={saving} onClose={() => setSaving(false)} title="Guardar configuración">
        <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) save(); }}>
          <div className="dialog-body">
            <label className="field" htmlFor={nameId}>
              <span className="field-label">Nombre</span>
              <input id={nameId} className="input" value={name} maxLength={60} autoFocus placeholder="Ejemplo: Retrato rápido" onChange={(e) => setName(e.target.value)} />
              <span className="field-hint">Se guardan el modelo, la calidad, el formato y los demás ajustes. Los archivos que hayas subido no se guardan.</span>
            </label>
            {prompt !== undefined && (
              <label className="gen-confirm-check">
                <input type="checkbox" checked={withPrompt} onChange={(e) => setWithPrompt(e.target.checked)} />
                <span>Guardar también las instrucciones</span>
              </label>
            )}
            {message?.tone === "error" && <p className="field-error" role="alert">{message.text}</p>}
          </div>
          <footer className="dialog-foot">
            <button type="button" className="btn btn-ghost" onClick={() => setSaving(false)}>Cancelar</button>
            <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>{busy ? "Guardando…" : "Guardar"}</button>
          </footer>
        </form>
      </Dialog>

      <ConfirmDialog
        open={deleting} onClose={() => setDeleting(false)} onConfirm={removeSelected} busy={busy}
        title="Eliminar configuración" text={`¿Eliminar «${selected?.name ?? ""}»? No se puede deshacer.`} confirmLabel="Eliminar"
      />
    </div>
  );
}
