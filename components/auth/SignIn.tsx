"use client";

// Entrar: inicio de sesión con usuario y contraseña para quien usa Nexusjutsu desde otro dispositivo.

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { safeNext } from "../../lib/auth/next.ts";
import { api, errorText } from "../ui/api.ts";
import { BrandMark, Icon } from "../ui/icons.tsx";
import { Notice } from "../ui/kit.tsx";

export function SignIn() {
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Si ya hay acceso (sesión abierta o este mismo equipo), no hace falta entrar.
  useEffect(() => {
    let alive = true;
    api.get("/api/auth/me").then(() => { if (alive) window.location.replace(next); }).catch(() => { /* hay que iniciar sesión */ });
    return () => { alive = false; };
  }, [next]);

  async function submit() {
    setBusy(true); setError(null);
    try {
      await api.post("/api/auth/login", { username, password });
      // Recarga completa: la barra lateral y los permisos se leen de nuevo con la sesión nueva.
      window.location.assign(next);
    } catch (err) {
      setError(errorText(err));
      setPassword("");
      setBusy(false);
    }
  }

  return (
    <main className="auth">
      <section className="auth-card" aria-labelledby="auth-title">
        <div className="auth-head">
          <BrandMark size={44} />
          <h1 id="auth-title">Entrar en Nexusjutsu</h1>
          <p>Usa la cuenta que te dio quien administra este Nexusjutsu.</p>
        </div>
        <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <label className="field">
            <span className="field-label">Usuario</span>
            <input
              className="input" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false}
              value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus
            />
          </label>
          <label className="field">
            <span className="field-label">Contraseña</span>
            <input className="input" name="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </label>
          {error && <Notice tone="danger">{error}</Notice>}
          <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={busy || !username.trim() || !password}>
            {busy ? "Entrando…" : <>Entrar<Icon name="arrowRight" size={18} /></>}
          </button>
        </form>
        <p className="field-hint">¿Olvidaste la contraseña? Pide a la administración que la restablezca.</p>
      </section>
    </main>
  );
}
