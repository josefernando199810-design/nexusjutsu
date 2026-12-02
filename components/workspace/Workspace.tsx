"use client";

// Plantilla reutilizable de las páginas de creación: a la izquierda los pasos (herramienta, modelo, archivos,
// instrucciones y ajustes) con el botón Generar siempre visible; a la derecha la vista previa y el resultado.
// Todo lo que muestra sale de la API: si una herramienta no está disponible se dice y no se simula nada.

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { CatalogItem, Character, DownloadInfo, Generation, Profile, Settings, ToolId, ToolInfo } from "../../lib/contracts.ts";
import { PROFILES } from "../../lib/contracts.ts";
import { api, characterPhotoUrl, errorText, generationFileUrl, useRemote } from "../ui/api.ts";
import { Icon } from "../ui/icons.tsx";
import { Bar, Chip, LinkButton, Notice, Segmented } from "../ui/kit.tsx";
import {
  COMPAT_LABEL, COMPAT_ORDER, COMPAT_SHORT, COMPAT_TONE, INSTALL_LABEL, PROFILE_HINT, PROFILE_LABEL, TOOL_NAME,
  formatBytes, isActiveStage, percent, toolName,
} from "../ui/labels.ts";
import { mainOutput } from "../library/media.tsx";
import { GenerationThumb } from "../library/media.tsx";
import { WORKSPACES, type WorkspaceKind } from "./routes.ts";
import { DURATION_OPTIONS, FORMAT_OPTIONS, QUALITY_OPTIONS, TOOL_SPECS, type SlotSpec } from "./tool-specs.ts";
import { Dropzone, type Reference } from "./Dropzone.tsx";
import { ResultStage } from "./ResultStage.tsx";

type Quality = (typeof QUALITY_OPTIONS)[number]["value"];
type Duration = (typeof DURATION_OPTIONS)[number]["value"];
type Format = (typeof FORMAT_OPTIONS)[number]["value"] | "original";

let refCounter = 0;
const newKey = () => `ref-${++refCounter}`;

/** Elige el modelo que usará el perfil automático entre los instalados y compatibles. */
export function pickModel(models: CatalogItem[], profile: Profile): CatalogItem | null {
  const usable = models.filter((m) => m.install.state === "installed" && m.allowedInRegion && m.compatibility !== "incompatible");
  if (!usable.length) return null;
  const byCompat = (a: CatalogItem, b: CatalogItem) => COMPAT_ORDER.indexOf(a.compatibility) - COMPAT_ORDER.indexOf(b.compatibility);
  const sorted = [...usable].sort((a, b) => {
    if (profile === "fast") return b.speed - a.speed || byCompat(a, b);
    if (profile === "quality") return b.quality - a.quality || byCompat(a, b);
    return byCompat(a, b) || (b.quality + b.speed) - (a.quality + a.speed);
  });
  return sorted[0];
}

function modelSize(m: CatalogItem) {
  return m.files.reduce((sum, f) => sum + f.sizeBytes, 0);
}

export function Workspace({ kind }: { kind: WorkspaceKind }) {
  const route = WORKSPACES[kind];
  const params = useSearchParams();
  const router = useRouter();

  const tools = useRemote<ToolInfo[]>("/api/tools");
  const catalog = useRemote<CatalogItem[]>("/api/catalog");
  const settings = useRemote<Settings>("/api/settings");
  const recent = useRemote<Generation[]>("/api/generations?limit=40");
  const reloadTools = tools.reload;
  const reloadCatalog = catalog.reload;

  const requested = params.get("tool") as ToolId | null;
  const [toolId, setToolId] = useState<ToolId>(requested && route.tools.includes(requested) ? requested : route.tools[0]);
  const spec = TOOL_SPECS[toolId];
  const tool = tools.data?.find((t) => t.id === toolId) ?? null;

  const [profile, setProfile] = useState<Profile>("auto");
  const profileTouched = useRef(false);
  useEffect(() => {
    if (!profileTouched.current && settings.data && PROFILES.includes(settings.data.profile)) setProfile(settings.data.profile);
  }, [settings.data]);
  const [manualModel, setManualModel] = useState<string | null>(null);
  const [showModels, setShowModels] = useState(false);

  const [refs, setRefs] = useState<Record<string, Reference[]>>({});
  const [character, setCharacter] = useState<Character | null>(null);
  const [prompt, setPrompt] = useState("");
  const [quality, setQuality] = useState<Quality>("standard");
  const [duration, setDuration] = useState<Duration>("5");
  const [format, setFormat] = useState<Format>(spec.format ? "16:9" : "original");
  const [seed, setSeed] = useState("");
  const [negative, setNegative] = useState("");
  const [variations, setVariations] = useState("1");

  const [current, setCurrent] = useState<Generation | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Cambiar de herramienta conserva las referencias compatibles y reinicia el formato.
  useEffect(() => {
    setFormat(TOOL_SPECS[toolId].format ? "16:9" : "original");
    setManualModel(null);
  }, [toolId]);

  // Libera las URL locales de las vistas previas al salir.
  const refsRef = useRef(refs);
  refsRef.current = refs;
  useEffect(() => () => {
    for (const list of Object.values(refsRef.current)) for (const r of list) if (r.source === "file") URL.revokeObjectURL(r.url);
  }, []);

  // ?from=<id>: continúa editando un resultado de la biblioteca.
  const fromId = params.get("from");
  useEffect(() => {
    if (!fromId) return;
    let alive = true;
    api.get<Generation>(`/api/generations/${encodeURIComponent(fromId)}`).then((g) => {
      if (!alive) return;
      const out = mainOutput(g);
      if (!out || out.kind === "json") { setNotice("Ese resultado no tiene un archivo que se pueda usar como referencia."); return; }
      const ref: Reference = { key: newKey(), source: "generation", generationId: g.id, fileName: out.name, url: generationFileUrl(g.id, out.name), kind: out.kind, name: g.title };
      setRefs((prev) => {
        const slot = TOOL_SPECS[toolId].slots.find((s) => s.accept === out.kind);
        if (!slot) return prev;
        return { ...prev, [slot.id]: [ref, ...(prev[slot.id] ?? [])].slice(0, slot.max) };
      });
      if (g.prompt && !prompt) setPrompt(g.prompt);
      setNotice(`Continúas editando «${g.title}».`);
    }).catch((err) => { if (alive) setNotice(`No se pudo cargar el resultado de la biblioteca: ${errorText(err)}`); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromId]);

  // ?character=<id>: usa un personaje guardado.
  const characterId = params.get("character");
  useEffect(() => {
    if (!characterId) return;
    let alive = true;
    api.get<Character>(`/api/characters/${encodeURIComponent(characterId)}`)
      .then((c) => { if (alive) setCharacter(c); })
      .catch((err) => { if (alive) setNotice(`No se pudo cargar el personaje: ${errorText(err)}`); });
    return () => { alive = false; };
  }, [characterId]);

  // Seguimiento del trabajo en curso.
  useEffect(() => {
    if (!current || !isActiveStage(current.stage)) return;
    const t = setInterval(() => {
      api.get<Generation>(`/api/generations/${encodeURIComponent(current.id)}`).then(setCurrent).catch(() => { /* se reintenta en el siguiente ciclo */ });
    }, 1500);
    return () => clearInterval(t);
  }, [current]);

  // Modelos de esta herramienta.
  const models = useMemo(() => {
    const list = catalog.data ?? [];
    return list.filter((m) => (tool?.models.includes(m.id) ?? false) || m.tasks.includes(toolId))
      .sort((a, b) => COMPAT_ORDER.indexOf(a.compatibility) - COMPAT_ORDER.indexOf(b.compatibility));
  }, [catalog.data, tool, toolId]);
  const autoModel = pickModel(models, profile);
  const chosen = manualModel ? models.find((m) => m.id === manualModel) ?? null : autoModel;
  const missingModel = models.find((m) => m.allowedInRegion && m.compatibility !== "incompatible" && m.install.state !== "installed") ?? null;

  // Descargas en curso de los modelos de esta herramienta.
  const anyDownloading = models.some((m) => m.install.state === "downloading" || m.install.state === "verifying");
  const downloads = useRemote<DownloadInfo[]>(anyDownloading ? "/api/downloads" : null, 1000);
  const wasDownloading = useRef(false);
  useEffect(() => {
    if (wasDownloading.current && !anyDownloading) { reloadTools(); reloadCatalog(); }
    wasDownloading.current = anyDownloading;
  }, [anyDownloading, reloadTools, reloadCatalog]);
  useEffect(() => {
    const done = downloads.data?.some((d) => d.state === "done" || d.state === "failed");
    if (done) reloadCatalog();
  }, [downloads.data, reloadCatalog]);

  async function startDownload(model: CatalogItem) {
    setActionError(null);
    try {
      await api.post<CatalogItem>(`/api/catalog/${encodeURIComponent(model.id)}/download`);
      catalog.reload();
    } catch (err) { setActionError(errorText(err)); }
  }

  // Requisitos para generar.
  const missing: string[] = [];
  for (const slot of spec.slots) {
    const n = (refs[slot.id]?.length ?? 0) + (slot.character && character ? 1 : 0);
    if (slot.required && n === 0) missing.push(slot.label.toLowerCase());
  }
  if (spec.prompt === "required" && !prompt.trim()) missing.push("las instrucciones");

  let block: { tone: "info" | "warn" | "danger"; title: string; text: string; action?: React.ReactNode } | null = null;
  if (tools.error) block = { tone: "warn", title: "No se pudo comprobar esta herramienta", text: tools.error };
  else if (tools.loading && !tools.data) block = null;
  else if (!tool) block = { tone: "info", title: "Herramienta aún no disponible", text: "Esta herramienta todavía no está incluida en tu versión de Nexusjutsu." };
  else if (tool.availability === "blocked-region") block = { tone: "danger", title: "No disponible en tu región", text: tool.reason ?? "La licencia de los modelos de esta herramienta no permite usarla en la región configurada." };
  else if (tool.availability === "unavailable") block = { tone: "info", title: "Herramienta no disponible", text: tool.reason ?? "Esta herramienta no se puede usar ahora mismo." };
  else if (tool.availability === "needs-model") {
    const dl = missingModel ? downloads.data?.find((d) => d.modelId === missingModel.id) : undefined;
    const downloading = missingModel && (missingModel.install.state === "downloading" || missingModel.install.state === "verifying");
    block = {
      tone: "info", title: "Falta descargar un modelo",
      text: tool.reason ?? (missingModel ? `Para usar esta herramienta necesitas ${missingModel.name} (${formatBytes(modelSize(missingModel))}).` : "Descarga un modelo compatible desde Modelos de IA."),
      action: missingModel ? (
        downloading ? (
          <div className="inline-progress">
            <Bar value={dl ? percent(dl.downloadedBytes, dl.totalBytes) : percent(missingModel.install.downloadedBytes, missingModel.install.totalBytes)} label={`Descarga de ${missingModel.name}`} />
            <span className="tabular">{INSTALL_LABEL[missingModel.install.state]}{dl ? ` · ${Math.round(percent(dl.downloadedBytes, dl.totalBytes))} %` : ""}</span>
          </div>
        ) : <button type="button" className="btn btn-primary btn-sm" onClick={() => startDownload(missingModel)}><Icon name="download" size={18} />Descargar {missingModel.name}</button>
      ) : <LinkButton href="/modelos" variant="ghost">Abrir Modelos de IA</LinkButton>,
    };
  }

  const compatWarning = chosen && (chosen.compatibility === "not-recommended" || chosen.compatibility === "incompatible") ? chosen : null;
  const canGenerate = !block && !!tool && missing.length === 0 && !submitting && chosen?.compatibility !== "incompatible";

  async function generate() {
    if (!canGenerate || !tool) return;
    setSubmitting(true); setSubmitError(null); setActionError(null);
    const form = new FormData();
    form.set("tool", toolId);
    form.set("modelId", manualModel ?? chosen?.id ?? "");
    form.set("profile", profile);
    form.set("prompt", prompt.trim());
    form.set("params", JSON.stringify({
      quality, ...(spec.duration ? { durationSeconds: Number(duration) } : {}), format,
      ...(seed.trim() ? { seed: Number(seed) } : {}), ...(negative.trim() ? { negativePrompt: negative.trim() } : {}), variations: Number(variations),
    }));
    if (character) form.set("characterIds", JSON.stringify([character.id]));
    if (fromId) form.set("fromGeneration", fromId);
    for (const slot of spec.slots) {
      for (const r of refs[slot.id] ?? []) {
        if (r.source === "file") form.append(`input.${slot.id}`, r.file, r.file.name);
        else form.append(`ref.${slot.id}`, `${r.generationId}/${r.fileName}`);
      }
    }
    try {
      const g = await api.post<Generation>("/api/generations", form);
      setCurrent(g);
      recent.reload();
    } catch (err) {
      setSubmitError(errorText(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function cancel() {
    if (!current) return;
    setActionError(null);
    try { setCurrent(await api.post<Generation>(`/api/generations/${encodeURIComponent(current.id)}/cancel`)); }
    catch (err) { setActionError(errorText(err)); }
  }
  async function retry() {
    if (!current) return;
    setActionError(null);
    try { setCurrent(await api.post<Generation>(`/api/generations/${encodeURIComponent(current.id)}/retry`)); recent.reload(); }
    catch (err) { setActionError(errorText(err)); }
  }

  function addFiles(slot: SlotSpec, files: File[]) {
    setRefs((prev) => {
      const list = prev[slot.id] ?? [];
      const added: Reference[] = files.map((file) => ({ key: newKey(), source: "file", file, url: URL.createObjectURL(file), kind: slot.accept, name: file.name }));
      return { ...prev, [slot.id]: [...list, ...added].slice(0, slot.max) };
    });
  }
  function removeRef(slot: SlotSpec, key: string) {
    setRefs((prev) => {
      const r = prev[slot.id]?.find((x) => x.key === key);
      if (r?.source === "file") URL.revokeObjectURL(r.url);
      return { ...prev, [slot.id]: (prev[slot.id] ?? []).filter((x) => x.key !== key) };
    });
  }

  const firstRef = spec.slots.map((s) => refs[s.id]?.[0]).find(Boolean) ?? null;
  const recentHere = (recent.data ?? []).filter((g) => (route.tools as string[]).includes(g.tool)).slice(0, 8);
  const generateLabel = submitting ? "Enviando…" : current && isActiveStage(current.stage) ? "Generar otra" : "Generar";

  return (
    <div className="ws">
      <section className="ws-left" aria-labelledby="ws-title">
        <div className="ws-scroll">
          <header className="ws-head">
            <h1 id="ws-title">{route.title}</h1>
            <p>{route.lead}</p>
          </header>

          {notice && <Notice tone="info" action={<button type="button" className="icon-btn" aria-label="Cerrar aviso" onClick={() => setNotice(null)}><Icon name="close" size={18} /></button>}>{notice}</Notice>}

          {route.tools.length > 1 && (
            <div className="ws-block">
              <h2 className="ws-step">Herramienta</h2>
              <div className="tool-picker" role="radiogroup" aria-label="Herramienta">
                {route.tools.map((id) => {
                  const info = tools.data?.find((t) => t.id === id);
                  const off = info && info.availability !== "available";
                  return (
                    <button
                      key={id} type="button" role="radio" aria-checked={id === toolId} className={`tool-opt ${id === toolId ? "on" : ""}`}
                      onClick={() => { setToolId(id); router.replace(`${route.href}?tool=${id}`, { scroll: false }); }}
                    >
                      <span>{info?.name ?? TOOL_NAME[id]}</span>
                      {off && <i className={`tool-opt-dot ${info.availability === "needs-model" ? "is-model" : "is-off"}`} aria-label={info.availability === "needs-model" ? "Falta un modelo" : "No disponible"} />}
                    </button>
                  );
                })}
              </div>
              {tool?.description && <p className="field-hint">{tool.description}</p>}
            </div>
          )}

          {block && <Notice tone={block.tone} title={block.title} action={block.action}>{block.text}</Notice>}

          <div className="ws-block">
            <h2 className="ws-step">Modelo de IA</h2>
            <div className="ws-profile"><Segmented
              label="Perfil" hideLabel value={profile}
              options={PROFILES.map((p) => ({ value: p, label: PROFILE_LABEL[p], hint: PROFILE_HINT[p] }))}
              onChange={(p) => { profileTouched.current = true; setProfile(p); setManualModel(null); }}
            /></div>
            <div className="model-choice">
              {catalog.error ? (
                <p className="field-hint">No se pudo leer el catálogo de modelos: {catalog.error}</p>
              ) : chosen ? (
                <div className="model-chosen">
                  <div>
                    <strong>{chosen.name}</strong>
                    <span>{manualModel ? "Elegido por ti" : PROFILE_HINT[profile]}</span>
                  </div>
                  <Chip tone={COMPAT_TONE[chosen.compatibility]} dot>{COMPAT_SHORT[chosen.compatibility]}</Chip>
                </div>
              ) : (
                <p className="field-hint">{models.length ? "Ningún modelo de esta herramienta está instalado todavía." : catalog.loading ? "Buscando modelos…" : "No hay modelos para esta herramienta en el catálogo."}</p>
              )}
              {models.length > 0 && (
                <button type="button" className="btn btn-quiet btn-sm disclosure" aria-expanded={showModels} onClick={() => setShowModels((v) => !v)}>
                  Elegir modelo manualmente<Icon name="chevronDown" size={16} />
                </button>
              )}
              {showModels && (
                <div className="model-list" role="radiogroup" aria-label="Modelo">
                  {models.map((m) => {
                    const installed = m.install.state === "installed";
                    const allowed = installed && m.allowedInRegion;
                    return (
                      <button
                        key={m.id} type="button" role="radio" aria-checked={manualModel === m.id} disabled={!allowed}
                        className={`model-opt ${manualModel === m.id ? "on" : ""}`} onClick={() => setManualModel(m.id)}
                        title={!m.allowedInRegion ? "No permitido en tu región" : !installed ? "Descárgalo en Modelos de IA" : COMPAT_LABEL[m.compatibility]}
                      >
                        <span className="model-opt-name"><strong>{m.name}</strong><span>{m.vendor} · {formatBytes(modelSize(m))}</span></span>
                        <span className="model-opt-tags">
                          <Chip tone={COMPAT_TONE[m.compatibility]}>{COMPAT_SHORT[m.compatibility]}</Chip>
                          {!installed && <Chip tone="muted">{INSTALL_LABEL[m.install.state]}</Chip>}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {spec.slots.length > 0 && (
            <div className="ws-block">
              <h2 className="ws-step">Archivos de referencia</h2>
              {spec.slots.map((slot) => (
                <Dropzone
                  key={`${toolId}-${slot.id}`} slot={slot} items={refs[slot.id] ?? []}
                  onAdd={(files) => addFiles(slot, files)} onRemove={(key) => removeRef(slot, key)}
                  extra={slot.character ? (
                    character ? (
                      <div className="char-pick">
                        {character.photos.find((p) => p.main) ?? character.photos[0]
                          ? <img src={characterPhotoUrl(character.id, (character.photos.find((p) => p.main) ?? character.photos[0]).file)} alt="" />
                          : <span className="char-pick-empty"><Icon name="character" size={20} /></span>}
                        <div><strong>{character.name}</strong><span>Personaje guardado</span></div>
                        <button type="button" className="icon-btn" onClick={() => setCharacter(null)} aria-label={`Quitar el personaje ${character.name}`}><Icon name="close" size={18} /></button>
                      </div>
                    ) : <LinkButton href="/personajes" variant="quiet" icon="arrowRight">Usar uno de mis personajes</LinkButton>
                  ) : null}
                />
              ))}
            </div>
          )}

          {spec.prompt !== "none" && (
            <div className="ws-block">
              <label className="ws-step" htmlFor="ws-prompt">Instrucciones<span className="optional">{spec.prompt === "optional" ? " · opcional" : ""}</span></label>
              <textarea
                id="ws-prompt" className="textarea" value={prompt} maxLength={2000} rows={4}
                placeholder={spec.promptPlaceholder} onChange={(e) => setPrompt(e.target.value)} aria-describedby="ws-prompt-hint"
              />
              <div className="prompt-foot">
                <span id="ws-prompt-hint" className="field-hint">{spec.promptLabel} · puedes escribir en español</span>
                <span className="field-hint tabular">{prompt.length} / 2000</span>
              </div>
              {spec.ideas.length > 0 && !prompt && (
                <div className="ideas" aria-label="Ideas para empezar">
                  {spec.ideas.map((idea) => <button key={idea} type="button" className="idea" onClick={() => setPrompt(idea)}>{idea}</button>)}
                </div>
              )}
            </div>
          )}

          <div className="ws-block">
            <h2 className="ws-step">Resultado</h2>
            <Segmented label="Calidad" value={quality} options={QUALITY_OPTIONS.map((o) => ({ value: o.value, label: o.label, hint: o.hint }))} onChange={setQuality} />
            {spec.duration && <Segmented label="Duración" value={duration} options={DURATION_OPTIONS.map((o) => ({ ...o }))} onChange={setDuration} />}
            <Segmented
              label="Formato" value={format}
              options={[...(spec.format ? [] : [{ value: "original" as Format, label: "Original" }]), ...FORMAT_OPTIONS.map((o) => ({ value: o.value as Format, label: o.label }))]}
              onChange={setFormat}
            />
          </div>

          <details className="advanced">
            <summary><span>Ajustes avanzados</span><Icon name="chevronDown" size={18} /></summary>
            <div className="advanced-body">
              <label className="field">
                <span className="field-label">Semilla</span>
                <span className="seed-row">
                  <input className="input" inputMode="numeric" pattern="[0-9]*" value={seed} placeholder="Aleatoria" onChange={(e) => setSeed(e.target.value.replace(/\D/g, "").slice(0, 12))} />
                  <button type="button" className="btn btn-ghost" onClick={() => setSeed(String(Math.floor(Math.random() * 1e9)))}>Al azar</button>
                </span>
                <span className="field-hint">Repite la misma semilla para obtener resultados parecidos.</span>
              </label>
              {spec.prompt !== "none" && (
                <label className="field">
                  <span className="field-label">Evitar en el resultado</span>
                  <input className="input" value={negative} placeholder="Ejemplo: texto, marcas de agua, borroso" onChange={(e) => setNegative(e.target.value)} />
                </label>
              )}
              <Segmented label="Variaciones" value={variations} options={["1", "2", "3", "4"].map((v) => ({ value: v, label: v }))} onChange={setVariations} />
            </div>
          </details>
        </div>

        <footer className="ws-generate">
          {compatWarning && (
            <p className={`gen-warn ${compatWarning.compatibility === "incompatible" ? "is-danger" : ""}`}>
              <Icon name="alert" size={16} />
              {compatWarning.compatibility === "incompatible"
                ? `${compatWarning.name} no es compatible con tu equipo. Elige otro modelo.`
                : `${compatWarning.name} no está recomendado para tu equipo: puede ir lento o fallar.`}
            </p>
          )}
          {submitError && <p className="gen-warn is-danger" role="alert"><Icon name="alert" size={16} />{submitError}</p>}
          {!block && missing.length > 0 && <p className="gen-hint">Falta: {missing.join(", ")}.</p>}
          <button type="button" className="btn btn-primary btn-lg btn-block btn-generate" onClick={generate} disabled={!canGenerate}>
            {submitting ? <span className="spinner" aria-hidden="true" /> : <Icon name="sparkles" size={20} />}
            {generateLabel}
          </button>
        </footer>
      </section>

      <section className="ws-right" aria-label="Vista previa y resultados">
        <ResultStage
          generation={current} reference={firstRef} image={route.image} outputKind={spec.output}
          onCancel={cancel} onRetry={retry} busy={submitting} actionError={actionError}
        />
        <div className="ws-recent">
          <div className="section-head"><h2>Resultados recientes</h2>{recentHere.length > 0 && <LinkButton href="/biblioteca" variant="quiet" icon="arrowRight">Ver todo</LinkButton>}</div>
          {recent.error ? (
            <p className="field-hint">{recent.error}</p>
          ) : recentHere.length === 0 ? (
            <p className="field-hint">Aquí aparecerán tus resultados de {route.title.toLowerCase()}.</p>
          ) : (
            <div className="ws-recent-row">
              {recentHere.map((g) => (
                <button key={g.id} type="button" className={`ws-recent-item ${current?.id === g.id ? "on" : ""}`} onClick={() => setCurrent(g)} aria-label={`Ver ${g.title}`} title={`${g.title} · ${toolName(g.tool)}`}>
                  <GenerationThumb g={g} />
                </button>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
