import React from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { Fondo, FUENTE } from "./Fondo";
import type { PropsTitulo } from "./tipos";

/** Tipografía cinética: cada palabra entra con un resorte, se mantiene y sale con fundido; al compás de `bpm`. */
export const TituloTipografico: React.FC<PropsTitulo> = (p) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const n = Math.max(1, p.palabras.length);
  const intervalo = Math.max(1, Math.round((fps * 60 * p.palabrasPorPulso) / Math.max(1, p.bpm)));
  const indice = Math.min(n - 1, Math.floor(frame / intervalo));
  const local = frame - indice * intervalo;
  const entra = spring({ frame: local, fps, config: { damping: 12, stiffness: 140, mass: 0.7 } });
  const esUltima = indice === n - 1;
  const fin = esUltima ? durationInFrames : (indice + 1) * intervalo;
  const sale = interpolate(frame, [fin - 5, fin], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const opacidad = (esUltima ? 1 : sale) * interpolate(local, [0, 4], [0, 1], { extrapolateRight: "clamp" });
  const palabra = p.palabras[indice] ?? "";
  const base = Math.min(p.ancho, p.alto);
  const tamano = Math.round(base / (palabra.length > 14 ? 9 : 6.5));
  return (
    <AbsoluteFill>
      <Fondo fondoDesde={p.fondoDesde} fondoHasta={p.fondoHasta} />
      <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", padding: base * 0.08 }}>
        <div
          style={{
            fontFamily: FUENTE, fontWeight: 800, fontSize: tamano, color: p.colorTexto, textAlign: "center", lineHeight: 1.15,
            opacity: opacidad, transform: `scale(${0.6 + 0.4 * entra}) translateY(${(1 - entra) * base * 0.06}px)`,
            textShadow: `0 ${Math.round(base / 160)}px ${Math.round(base / 60)}px rgba(0,0,0,0.45)`,
          }}
        >
          {palabra}
        </div>
        <div style={{ marginTop: base * 0.04, height: Math.max(4, Math.round(base / 120)), width: `${((indice + entra) / n) * 60}%`, background: p.colorAcento, borderRadius: 99 }} />
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
