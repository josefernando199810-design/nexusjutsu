import type { Metadata } from "next";
import { Openjutsu } from "../../components/openjutsu.tsx";
import "../../components/legacy/clasico.css";

export const metadata: Metadata = { title: "Modo clásico" };

// Ruta temporal: conserva las funciones heredadas de Openjutsu (sustitución simple, avanzada y montaje,
// objetos, desde una imagen y postprocesado) hasta que se trasladen a las herramientas nuevas.
export default function Page() {
  return <div className="legacy"><Openjutsu /></div>;
}
