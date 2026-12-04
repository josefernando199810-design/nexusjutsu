import React from "react";
import { AbsoluteFill, Img, useCurrentFrame } from "remotion";
import { describirMovimiento, movimientoEn } from "../../lib/lab/secuencia/montaje/movimiento";
import type { PropsSecuencia } from "./tipos";

/**
 * Secuencia de fotos con Ken Burns, fundidos y subtítulos. Mismo reparto de tiempos que el render ffmpeg: la escena i empieza en
 * `inicioFotograma`, dura `fotogramas` y su fundido hacia la siguiente EMPIEZA en la frontera y dura `transicionFotogramas`
 * (la escena lleva esa «cola» extra). El movimiento sale de `describirMovimiento` (el mismo que usa zoompan).
 */
export const SecuenciaFotos: React.FC<PropsSecuencia> = (p) => {
  const frame = useCurrentFrame();
  const n = p.escenas.length;
  const tf = p.transicion === "corte" ? 0 : p.transicionFotogramas;
  const capas: React.ReactNode[] = [];
  let subtitulo = "";
  p.escenas.forEach((e, i) => {
    const local = frame - e.inicioFotograma;
    const largo = e.fotogramas + (i < n - 1 ? tf : 0);
    if (local >= 0 && local < e.fotogramas) subtitulo = e.subtitulo || subtitulo;
    if (local < 0 || local >= largo) return;
    let opacidad = 1;
    if (p.transicion === "fundido" && i > 0 && local < tf) opacidad = local / tf;
    if (p.transicion === "fundido-negro") {
      if (i > 0 && local < tf) opacidad = local < tf / 2 ? 0 : (local - tf / 2) / (tf / 2);
      if (i < n - 1 && local >= e.fotogramas) opacidad = Math.max(0, 1 - (local - e.fotogramas) / (tf / 2));
    }
    const prog = largo > 1 ? local / (largo - 1) : 0;
    const m = movimientoEn(describirMovimiento(p.movimiento, p.intensidad, i), prog);
    const tx = (p.ancho - p.ancho / m.z) * m.fx;
    const ty = (p.alto - p.alto / m.z) * m.fy;
    capas.push(
      <AbsoluteFill key={i} style={{ opacity: opacidad, overflow: "hidden" }}>
        <Img src={e.src} style={{ width: p.ancho, height: p.alto, transformOrigin: "0 0", transform: `scale(${m.z}) translate(${-tx}px, ${-ty}px)` }} />
      </AbsoluteFill>,
    );
  });
  const fuente = Math.max(14, Math.round(Math.min(p.ancho, p.alto) * 0.05));
  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      {capas}
      {subtitulo ? (
        <AbsoluteFill style={{ justifyContent: "flex-end", alignItems: "center", paddingBottom: Math.round(p.alto * 0.06), paddingLeft: Math.round(p.ancho * 0.06), paddingRight: Math.round(p.ancho * 0.06) }}>
          <div style={{ color: "#fff", fontFamily: "Arial, Helvetica, sans-serif", fontWeight: 700, fontSize: fuente, textAlign: "center", textShadow: `0 0 ${Math.max(2, fuente / 8)}px #000, 0 0 ${Math.max(2, fuente / 8)}px #000, 0 0 ${Math.max(2, fuente / 8)}px #000`, whiteSpace: "pre-wrap" }}>{subtitulo}</div>
        </AbsoluteFill>
      ) : null}
    </AbsoluteFill>
  );
};
