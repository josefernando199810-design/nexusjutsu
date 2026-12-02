"use client";

// Menú de cuenta de la barra lateral: quién está usando Nexusjutsu, cambiar la contraseña y cerrar sesión.

import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { Principal } from "../../lib/auth/principal.ts";
import { api, errorText } from "../ui/api.ts";
import { Icon } from "../ui/icons.tsx";
import { Dialog, Notice } from "../ui/kit.tsx";

export type Me = { principal: Principal; hasUsers: boolean; mustChangePassword: boolean };

export function accountLabel(principal: Principal) {
  if (principal.kind === "user") return principal.username ?? "Cuenta";
  return "Este equipo (administrador)";
}

const roleLabel = (principal: Principal) => (principal.role === "admin" ? "Administración" : "Invitado");

export function AccountMenu({ me, collapsed, onChanged }: { me: Me; collapsed: boolean; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  // Con la barra contraída el menú no cabe dentro: se abre a su derecha, fijo en la ventana.
  const [place, setPlace] = useState<CSSProperties | undefined>(undefined);
  const [changing, setChanging] = useState(me.mustChangePassword);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [form, setForm] = useState({ current: "", password: "", repeat: "" });
  const ref = useRef<HTMLDivElement>(null);
  const { principal } = me;
  const label = accountLabel(principal);
  const canChange = principal.userId !== null;
  const canLogout = principal.kind === "user";

  // Con contraseña temporal el servidor rechaza todo lo demás (403) hasta cambiarla: el diálogo no se puede cerrar y, al
  // terminar, se recarga la página para volver a pedir lo que falló.
  const forced = useRef(me.mustChangePassword);
  useEffect(() => { if (me.mustChangePassword) { forced.current = true; setChanging(true); } }, [me.mustChangePassword]);
  const mustChange = me.mustChangePassword && !done;
  function closeChange() {
    if (mustChange) return;
    setChanging(false);
    if (done && forced.current) window.location.reload();
  }

  // Se cierra al pulsar fuera o con Escape.
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [open]);

  async function logout() {
    setBusy(true);
    try { await api.post("/api/auth/logout"); } catch { /* la cookie se borra igualmente al volver a entrar */ }
    window.location.assign("/entrar");
  }

  async function changePassword() {
    if (form.password !== form.repeat) { setError("Las dos contraseñas nuevas no coinciden."); return; }
    setBusy(true); setError(null);
    try {
      await api.put("/api/auth/password", { current: form.current, password: form.password });
      setDone(true);
      setForm({ current: "", password: "", repeat: "" });
      onChanged();
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  }

  function openChange() {
    setOpen(false); setError(null); setDone(false); setForm({ current: "", password: "", repeat: "" }); setChanging(true);
  }

  return (
    <div className="account" ref={ref}>
      <button
        type="button" className="account-btn" aria-haspopup="menu" aria-expanded={open} onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          setPlace(collapsed ? { position: "fixed", left: rect.right + 8, right: "auto", bottom: window.innerHeight - rect.bottom, width: 260 } : undefined);
          setOpen((v) => !v);
        }}
        title={collapsed ? label : undefined} aria-label={`Cuenta: ${label}`}
      >
        <span className="account-avatar" aria-hidden="true"><Icon name={principal.kind === "user" ? "character" : "drive"} size={18} /></span>
        <span className="account-text">
          <strong>{label}</strong>
          <span>{roleLabel(principal)}</span>
        </span>
        <Icon name="chevronDown" size={16} className="account-caret" />
      </button>
      {open && (
        <div className="account-menu" role="menu" style={place}>
          <div className="account-head"><strong>{label}</strong><span>{roleLabel(principal)}</span></div>
          {canChange && (
            <button type="button" role="menuitem" className="account-item" onClick={openChange}><Icon name="key" size={18} />Cambiar contraseña</button>
          )}
          {canLogout && (
            <button type="button" role="menuitem" className="account-item" onClick={logout} disabled={busy}><Icon name="logout" size={18} />Cerrar sesión</button>
          )}
          {!canChange && !canLogout && (
            <p className="account-note">Usas Nexusjutsu desde este equipo con permisos de administración. Las cuentas solo hacen falta para entrar desde otros dispositivos.</p>
          )}
        </div>
      )}

      <Dialog open={changing} onClose={closeChange} title="Cambiar contraseña" closable={!mustChange}>
        <form onSubmit={(e) => { e.preventDefault(); changePassword(); }}>
          <div className="dialog-body">
            {me.mustChangePassword && !done && <Notice tone="warn">Tu contraseña es temporal. Elige una nueva para continuar.</Notice>}
            {done ? (
              <Notice tone="ok">Contraseña cambiada. Las demás sesiones abiertas con esta cuenta se han cerrado.</Notice>
            ) : (
              <>
                <label className="field">
                  <span className="field-label">Contraseña actual</span>
                  <input className="input" type="password" autoComplete="current-password" value={form.current} onChange={(e) => setForm({ ...form, current: e.target.value })} autoFocus required />
                </label>
                <label className="field">
                  <span className="field-label">Contraseña nueva</span>
                  <input className="input" type="password" autoComplete="new-password" minLength={10} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />
                  <span className="field-hint">Al menos 10 caracteres.</span>
                </label>
                <label className="field">
                  <span className="field-label">Repite la contraseña nueva</span>
                  <input className="input" type="password" autoComplete="new-password" minLength={10} value={form.repeat} onChange={(e) => setForm({ ...form, repeat: e.target.value })} required />
                </label>
              </>
            )}
            {error && <Notice tone="danger">{error}</Notice>}
          </div>
          <footer className="dialog-foot">
            {done ? (
              <button type="button" className="btn btn-primary" onClick={closeChange}>Listo</button>
            ) : (
              <>
                {mustChange
                  ? canLogout && <button type="button" className="btn btn-ghost" onClick={logout} disabled={busy}>Cerrar sesión</button>
                  : <button type="button" className="btn btn-ghost" onClick={closeChange}>Cancelar</button>}
                <button type="submit" className="btn btn-primary" disabled={busy || !form.current || !form.password}>{busy ? "Guardando…" : "Cambiar contraseña"}</button>
              </>
            )}
          </footer>
        </form>
      </Dialog>
    </div>
  );
}
