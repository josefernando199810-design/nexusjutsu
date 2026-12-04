/*
 * Flujos de nodos de Motion Graphics — modo sencillo: descripción en español + herramienta → flujo inicial revisable.
 * Qué hace: `proponerFlujo` detecta palabras clave (voz, música, 3D, imágenes IA, formato vertical/horizontal, redes…)
 * y monta una plantilla de nodos por herramienta (historias, publicidad, creativa), ya conectada y validada con el grafo.
 * Es DETERMINISTA (mismas palabras → mismo flujo) y no usa ningún modelo. El guion que crea es un BORRADOR a partir de la
 * descripción; el usuario lo revisa. Si pide cosas que hoy no se pueden hacer (voz, imágenes IA, 3D), el nodo se añade y
 * queda marcado como bloqueado en el plan (no se oculta ni se simula) y se añade un aviso.
 * Integración con el asistente local (pendiente): `ProponerConAsistente` es el enganche. Un asistente (lib/lab/prompts/,
 * adaptador.ts: salida JSON validada) devolvería un flujo en el formato de persistencia.ts; ese texto DEBE pasar por
 * `cargarFlujo` (validación estricta) antes de mostrarse. Si el asistente no está, se usa esta plantilla determinista.
 * Sin verificar: calidad de la detección con descripciones largas o ambiguas; no se ejecuta el flujo propuesto.
 */
import { agregarConexion, agregarNodo, crearFlujo, planificar, type Conexion, type Flujo, type PlanFlujo } from "./grafo.ts";
import type { Parametros } from "./tipos.ts";

export type HerramientaFlujo = "historias" | "publicidad" | "creativa";
export type ProponerConAsistente = (descripcion: string, herramienta: HerramientaFlujo) => Promise<string>; // devuelve JSON de flujo (se valida con cargarFlujo)
export interface PropuestaFlujo { flujo: Flujo; plan: PlanFlujo; deteccion: string[]; avisos: string[] }

const sin = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const ESTILO_POR_DEFECTO: Record<HerramientaFlujo, string> = { historias: "cuento", publicidad: "impacto", creativa: "pulso" };
const ESTILOS: Record<HerramientaFlujo, [string, RegExp][]> = {
  historias: [["noche", /noche|oscur|luna|misterio/], ["aventura", /aventura|viaje|heroe|exploracion/]],
  publicidad: [["elegante", /elegante|lujo|premium|sofisticad/], ["fresca", /fresc|verano|joven|divertid/]],
  creativa: [["neon-loop", /neon|loop|bucle|electro/], ["minimal", /minimal|simple|limpi/]],
};

export function proponerFlujo(o: { descripcion: string; herramienta: HerramientaFlujo; id: string; creadoEn: string; nombre?: string }): PropuestaFlujo {
  const descripcion = o.descripcion.trim().replace(/\s+/g, " ");
  if (descripcion.length < 5) throw new Error("Describe el vídeo que quieres con al menos unas palabras.");
  if (descripcion.length > 2000) throw new Error("La descripción es demasiado larga (máximo 2000 caracteres).");
  const t = sin(descripcion);
  const h = o.herramienta;
  const deteccion: string[] = [], avisos: string[] = [];
  const quiere = (clave: string, re: RegExp) => { const ok = re.test(t); if (ok) deteccion.push(clave); return ok; };

  const formato = quiere("formato vertical 9:16", /vertical|tiktok|reels?|shorts?|story|stories|historias de instagram/) ? "9:16"
    : quiere("formato horizontal 16:9", /horizontal|youtube|panoramic|pantalla ancha/) ? "16:9"
    : quiere("formato cuadrado 1:1", /cuadrad|feed de instagram/) ? "1:1" : "9:16";
  const voz = quiere("voz / narración", /\bvoz\b|narrad|narracion|locut|hablad/);
  const musica = quiere("música", /music|cancion|banda sonora|ritmo/);
  const ia = quiere("imágenes IA", /imagenes? (con |de )?ia|ilustraciones? (con |de )?ia|generad[oa]s? (con|por) ia|ia generativa/);
  const tres = quiere("animación 3D", /\b3d\b|tridimensional|blender/);
  const redes = quiere("metadatos para redes", /redes|youtube|tiktok|instagram|hashtag|titulo|descripcion para/);
  const subs = !quiere("sin subtítulos", /sin subtitulos/);
  if (subs) deteccion.push("subtítulos");
  const estilo = ESTILOS[h].find(([, re]) => re.test(t))?.[0] ?? ESTILO_POR_DEFECTO[h];
  deteccion.push(`estilo «${estilo}»`);

  let f = crearFlujo({ id: o.id, nombre: o.nombre?.trim() || `Flujo propuesto · ${h}`, herramienta: h, plantilla: false, creadoEn: o.creadoEn });
  let col = 0;
  const nodo = (id: string, tipo: string, parametros: Parametros = {}, c = col, fila = 0) => { f = agregarNodo(f, { id, tipo, x: c * 220, y: fila * 120, parametros }); };
  const unir = (desde: string, puertoSalida: string, hasta: string, puertoEntrada: string) => { f = agregarConexion(f, { desde, puertoSalida, hasta, puertoEntrada } as Conexion); };

  const titulo = descripcion.split(/[.!?]/)[0].slice(0, 80);
  const borrador = h === "historias" ? `# ${titulo}\nnarrador: ${descripcion.slice(0, 600)}` : h === "publicidad" ? `${titulo}\n${descripcion.slice(0, 600)}` : descripcion.slice(0, 200);
  nodo("proyecto", "proyecto", { nombre: titulo || "Proyecto", idioma: "es" }, 0);
  nodo("tema", "tema", { tema: titulo || descripcion.slice(0, 80) }, 1);
  nodo("guion", "guion", { texto: borrador }, 2);
  nodo("estilo", "estilo", { plantilla: estilo }, 2, 1);
  if (h === "historias") nodo("personajes", "personajes", { lista: "Narrador" }, 2, 2);
  nodo("escenas", "escenas", { duracionEscena: h === "creativa" ? 3 : 4 }, 3);
  unir("tema", "texto", "guion", "tema");
  unir("guion", "guion", "escenas", "guion");
  unir("estilo", "estilo", "escenas", "estilo");
  if (h === "historias") unir("personajes", "personajes", "escenas", "personajes");

  let ultimoClips = "animacion";
  if (ia) { nodo("imagenes", "imagenes-ia", {}, 4, 1); unir("escenas", "escenas", "imagenes", "escenas"); unir("estilo", "estilo", "imagenes", "estilo"); avisos.push("Pides imágenes con IA: ese nodo queda bloqueado (no hay motor de imágenes local disponible)."); }
  nodo("animacion", "animacion-2d", { formato, calidad: "borrador" }, 4);
  unir("escenas", "escenas", "animacion", "escenas");
  unir("estilo", "estilo", "animacion", "estilo");
  if (tres) { nodo("animacion3d", "animacion-3d", {}, 4, 2); unir("escenas", "escenas", "animacion3d", "escenas"); avisos.push("Pides animación 3D: ese nodo queda bloqueado (no hay motor 3D disponible)."); }
  if (h !== "creativa") { nodo("efectos", "efectos", { transicion: "fundido" }, 5); unir("animacion", "clips", "efectos", "clips"); ultimoClips = "efectos"; }
  nodo("produccion", "produccion", {}, 6);
  unir(ultimoClips, "clips", "produccion", "clips");
  if (subs) { nodo("subtitulos", "subtitulos", {}, 5, 1); unir("guion", "guion", "subtitulos", "texto"); unir("subtitulos", "subtitulos", "produccion", "subtitulos"); }
  if (musica) { nodo("musica", "musica", { volumen: 30 }, 5, 2); unir("musica", "audio", "produccion", "audio"); avisos.push("Música: falta indicar el id de la subida de audio en el nodo «Música» (no se genera música)."); }
  if (voz) { nodo("voz", "voz", {}, 4, 3); unir("guion", "guion", "voz", "guion"); avisos.push("Pides voz/narración: ese nodo queda bloqueado (no hay TTS disponible); el vídeo se haría sin voz."); }
  nodo("exportacion", "exportacion", { calidad: "borrador" }, 7);
  unir("produccion", "video", "exportacion", "video");
  if (redes) { nodo("metadatos", "metadatos", { red: /tiktok/.test(t) ? "tiktok" : /instagram/.test(t) ? "instagram" : "youtube" }, 3, 3); unir("guion", "guion", "metadatos", "guion"); unir("proyecto", "proyecto", "metadatos", "proyecto"); }
  avisos.unshift("Es una propuesta inicial determinista (por palabras clave): el guion es un borrador de tu descripción; revísalo antes de renderizar.");
  return { flujo: f, plan: planificar(f), deteccion, avisos };
}
