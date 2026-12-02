"use client";

// Estructura de la aplicación: barra lateral contraíble, indicador de recursos y área de trabajo.

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { Generation, Settings } from "../../lib/contracts.ts";
import { api, useRemote } from "../ui/api.ts";
import { BrandMark, Icon, type IconName } from "../ui/icons.tsx";
import { isActiveStage } from "../ui/labels.ts";
import { AccountMenu, type Me } from "./AccountMenu.tsx";
import { ResourceMeter } from "./ResourceMeter.tsx";

// admin: solo se muestra a la administración (el proxy, además, devuelve a Inicio a un invitado que abra la página).
type NavItem = { href: string; label: string; icon: IconName; admin?: boolean };
const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: "Creación",
    items: [
      { href: "/", label: "Inicio", icon: "home" },
      { href: "/crear-imagen", label: "Crear imagen", icon: "image" },
      { href: "/crear-video", label: "Crear vídeo", icon: "video" },
      { href: "/control-movimiento", label: "Control de movimiento", icon: "motion" },
      { href: "/sustituir-personajes", label: "Sustituir personajes", icon: "swap" },
      { href: "/editar-imagen", label: "Editar imagen", icon: "editImage" },
      { href: "/editar-video", label: "Editar vídeo", icon: "editVideo" },
    ],
  },
  {
    group: "Biblioteca",
    items: [
      { href: "/biblioteca", label: "Mis generaciones", icon: "library" },
      { href: "/personajes", label: "Mis personajes", icon: "character" },
      { href: "/proyectos", label: "Mis proyectos", icon: "folder" },
    ],
  },
  {
    group: "Sistema",
    items: [
      { href: "/modelos", label: "Modelos de IA", icon: "chip", admin: true },
      { href: "/cola", label: "Cola de generación", icon: "queue" },
      { href: "/usuarios", label: "Usuarios", icon: "users", admin: true },
      { href: "/configuracion", label: "Configuración", icon: "settings", admin: true },
    ],
  },
];

const COLLAPSE_KEY = "nexusjutsu.sidebar.collapsed";
const ONBOARDING_CHECKED = "nexusjutsu.onboarding.checked";

function isCurrent(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "/";
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const bare = pathname === "/bienvenida" || pathname === "/entrar";
  const me = useRemote<Me>(bare ? null : "/api/auth/me");
  // Mientras no se sabe quién es, solo se muestra lo que puede ver cualquiera.
  const role = me.data?.principal.role ?? null;
  const queue = useRemote<Generation[]>(bare ? null : "/api/queue", 4000);
  const active = queue.data?.filter((g) => isActiveStage(g.stage)).length ?? 0;

  useEffect(() => {
    try { setCollapsed(localStorage.getItem(COLLAPSE_KEY) === "1"); } catch { /* almacenamiento no disponible */ }
  }, []);

  useEffect(() => { setDrawer(false); }, [pathname]);

  // El asistente inicial se abre solo si los ajustes dicen que no se ha completado, y solo para la administración.
  useEffect(() => {
    if (bare || role !== "admin") return;
    try { if (sessionStorage.getItem(ONBOARDING_CHECKED) === "1") return; } catch { /* sin almacenamiento */ }
    let alive = true;
    api.get<Settings>("/api/settings").then((s) => {
      if (!alive) return;
      try { sessionStorage.setItem(ONBOARDING_CHECKED, "1"); } catch { /* sin almacenamiento */ }
      if (s.onboardingDone === false) router.replace("/bienvenida");
    }).catch(() => { /* sin ajustes no se fuerza el asistente */ });
    return () => { alive = false; };
  }, [bare, role, router]);

  function toggle() {
    setCollapsed((v) => {
      const next = !v;
      try { localStorage.setItem(COLLAPSE_KEY, next ? "1" : "0"); } catch { /* sin almacenamiento */ }
      return next;
    });
  }

  if (bare) return <>{children}</>;

  return (
    <div className={`app ${collapsed ? "is-collapsed" : ""} ${drawer ? "drawer-open" : ""}`}>
      <a href="#contenido" className="skip-link">Saltar al contenido</a>
      <header className="mobile-bar">
        <button type="button" className="icon-btn" onClick={() => setDrawer(true)} aria-label="Abrir menú"><Icon name="menu" /></button>
        <Link href="/" className="wordmark"><BrandMark size={28} /><span>Nexusjutsu</span></Link>
      </header>
      <div className="scrim" onClick={() => setDrawer(false)} aria-hidden="true" />
      <aside className="sidebar" aria-label="Navegación principal">
        <div className="sidebar-top">
          <Link href="/" className="wordmark" aria-label="Nexusjutsu, inicio">
            <BrandMark size={34} />
            <span className="wordmark-text">Nexusjutsu</span>
          </Link>
          <button
            type="button" className="icon-btn collapse-btn" onClick={toggle}
            aria-label={collapsed ? "Expandir barra lateral" : "Contraer barra lateral"} aria-pressed={collapsed}
            title={collapsed ? "Expandir" : "Contraer"}
          >
            <Icon name="sidebar" />
          </button>
          <button type="button" className="icon-btn drawer-close" onClick={() => setDrawer(false)} aria-label="Cerrar menú"><Icon name="close" /></button>
        </div>
        <nav className="nav">
          {NAV.map((section) => ({ ...section, items: section.items.filter((item) => !item.admin || role === "admin") })).map((section) => (
            <div className="nav-group" key={section.group}>
              <h2 className="nav-heading">{section.group}</h2>
              <ul>
                {section.items.map((item) => {
                  const current = isCurrent(pathname, item.href);
                  const badge = item.href === "/cola" && active > 0 ? active : null;
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href} className={`nav-link ${current ? "is-current" : ""}`}
                        aria-current={current ? "page" : undefined} title={collapsed ? item.label : undefined}
                      >
                        <Icon name={item.icon} size={21} />
                        <span className="nav-label">{item.label}</span>
                        {badge !== null && <span className="nav-badge" aria-label={`${badge} trabajos activos`}>{badge}</span>}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
        {me.data && <AccountMenu me={me.data} collapsed={collapsed} onChanged={me.reload} />}
        <ResourceMeter collapsed={collapsed} />
      </aside>
      <main id="contenido" className="main" tabIndex={-1}>{children}</main>
    </div>
  );
}
