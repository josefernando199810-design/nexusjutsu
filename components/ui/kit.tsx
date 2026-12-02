"use client";

// Piezas de interfaz reutilizables: controles segmentados, avisos, estados vacíos, diálogos y créditos.

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Icon, type IconName } from "./icons.tsx";
import { demoCredit, type DemoImage } from "../demo/images.ts";

export function Segmented<T extends string>({ label, value, options, onChange, size = "md", hideLabel = false }: {
  label: string; value: T; options: { value: T; label: string; hint?: string; disabled?: boolean }[];
  onChange: (value: T) => void; size?: "md" | "lg"; hideLabel?: boolean;
}) {
  const id = useId();
  return (
    <div className="field">
      <span id={id} className={hideLabel ? "sr-only" : "field-label"}>{label}</span>
      <div className={`segmented segmented-${size}`} role="radiogroup" aria-labelledby={id}>
        {options.map((o) => (
          <button
            key={o.value} type="button" role="radio" aria-checked={o.value === value} title={o.hint}
            className={o.value === value ? "on" : ""} disabled={o.disabled} onClick={() => onChange(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Toggle({ label, hint, checked, onChange, disabled }: {
  label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean;
}) {
  return (
    <label className="toggle-row">
      <span className="toggle-text"><strong>{label}</strong>{hint && <span>{hint}</span>}</span>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <i aria-hidden="true" />
    </label>
  );
}

export function Notice({ tone = "info", title, children, action }: {
  tone?: "info" | "warn" | "danger" | "ok"; title?: string; children?: ReactNode; action?: ReactNode;
}) {
  const icon: IconName = tone === "ok" ? "check" : tone === "info" ? "info" : "alert";
  return (
    <div className={`notice notice-${tone}`} role={tone === "danger" ? "alert" : "status"}>
      <Icon name={icon} size={20} />
      <div className="notice-body">
        {title && <strong>{title}</strong>}
        {children && <div>{children}</div>}
      </div>
      {action && <div className="notice-action">{action}</div>}
    </div>
  );
}

export function EmptyState({ icon, title, text, children, image }: {
  icon?: IconName; title: string; text?: ReactNode; children?: ReactNode; image?: DemoImage;
}) {
  return (
    <div className={`empty ${image ? "empty-image" : ""}`}>
      {image && (
        <div className="empty-art" aria-hidden="true">
          <img src={image.src} alt="" loading="lazy" decoding="async" />
        </div>
      )}
      <div className="empty-copy">
        {icon && <span className="empty-icon"><Icon name={icon} size={26} /></span>}
        <h3>{title}</h3>
        {text && <p>{text}</p>}
        {children && <div className="empty-actions">{children}</div>}
      </div>
    </div>
  );
}

export function Chip({ tone = "muted", children, dot = false }: { tone?: "ok" | "info" | "warn" | "danger" | "muted" | "brand"; children: ReactNode; dot?: boolean }) {
  return <span className={`chip chip-${tone}`}>{dot && <i aria-hidden="true" />}{children}</span>;
}

export function Bar({ value, label, tone = "brand" }: { value: number; label: string; tone?: "brand" | "ok" | "warn" | "danger" }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className={`bar bar-${tone}`} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v)}>
      <div style={{ transform: `scaleX(${v / 100})` }} />
    </div>
  );
}

export function LinkButton({ href, children, variant = "primary", size = "md", icon }: {
  href: string; children: ReactNode; variant?: "primary" | "ghost" | "quiet"; size?: "md" | "lg"; icon?: IconName;
}) {
  return (
    <Link href={href} className={`btn btn-${variant} btn-${size}`}>
      {children}{icon && <Icon name={icon} size={18} />}
    </Link>
  );
}

/** Diálogo modal nativo (<dialog>): gestiona el foco, Escape y el fondo. */
export function Dialog({ open, onClose, title, children, wide = false, className = "", closable = true }: {
  open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean; className?: string; closable?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);
  return (
    <dialog
      ref={ref} className={`dialog ${wide ? "dialog-wide" : ""} ${className}`} aria-labelledby={titleId}
      onClose={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onCancel={(e) => { if (e.target !== e.currentTarget) return; e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      {open && (
        <div className="dialog-inner">
          <header className="dialog-head">
            <h2 id={titleId}>{title}</h2>
            {closable && <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar"><Icon name="close" /></button>}
          </header>
          {children}
        </div>
      )}
    </dialog>
  );
}

export function ConfirmDialog({ open, title, text, confirmLabel, onConfirm, onClose, busy = false }: {
  open: boolean; title: string; text: ReactNode; confirmLabel: string; onConfirm: () => void; onClose: () => void; busy?: boolean;
}) {
  return (
    <Dialog open={open} onClose={onClose} title={title}>
      <div className="dialog-body"><p>{text}</p></div>
      <footer className="dialog-foot">
        <button type="button" className="btn btn-ghost" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn btn-danger" onClick={onConfirm} disabled={busy}>{busy ? "Un momento…" : confirmLabel}</button>
      </footer>
    </Dialog>
  );
}

/** Marca discreta para las imágenes de demostración, con el crédito accesible. */
export function DemoBadge({ image, align = "end" }: { image: DemoImage; align?: "start" | "end" }) {
  const [open, setOpen] = useState(false);
  const credit = demoCredit(image);
  const id = useId();
  return (
    <div className={`demo-badge demo-badge-${align}`}>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen((v) => !v); }}>
        <Icon name="info" size={14} />
        <span>Imagen ilustrativa · no generada por Nexusjutsu</span>
      </button>
      <div id={id} className="demo-credit" hidden={!open}>
        Foto de {credit.source} · <a href={credit.url} target="_blank" rel="noreferrer">origen</a> · <a href={credit.licenseUrl} target="_blank" rel="noreferrer">{credit.license}</a>
      </div>
    </div>
  );
}

export function PageHeader({ title, lead, actions }: { title: string; lead?: string; actions?: ReactNode }) {
  return (
    <header className="page-head">
      <div>
        <h1>{title}</h1>
        {lead && <p>{lead}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function Spinner({ label = "Cargando" }: { label?: string }) {
  return <span className="spinner" role="status" aria-label={label} />;
}
