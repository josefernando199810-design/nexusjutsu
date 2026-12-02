"use client";

// Mis generaciones: galería tipo mosaico con filtros, búsqueda, densidad de columnas y visor a pantalla completa.

import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { CatalogItem, Generation, Project } from "../../lib/contracts.ts";
import { api, errorText, useRemote } from "../ui/api.ts";
import { Icon } from "../ui/icons.tsx";
import { EmptyState, LinkButton, Notice, PageHeader, Segmented } from "../ui/kit.tsx";
import { STAGE_LABEL, formatDate, toolName } from "../ui/labels.ts";
import { GenerationThumb, mediaKind } from "./media.tsx";
import { Viewer } from "./Viewer.tsx";

type Filter = "all" | "image" | "video" | "favorites" | "failed";
type Density = "2" | "3" | "4" | "5";
const DENSITY_KEY = "nexusjutsu.library.density";

export function Library() {
  const params = useSearchParams();
  const router = useRouter();
  const gens = useRemote<Generation[]>("/api/generations?limit=500");
  const projects = useRemote<Project[]>("/api/projects");
  const catalog = useRemote<CatalogItem[]>("/api/catalog");

  const [filter, setFilter] = useState<Filter>("all");
  const [tool, setTool] = useState("");
  const [model, setModel] = useState("");
  const [query, setQuery] = useState("");
  const [density, setDensity] = useState<Density>("4");
  const [items, setItems] = useState<Generation[]>([]);
  const [openId, setOpenId] = useState<string | null>(params.get("abrir"));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { if (gens.data) setItems(gens.data); }, [gens.data]);
  useEffect(() => {
    try { const d = localStorage.getItem(DENSITY_KEY); if (d === "2" || d === "3" || d === "4" || d === "5") setDensity(d); } catch { /* sin almacenamiento */ }
  }, []);

  const modelName = (id: string | null) => (id ? catalog.data?.find((m) => m.id === id)?.name ?? id : "");
  const toolsInUse = useMemo(() => [...new Set(items.map((g) => g.tool))], [items]);
  const modelsInUse = useMemo(() => [...new Set(items.map((g) => g.modelId).filter((m): m is string => !!m))], [items]);

  const visible = items.filter((g) => {
    if (filter === "image" && mediaKind(g) !== "image") return false;
    if (filter === "video" && mediaKind(g) !== "video") return false;
    if (filter === "favorites" && !g.favorite) return false;
    if (filter === "failed" && g.stage !== "failed") return false;
    if (tool && g.tool !== tool) return false;
    if (model && g.modelId !== model) return false;
    const q = query.trim().toLowerCase();
    if (q && !`${g.title} ${g.prompt ?? ""}`.toLowerCase().includes(q)) return false;
    return true;
  });

  function update(g: Generation) { setItems((list) => list.map((x) => (x.id === g.id ? g : x))); }
  function remove(id: string) { setItems((list) => list.filter((x) => x.id !== id)); setOpenId(null); }

  async function toggleFavorite(g: Generation) {
    setError(null);
    try { update(await api.patch<Generation>(`/api/generations/${encodeURIComponent(g.id)}`, { favorite: !g.favorite })); }
    catch (err) { setError(errorText(err)); }
  }

  function close() {
    setOpenId(null);
    if (params.get("abrir")) router.replace("/biblioteca", { scroll: false });
  }

  const open = openId ? items.find((g) => g.id === openId) ?? null : null;
  const index = open ? visible.findIndex((g) => g.id === open.id) : -1;

  return (
    <div className="page">
      <PageHeader title="Mis generaciones" lead="Todo lo que has creado, guardado en tu computadora." actions={<LinkButton href="/crear-imagen" icon="sparkles">Crear algo nuevo</LinkButton>} />

      <div className="lib-toolbar">
        <Segmented
          label="Mostrar" hideLabel value={filter} onChange={setFilter}
          options={[{ value: "all", label: "Todo" }, { value: "image", label: "Imágenes" }, { value: "video", label: "Vídeos" }, { value: "favorites", label: "Favoritos" }, { value: "failed", label: "Fallidas" }]}
        />
        <div className="lib-filters">
          <label className="search">
            <Icon name="search" size={18} />
            <span className="sr-only">Buscar</span>
            <input className="input" type="search" placeholder="Buscar por título o instrucciones" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <label>
            <span className="sr-only">Herramienta</span>
            <select className="select" value={tool} onChange={(e) => setTool(e.target.value)}>
              <option value="">Todas las herramientas</option>
              {toolsInUse.map((t) => <option key={t} value={t}>{toolName(t)}</option>)}
            </select>
          </label>
          <label>
            <span className="sr-only">Modelo</span>
            <select className="select" value={model} onChange={(e) => setModel(e.target.value)}>
              <option value="">Todos los modelos</option>
              {modelsInUse.map((m) => <option key={m} value={m}>{modelName(m)}</option>)}
            </select>
          </label>
          <Segmented
            label="Columnas" hideLabel value={density}
            onChange={(d) => { setDensity(d); try { localStorage.setItem(DENSITY_KEY, d); } catch { /* sin almacenamiento */ } }}
            options={(["2", "3", "4", "5"] as Density[]).map((d) => ({ value: d, label: `${d} col.`, hint: `${d} columnas` }))}
          />
        </div>
      </div>

      {error && <Notice tone="danger">{error}</Notice>}

      {gens.loading && !gens.data && !gens.error ? (
        <div className={`masonry cols-${density}`} aria-busy="true">
          {[340, 220, 280, 400, 260, 320, 240, 300].map((h, i) => <div key={i} className="skeleton" style={{ height: h }} />)}
        </div>
      ) : gens.error && !gens.data ? (
        <EmptyState icon="library" title="La biblioteca todavía no está disponible" text={gens.error}>
          <button type="button" className="btn btn-ghost" onClick={gens.reload}><Icon name="refresh" size={18} />Reintentar</button>
        </EmptyState>
      ) : items.length === 0 ? (
        <EmptyState icon="sparkles" title="Tu biblioteca está vacía" text="Cada imagen y vídeo que generes se guardará aquí automáticamente.">
          <LinkButton href="/crear-imagen" icon="arrowRight">Crear una imagen</LinkButton>
          <LinkButton href="/crear-video" variant="ghost">Crear un vídeo</LinkButton>
        </EmptyState>
      ) : visible.length === 0 ? (
        <EmptyState icon="search" title="Nada coincide con estos filtros" text="Prueba con otra búsqueda o muestra todo.">
          <button type="button" className="btn btn-ghost" onClick={() => { setFilter("all"); setTool(""); setModel(""); setQuery(""); }}>Quitar filtros</button>
        </EmptyState>
      ) : (
        <div className={`masonry cols-${density}`}>
          {visible.map((g, i) => (
            <article key={g.id} className={`tile ${g.stage === "failed" ? "is-failed" : ""}`}>
              <button type="button" className="tile-open" onClick={() => setOpenId(g.id)} aria-label={`Abrir ${g.title}`}>
                <GenerationThumb g={g} hoverPlay eager={i < 8} />
              </button>
              {mediaKind(g) === "video" && <span className="tile-kind" aria-hidden="true"><Icon name="play" size={12} /></span>}
              <div className="tile-overlay">
                <div className="tile-text">
                  <strong>{g.title}</strong>
                  <span>{g.stage === "completed" ? `${toolName(g.tool)} · ${formatDate(g.createdAt)}` : STAGE_LABEL[g.stage]}</span>
                </div>
                <button
                  type="button" className={`icon-btn tile-fav ${g.favorite ? "is-on" : ""}`} onClick={() => toggleFavorite(g)}
                  aria-pressed={g.favorite} aria-label={g.favorite ? "Quitar de favoritos" : "Añadir a favoritos"}
                >
                  <Icon name={g.favorite ? "starFilled" : "star"} size={20} />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      <Viewer
        generation={open} projects={projects.data ?? []} modelName={modelName}
        onClose={close} onChange={update} onDelete={remove}
        onPrev={index > 0 ? () => setOpenId(visible[index - 1].id) : null}
        onNext={index >= 0 && index < visible.length - 1 ? () => setOpenId(visible[index + 1].id) : null}
      />
    </div>
  );
}
