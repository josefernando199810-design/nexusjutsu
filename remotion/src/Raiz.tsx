import React from "react";
import { Composition } from "remotion";
import { TituloTipografico } from "./TituloTipografico";
import { TarjetaPublicitaria } from "./TarjetaPublicitaria";
import { HistoriaDoodle } from "./HistoriaDoodle";
import { SecuenciaFotos } from "./SecuenciaFotos";
import type { PropsDoodle, PropsSecuencia, PropsTarjeta, PropsTitulo } from "./tipos";

const base = { ancho: 540, alto: 960, fps: 30, duracionSec: 4, fondoDesde: "#0B0B2B", fondoHasta: "#3A0CA3", colorTexto: "#FFFFFF", colorAcento: "#00F5D4" };

const titulo: PropsTitulo = { ...base, palabras: ["Hola", "Nexusjutsu"], bpm: 120, palabrasPorPulso: 2 };
const tarjeta: PropsTarjeta = { ...base, marca: "Marca", producto: "Producto", eslogan: "", oferta: "", precio: "", precioAnterior: "", cta: "Compra ya" };

const doodle: PropsDoodle = {
  ...base, duracionSec: 3,
  historia: {
    titulo: "Muestra", formato: "9:16",
    personajes: [{ id: "p1", nombre: "Ana", ropa: "#E4572E", piel: "#FFE0BD", pelo: "largo", colorPelo: "#2B2B2B", accesorio: "ninguno" }],
    escenas: [{ fondo: "interior", rotulo: "", duracionSec: 3, actores: [{ personaje: "p1", expresion: "alegre", accion: "saludar", posicion: "centro", efecto: "auto" }], lineas: [{ personaje: "p1", texto: "¡Hola!", tipo: "habla", inicioSec: 0.5, duracionSec: 1.5 }] }],
  },
};

const secuencia: PropsSecuencia = { ...base, duracionSec: 2, escenas: [], transicion: "fundido", transicionFotogramas: 12, movimiento: "zoom", intensidad: 0.5 };

// Dimensiones, fps y duración salen de las props (calculateMetadata): el adaptador las fija según el formato pedido.
const metadatos = ({ props }: { props: { ancho: number; alto: number; fps: number; duracionSec: number } }) => ({
  width: props.ancho, height: props.alto, fps: props.fps, durationInFrames: Math.max(1, Math.round(props.duracionSec * props.fps)),
});

export const Raiz: React.FC = () => (
  <>
    <Composition id="TituloTipografico" component={TituloTipografico} width={base.ancho} height={base.alto} fps={base.fps} durationInFrames={120} defaultProps={titulo} calculateMetadata={metadatos} />
    <Composition id="TarjetaPublicitaria" component={TarjetaPublicitaria} width={base.ancho} height={base.alto} fps={base.fps} durationInFrames={120} defaultProps={tarjeta} calculateMetadata={metadatos} />
    <Composition id="HistoriaDoodle" component={HistoriaDoodle} width={base.ancho} height={base.alto} fps={base.fps} durationInFrames={90} defaultProps={doodle} calculateMetadata={metadatos} />
    <Composition id="SecuenciaFotos" component={SecuenciaFotos} width={base.ancho} height={base.alto} fps={base.fps} durationInFrames={60} defaultProps={secuencia} calculateMetadata={metadatos} />
  </>
);
