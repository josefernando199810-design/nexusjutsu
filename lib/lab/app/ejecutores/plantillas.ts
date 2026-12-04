// Aplicación de laboratorio — ejecutar un workflow de la Biblioteca como PLANTILLA.
// Para los flujos sin grafo propio («editar-video-ia», GENJUTSU), la persona importa en «Biblioteca de workflows» un workflow
// en formato API (o lo convierte desde el visual), le pone la herramienta correspondiente y lo ACTIVA. En sus entradas de texto
// escribe marcadores que el laboratorio rellena al ejecutar:
//   {{video}} {{imagen}} {{mascara}} {{ref1}}…{{ref10}}  → nombre del archivo subido a ComfyUI (el valor entero del campo)
//   {{prompt}} {{negativo}}                              → texto (también dentro de un texto más largo)
//   {{semilla}} {{fuerza}} {{inicio}} {{fin}} {{fps}}     → número (el valor entero del campo; se convierte a número)
//   {{inicio}}/{{fin}} = posición del tramo en el vídeo ORIGINAL (informativo): el vídeo enviado ya está recortado y empieza en 0.
//   Intercambio de movimiento: {{refN}} sigue el orden de las asignaciones del panel (identidad 1 → ref1, …).
// Quién decide qué se ejecuta: solo workflows COMPARTIDOS por la administración o propios de una cuenta de administración.
// Una invitada no puede hacer que ComfyUI ejecute un grafo escrito por ella (un nodo personalizado podría leer archivos del
// equipo); puede proponerlo y la administración lo comparte tras revisarlo.
// Reglas: solo se usa un workflow ACTIVO (validado) y en formato API; si falta un marcador obligatorio o queda alguno sin
// valor, falla con un mensaje claro. Nunca se inventa un grafo ni un resultado.
// Sin verificar: workflows reales de vídeo (Wan/VACE, LTX…) en el PC con GPU: el laboratorio solo prueba el relleno y el envío.

export const HERRAMIENTAS_PLANTILLA = {
  "editar-video-ia": { nombre: "Editar vídeo con IA (regiones)", obligatorios: ["video", "prompt"] },
  "genjutsu-video-referencia": { nombre: "GENJUTSU · Crear vídeo con referencia", obligatorios: ["video", "prompt"] },
  "genjutsu-intercambio-movimiento": { nombre: "GENJUTSU · Intercambio de movimiento", obligatorios: ["video", "ref1"] },
} as const;
export type HerramientaPlantilla = keyof typeof HERRAMIENTAS_PLANTILLA;

export type Plantilla = { id: string; nombre: string; version: number; grafo: Record<string, { class_type: string; inputs: Record<string, unknown> }> };
export type BuscarPlantilla = (ownerId: string, herramienta: HerramientaPlantilla) => Promise<Plantilla | null>;
export type Valores = Partial<Record<string, string | number>>;

const MARCADOR = /\{\{([a-z0-9]{1,12})\}\}/g;
const CUALQUIER_MARCADOR = /\{\{[^{}]{0,40}\}\}/g;
const NUMERICOS = new Set(["semilla", "fuerza", "inicio", "fin", "fps"]);
const ARCHIVOS = /^(video|imagen|mascara|ref(?:[1-9]|10))$/;

/** Marcadores que aparecen en el grafo. */
export function marcadoresDe(grafo: Plantilla["grafo"]): Set<string> {
  const m = new Set<string>();
  for (const n of Object.values(grafo)) for (const v of Object.values(n.inputs ?? {})) if (typeof v === "string") for (const x of v.matchAll(MARCADOR)) m.add(x[1]);
  return m;
}

export function sinPlantilla(h: HerramientaPlantilla): string {
  const d = HERRAMIENTAS_PLANTILLA[h];
  return `No hay un workflow activo para «${d.nombre}». La administración debe importar uno en formato API en «Biblioteca de workflows» (o convertirlo), ponerle la herramienta «${h}», usar los marcadores ${d.obligatorios.map((x) => `{{${x}}}`).join(" y ")}, activarlo y compartirlo.`;
}

/** Devuelve una copia del grafo con los marcadores sustituidos. Lanza si falta algo. */
export function rellenarPlantilla(p: Plantilla, herramienta: HerramientaPlantilla, valores: Valores): Plantilla["grafo"] {
  // Marcadores mal escritos ({{ Video }}) o de archivo dentro de un texto ("sub/{{video}}") no se pueden rellenar bien: error.
  for (const [id, n] of Object.entries(p.grafo)) for (const [k, v] of Object.entries(n.inputs ?? {})) {
    if (typeof v !== "string") continue;
    const malos = (v.match(CUALQUIER_MARCADOR) ?? []).filter((m) => !/^\{\{[a-z0-9]{1,12}\}\}$/.test(m));
    if (malos.length) throw new Error(`El workflow «${p.nombre}» tiene un marcador no válido en el nodo ${id} («${k}»): ${malos[0]}. Usa minúsculas sin espacios, p. ej. {{video}}.`);
    for (const m of v.matchAll(MARCADOR)) if ((ARCHIVOS.test(m[1]) || NUMERICOS.has(m[1])) && v !== m[0]) throw new Error(`En el nodo ${id} («${k}») el marcador {{${m[1]}}} debe ocupar todo el campo.`);
  }
  const presentes = marcadoresDe(p.grafo);
  const faltan = HERRAMIENTAS_PLANTILLA[herramienta].obligatorios.filter((x) => !presentes.has(x));
  if (faltan.length) throw new Error(`El workflow «${p.nombre}» no tiene los marcadores obligatorios ${faltan.map((x) => `{{${x}}}`).join(", ")}.`);
  const sinValor = [...presentes].filter((x) => valores[x] === undefined || valores[x] === "");
  if (sinValor.some((x) => x !== "negativo")) throw new Error(`El workflow «${p.nombre}» usa ${sinValor.filter((x) => x !== "negativo").map((x) => `{{${x}}}`).join(", ")}, que este flujo no puede rellenar.`);
  const g = structuredClone(p.grafo);
  for (const n of Object.values(g)) {
    for (const [k, v] of Object.entries(n.inputs ?? {})) {
      if (typeof v !== "string" || !v.includes("{{")) continue;
      const entero = /^\{\{([a-z0-9]{1,12})\}\}$/.exec(v)?.[1];
      if (entero && (NUMERICOS.has(entero) || ARCHIVOS.test(entero))) { n.inputs[k] = NUMERICOS.has(entero) ? Number(valores[entero]) : String(valores[entero]); continue; }
      n.inputs[k] = v.replace(MARCADOR, (_, x: string) => String(valores[x] ?? ""));
    }
  }
  return g;
}


type BibliotecaWorkflows = {
  buscar(actor: { id: string; role: "user" | "admin" }, f: { herramienta?: string; activo?: boolean }): Promise<{ id: string; nombre: string; ownerId: string | null; visibilidad: string; formato: string; versionActual: number; updatedAt: string }[]>;
  leerContenido(actor: { id: string; role: "user" | "admin" }, id: string): Promise<unknown>;
};
/** Búsqueda de plantillas con la política de arriba: compartidas, o propias solo si la persona es de administración. */
export function crearBuscarPlantilla(workflows: BibliotecaWorkflows, esAdmin: (id: string) => Promise<boolean>): BuscarPlantilla {
  return async (ownerId, herramienta) => {
    const actor = { id: ownerId, role: "user" as const }; // nunca ve privados de otros, aunque sea administración
    const admin = await esAdmin(ownerId);
    const lista = (await workflows.buscar(actor, { herramienta, activo: true }))
      .filter((w) => w.formato === "api" && (w.visibilidad === "compartido" || (admin && w.ownerId === ownerId)))
      .sort((a, b) => Number(b.ownerId === ownerId) - Number(a.ownerId === ownerId) || b.updatedAt.localeCompare(a.updatedAt));
    const w = lista[0];
    if (!w) return null;
    return { id: w.id, nombre: w.nombre, version: w.versionActual, grafo: (await workflows.leerContenido(actor, w.id)) as Plantilla["grafo"] };
  };
}
