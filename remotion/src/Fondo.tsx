import React from "react";
import { AbsoluteFill } from "remotion";
import type { PropsBase } from "./tipos";

export const FUENTE = '"DejaVu Sans", "Liberation Sans", Arial, Helvetica, sans-serif';

export const Fondo: React.FC<Pick<PropsBase, "fondoDesde" | "fondoHasta">> = ({ fondoDesde, fondoHasta }) => (
  <AbsoluteFill style={{ background: `linear-gradient(180deg, ${fondoDesde}, ${fondoHasta})` }} />
);
