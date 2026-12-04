// Fase 8 — Contrato de navegación de la interfaz definitiva (laboratorio, no integrado).
// Define el menú exacto del plan (secciones Creación, Biblioteca y Sistema) como datos, y decide qué
// entradas se muestran como disponibles según capacidades reales: nada pendiente se presenta como funcional.
// Integración: la versión de Codex debe alimentar `capacidades` desde lib/tools.ts (disponibilidad por
// región, catálogo, modelos instalados y motor) y el rol desde la sesión; el componente de menú
// (components/shell) solo pinta lo que devuelve `buildMenu`. El rediseño visual queda para integrar en el PC.

export type Rol = "admin" | "guest";
export type Estado = "disponible" | "pendiente" | "oculto";

export type EntradaMenu = {
  id: string;
  etiqueta: string;
  ruta: string;
  capacidad?: string; // si falta, la entrada no depende de herramientas de generación
  soloAdmin?: boolean;
  hijos?: EntradaMenu[];
};

export type SeccionMenu = { id: string; etiqueta: string; entradas: EntradaMenu[] };

export const MENU: readonly SeccionMenu[] = [
  {
    id: "creacion", etiqueta: "Creación", entradas: [
      { id: "inicio", etiqueta: "Inicio", ruta: "/" },
      { id: "prompts", etiqueta: "Creación de prompts", ruta: "/creacion-prompts", capacidad: "asistente-local" },
      { id: "crear-imagen", etiqueta: "Crear imagen", ruta: "/crear-imagen", capacidad: "crear-imagen" },
      { id: "secuencia", etiqueta: "Secuencia cinematográfica", ruta: "/secuencia-cinematografica", capacidad: "crear-imagen" },
      { id: "crear-video", etiqueta: "Crear video", ruta: "/crear-video", capacidad: "crear-video" },
      { id: "editar-imagen", etiqueta: "Editar imagen", ruta: "/editar-imagen", capacidad: "editar-imagen" },
      { id: "editar-video", etiqueta: "Editar video", ruta: "/editar-video", capacidad: "editar-video" },
      {
        id: "genjutsu", etiqueta: "GENJUTSU CONTROL", ruta: "/genjutsu-control", hijos: [
          { id: "video-referencia", etiqueta: "Crear video con referencia", ruta: "/genjutsu-control/video-referencia", capacidad: "video-referencia" },
          { id: "intercambio-movimiento", etiqueta: "Intercambio de movimiento", ruta: "/genjutsu-control/intercambio-movimiento", capacidad: "intercambio-movimiento" },
        ],
      },
      {
        id: "motion", etiqueta: "Motion Graphics", ruta: "/motion-graphics", hijos: [
          { id: "historias", etiqueta: "Historias animadas", ruta: "/motion-graphics/historias", capacidad: "historias-animadas" },
          { id: "publicidad", etiqueta: "Publicidad animada", ruta: "/motion-graphics/publicidad", capacidad: "publicidad-animada" },
          { id: "creativa", etiqueta: "Animación creativa", ruta: "/motion-graphics/creativa", capacidad: "animacion-creativa" },
        ],
      },
    ],
  },
  {
    id: "biblioteca", etiqueta: "Biblioteca", entradas: [
      { id: "generaciones", etiqueta: "Mis generaciones", ruta: "/biblioteca" },
      { id: "personajes", etiqueta: "Mis personajes", ruta: "/personajes" },
      { id: "proyectos", etiqueta: "Mis proyectos", ruta: "/proyectos" },
    ],
  },
  {
    id: "sistema", etiqueta: "Sistema", entradas: [
      { id: "modelos", etiqueta: "Modelos y LoRA", ruta: "/modelos", soloAdmin: true },
      { id: "workflows", etiqueta: "Biblioteca de workflows", ruta: "/workflows" },
      { id: "cola", etiqueta: "Cola de generación", ruta: "/cola" },
      { id: "recursos", etiqueta: "Recursos de procesamiento", ruta: "/recursos" },
      { id: "buscar-recursos", etiqueta: "Buscar recursos", ruta: "/buscar-recursos", soloAdmin: true },
      { id: "carpetas-vigiladas", etiqueta: "Carpetas vigiladas", ruta: "/carpetas-vigiladas" },
      { id: "usuarios", etiqueta: "Usuarios", ruta: "/usuarios", soloAdmin: true },
      { id: "configuracion", etiqueta: "Configuración", ruta: "/configuracion" },
    ],
  },
];

export const ESTILOS = ["Auto", "Live Action", "Anime 2.5D", "Animación 3D"] as const;
export const CALIDADES = ["Normal", "Medio", "Ultra"] as const;

export type EntradaResuelta = Omit<EntradaMenu, "hijos"> & { estado: Estado; motivo: string | null; hijos?: EntradaResuelta[] };
export type SeccionResuelta = { id: string; etiqueta: string; entradas: EntradaResuelta[] };

/** `capacidades`: id de capacidad → null si funciona, o motivo en español si no está disponible. */
export function buildMenu(rol: Rol, capacidades: Readonly<Record<string, string | null>>): SeccionResuelta[] {
  const resolver = (entrada: EntradaMenu): EntradaResuelta | null => {
    if (entrada.soloAdmin && rol !== "admin") return null;
    const { hijos, ...resto } = entrada;
    if (hijos) {
      const resueltos = hijos.map(resolver).filter((hijo): hijo is EntradaResuelta => hijo !== null);
      const alguno = resueltos.some((hijo) => hijo.estado === "disponible");
      return { ...resto, estado: alguno ? "disponible" : "pendiente", motivo: alguno ? null : "Ninguna herramienta de este grupo está disponible todavía.", hijos: resueltos };
    }
    if (!entrada.capacidad) return { ...resto, estado: "disponible", motivo: null };
    // Una capacidad desconocida cuenta como pendiente: nunca se da por funcional sin evidencia.
    const motivo = entrada.capacidad in capacidades ? capacidades[entrada.capacidad] : "Pendiente de implementar o de verificar.";
    return { ...resto, estado: motivo === null ? "disponible" : "pendiente", motivo };
  };
  return MENU.map((seccion) => ({
    id: seccion.id, etiqueta: seccion.etiqueta,
    entradas: seccion.entradas.map(resolver).filter((entrada): entrada is EntradaResuelta => entrada !== null),
  }));
}
