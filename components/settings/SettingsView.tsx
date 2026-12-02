"use client";

// Configuración: General, Almacenamiento, Cuentas, Mis dispositivos, Límites para invitados, Recursos, Motor, Actualizaciones y Acerca de.

import { useEffect, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { CatalogItem, EngineStatus, GuestLimits, Profile, Region, Settings } from "../../lib/contracts.ts";
import { PROFILES, REGIONS } from "../../lib/contracts.ts";
import { api, errorText, useRemote } from "../ui/api.ts";
import { desktop } from "../ui/desktop.ts";
import { Icon, type IconName } from "../ui/icons.tsx";
import { Bar, Chip, Notice, PageHeader, Segmented, Toggle } from "../ui/kit.tsx";
import { ENGINE_LABEL, ENGINE_TONE, PROFILE_HINT, PROFILE_LABEL, REGION_LABEL, formatGB, formatMB, percent } from "../ui/labels.ts";
import type { SystemInfo } from "../shell/ResourceMeter.tsx";
import { DEMO_LIST, demoCredit } from "../demo/images.ts";

type Section = "general" | "almacenamiento" | "cuentas" | "dispositivos" | "limites" | "recursos" | "motor" | "actualizaciones" | "acerca";
const SECTIONS: { id: Section; label: string; icon: IconName }[] = [
  { id: "general", label: "General", icon: "settings" },
  { id: "almacenamiento", label: "Almacenamiento", icon: "drive" },
  { id: "cuentas", label: "Cuentas", icon: "shield" },
  { id: "dispositivos", label: "Mis dispositivos", icon: "globe" },
  { id: "limites", label: "Límites para invitados", icon: "users" },
  { id: "recursos", label: "Recursos", icon: "chip" },
  { id: "motor", label: "Motor", icon: "power" },
  { id: "actualizaciones", label: "Actualizaciones", icon: "refresh" },
  { id: "acerca", label: "Acerca de", icon: "info" },
];

function Card({ title, text, children }: { title: string; text?: ReactNode; children: ReactNode }) {
  return (
    <section className="set-card">
      <header><h2>{title}</h2>{text && <p>{text}</p>}</header>
      {children}
    </section>
  );
}

function useSettings() {
  const remote = useRemote<Settings>("/api/settings");
  const [draft, setDraft] = useState<Settings | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "danger"; text: string } | null>(null);
  useEffect(() => { if (remote.data) setDraft(remote.data); }, [remote.data]);
  async function save(patch: Partial<Settings>) {
    if (!draft) return;
    const next = { ...draft, ...patch };
    setDraft(next); setSaving(true); setMessage(null);
    try { setDraft(await api.put<Settings>("/api/settings", next)); setMessage({ tone: "ok", text: "Cambios guardados." }); }
    catch (err) { setDraft(remote.data); setMessage({ tone: "danger", text: errorText(err) }); }
    finally { setSaving(false); }
  }
  return { remote, draft, save, saving, message };
}

function General({ s }: { s: ReturnType<typeof useSettings> }) {
  const d = s.draft;
  if (!d) return null;
  return (
    <>
      <Card title="Región de uso" text="Algunos modelos tienen licencias que no permiten usarlos en ciertos países. Indica dónde usas Nexusjutsu para que solo se ofrezcan los modelos que puedes usar legalmente.">
        <label className="field">
          <span className="field-label">País o zona</span>
          <select className="select set-select" value={d.region} disabled={s.saving} onChange={(e) => s.save({ region: e.target.value as Region })}>
            {REGIONS.map((r) => <option key={r} value={r}>{REGION_LABEL[r]}</option>)}
          </select>
        </label>
        <Notice tone="info">Por ejemplo, la licencia de MiniMax H3 excluye Estados Unidos, la Unión Europea, el Reino Unido y Corea del Sur. Con esas regiones, sus herramientas aparecerán como no disponibles.</Notice>
      </Card>
      <Card title="Perfil por defecto" text="Cómo elige Nexusjutsu el modelo cuando no eliges uno a mano.">
        <Segmented label="Perfil" hideLabel value={d.profile} size="lg" onChange={(p: Profile) => s.save({ profile: p })} options={PROFILES.map((p) => ({ value: p, label: PROFILE_LABEL[p] }))} />
        <p className="field-hint">{PROFILE_HINT[d.profile]}</p>
      </Card>
      <Card title="Instrucciones">
        <Toggle label="Traducir mis instrucciones" hint="Algunos modelos entienden mejor el inglés. Nexusjutsu traduce internamente lo que escribes; tú siempre escribes en español." checked={d.translatePrompts} disabled={s.saving} onChange={(v) => s.save({ translatePrompts: v })} />
        <Toggle label="Modo desarrollador" hint="Muestra el registro del motor para diagnosticar problemas." checked={d.developerMode} disabled={s.saving} onChange={(v) => s.save({ developerMode: v })} />
      </Card>
    </>
  );
}

function FolderField({ label, value, hint, onSave, disabled }: { label: string; value: string; hint: string; onSave: (v: string) => void; disabled: boolean }) {
  const [text, setText] = useState(value);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => setText(value), [value]);
  const bridge = desktop();
  return (
    <div className="field folder-field">
      <span className="field-label">{label}</span>
      <div className="folder-row">
        <input className="input" value={text} onChange={(e) => setText(e.target.value)} aria-label={label} spellCheck={false} />
        {bridge?.chooseFolder && (
          <button type="button" className="btn btn-ghost" disabled={disabled} onClick={async () => {
            const r = await bridge.chooseFolder!(`Elegir ${label.toLowerCase()}`);
            if (r.ok && r.ruta) { setText(r.ruta); onSave(r.ruta); } else if (r.mensaje) setNote(r.mensaje);
          }}><Icon name="folder" size={18} />Elegir carpeta</button>
        )}
        {text !== value && <button type="button" className="btn btn-primary" disabled={disabled || !text.trim()} onClick={() => onSave(text.trim())}>Guardar</button>}
        {bridge?.openPath && value && <button type="button" className="icon-btn" title="Abrir carpeta" aria-label={`Abrir ${label.toLowerCase()}`} onClick={async () => { const r = await bridge.openPath!(value); if (!r.ok && r.mensaje) setNote(r.mensaje); }}><Icon name="external" size={18} /></button>}
      </div>
      <span className="field-hint">{hint}</span>
      {note && <span className="field-error">{note}</span>}
    </div>
  );
}

function Storage({ s, sys }: { s: ReturnType<typeof useSettings>; sys: SystemInfo | null }) {
  const d = s.draft;
  const bridge = desktop();
  const [dataNote, setDataNote] = useState<string | null>(null);
  if (!d) return null;
  return (
    <>
      <Card title="Carpetas" text="Dónde guarda Nexusjutsu los modelos y tus creaciones.">
        <FolderField label="Carpeta de modelos" value={d.modelsDir} hint="Los modelos ocupan mucho espacio: mejor en un disco rápido con espacio libre." onSave={(v) => s.save({ modelsDir: v })} disabled={s.saving} />
        <FolderField label="Carpeta de la biblioteca" value={d.outputsDir} hint="Aquí se guardan tus imágenes y vídeos generados." onSave={(v) => s.save({ outputsDir: v })} disabled={s.saving} />
        <div className="field">
          <span className="field-label">Carpeta de datos de Nexusjutsu</span>
          <div className="folder-row">
            <input className="input" value={d.dataDir} readOnly aria-label="Carpeta de datos" />
            {bridge?.chooseFolder && bridge.setDataDir && (
              <button type="button" className="btn btn-ghost" onClick={async () => {
                const pick = await bridge.chooseFolder!("Elegir la carpeta de datos de Nexusjutsu");
                if (!pick.ok || !pick.ruta) { if (pick.mensaje) setDataNote(pick.mensaje); return; }
                const r = await bridge.setDataDir!(pick.ruta);
                setDataNote(r.mensaje ?? (r.ok ? "Se usará a partir del próximo arranque." : "No se pudo cambiar la carpeta."));
              }}><Icon name="folder" size={18} />Cambiar</button>
            )}
          </div>
          <span className="field-hint">{bridge?.setDataDir ? "El cambio se aplica la próxima vez que abras Nexusjutsu." : "Se cambia desde la aplicación de escritorio."}</span>
          {dataNote && <span className="field-hint">{dataNote}</span>}
        </div>
      </Card>
      <Card title="Espacio libre">
        {!sys ? <p className="field-hint">No se pudo leer el espacio de los discos.</p> : sys.hardware.disks.length === 0 ? <p className="field-hint">No se detectaron discos.</p> : (
          <ul className="disk-list">
            {sys.hardware.disks.map((disk) => {
              const used = disk.totalMB - disk.freeMB;
              const pct = percent(used, disk.totalMB);
              return (
                <li key={disk.path}>
                  <div className="disk-row"><strong>{disk.path}</strong><span className="tabular">{formatGB(disk.freeMB)} libres de {formatGB(disk.totalMB)}</span></div>
                  <Bar value={pct} label={`Uso de ${disk.path}`} tone={pct > 90 ? "danger" : pct > 75 ? "warn" : "brand"} />
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </>
  );
}

const HF_TOKENS_URL = "https://huggingface.co/settings/tokens";
function Accounts({ s }: { s: ReturnType<typeof useSettings> }) {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "danger"; text: string } | null>(null);
  const d = s.draft;
  if (!d) return null;
  async function save() {
    setBusy(true); setMsg(null);
    try {
      const r = await api.put<{ user: string }>("/api/settings/hf-token", { token });
      setToken(""); setMsg({ tone: "ok", text: `Token verificado y guardado. Hugging Face te reconoce como «${r.user}».` }); s.remote.reload();
    } catch (err) { setMsg({ tone: "danger", text: errorText(err) }); } finally { setBusy(false); }
  }
  async function forget() {
    setBusy(true); setMsg(null);
    try { await api.del("/api/settings/hf-token"); setMsg({ tone: "ok", text: "Token olvidado: se borró de este equipo." }); s.remote.reload(); }
    catch (err) { setMsg({ tone: "danger", text: errorText(err) }); } finally { setBusy(false); }
  }
  return (
    <Card title="Hugging Face" text="Algunos modelos, como FLUX 3 Image Klein, tienen acceso condicionado: para descargarlos hay que aceptar su licencia en huggingface.co con tu cuenta y usar un token de acceso.">
      <div className="engine-state">
        <span className={`engine-dot tone-${d.hasHfToken ? "ok" : "muted"}`} aria-hidden="true" />
        <strong>{d.hasHfToken ? "Token guardado" : "Sin token"}</strong>
      </div>
      <div className="field folder-field">
        <label className="field-label" htmlFor="hf-token">{d.hasHfToken ? "Sustituir el token" : "Token de acceso"}</label>
        <div className="folder-row">
          <input id="hf-token" className="input" type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="hf_…" autoComplete="off" spellCheck={false} disabled={busy} />
          <button type="button" className="btn btn-primary" disabled={busy || !token.trim()} onClick={save}><Icon name="check" size={18} />{busy ? "Comprobando…" : "Verificar y guardar"}</button>
          {d.hasHfToken && <button type="button" className="btn btn-ghost btn-danger-text" disabled={busy} onClick={forget}><Icon name="trash" size={18} />Olvidar</button>}
        </div>
        <span className="field-hint">Crea un token de tipo «Read» (lectura) en <a href={HF_TOKENS_URL} target="_blank" rel="noreferrer">huggingface.co/settings/tokens</a>. Se guarda solo en este equipo y únicamente se envía a huggingface.co al descargar modelos.</span>
      </div>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
    </Card>
  );
}

function RemoteAccessCard({ s }: { s: ReturnType<typeof useSettings> }) {
  const d = s.draft;
  const [port, setPort] = useState("");
  useEffect(() => { if (d) setPort(String(d.remoteAccess.port)); }, [d?.remoteAccess.port]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return null;
  const { remoteAccess: ra, remoteAccessStatus: st } = d;
  const number = Number(port);
  const portValid = Number.isInteger(number) && number >= 1024 && number <= 65535;
  const command = `tailscale serve --bg ${ra.port}`;
  return (
    <Card title="Acceso desde mis dispositivos" text="Usa Nexusjutsu desde tu celular o tu tablet, o deja que tus amigos entren con su propia cuenta, sin abrir tu PC a internet. Funciona con Tailscale, una red privada solo para tus dispositivos.">
      <Toggle label="Permitir el acceso desde mis dispositivos" hint="Necesitas haber creado antes tu cuenta de administrador en Usuarios. Al cambiarlo hay que reiniciar Nexusjutsu."
        checked={ra.enabled} disabled={s.saving} onChange={(v) => s.save({ remoteAccess: { enabled: v, port: portValid ? number : ra.port } })} />
      <div className="field folder-field">
        <label className="field-label" htmlFor="remote-port">Puerto</label>
        <div className="folder-row">
          <input id="remote-port" className="input" inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, ""))} spellCheck={false} disabled={s.saving} style={{ maxWidth: 140 }} />
          {String(ra.port) !== port && <button type="button" className="btn btn-primary" disabled={s.saving || !portValid} onClick={() => s.save({ remoteAccess: { enabled: ra.enabled, port: number } })}>Guardar</button>}
        </div>
        <span className="field-hint">Un número entre 1024 y 65535. Solo cámbialo si 47860 ya lo usa otro programa.</span>
        {port && !portValid && <span className="field-error">El puerto debe estar entre 1024 y 65535.</span>}
      </div>
      <div className="engine-state">
        <span className={`engine-dot tone-${st.activePort === null ? "muted" : st.matches && ra.enabled ? "ok" : "warn"}`} aria-hidden="true" />
        <strong>
          {st.activePort === null ? (ra.enabled ? "Activado: se aplicará cuando abras la app de escritorio" : "Desactivado")
            : st.restartNeeded ? "Reinicia Nexusjutsu para aplicar el cambio"
            : ra.enabled ? `Activo en el puerto ${st.activePort}` : "Desactivado"}
        </strong>
      </div>
      {st.portBusy && <Notice tone="warn" title="El puerto está ocupado">Otro programa usa el puerto {ra.port}, así que Nexusjutsu arrancó en otro. Elige un puerto distinto, guárdalo y reinicia la app.</Notice>}
      {ra.enabled && (
        <>
          <div className="field folder-field">
            <span className="field-label">Después, ejecuta esto una vez en una terminal de tu PC</span>
            <div className="folder-row">
              <input className="input" readOnly value={command} aria-label="Comando de Tailscale" spellCheck={false} onFocus={(e) => e.currentTarget.select()} />
              <button type="button" className="btn btn-ghost" onClick={() => void navigator.clipboard?.writeText(command)}><Icon name="check" size={18} />Copiar</button>
            </div>
          </div>
          <Notice tone="danger" title="Nunca uses tailscale funnel">Publicaría la app en internet para cualquier persona. Usa siempre «tailscale serve».</Notice>
        </>
      )}
      <span className="field-hint">Guía paso a paso: docs/ACCESO_REMOTO.md (se incluye con la app).</span>
    </Card>
  );
}

function Resources({ sys, error }: { sys: SystemInfo | null; error: string | null }) {
  if (!sys) return <Card title="Tu equipo"><Notice tone="info" title="Recursos no disponibles">{error ?? "Leyendo los datos de tu equipo…"}</Notice></Card>;
  const { hardware: h, usage: u } = sys;
  const g = u.gpu;
  return (
    <>
      {h.warnings.length > 0 && h.warnings.map((w) => <Notice key={w} tone="warn">{w}</Notice>)}
      <Card title="Uso en este momento" text="Se actualiza cada 3 segundos.">
        <div className="live-grid">
          <div className="live">
            <span>Tarjeta gráfica</span>
            {g?.utilPct != null ? <><strong className="tabular">{Math.round(g.utilPct)} %</strong><Bar value={g.utilPct} label="Uso de la GPU" /></> : <strong className="live-na">{g ? "No disponible" : "Sin GPU NVIDIA detectada"}</strong>}
          </div>
          <div className="live">
            <span>Memoria de vídeo</span>
            {g?.vramUsedMB != null && g.vramTotalMB ? <><strong className="tabular">{formatGB(g.vramUsedMB)} <small>de {formatGB(g.vramTotalMB)}</small></strong><Bar value={percent(g.vramUsedMB, g.vramTotalMB)} label="Uso de memoria de vídeo" /></> : <strong className="live-na">No disponible</strong>}
          </div>
          <div className="live">
            <span>Memoria RAM</span>
            <strong className="tabular">{formatGB(u.ram.usedMB)} <small>de {formatGB(u.ram.totalMB)}</small></strong>
            <Bar value={percent(u.ram.usedMB, u.ram.totalMB)} label="Uso de memoria RAM" />
          </div>
          <div className="live">
            <span>Temperatura de la GPU</span>
            <strong className={g?.tempC != null ? "tabular" : "live-na"}>{g?.tempC != null ? `${Math.round(g.tempC)} °C` : "No disponible"}</strong>
          </div>
        </div>
      </Card>
      <Card title="Tu equipo" text={`Detectado el ${new Date(h.detectedAt).toLocaleString("es-ES")}.`}>
        <dl className="hw">
          <div><dt>Sistema</dt><dd>{h.os.name} {h.os.release} ({h.os.arch})</dd></div>
          <div><dt>Procesador</dt><dd>{h.cpu.model} · {h.cpu.cores} núcleos, {h.cpu.threads} hilos</dd></div>
          <div><dt>Memoria RAM</dt><dd>{formatMB(h.ramMB)}</dd></div>
          {h.gpus.length === 0 ? <div><dt>Tarjeta gráfica</dt><dd>No se detectó ninguna</dd></div> : h.gpus.map((gpu, i) => (
            <div key={`${gpu.name}-${i}`}>
              <dt>Tarjeta gráfica{h.gpus.length > 1 ? ` ${i + 1}` : ""}</dt>
              <dd>{gpu.name}{gpu.vramTotalMB != null ? ` · ${formatMB(gpu.vramTotalMB)}` : ""}{gpu.driver ? ` · controlador ${gpu.driver}` : ""}{gpu.cudaVersion ? ` · CUDA ${gpu.cudaVersion}` : ""}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </>
  );
}

type EngineInfo = EngineStatus & { log?: string | string[] | null };
function Engine({ developer }: { developer: boolean }) {
  const { data, error, reload } = useRemote<EngineInfo>("/api/engine", 3000);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  async function act(action: "start" | "stop" | "restart" | "install") {
    setBusy(true); setMsg(null);
    try { await api.post<EngineStatus>(`/api/engine/${action}`); reload(); }
    catch (err) { setMsg(errorText(err)); } finally { setBusy(false); }
  }
  const log = data?.log ? (Array.isArray(data.log) ? data.log.join("\n") : data.log) : null;
  return (
    <Card title="Motor de generación" text="El motor es el programa que ejecuta los modelos en tu tarjeta gráfica. Nexusjutsu lo instala y lo arranca por ti.">
      {!data ? <Notice tone="info" title="Estado del motor no disponible">{error ?? "Consultando…"}</Notice> : (
        <>
          <div className="engine-state">
            <span className={`engine-dot tone-${ENGINE_TONE[data.state]}`} aria-hidden="true" />
            <strong>{ENGINE_LABEL[data.state]}</strong>
            {data.version && <Chip tone="muted">Versión {data.version}</Chip>}
          </div>
          {data.message && <p className="field-hint">{data.message}</p>}
          <div className="engine-actions">
            {data.state === "not-installed" && <button type="button" className="btn btn-primary" disabled={busy} onClick={() => act("install")}><Icon name="download" size={18} />Instalar motor</button>}
            {(data.state === "stopped" || data.state === "error") && <button type="button" className="btn btn-primary" disabled={busy} onClick={() => act("start")}><Icon name="power" size={18} />Iniciar</button>}
            {(data.state === "ready" || data.state === "starting") && <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => act("stop")}><Icon name="stop" size={18} />Detener</button>}
            {(data.state === "ready" || data.state === "error") && <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => act("restart")}><Icon name="refresh" size={18} />Reiniciar</button>}
          </div>
        </>
      )}
      {msg && <Notice tone="danger">{msg}</Notice>}
      {developer && log && (
        <details className="engine-log" open>
          <summary>Registro del motor</summary>
          <pre>{log}</pre>
        </details>
      )}
    </Card>
  );
}

function Updates() {
  const bridge = desktop();
  const [state, setState] = useState<{ estado: string; version?: string | null; mensaje?: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!bridge?.checkForUpdates) {
    return <Card title="Actualizaciones"><Notice tone="info">Las actualizaciones automáticas están disponibles en la aplicación de escritorio de Nexusjutsu. En el navegador no se pueden comprobar.</Notice></Card>;
  }
  return (
    <Card title="Actualizaciones" text="Nexusjutsu comprueba si hay una versión nueva y la instala cuando reinicias.">
      <div className="engine-actions">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={async () => {
          setBusy(true);
          try { setState(await bridge.checkForUpdates!()); } catch { setState({ estado: "error", mensaje: "No se pudo comprobar si hay actualizaciones." }); }
          finally { setBusy(false); }
        }}><Icon name="refresh" size={18} />{busy ? "Comprobando…" : "Buscar actualizaciones"}</button>
        {state && /descargad|lista|preparad|downloaded|ready/i.test(state.estado) && bridge.restartToUpdate && <button type="button" className="btn btn-ghost" onClick={() => bridge.restartToUpdate!()}>Reiniciar y actualizar</button>}
      </div>
      {state && <Notice tone={state.estado === "error" ? "danger" : "info"}>{state.mensaje ?? (state.version ? `Versión ${state.version}` : state.estado)}</Notice>}
    </Card>
  );
}

function About() {
  const [version, setVersion] = useState<string | null>(null);
  const catalog = useRemote<CatalogItem[]>("/api/catalog");
  useEffect(() => {
    const bridge = desktop();
    if (bridge?.appVersion) Promise.resolve(bridge.appVersion()).then(setVersion).catch(() => {});
  }, []);
  const licenses = [...new Map((catalog.data ?? []).map((m) => [m.license.name, m.license])).values()];
  return (
    <>
      <Card title="Nexusjutsu">
        <div className="about-head">
          <img src="/brand/nexusjutsu-mark.svg" alt="" width={64} height={64} />
          <div><strong>Nexusjutsu</strong><span>{version ? `Versión ${version}` : "Versión de desarrollo (abierta en el navegador)"}</span></div>
        </div>
        <p className="about-text">Estudio creativo de inteligencia artificial que funciona en tu computadora. Tus archivos no salen de tu equipo.</p>
      </Card>
      <Card title="Código abierto" text="Nexusjutsu se basa en Openjutsu, creado por D3voz y publicado con licencia MIT.">
        <details className="license-text">
          <summary>Ver la licencia MIT de Openjutsu</summary>
          <pre>{`MIT License

Copyright (c) 2026 D3voz

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`}</pre>
        </details>
      </Card>
      <Card title="Licencias de los modelos" text="Cada modelo tiene su propia licencia. El inventario completo está en docs/INVENTARIO_LICENCIAS.md.">
        {catalog.error ? <p className="field-hint">No se pudo leer el catálogo: {catalog.error}</p> : licenses.length === 0 ? <p className="field-hint">El catálogo todavía no tiene modelos.</p> : (
          <ul className="credit-list">
            {licenses.map((l) => <li key={l.name}><a href={l.url} target="_blank" rel="noreferrer">{l.name}</a><span>{l.commercialUse === "yes" ? "Uso comercial permitido" : l.commercialUse === "conditional" ? "Uso comercial con condiciones" : "Sin uso comercial"}</span></li>)}
          </ul>
        )}
      </Card>
      <Card title="Imágenes ilustrativas" text="Las fotografías de la portada y de las herramientas son de Unsplash (Licencia de Unsplash). No las ha generado Nexusjutsu.">
        <ul className="credit-list">
          {DEMO_LIST.map((img) => {
            const c = demoCredit(img);
            return <li key={img.src}><span>{img.alt}</span><a href={c.url} target="_blank" rel="noreferrer">Unsplash · photo-{img.photoId}</a></li>;
          })}
        </ul>
      </Card>
    </>
  );
}

// Fase 7: límites de los trabajos de invitados. Vacío = sin límite (salvo el número de trabajos en la cola).
const LIMIT_FIELDS: { key: keyof GuestLimits; label: string; hint: string; min: number; max: number; optional: boolean; decimals?: boolean }[] = [
  { key: "maxQueued", label: "Trabajos a la vez en la cola", hint: "Cuántos trabajos puede tener cada invitado esperando o en marcha (1 a 100).", min: 1, max: 100, optional: false },
  { key: "maxDurationSec", label: "Duración máxima de un vídeo (segundos)", hint: "Vacío: sin límite.", min: 1, max: 3600, optional: true },
  { key: "maxLongSidePx", label: "Lado largo máximo del resultado (píxeles)", hint: "Vacío: sin límite. También cuenta la ampliación de imágenes y vídeos.", min: 64, max: 16384, optional: true },
  { key: "maxSteps", label: "Pasos máximos", hint: "Vacío: sin límite. Solo afecta a los modelos cuyos pasos cambian con la calidad (Wan 2.2 5B y Qwen-Image-Edit).", min: 1, max: 1000, optional: true },
  { key: "maxUploadMB", label: "Tamaño máximo de una subida (MB)", hint: "Archivos de un trabajo o fotos de un personaje, todo junto (1 a 512).", min: 1, max: 512, optional: false },
  { key: "maxStorageGB", label: "Almacenamiento máximo por invitado (GB)", hint: "Vacío: sin límite. Suma sus generaciones y personajes; al llegar, no puede crear trabajos ni subir fotos hasta borrar algo.", min: 0.001, max: 100000, optional: true, decimals: true },
];

function GuestLimitsCard({ s }: { s: ReturnType<typeof useSettings> }) {
  const d = s.draft;
  const toText = (limits: GuestLimits) => Object.fromEntries(LIMIT_FIELDS.map((f) => [f.key, limits[f.key] === null ? "" : String(limits[f.key])])) as Record<keyof GuestLimits, string>;
  const [text, setText] = useState<Record<keyof GuestLimits, string> | null>(null);
  useEffect(() => { if (d) setText(toText(d.guestLimits)); }, [d]);
  if (!d || !text) return null;
  const parsed = Object.fromEntries(LIMIT_FIELDS.map((f) => [f.key, text[f.key] === "" ? null : Number(text[f.key].replace(",", "."))])) as GuestLimits;
  const invalid = LIMIT_FIELDS.filter((f) => {
    const value = parsed[f.key];
    if (value === null) return !f.optional;
    return !Number.isFinite(value) || (!f.decimals && !Number.isInteger(value)) || value < f.min || value > f.max;
  });
  const changed = LIMIT_FIELDS.some((f) => parsed[f.key] !== d.guestLimits[f.key]);
  return (
    <Card title="Límites para invitados" text="Se aplican a los trabajos y subidas de las cuentas de invitado. Las cuentas de administración no tienen límites.">
      {LIMIT_FIELDS.map((f) => (
        <div className="field" key={f.key}>
          <label className="field-label" htmlFor={`limit-${f.key}`}>{f.label}</label>
          <input id={`limit-${f.key}`} className="input" inputMode={f.decimals ? "decimal" : "numeric"} value={text[f.key]} disabled={s.saving} style={{ maxWidth: 160 }}
            onChange={(e) => setText({ ...text, [f.key]: e.target.value.replace(f.decimals ? /[^\d.,]/g : /\D/g, "") })} placeholder={f.optional ? "Sin límite" : undefined} />
          <span className="field-hint">{f.hint}</span>
          {invalid.includes(f) && <span className="field-error">{f.optional ? `Déjalo vacío o escribe un número entre ${f.min} y ${f.max}.` : `Escribe un número entre ${f.min} y ${f.max}.`}</span>}
        </div>
      ))}
      <div className="folder-row">
        <button type="button" className="btn btn-primary" disabled={s.saving || !changed || invalid.length > 0} onClick={() => s.save({ guestLimits: parsed })}>Guardar límites</button>
      </div>
    </Card>
  );
}

export function SettingsView() {
  const params = useSearchParams();
  const router = useRouter();
  const requested = params.get("seccion") as Section | null;
  const section: Section = SECTIONS.some((x) => x.id === requested) ? requested! : "general";
  const s = useSettings();
  const needsSystem = section === "recursos" || section === "almacenamiento";
  const sys = useRemote<SystemInfo>(needsSystem ? "/api/system" : null, section === "recursos" ? 3000 : 0);
  const needsSettings = section === "general" || section === "almacenamiento" || section === "cuentas" || section === "dispositivos" || section === "limites";

  return (
    <div className="page">
      <PageHeader title="Configuración" />
      <div className="set-layout">
        <nav className="set-nav" aria-label="Secciones de configuración">
          {SECTIONS.map((x) => (
            <button key={x.id} type="button" className={`set-link ${x.id === section ? "is-current" : ""}`} aria-current={x.id === section ? "page" : undefined}
              onClick={() => router.replace(`/configuracion?seccion=${x.id}`, { scroll: false })}>
              <Icon name={x.icon} size={20} />{x.label}
            </button>
          ))}
        </nav>
        <div className="set-body">
          {s.message && needsSettings && <Notice tone={s.message.tone}>{s.message.text}</Notice>}
          {needsSettings && !s.draft && (
            s.remote.error
              ? <Notice tone="info" title="Los ajustes todavía no están disponibles">{s.remote.error}</Notice>
              : <div className="skeleton" style={{ height: 240 }} />
          )}
          {section === "general" && <General s={s} />}
          {section === "almacenamiento" && <Storage s={s} sys={sys.data} />}
          {section === "cuentas" && <Accounts s={s} />}
          {section === "dispositivos" && <RemoteAccessCard s={s} />}
          {section === "limites" && <GuestLimitsCard s={s} />}
          {section === "recursos" && <Resources sys={sys.data} error={sys.error} />}
          {section === "motor" && <Engine developer={!!s.draft?.developerMode} />}
          {section === "actualizaciones" && <Updates />}
          {section === "acerca" && <About />}
        </div>
      </div>
    </div>
  );
}
