"use client";

// Modelos de IA: catálogo real con compatibilidad, licencia, estado de instalación y descargas en vivo.

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { CatalogItem, Compatibility, DownloadInfo, Settings, ToolId } from "../../lib/contracts.ts";
import { api, errorText, useRemote } from "../ui/api.ts";
import { Icon } from "../ui/icons.tsx";
import { Bar, Chip, ConfirmDialog, EmptyState, Notice, PageHeader } from "../ui/kit.tsx";
import {
  COMPAT_LABEL, COMPAT_ORDER, COMPAT_TONE, DOWNLOAD_LABEL, INSTALL_LABEL, REGION_LABEL, TOOL_NAME,
  formatBytes, formatMB, licenseUse, percent, toolName,
} from "../ui/labels.ts";
import { routeForTool } from "../workspace/routes.ts";
import { ModelArt } from "./ModelArt.tsx";

type TaskFilter = "" | "image" | "video" | ToolId;
const IMAGE_TOOLS = Object.keys(TOOL_NAME).filter((t) => t.startsWith("image") || t === "text-to-image") as ToolId[];

function size(m: CatalogItem) { return m.files.reduce((s, f) => s + f.sizeBytes, 0); }

/** Página en Hugging Face del primer repo del modelo (sale de la URL de sus archivos). */
function repoUrl(m: CatalogItem) {
  const [owner, repo] = new URL(m.files[0]?.url ?? "https://huggingface.co").pathname.split("/").filter(Boolean);
  return owner && repo ? `https://huggingface.co/${owner}/${repo}` : "https://huggingface.co";
}

function Rating({ label, value }: { label: string; value: number }) {
  return (
    <div className="rating" aria-label={`${label}: ${value} de 5`}>
      <span>{label}</span>
      <span className="rating-steps" aria-hidden="true">{[1, 2, 3, 4, 5].map((i) => <i key={i} className={i <= value ? "on" : ""} />)}</span>
    </div>
  );
}

function ModelCard({ m, dl, region, highlighted, onAction, busy }: {
  m: CatalogItem; dl: DownloadInfo | undefined; region: Settings["region"] | null; highlighted: boolean;
  onAction: (m: CatalogItem, action: "download" | "pause" | "resume" | "cancel" | "verify" | "uninstall" | "use") => void; busy: boolean;
}) {
  const st = m.install.state;
  const done = dl ? dl.downloadedBytes : m.install.downloadedBytes;
  const total = dl ? dl.totalBytes : m.install.totalBytes || size(m);
  const lic = m.license;
  return (
    <article className={`model-card ${highlighted ? "is-highlight" : ""}`} id={`modelo-${m.id}`}>
      <ModelArt model={m} large />
      <div className="model-card-body">
        <header className="model-card-head">
          <div><h2>{m.name}</h2><span>{m.vendor} · {m.family}</span></div>
          <Chip tone={st === "installed" ? "ok" : st === "damaged" || st === "blocked-license" ? "danger" : st === "not-installed" ? "muted" : "info"} dot>{INSTALL_LABEL[st]}</Chip>
        </header>
        <p className="model-desc">{m.description}</p>
        <div className="model-tasks">{m.tasks.map((t) => <span key={t} className="task-tag">{toolName(t)}</span>)}</div>

        <div className={`compat compat-${COMPAT_TONE[m.compatibility]}`}>
          <strong>{COMPAT_LABEL[m.compatibility]}</strong>
          <span>{m.compatibilityReason}</span>
        </div>

        <div className="model-specs">
          <Rating label="Calidad" value={m.quality} />
          <Rating label="Velocidad" value={m.speed} />
          <dl>
            <div><dt>Tamaño</dt><dd>{formatBytes(size(m))}</dd></div>
            <div><dt>Memoria de vídeo</dt><dd>{formatMB(m.vramMinMB)} mín. · {formatMB(m.vramRecMB)} rec.</dd></div>
            <div><dt>Memoria RAM</dt><dd>{formatMB(m.ramMinMB)} mín.</dd></div>
          </dl>
        </div>

        <div className="license">
          <div className="license-head"><Icon name="shield" size={18} /><a href={lic.url} target="_blank" rel="noreferrer">{lic.name}<Icon name="external" size={14} /></a></div>
          <p>{licenseUse(lic)}{lic.commercialNote ? `. ${lic.commercialNote}` : ""}</p>
          {lic.excludedRegions.length > 0 && (
            <p className={`license-regions ${!m.allowedInRegion ? "is-blocked" : ""}`}>
              <Icon name="alert" size={16} />
              {m.allowedInRegion
                ? `La licencia excluye: ${lic.excludedRegions.map((r) => REGION_LABEL[r]).join(", ")}.`
                : `No se puede usar en tu región${region ? ` (${REGION_LABEL[region]})` : ""}: la licencia excluye ${lic.excludedRegions.map((r) => REGION_LABEL[r]).join(", ")}.`}
            </p>
          )}
        </div>

        {m.gated && st !== "installed" && (
          <div className="model-gated">
            <Icon name="shield" size={18} />
            <div>
              <strong>Requiere aceptar la licencia en Hugging Face</strong>
              <span>Abre <a href={repoUrl(m)} target="_blank" rel="noreferrer">el repositorio del modelo<Icon name="external" size={14} /></a>, acepta las condiciones con tu cuenta y guarda tu token en Configuración.{m.needsToken ? "" : " Ya tienes un token guardado."}</span>
              {m.needsToken && <Link className="btn btn-ghost" href="/configuracion?seccion=cuentas"><Icon name="settings" size={16} />Añadir mi token</Link>}
            </div>
          </div>
        )}
        {(st === "downloading" || st === "paused" || st === "verifying") && (
          <div className="model-progress">
            <Bar value={percent(done, total)} label={`Descarga de ${m.name}`} tone={st === "paused" ? "warn" : "brand"} />
            <div className="model-progress-row tabular">
              <span>{dl ? DOWNLOAD_LABEL[dl.state] : INSTALL_LABEL[st]} · {formatBytes(done)} de {formatBytes(total)}</span>
              <span>{dl?.bytesPerSec ? `${formatBytes(dl.bytesPerSec)}/s` : `${Math.round(percent(done, total))} %`}</span>
            </div>
          </div>
        )}
        {(m.install.error || dl?.error) && <p className="field-error">{dl?.error ?? m.install.error}</p>}

        <div className="model-actions">
          {st === "not-installed" && <button type="button" className="btn btn-primary" disabled={busy || !m.allowedInRegion || m.compatibility === "incompatible"} onClick={() => onAction(m, "download")}><Icon name="download" size={18} />Descargar</button>}
          {st === "downloading" && <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => onAction(m, "pause")}><Icon name="pause" size={16} />Pausar</button>}
          {st === "paused" && <button type="button" className="btn btn-primary" disabled={busy} onClick={() => onAction(m, "resume")}><Icon name="play" size={16} />Reanudar</button>}
          {(st === "downloading" || st === "paused") && <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => onAction(m, "cancel")}>Cancelar</button>}
          {st === "damaged" && <button type="button" className="btn btn-primary" disabled={busy} onClick={() => onAction(m, "download")}><Icon name="refresh" size={18} />Reparar</button>}
          {st === "installed" && <button type="button" className="btn btn-primary" onClick={() => onAction(m, "use")}><Icon name="sparkles" size={18} />Usar modelo</button>}
          {st === "installed" && <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => onAction(m, "verify")}><Icon name="check" size={18} />Comprobar archivos</button>}
          {(st === "installed" || st === "damaged") && <button type="button" className="btn btn-quiet btn-danger-text" disabled={busy} onClick={() => onAction(m, "uninstall")}><Icon name="trash" size={18} />Desinstalar</button>}
          {st === "blocked-license" && <p className="field-hint">La licencia de este modelo no permite instalarlo con tu configuración de región.</p>}
        </div>
      </div>
    </article>
  );
}

export function Models() {
  const params = useSearchParams();
  const router = useRouter();
  const catalog = useRemote<CatalogItem[]>("/api/catalog");
  const settings = useRemote<Settings>("/api/settings");
  const items = catalog.data ?? [];
  const active = items.some((m) => m.install.state === "downloading" || m.install.state === "verifying");
  const downloads = useRemote<DownloadInfo[]>(active ? "/api/downloads" : null, 1000);
  const reloadCatalog = catalog.reload;
  const wasActive = useRef(false);
  useEffect(() => {
    if (wasActive.current && !active) reloadCatalog(); // al terminar una descarga se relee el estado real
    wasActive.current = active;
  }, [active, reloadCatalog]);
  const finished = downloads.data?.filter((d) => d.state === "done" || d.state === "failed").map((d) => d.modelId).join(",") ?? "";
  useEffect(() => { if (finished) reloadCatalog(); }, [finished, reloadCatalog]);

  const [compat, setCompat] = useState<Compatibility | "">("");
  const [task, setTask] = useState<TaskFilter>("");
  const [query, setQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uninstall, setUninstall] = useState<CatalogItem | null>(null);
  const highlight = params.get("modelo");

  const counts = useMemo(() => {
    const c = Object.fromEntries(COMPAT_ORDER.map((k) => [k, 0])) as Record<Compatibility, number>;
    for (const m of items) c[m.compatibility]++;
    return c;
  }, [items]);
  const tasksInUse = useMemo(() => [...new Set(items.flatMap((m) => m.tasks))], [items]);

  const visible = items
    .filter((m) => !compat || m.compatibility === compat)
    .filter((m) => !task || (task === "image" ? m.tasks.some((t) => IMAGE_TOOLS.includes(t)) : task === "video" ? m.tasks.some((t) => !IMAGE_TOOLS.includes(t)) : m.tasks.includes(task)))
    .filter((m) => { const q = query.trim().toLowerCase(); return !q || `${m.name} ${m.vendor} ${m.family} ${m.description}`.toLowerCase().includes(q); })
    .sort((a, b) => COMPAT_ORDER.indexOf(a.compatibility) - COMPAT_ORDER.indexOf(b.compatibility) || a.name.localeCompare(b.name));

  async function act(m: CatalogItem, action: "download" | "pause" | "resume" | "cancel" | "verify" | "uninstall" | "use") {
    if (action === "use") { router.push(routeForTool(m.tasks[0] ?? "")); return; }
    if (action === "uninstall") { setUninstall(m); return; }
    setBusyId(m.id); setError(null);
    try { await api.post<CatalogItem>(`/api/catalog/${encodeURIComponent(m.id)}/${action}`); catalog.reload(); }
    catch (err) { setError(`${m.name}: ${errorText(err)}`); }
    finally { setBusyId(null); }
  }

  return (
    <div className="page">
      <PageHeader title="Modelos de IA" lead="Los modelos se descargan una vez y funcionan en tu computadora, sin conexión." />

      <div className="models-toolbar">
        <div className="compat-filter" role="radiogroup" aria-label="Compatibilidad con tu equipo">
          <button type="button" role="radio" aria-checked={compat === ""} className={compat === "" ? "on" : ""} onClick={() => setCompat("")}>Todos<span>{items.length}</span></button>
          {COMPAT_ORDER.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={compat === c} className={compat === c ? "on" : ""} onClick={() => setCompat(c)}>
              <i className={`dot-${COMPAT_TONE[c]}`} aria-hidden="true" />{COMPAT_LABEL[c]}<span>{counts[c]}</span>
            </button>
          ))}
        </div>
        <div className="toolbar">
          <label className="search">
            <Icon name="search" size={18} />
            <span className="sr-only">Buscar modelos</span>
            <input className="input" type="search" placeholder="Buscar por nombre o fabricante" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <label>
            <span className="sr-only">Tarea</span>
            <select className="select" value={task} onChange={(e) => setTask(e.target.value as TaskFilter)}>
              <option value="">Todas las tareas</option>
              <option value="image">Imagen</option>
              <option value="video">Vídeo</option>
              {tasksInUse.map((t) => <option key={t} value={t}>{toolName(t)}</option>)}
            </select>
          </label>
        </div>
      </div>

      {error && <Notice tone="danger">{error}</Notice>}

      {catalog.loading && !catalog.data && !catalog.error ? (
        <div className="model-grid" aria-busy="true">{[0, 1, 2].map((i) => <div key={i} className="skeleton" style={{ height: 620 }} />)}</div>
      ) : catalog.error && !catalog.data ? (
        <EmptyState icon="chip" title="El catálogo de modelos todavía no está disponible" text={catalog.error}>
          <button type="button" className="btn btn-ghost" onClick={catalog.reload}><Icon name="refresh" size={18} />Reintentar</button>
        </EmptyState>
      ) : items.length === 0 ? (
        <EmptyState icon="chip" title="El catálogo está vacío" text="No hay modelos disponibles en esta versión de Nexusjutsu." />
      ) : visible.length === 0 ? (
        <EmptyState icon="search" title="Ningún modelo coincide" text="Cambia los filtros o la búsqueda.">
          <button type="button" className="btn btn-ghost" onClick={() => { setCompat(""); setTask(""); setQuery(""); }}>Quitar filtros</button>
        </EmptyState>
      ) : (
        <div className="model-grid">
          {visible.map((m) => (
            <ModelCard
              key={m.id} m={m} dl={downloads.data?.find((d) => d.modelId === m.id)} region={settings.data?.region ?? null}
              highlighted={highlight === m.id} onAction={act} busy={busyId === m.id}
            />
          ))}
        </div>
      )}

      <ConfirmDialog
        open={!!uninstall} title={`¿Desinstalar ${uninstall?.name ?? ""}?`} busy={busyId === uninstall?.id} confirmLabel="Desinstalar"
        text={`Se liberarán ${uninstall ? formatBytes(size(uninstall)) : ""} de tu disco. Las herramientas que lo usan dejarán de funcionar hasta que lo vuelvas a descargar.`}
        onClose={() => setUninstall(null)}
        onConfirm={async () => {
          const m = uninstall;
          if (!m) return;
          setBusyId(m.id); setError(null);
          try { await api.del<CatalogItem>(`/api/catalog/${encodeURIComponent(m.id)}`); catalog.reload(); }
          catch (err) { setError(`${m.name}: ${errorText(err)}`); }
          finally { setBusyId(null); setUninstall(null); }
        }}
      />
    </div>
  );
}
