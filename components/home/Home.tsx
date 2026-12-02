"use client";

// Portada: héroe cinematográfico, herramientas populares, modelos destacados y generaciones recientes (datos reales).

import Link from "next/link";
import type { CatalogItem, Generation } from "../../lib/contracts.ts";
import { useRemote } from "../ui/api.ts";
import { Chip, EmptyState, LinkButton, Notice } from "../ui/kit.tsx";
import { Icon } from "../ui/icons.tsx";
import { COMPAT_ORDER, COMPAT_SHORT, COMPAT_TONE, INSTALL_LABEL, formatDate, toolName } from "../ui/labels.ts";
import { WORKSPACES, type WorkspaceKind } from "../workspace/routes.ts";
import { GenerationThumb } from "../library/media.tsx";
import { HeroCarousel } from "./HeroCarousel.tsx";
import { ModelArt } from "../models/ModelArt.tsx";

const POPULAR: { kind: WorkspaceKind; blurb: string; area: string }[] = [
  { kind: "sustituir-personajes", blurb: "Pon a tu personaje en cualquier vídeo", area: "a" },
  { kind: "control-movimiento", blurb: "Haz que tu foto baile", area: "b" },
  { kind: "crear-video", blurb: "De una idea a un plano en movimiento", area: "c" },
  { kind: "crear-imagen", blurb: "Imágenes a partir de una descripción", area: "d" },
  { kind: "editar-imagen", blurb: "Ropa, fondo, luz y detalles", area: "e" },
  { kind: "editar-video", blurb: "Escenario, duración y calidad", area: "f" },
];

function PopularTools() {
  return (
    <section className="section" aria-labelledby="popular-title">
      <div className="section-head">
        <h2 id="popular-title">Herramientas populares</h2>
        <p className="section-note"><Icon name="info" size={16} />Imágenes ilustrativas · no generadas por Nexusjutsu · <Link href="/configuracion?seccion=acerca">Créditos</Link></p>
      </div>
      <div className="bento">
        {POPULAR.map((p, i) => {
          const ws = WORKSPACES[p.kind];
          return (
            <article key={p.kind} className={`tool-card area-${p.area}`}>
              <img src={ws.image.src} alt="" width={ws.image.width} height={ws.image.height} loading={i < 2 ? "eager" : "lazy"} decoding="async" />
              <div className="tool-card-copy">
                <h3><Link href={ws.href} className="stretched">{ws.title}</Link></h3>
                <p>{p.blurb}</p>
              </div>
              <span className="tool-card-go" aria-hidden="true"><Icon name="arrowRight" size={20} /></span>
            </article>
          );
        })}
      </div>
    </section>
  );
}

function FeaturedModels() {
  const { data, error, loading } = useRemote<CatalogItem[]>("/api/catalog");
  const items = (data ?? [])
    .filter((m) => m.allowedInRegion)
    .sort((a, b) => COMPAT_ORDER.indexOf(a.compatibility) - COMPAT_ORDER.indexOf(b.compatibility) || b.quality - a.quality)
    .slice(0, 4);
  return (
    <section className="section" aria-labelledby="models-title">
      <div className="section-head">
        <h2 id="models-title">Modelos destacados</h2>
        <Link href="/modelos" className="section-link">Ver todos los modelos<Icon name="arrowRight" size={16} /></Link>
      </div>
      {loading && !data && !error ? (
        <div className="model-strip" aria-busy="true">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton model-skeleton" />)}</div>
      ) : error ? (
        <Notice tone="info" title="El catálogo de modelos aún no está disponible" action={<LinkButton href="/modelos" variant="ghost">Abrir Modelos de IA</LinkButton>}>{error}</Notice>
      ) : items.length === 0 ? (
        <Notice tone="info" title="No hay modelos en el catálogo">Cuando el catálogo tenga modelos aparecerán aquí, ordenados según tu equipo.</Notice>
      ) : (
        <div className="model-strip">
          {items.map((m) => (
            <Link key={m.id} href={`/modelos?modelo=${encodeURIComponent(m.id)}`} className="model-tile">
              <ModelArt model={m} />
              <div className="model-tile-body">
                <div className="model-tile-name"><h3>{m.name}</h3><span>{m.vendor}</span></div>
                <p>{m.tasks.slice(0, 2).map(toolName).join(" · ")}</p>
                <div className="model-tile-chips">
                  <Chip tone={COMPAT_TONE[m.compatibility]} dot>{COMPAT_SHORT[m.compatibility]}</Chip>
                  <Chip tone={m.install.state === "installed" ? "ok" : "muted"}>{INSTALL_LABEL[m.install.state]}</Chip>
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}

function RecentGenerations() {
  const { data, error, loading } = useRemote<Generation[]>("/api/generations?limit=8");
  const items = (data ?? []).slice(0, 8);
  return (
    <section className="section" aria-labelledby="recent-title">
      <div className="section-head">
        <h2 id="recent-title">Generaciones recientes</h2>
        {items.length > 0 && <Link href="/biblioteca" className="section-link">Abrir Mis generaciones<Icon name="arrowRight" size={16} /></Link>}
      </div>
      {loading && !data && !error ? (
        <div className="recent-grid" aria-busy="true">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton recent-skeleton" />)}</div>
      ) : items.length === 0 ? (
        <EmptyState
          icon="sparkles" title={error ? "Tu biblioteca todavía no está disponible" : "Aún no has creado nada"}
          text={error ? `${error} Cuando lo esté, aquí verás tus últimas creaciones.` : "Tus imágenes y vídeos aparecerán aquí en cuanto termine tu primera generación."}
        >
          <LinkButton href="/crear-imagen" icon="arrowRight">Crear una imagen</LinkButton>
          <LinkButton href="/crear-video" variant="ghost">Crear un vídeo</LinkButton>
        </EmptyState>
      ) : (
        <div className="recent-grid">
          {items.map((g, i) => (
            <Link key={g.id} href={`/biblioteca?abrir=${encodeURIComponent(g.id)}`} className="recent-card">
              <div className="recent-media"><GenerationThumb g={g} hoverPlay eager={i < 4} /></div>
              <div className="recent-meta"><strong>{g.title}</strong><span>{toolName(g.tool)} · {formatDate(g.createdAt)}</span></div>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}

export function Home() {
  return (
    <div className="home">
      <HeroCarousel />
      <div className="page home-body">
        <PopularTools />
        <FeaturedModels />
        <RecentGenerations />
      </div>
    </div>
  );
}
