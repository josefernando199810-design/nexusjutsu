import React from "react";
import { Composition } from "remotion";
import { TituloTipografico } from "./TituloTipografico";
import { TarjetaPublicitaria } from "./TarjetaPublicitaria";
import type { PropsTarjeta, PropsTitulo } from "./tipos";

const base = { ancho: 540, alto: 960, fps: 30, duracionSec: 4, fondoDesde: "#0B0B2B", fondoHasta: "#3A0CA3", colorTexto: "#FFFFFF", colorAcento: "#00F5D4" };

const titulo: PropsTitulo = { ...base, palabras: ["Hola", "Nexusjutsu"], bpm: 120, palabrasPorPulso: 2 };
const tarjeta: PropsTarjeta = { ...base, marca: "Marca", producto: "Producto", eslogan: "", oferta: "", precio: "", precioAnterior: "", cta: "Compra ya" };

// Dimensiones, fps y duración salen de las props (calculateMetadata): el adaptador las fija según el formato pedido.
const metadatos = ({ props }: { props: { ancho: number; alto: number; fps: number; duracionSec: number } }) => ({
  width: props.ancho, height: props.alto, fps: props.fps, durationInFrames: Math.max(1, Math.round(props.duracionSec * props.fps)),
});

export const Raiz: React.FC = () => (
  <>
    <Composition id="TituloTipografico" component={TituloTipografico} width={base.ancho} height={base.alto} fps={base.fps} durationInFrames={120} defaultProps={titulo} calculateMetadata={metadatos} />
    <Composition id="TarjetaPublicitaria" component={TarjetaPublicitaria} width={base.ancho} height={base.alto} fps={base.fps} durationInFrames={120} defaultProps={tarjeta} calculateMetadata={metadatos} />
  </>
);
