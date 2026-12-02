"use client";

// Usuarios (solo administración): asistente para crear la cuenta de administración principal y gestión de cuentas.

import { useState, type ReactNode } from "react";
import type { PublicUser, Role } from "../../lib/auth/users.ts";
import type { Me } from "../shell/AccountMenu.tsx";
import { api, errorText, useRemote } from "../ui/api.ts";
import { Icon } from "../ui/icons.tsx";
import { Chip, Dialog, EmptyState, Notice, PageHeader, Segmented } from "../ui/kit.tsx";
import { formatDate } from "../ui/labels.ts";

const ROLE_OPTIONS: { value: Role; label: string }[] = [
  { value: "guest", label: "Invitado" },
  { value: "admin", label: "Administración" },
];

function PasswordFields({ value, onChange, repeat, onRepeat, label = "Contraseña" }: {
  value: string; onChange: (v: string) => void; repeat: string; onRepeat: (v: string) => void; label?: string;
}) {
  return (
    <>
      <label className="field">
        <span className="field-label">{label}</span>
        <input className="input" type="password" autoComplete="new-password" minLength={10} value={value} onChange={(e) => onChange(e.target.value)} required />
        <span className="field-hint">Al menos 10 caracteres. Mejor una frase que solo tú recuerdes.</span>
      </label>
      <label className="field">
        <span className="field-label">Repite la contraseña</span>
        <input className="input" type="password" autoComplete="new-password" minLength={10} value={repeat} onChange={(e) => onRepeat(e.target.value)} required />
      </label>
    </>
  );
}

function Setup({ me, onDone }: { me: Me; onDone: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const here = me.principal.kind === "local" || me.principal.kind === "dev";

  async function submit() {
    if (password !== repeat) { setError("Las dos contraseñas no coinciden."); return; }
    setBusy(true); setError(null);
    try { await api.post("/api/auth/setup", { username, password }); onDone(); }
    catch (err) { setError(errorText(err)); setBusy(false); }
  }

  return (
    <section className="set-card">
      <header>
        <h2>Crea tu cuenta de administrador</h2>
        <p>En este equipo no necesitas iniciar sesión. Esta cuenta sirve para entrar desde tu celular o tu tablet y para crear las cuentas de invitado de tus amigos.</p>
      </header>
      {here ? (
        <form className="user-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <label className="field">
            <span className="field-label">Nombre de usuario</span>
            <input className="input" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={32} value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Ejemplo: jose" required autoFocus />
            <span className="field-hint">De 3 a 32 caracteres: letras sin acentos, números, guion o guion bajo.</span>
          </label>
          <PasswordFields value={password} onChange={setPassword} repeat={repeat} onRepeat={setRepeat} />
          {error && <Notice tone="danger">{error}</Notice>}
          <div><button type="submit" className="btn btn-primary" disabled={busy || !username.trim() || !password}>{busy ? "Creando…" : "Crear cuenta de administrador"}</button></div>
        </form>
      ) : (
        <Notice tone="info">La cuenta de administración principal solo se puede crear desde la ventana de Nexusjutsu en el equipo donde está instalado.</Notice>
      )}
    </section>
  );
}

type Editing = { kind: "new" } | { kind: "reset"; user: PublicUser } | { kind: "delete"; user: PublicUser } | null;

export function Users() {
  const me = useRemote<Me>("/api/auth/me");
  const admin = me.data?.principal.role === "admin";
  const users = useRemote<PublicUser[]>(admin && me.data?.hasUsers ? "/api/users" : null);
  const [editing, setEditing] = useState<Editing>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [role, setRole] = useState<Role>("guest");
  const [files, setFiles] = useState<"conservar" | "borrar">("conservar");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<ReactNode>(null);
  const self = me.data?.principal.userId ?? null;

  function open(next: Editing) {
    setUsername(""); setPassword(""); setRepeat(""); setRole("guest"); setFiles("conservar"); setError(null); setMessage(null);
    setEditing(next);
  }

  async function run(work: () => Promise<unknown>, done: ReactNode) {
    setBusy(true); setError(null); setMessage(null);
    try { await work(); setEditing(null); setMessage(done); users.reload(); }
    catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  const patch = (user: PublicUser, body: Record<string, unknown>, done: string) =>
    run(() => api.patch(`/api/users/${encodeURIComponent(user.id)}`, body), done);

  function submitDialog() {
    if (!editing) return;
    if (editing.kind !== "delete" && password !== repeat) { setError("Las dos contraseñas no coinciden."); return; }
    if (editing.kind === "new") run(() => api.post("/api/users", { username, password, role }), <>Cuenta «{username.trim().toLowerCase()}» creada con la contraseña temporal <strong>{password}</strong>. Dale esta contraseña a tu amigo: la cambiará al entrar por primera vez.</>);
    if (editing.kind === "reset") patch(editing.user, { password }, `Contraseña de «${editing.user.username}» restablecida. Tendrá que cambiarla al entrar.`);
    if (editing.kind === "delete") run(() => api.del(`/api/users/${encodeURIComponent(editing.user.id)}?archivos=${files}`), `Cuenta «${editing.user.username}» eliminada.`);
  }

  const header = (
    <PageHeader
      title="Usuarios" lead="Cuentas para usar Nexusjutsu desde otros dispositivos. En este equipo siempre tienes acceso de administración."
      actions={admin && me.data?.hasUsers ? <button type="button" className="btn btn-primary" onClick={() => open({ kind: "new" })}><Icon name="plus" size={18} />Nueva cuenta</button> : undefined}
    />
  );

  if (me.loading && !me.data) return <div className="page">{header}<div className="skeleton" style={{ height: 320 }} aria-busy="true" /></div>;
  if (!me.data) {
    return (
      <div className="page">{header}
        <EmptyState icon="users" title="No se pudo comprobar tu cuenta" text={me.error ?? undefined}>
          <button type="button" className="btn btn-ghost" onClick={me.reload}><Icon name="refresh" size={18} />Reintentar</button>
        </EmptyState>
      </div>
    );
  }
  if (!admin) return <div className="page">{header}<EmptyState icon="shield" title="Solo la administración gestiona las cuentas" text="Si necesitas otra cuenta o cambiar tu rol, pídeselo a quien administra este Nexusjutsu." /></div>;
  if (!me.data.hasUsers) return <div className="page">{header}<Setup me={me.data} onDone={me.reload} /></div>;

  const list = [...(users.data ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  return (
    <div className="page">
      {header}
      {message && <Notice tone="ok">{message}</Notice>}
      {error && !editing && <Notice tone="danger">{error}</Notice>}
      <section className="set-card">
        <header>
          <h2>Cuentas</h2>
          <p>Los invitados pueden crear y ver la biblioteca, pero no tocan los modelos, el motor, la configuración ni las cuentas.</p>
        </header>
        {users.loading && !users.data ? (
          <div className="skeleton" style={{ height: 160 }} aria-busy="true" />
        ) : users.error && !users.data ? (
          <Notice tone="danger" action={<button type="button" className="btn btn-ghost btn-sm" onClick={users.reload}>Reintentar</button>}>{users.error}</Notice>
        ) : (
          <ul className="user-list">
            {list.map((user) => {
              const mine = user.id === self;
              return (
                <li key={user.id} className={`user-row ${user.disabled ? "is-disabled" : ""}`}>
                  <span className="account-avatar" aria-hidden="true"><Icon name={user.role === "admin" ? "shield" : "character"} size={18} /></span>
                  <div className="user-meta">
                    <strong>{user.username}{mine && " (tú)"}</strong>
                    <div className="user-tags">
                      <Chip tone={user.role === "admin" ? "brand" : "muted"}>{user.role === "admin" ? "Administración" : "Invitado"}</Chip>
                      <Chip tone={user.disabled ? "warn" : "ok"} dot>{user.disabled ? "Desactivada" : "Activa"}</Chip>
                      {user.primary && <Chip tone="info">Principal</Chip>}
                      {user.mustChangePassword && <Chip tone="warn">Debe cambiar la contraseña</Chip>}
                      <span>Creada el {formatDate(user.createdAt)}</span>
                    </div>
                  </div>
                  <div className="user-actions">
                    <button type="button" className="btn btn-ghost btn-sm" disabled={busy || mine} onClick={() => patch(user, { role: user.role === "admin" ? "guest" : "admin" }, user.role === "admin" ? `«${user.username}» ahora es invitado.` : `«${user.username}» ahora tiene rol de administración.`)}>
                      {user.role === "admin" ? "Hacer invitado" : "Hacer administración"}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" disabled={busy || mine} onClick={() => patch(user, { disabled: !user.disabled }, user.disabled ? `Cuenta «${user.username}» activada.` : `Cuenta «${user.username}» desactivada. Sus sesiones se han cerrado.`)}>
                      {user.disabled ? "Activar" : "Desactivar"}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => open({ kind: "reset", user })}><Icon name="key" size={18} />Restablecer contraseña</button>
                    <button type="button" className="btn btn-quiet btn-sm btn-danger-text" disabled={busy || mine} onClick={() => open({ kind: "delete", user })}><Icon name="trash" size={18} />Eliminar</button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <Dialog
        open={!!editing} onClose={() => setEditing(null)}
        title={editing?.kind === "new" ? "Nueva cuenta" : editing?.kind === "reset" ? `Restablecer la contraseña de «${editing.user.username}»` : `¿Eliminar la cuenta «${editing?.kind === "delete" ? editing.user.username : ""}»?`}
      >
        <form onSubmit={(e) => { e.preventDefault(); submitDialog(); }}>
          <div className="dialog-body">
            {editing?.kind === "new" && (
              <>
                <label className="field">
                  <span className="field-label">Nombre de usuario</span>
                  <input className="input" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={32} value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Ejemplo: ana" required autoFocus />
                  <span className="field-hint">De 3 a 32 caracteres: letras sin acentos, números, guion o guion bajo. No se puede cambiar después.</span>
                </label>
                <Segmented label="Rol" value={role} options={ROLE_OPTIONS} onChange={setRole} />
              </>
            )}
            {editing?.kind !== "delete" && editing && (
              <PasswordFields value={password} onChange={setPassword} repeat={repeat} onRepeat={setRepeat} label={editing.kind === "reset" ? "Contraseña nueva" : "Contraseña"} />
            )}
            {editing?.kind === "reset" && <p className="field-hint">Se cerrarán sus sesiones abiertas y tendrá que elegir otra contraseña al entrar.</p>}
            {editing?.kind === "delete" && (
              <>
                <p>La cuenta y sus sesiones se eliminan y no se puede deshacer.</p>
                <Segmented
                  label="¿Qué hacemos con sus archivos?" value={files} onChange={setFiles}
                  options={[{ value: "conservar", label: "Conservarlos" }, { value: "borrar", label: "Borrarlos" }]}
                />
                <p className="field-hint">De momento las generaciones, personajes y proyectos no tienen dueño, así que no se borra ninguno. Esta opción se aplicará cuando cada cuenta tenga sus propios archivos.</p>
              </>
            )}
            {error && <Notice tone="danger">{error}</Notice>}
          </div>
          <footer className="dialog-foot">
            <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>Cancelar</button>
            {editing?.kind === "delete" ? (
              <button type="submit" className="btn btn-danger" disabled={busy}>{busy ? "Un momento…" : "Eliminar cuenta"}</button>
            ) : (
              <button type="submit" className="btn btn-primary" disabled={busy || !password || (editing?.kind === "new" && !username.trim())}>{busy ? "Guardando…" : editing?.kind === "new" ? "Crear cuenta" : "Restablecer"}</button>
            )}
          </footer>
        </form>
      </Dialog>
    </div>
  );
}
