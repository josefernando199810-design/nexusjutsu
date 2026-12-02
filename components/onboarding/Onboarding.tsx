"use client";

// Asistente inicial en seis pasos. Muestra solo datos reales de la API; si algo no responde, lo dice y deja continuar.

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { CatalogItem, DownloadInfo, EngineStatus, Settings } from "../../lib/contracts.ts";
import { api, errorText, useRemote } from "../ui/api.ts";
import { desktop } from "../ui/desktop.ts";
import { BrandMark, Icon } from "../ui/icons.tsx";
import { Bar, Chip, DemoBadge, Notice } from "../ui/kit.tsx";
import { COMPAT_SHORT, COMPAT_TONE, DOWNLOAD_LABEL, formatBytes, formatGB, formatMB, percent, toolName } from "../ui/labels.ts";
import { DEMO } from "../demo/images.ts";
import { WORKSPACES } from "../workspace/routes.ts";
import type { SystemInfo } from "../shell/ResourceMeter.tsx";

const STEPS = ["Bienvenida", "Tu computadora", "Modelos", "Almacenamiento", "Descarga", "Listo"];
const size = (m: CatalogItem) => m.files.reduce((s, f) => s + f.sizeBytes, 0);

async function finish(router: ReturnType<typeof useRouter>, settings: Settings | null, go = "/") {
  try {
    if (settings) await api.put<Settings>("/api/settings", { ...settings, onboardingDone: true });
    else { const current = await api.get<Settings>("/api/settings"); await api.put<Settings>("/api/settings", { ...current, onboardingDone: true }); }
  } catch { /* si los ajustes aún no existen se continúa igualmente */ }
  try { sessionStorage.setItem("nexusjutsu.onboarding.checked", "1"); } catch { /* sin almacenamiento */ }
  router.replace(go);
}

function StepWelcome() {
  return (
    <div className="ob-step ob-welcome">
      <h1>Bienvenido a Nexusjutsu</h1>
      <p className="ob-lead">Crea imágenes y vídeos con inteligencia artificial en tu propia computadora. Sin cuotas, sin subir tus fotos a internet.</p>
      <ul className="ob-points">
        <li><Icon name="shield" size={22} /><span><strong>Privado</strong>Todo se procesa en tu equipo.</span></li>
        <li><Icon name="chip" size={22} /><span><strong>A tu medida</strong>Te recomendamos los modelos que tu computadora puede mover.</span></li>
        <li><Icon name="sparkles" size={22} /><span><strong>Sin complicaciones</strong>En unos minutos estarás creando.</span></li>
      </ul>
    </div>
  );
}

function StepSystem({ sys, error }: { sys: SystemInfo | null; error: string | null }) {
  return (
    <div className="ob-step">
      <h1>Analizando tu computadora</h1>
      <p className="ob-lead">Así sabremos qué modelos funcionarán bien en tu equipo.</p>
      {!sys ? (
        error ? <Notice tone="warn" title="No se pudo analizar tu equipo">{error} Podrás elegir modelos igualmente.</Notice>
          : <div className="ob-scan"><span className="spinner" /><span>Leyendo tu procesador, memoria y tarjeta gráfica…</span></div>
      ) : (
        <>
          <div className="ob-hw">
            <div className="ob-hw-item"><Icon name="chip" size={24} /><span>Tarjeta gráfica</span><strong>{sys.hardware.gpus[0]?.name ?? "No detectada"}</strong>{sys.hardware.gpus[0]?.vramTotalMB != null && <em>{formatMB(sys.hardware.gpus[0].vramTotalMB)} de memoria de vídeo</em>}</div>
            <div className="ob-hw-item"><Icon name="layers" size={24} /><span>Memoria RAM</span><strong>{formatGB(sys.hardware.ramMB)}</strong></div>
            <div className="ob-hw-item"><Icon name="settings" size={24} /><span>Procesador</span><strong>{sys.hardware.cpu.model}</strong><em>{sys.hardware.cpu.cores} núcleos</em></div>
            <div className="ob-hw-item"><Icon name="drive" size={24} /><span>Espacio libre</span><strong>{sys.hardware.disks[0] ? formatGB(sys.hardware.disks[0].freeMB) : "—"}</strong>{sys.hardware.disks[0] && <em>en {sys.hardware.disks[0].path}</em>}</div>
          </div>
          {sys.hardware.warnings.map((w) => <Notice key={w} tone="warn">{w}</Notice>)}
          {!sys.hardware.gpus.some((g) => g.vendor === "nvidia") && <Notice tone="warn" title="Sin GPU NVIDIA detectada">La mayoría de modelos de vídeo necesitan una tarjeta NVIDIA. Algunos de imagen podrán funcionar, aunque más despacio.</Notice>}
        </>
      )}
    </div>
  );
}

function StepModels({ catalog, error, selected, toggle }: { catalog: CatalogItem[] | null; error: string | null; selected: Set<string>; toggle: (id: string) => void }) {
  // Cada modelo aparece una sola vez, en la primera herramienta que cubre.
  const seen = new Set<string>();
  const groups = Object.values(WORKSPACES).map((ws) => ({
    ws, models: (catalog ?? []).filter((m) => {
      const ok = !seen.has(m.id) && m.allowedInRegion && m.tasks.some((t) => ws.tools.includes(t)) && (m.compatibility === "recommended" || m.compatibility === "compatible" || m.compatibility === "optimized");
      if (ok) seen.add(m.id);
      return ok;
    }),
  })).filter((g) => g.models.length > 0);
  const total = (catalog ?? []).filter((m) => selected.has(m.id) && m.install.state !== "installed").reduce((s, m) => s + size(m), 0);
  return (
    <div className="ob-step">
      <h1>Modelos recomendados</h1>
      <p className="ob-lead">Hemos marcado los que mejor van con tu computadora. Puedes cambiar la selección cuando quieras en Modelos de IA.</p>
      {error ? <Notice tone="info" title="El catálogo todavía no está disponible">{error}</Notice>
        : !catalog ? <div className="ob-scan"><span className="spinner" /><span>Cargando el catálogo…</span></div>
        : groups.length === 0 ? <Notice tone="info">No hay modelos compatibles con tu equipo en el catálogo.</Notice>
        : (
          <div className="ob-groups">
            {groups.map(({ ws, models }) => (
              <section key={ws.kind} className="ob-group">
                <h2>{ws.title}</h2>
                {models.map((m) => (
                  <label key={m.id} className={`ob-model ${selected.has(m.id) ? "on" : ""}`}>
                    <input type="checkbox" checked={selected.has(m.id) || m.install.state === "installed"} disabled={m.install.state === "installed"} onChange={() => toggle(m.id)} />
                    <span className="ob-check" aria-hidden="true"><Icon name="check" size={14} /></span>
                    <span className="ob-model-name"><strong>{m.name}</strong><span>{m.tasks.filter((t) => ws.tools.includes(t)).map(toolName).join(" · ")}</span></span>
                    <span className="ob-model-meta">
                      <Chip tone={COMPAT_TONE[m.compatibility]}>{COMPAT_SHORT[m.compatibility]}</Chip>
                      <span className="tabular">{m.install.state === "installed" ? "Instalado" : formatBytes(size(m))}</span>
                    </span>
                  </label>
                ))}
              </section>
            ))}
          </div>
        )}
      <div className="ob-total"><span>Descarga total</span><strong className="tabular">{formatBytes(total)}</strong></div>
    </div>
  );
}

function StepStorage({ settings, error, onSave, saving, note }: { settings: Settings | null; error: string | null; onSave: (p: Partial<Settings>) => void; saving: boolean; note: string | null }) {
  const [models, setModels] = useState(settings?.modelsDir ?? "");
  const [outputs, setOutputs] = useState(settings?.outputsDir ?? "");
  useEffect(() => { setModels(settings?.modelsDir ?? ""); setOutputs(settings?.outputsDir ?? ""); }, [settings]);
  const bridge = desktop();
  const pick = async (title: string, set: (v: string) => void, key: "modelsDir" | "outputsDir") => {
    const r = await bridge!.chooseFolder!(title);
    if (r.ok && r.ruta) { set(r.ruta); onSave({ [key]: r.ruta }); }
  };
  return (
    <div className="ob-step">
      <h1>¿Dónde guardamos todo?</h1>
      <p className="ob-lead">Los modelos ocupan bastante espacio. Elige un disco con sitio libre.</p>
      {!settings ? <Notice tone="info" title="Los ajustes todavía no están disponibles">{error ?? "Cargando…"} Se usarán las carpetas por defecto.</Notice> : (
        <div className="ob-folders">
          {([["Modelos de IA", models, setModels, "modelsDir"], ["Mis generaciones", outputs, setOutputs, "outputsDir"]] as const).map(([label, value, set, key]) => (
            <div key={key} className="ob-folder">
              <Icon name="folder" size={26} />
              <label className="field">
                <span className="field-label">{label}</span>
                <input className="input" value={value} onChange={(e) => set(e.target.value)} onBlur={() => { if (value.trim() && value !== settings[key]) onSave({ [key]: value.trim() }); }} spellCheck={false} />
              </label>
              {bridge?.chooseFolder && <button type="button" className="btn btn-ghost" disabled={saving} onClick={() => pick(`Carpeta para ${label.toLowerCase()}`, set, key)}>Elegir carpeta</button>}
            </div>
          ))}
        </div>
      )}
      {note && <Notice tone={note.startsWith("Guardado") ? "ok" : "danger"}>{note}</Notice>}
    </div>
  );
}

const ENGINE_LABEL: Record<EngineStatus["state"], string> = {
  "not-installed": "Sin instalar", installing: "Instalando", stopped: "Detenido", starting: "Arrancando",
  ready: "Listo", error: "Error", external: "Externo",
};

function StepDownload({ chosen, started, errors, downloads, engine, engineError }: { chosen: CatalogItem[]; started: boolean; errors: Record<string, string>; downloads: DownloadInfo[] | null; engine: EngineStatus | null; engineError: string | null }) {
  return (
    <div className="ob-step">
      <h1>Descargando e instalando</h1>
      {engine && (
        <div className="ob-downloads">
          <div className="ob-dl-row">
            <strong>Motor de generación (ComfyUI)</strong>
            <span className="tabular">{engineError ? "Error" : ENGINE_LABEL[engine.state]}</span>
          </div>
          {engine.message && <p className="ob-dl-sub">{engine.message}</p>}
          {engineError && <p className="field-error">{engineError}</p>}
        </div>
      )}
      <p className="ob-lead">{chosen.length === 0 ? "No has elegido ningún modelo nuevo. Puedes descargarlos más tarde desde Modelos de IA." : "Puedes seguir mientras tanto: la descarga continuará en segundo plano."}</p>
      {chosen.length > 0 && (
        <ul className="ob-downloads">
          {chosen.map((m) => {
            const d = downloads?.find((x) => x.modelId === m.id);
            const err = errors[m.id] ?? d?.error ?? null;
            const pct = d ? percent(d.downloadedBytes, d.totalBytes) : 0;
            return (
              <li key={m.id}>
                <div className="ob-dl-row">
                  <strong>{m.name}</strong>
                  <span className="tabular">{err ? "Error" : d ? `${DOWNLOAD_LABEL[d.state]} · ${Math.round(pct)} %` : started ? "En espera" : "Preparando"}</span>
                </div>
                <Bar value={d?.state === "done" ? 100 : pct} label={`Descarga de ${m.name}`} tone={err ? "danger" : d?.state === "done" ? "ok" : "brand"} />
                <div className="ob-dl-row ob-dl-sub tabular">
                  <span>{d ? `${formatBytes(d.downloadedBytes)} de ${formatBytes(d.totalBytes)}` : formatBytes(size(m))}</span>
                  {d?.bytesPerSec ? <span>{formatBytes(d.bytesPerSec)}/s</span> : null}
                </div>
                {err && <p className="field-error">{err}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function StepDone({ onGo }: { onGo: (href: string) => void }) {
  return (
    <div className="ob-step ob-welcome">
      <h1>Todo listo para crear</h1>
      <p className="ob-lead">Empieza por una herramienta o explora la portada.</p>
      <div className="ob-start">
        {(["crear-imagen", "crear-video", "sustituir-personajes"] as const).map((k) => (
          <button key={k} type="button" onClick={() => onGo(WORKSPACES[k].href)} className="ob-start-card">
            <img src={WORKSPACES[k].image.src} alt="" />
            <span>{WORKSPACES[k].title}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function Onboarding() {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const sys = useRemote<SystemInfo>(step >= 1 && step <= 2 ? "/api/system" : null);
  const catalog = useRemote<CatalogItem[]>(step >= 2 ? "/api/catalog" : null);
  const settingsRemote = useRemote<Settings>("/api/settings");
  const [settings, setSettings] = useState<Settings | null>(null);
  useEffect(() => { if (settingsRemote.data) setSettings(settingsRemote.data); }, [settingsRemote.data]);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [touched, setTouched] = useState(false);
  // Preselección: el primer modelo recomendado de cada página de creación.
  useEffect(() => {
    if (touched || !catalog.data) return;
    const pre = new Set<string>();
    for (const ws of Object.values(WORKSPACES)) {
      const m = catalog.data.find((x) => x.allowedInRegion && x.compatibility === "recommended" && x.install.state === "not-installed" && x.tasks.some((t) => ws.tools.includes(t)));
      if (m) pre.add(m.id);
    }
    setSelected(pre);
  }, [catalog.data, touched]);
  const chosen = useMemo(() => (catalog.data ?? []).filter((m) => selected.has(m.id) && m.install.state !== "installed"), [catalog.data, selected]);

  const [started, setStarted] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const downloads = useRemote<DownloadInfo[]>(step === 4 && chosen.length > 0 ? "/api/downloads" : null, 1000);
  // El motor (ComfyUI) se instala en este mismo paso si la app lo gestiona y todavía no está instalado.
  const engine = useRemote<EngineStatus>(step === 4 ? "/api/engine" : null, 2000);
  const [engineRequested, setEngineRequested] = useState(false);
  const [engineError, setEngineError] = useState<string | null>(null);
  useEffect(() => {
    if (step !== 4 || engineRequested || engine.data?.state !== "not-installed") return;
    setEngineRequested(true);
    api.post<EngineStatus>("/api/engine/install").catch((err) => setEngineError(errorText(err)));
  }, [step, engineRequested, engine.data?.state]);

  useEffect(() => {
    if (step !== 4 || started || chosen.length === 0) return;
    setStarted(true);
    (async () => {
      for (const m of chosen) {
        try { await api.post<CatalogItem>(`/api/catalog/${encodeURIComponent(m.id)}/download`); }
        catch (err) { setErrors((e) => ({ ...e, [m.id]: errorText(err) })); }
      }
    })();
  }, [step, started, chosen]);

  async function saveSettings(patch: Partial<Settings>) {
    if (!settings) return;
    setSaving(true); setNote(null);
    try { setSettings(await api.put<Settings>("/api/settings", { ...settings, ...patch })); setNote("Guardado."); }
    catch (err) { setNote(errorText(err)); }
    finally { setSaving(false); }
  }

  const allDone = chosen.length > 0 && chosen.every((m) => downloads.data?.find((d) => d.modelId === m.id)?.state === "done");
  const nextLabel = step === 0 ? "Empezar" : step === 2 ? (chosen.length ? `Descargar ${chosen.length} ${chosen.length === 1 ? "modelo" : "modelos"}` : "Continuar sin descargar") : step === 4 ? (allDone || chosen.length === 0 ? "Continuar" : "Continuar en segundo plano") : step === 5 ? "Comenzar a crear" : "Continuar";
  const bg = step === 5 ? DEMO.escenarioNubes : DEMO.bienvenidaMontanas;

  return (
    <div className="ob">
      <div className="ob-bg" aria-hidden="true"><img src={bg.src} alt="" /></div>
      <DemoBadge image={bg} />
      <header className="ob-top">
        <span className="wordmark"><BrandMark size={34} /><span>Nexusjutsu</span></span>
        <button type="button" className="btn btn-quiet" onClick={() => finish(router, settings)}>Omitir</button>
      </header>
      <main className="ob-card" aria-labelledby="ob-progress">
        <ol className="ob-progress" id="ob-progress" aria-label={`Paso ${step + 1} de ${STEPS.length}: ${STEPS[step]}`}>
          {STEPS.map((label, i) => (
            <li key={label} className={i < step ? "is-done" : i === step ? "is-now" : ""} aria-current={i === step ? "step" : undefined}>
              <span className="ob-progress-bar" /><span className="ob-progress-label">{label}</span>
            </li>
          ))}
        </ol>
        <div className="ob-content" key={step}>
          {step === 0 && <StepWelcome />}
          {step === 1 && <StepSystem sys={sys.data} error={sys.error} />}
          {step === 2 && <StepModels catalog={catalog.data} error={catalog.error} selected={selected} toggle={(id) => { setTouched(true); setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }); }} />}
          {step === 3 && <StepStorage settings={settings} error={settingsRemote.error} onSave={saveSettings} saving={saving} note={note} />}
          {step === 4 && <StepDownload chosen={chosen} started={started} errors={errors} downloads={downloads.data} engine={engine.data ?? null} engineError={engineError} />}
          {step === 5 && <StepDone onGo={(href) => finish(router, settings, href)} />}
        </div>
        <footer className="ob-foot">
          {step > 0 && step < 5 ? <button type="button" className="btn btn-ghost" onClick={() => setStep((s) => s - 1)}><Icon name="chevronLeft" size={18} />Atrás</button> : <span />}
          <button type="button" className="btn btn-primary btn-lg" onClick={() => (step === 5 ? finish(router, settings) : setStep((s) => s + 1))}>
            {nextLabel}<Icon name="arrowRight" size={20} />
          </button>
        </footer>
      </main>
    </div>
  );
}
