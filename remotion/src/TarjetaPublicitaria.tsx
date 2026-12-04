import React from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { Fondo, FUENTE } from "./Fondo";
import type { PropsTarjeta } from "./tipos";

/** Tarjeta publicitaria por capas: marca, producto, oferta, precio (con el anterior tachado) y llamada a la acción. */
export const TarjetaPublicitaria: React.FC<PropsTarjeta> = (p) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const base = Math.min(p.ancho, p.alto);
  const aparece = (retardoSec: number) => spring({ frame: frame - Math.round(retardoSec * fps), fps, config: { damping: 14, stiffness: 120 } });
  const capa = (retardoSec: number): React.CSSProperties => {
    const s = aparece(retardoSec);
    return { opacity: interpolate(s, [0, 1], [0, 1], { extrapolateRight: "clamp" }), transform: `translateY(${(1 - s) * base * 0.05}px)` };
  };
  const texto: React.CSSProperties = { fontFamily: FUENTE, color: p.colorTexto, textAlign: "center", margin: 0 };
  const pulso = 1 + 0.04 * Math.sin((frame / fps) * Math.PI * 2);
  return (
    <AbsoluteFill>
      <Fondo fondoDesde={p.fondoDesde} fondoHasta={p.fondoHasta} />
      <div style={{ position: "absolute", width: base * 0.9, height: base * 0.9, borderRadius: "50%", background: p.colorAcento, opacity: 0.12, right: -base * 0.25, top: -base * 0.2, transform: `scale(${pulso})` }} />
      <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", gap: base * 0.035, padding: base * 0.09 }}>
        <p style={{ ...texto, ...capa(0), fontSize: base / 17, letterSpacing: base / 120, textTransform: "uppercase", color: p.colorAcento, fontWeight: 700 }}>{p.marca}</p>
        <h1 style={{ ...texto, ...capa(0.25), fontSize: base / 8, fontWeight: 800, lineHeight: 1.1 }}>{p.producto}</h1>
        {p.eslogan ? <p style={{ ...texto, ...capa(0.5), fontSize: base / 20 }}>{p.eslogan}</p> : null}
        {p.oferta ? <p style={{ ...texto, ...capa(0.75), fontSize: base / 18, fontWeight: 700, color: p.colorAcento }}>{p.oferta}</p> : null}
        {p.precio ? (
          <div style={{ ...capa(1), display: "flex", alignItems: "baseline", gap: base * 0.025 }}>
            {p.precioAnterior ? <span style={{ ...texto, fontSize: base / 20, textDecoration: "line-through", opacity: 0.7 }}>{p.precioAnterior}</span> : null}
            <span style={{ ...texto, fontSize: base / 9, fontWeight: 800 }}>{p.precio}</span>
          </div>
        ) : null}
        <div style={{ ...capa(1.3), background: p.colorAcento, color: p.fondoDesde, fontFamily: FUENTE, fontWeight: 800, fontSize: base / 20, padding: `${base * 0.02}px ${base * 0.05}px`, borderRadius: base * 0.04, transform: `${capa(1.3).transform} scale(${pulso})` }}>
          {p.cta}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
