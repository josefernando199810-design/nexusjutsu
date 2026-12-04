import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { svgFotograma } from "../../lib/lab/motion/herramientas/doodle-dibujo";
import type { PropsDoodle } from "./tipos";

/** «Doodle 2D»: dibuja con Remotion exactamente el mismo SVG que usa el render con ffmpeg (un solo dibujo, dos motores). */
export const HistoriaDoodle: React.FC<PropsDoodle> = (p) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return <AbsoluteFill dangerouslySetInnerHTML={{ __html: svgFotograma(p.historia, frame / fps, p.ancho, p.alto) }} />;
};
