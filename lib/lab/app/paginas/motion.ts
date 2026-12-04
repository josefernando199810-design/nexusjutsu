// Aplicación de laboratorio — Motion Graphics: índice y las tres herramientas (Historias, Publicidad, Animación creativa).
// Cada herramienta tiene formulario completo, «Vista previa del plan» (POST, sin ffmpeg: escenas, duraciones, zonas seguras y
// avisos) y «Renderizar» (encola "motion-historias" | "motion-publicidad" | "motion-creativa"; ejecutores en ejecutores/motion.ts).
// Permisos: cada usuario solo ve, cancela, reintenta y descarga SUS trabajos y usa SUS subidas (lo ajeno = «no encontrado»).
// Honestidad: sin TTS; las voces quedan «pendiente-de-tts». Todo dato de usuario se escapa con esc().
import { esc, ErrorHttp } from "../nucleo/http.ts";
import { botonAccion, campoCsrf, insignia, pagina, pendiente, tarjeta } from "../nucleo/plantilla.ts";
import type { TrabajoFila } from "../nucleo/trabajos.ts";
import { actores, volver, type Ctx, type Rutas } from "../servidor.ts";
import {
  AVISO_TTS, CAPACIDAD, PLANTILLAS_DOODLE, construirPlanDoodle, ETIQUETA, LIMITES, PALETAS, PLANTILLAS_HISTORIA, PLANTILLAS_PUBLICIDAD,
  PRESETS_CREATIVA, TIPO_TRABAJO, TRANSICIONES, construirPlan, normalizarParametros, type HerramientaMotion, type ParametrosMotion, type PlanMotion,
} from "../ejecutores/motion.ts";
import { contraste } from "../../motion/herramientas/paletas.ts";
import { servirArchivo } from "../nucleo/archivo.ts";
import { LICENCIA_REMOTION, detectarRemotion, type EstadoRemotion } from "../../motion/remotion/index.ts";
import { EXPRESIONES, ACCIONES, EFECTOS, FONDOS, POSICIONES, PELOS, ACCESORIOS, PALETA_DOODLE, PIELES, COLORES_PELO, LIMITES_DOODLE, svgFotograma, leerGuionDoodle, escenaEn, type EntradaDoodle } from "../../motion/herramientas/doodle.ts";
import { TARJETA_AUTOMATIZACION, registrarAutomatizacion } from "./motion-automatizacion.ts";

type Valores = Record<string, string>;
const HERRAMIENTAS: HerramientaMotion[] = ["historias", "publicidad", "creativa"];
const DESCRIPCION: Record<HerramientaMotion, string> = {
  historias: "Escenas con narración y diálogos de personajes, subtítulos animados, transiciones y una paleta de cuento, o el estilo Doodle 2D con personajes dibujados en vectores (humor, romance y situaciones cotidianas). Las voces quedan pendientes de TTS.",
  publicidad: "Gancho, oferta y tarjeta final con logotipo, precio y llamada a la acción, en 9:16, 1:1 y 16:9 con zonas seguras.",
  creativa: "Tipografía cinética y formas animadas al ritmo (BPM) a partir de palabras o una frase.",
};
const ACTIVA: Record<HerramientaMotion, string> = { historias: "historias", publicidad: "publicidad", creativa: "creativa" };
const ruta = (h: HerramientaMotion) => `/motion-graphics/${h}`;

const HEAD = `<link rel="stylesheet" href="/estatico/motion.css"><script src="/estatico/motion.js" defer></script>`;

/* ---------- piezas de formulario ---------- */
const val = (v: Valores, k: string, def = "") => (v[k] !== undefined ? v[k] : def);
const campo = (v: Valores, k: string, etiqueta: string, o: { tipo?: string; def?: string; max?: number; ayuda?: string; extra?: string } = {}) =>
  `<label for="mg-${k}">${esc(etiqueta)}<input id="mg-${k}" name="${k}" type="${o.tipo ?? "text"}" value="${esc(val(v, k, o.def))}"${o.max ? ` maxlength="${o.max}"` : ""} ${o.extra ?? ""}>${o.ayuda ? `<span class="nx-ayuda">${esc(o.ayuda)}</span>` : ""}</label>`;
const area = (v: Valores, k: string, etiqueta: string, filas: number, o: { def?: string; ayuda?: string; max?: number } = {}) =>
  `<label for="mg-${k}">${esc(etiqueta)}<textarea id="mg-${k}" name="${k}" rows="${filas}" maxlength="${o.max ?? 20000}">${esc(val(v, k, o.def))}</textarea>${o.ayuda ? `<span class="nx-ayuda">${esc(o.ayuda)}</span>` : ""}</label>`;
const selector = (v: Valores, k: string, etiqueta: string, opciones: [string, string][], def: string, extra = "") =>
  `<label for="mg-${k}">${esc(etiqueta)}<select id="mg-${k}" name="${k}" ${extra}>${opciones.map(([a, b]) => `<option value="${esc(a)}"${val(v, k, def) === a ? " selected" : ""}>${esc(b)}</option>`).join("")}</select></label>`;
const FORMATOS: [string, string][] = [["9:16", "Vertical 9:16"], ["1:1", "Cuadrado 1:1"], ["16:9", "Horizontal 16:9"]];
const CALIDADES: [string, string][] = [["borrador", "Borrador (mitad de resolución, rápido)"], ["final", "Final (resolución completa, más lento)"]];
const TRANSICIONES_OP: [string, string][] = TRANSICIONES.map((t) => [t, t]);

/** Campo de subida con el cliente común (data-subir): el id queda en un campo oculto. */
function subida(v: Valores, k: string, etiqueta: string, tipo: "imagen" | "audio", ayuda: string) {
  return `<div class="nx-campo"><label for="mg-${k}-archivo">${esc(etiqueta)}</label>
<input id="mg-${k}-archivo" type="file" data-subir="${tipo}" data-destino="mg-${k}" accept="${tipo === "imagen" ? "image/png,image/jpeg,image/webp" : "audio/*"}">
<input type="hidden" id="mg-${k}" name="${k}" value="${esc(val(v, k))}"><span class="nx-ayuda" id="mg-${k}-archivo-estado" role="status">${val(v, k) ? "Archivo ya elegido." : "Ningún archivo."}</span><span class="nx-ayuda">${esc(ayuda)}</span></div>`;
}

/** Vista de contraste de paletas (WCAG: texto sobre fondo, mínimo AA 4,5:1). */
function vistaPaletas(ids: string[], etiquetas: Record<string, string> = {}) {
  const filas = ids.map((id) => {
    const p = PALETAS[id];
    if (!p) return "";
    const c1 = contraste(p.texto, p.fondoDesde), c2 = contraste(p.texto, p.fondoHasta), c3 = contraste(p.acento, p.fondoDesde);
    const ok = (x: number) => insignia(`${x.toFixed(1)}:1 ${x >= 4.5 ? "AA" : "bajo"}`, x >= 4.5 ? "ok" : "error");
    return `<tr data-paleta="${esc(id)}"><td><span class="mg-muestra" style="background:linear-gradient(${esc(p.fondoDesde)},${esc(p.fondoHasta)});color:${esc(p.texto)}" aria-hidden="true">Aa</span> ${esc(p.nombre)}${etiquetas[id] ? ` <span class="nx-pequeno">· ${esc(etiquetas[id])}</span>` : ""}</td><td>${ok(c1)}</td><td>${ok(c2)}</td><td>${ok(c3)}</td></tr>`;
  }).join("");
  return `<div class="nx-tabla-envoltura"><table class="nx-tabla"><caption class="nx-pequeno">Contraste del texto y del color de acento (WCAG, AA = 4,5:1 o más)</caption><thead><tr><th scope="col">Paleta</th><th scope="col">Texto / fondo arriba</th><th scope="col">Texto / fondo abajo</th><th scope="col">Acento / fondo</th></tr></thead><tbody>${filas}</tbody></table></div>`;
}

const botones = (h: HerramientaMotion, ok: string | null) => `<div class="nx-acciones">
<button type="submit" class="nx-boton" formaction="${ruta(h)}/plan">Vista previa del plan</button>
<button type="submit" class="nx-boton nx-boton--primario" formaction="${ruta(h)}/renderizar"${ok ? ` disabled aria-disabled="true" title="${esc(ok)}"` : ""}>Renderizar</button></div>`;

/* ---------- formularios por herramienta ---------- */
const GUION_EJEMPLO = "# El bosque dormido\nnarrador: Una noche, el bosque guardaba silencio.\nLuna: ¿Quién anda ahí?\n---\n# La luz\nNico: Es solo una luciérnaga.\nnarrador: Y el bosque volvió a sonreír.";
const PERSONAJES_EJEMPLO = "Luna #FFC857\nNico";

const esDoodle = (v: Valores) => v.estilo === "doodle";
const ocultoSi = (cond: boolean) => (cond ? " hidden" : "");
const lista = (l: readonly string[]) => l.join(", ");

/** Sección «Doodle 2D» de Historias animadas: plantillas, personajes, guion con expresiones/acciones, motor y vista previa de un fotograma. */
function formDoodle(v: Valores, r: EstadoRemotion) {
  const plantillas = JSON.stringify(Object.values(PLANTILLAS_DOODLE).map((p) => ({ id: p.id, titulo: p.titulo, personajes: p.personajes, guion: p.guion })));
  const def = PLANTILLAS_DOODLE.humor;
  return `<div data-estilo="doodle" data-plantillas="${esc(plantillas)}"${ocultoSi(!esDoodle(v))}>
<fieldset><legend>Doodle 2D</legend>
<p class="nx-pequeno">Personajes minimalistas con contornos negros y colores planos, dibujados en SVG (sin modelos de vídeo). Se renderiza con Remotion si está disponible o con ffmpeg (librsvg). ${esc(AVISO_TTS)}</p>
<div class="nx-fila">${selector(v, "dPlantilla", "Plantilla (rellena personajes y guion)", [...Object.values(PLANTILLAS_DOODLE).map((p): [string, string] => [p.id, p.nombre]), ["", "Personalizada"]], "humor")}
${campo(v, "dFps", "Fotogramas por segundo", { tipo: "number", def: "12", extra: `min="${LIMITES_DOODLE.fps[0]}" max="${LIMITES_DOODLE.fps[1]}"`, ayuda: "12 da el aspecto de dibujo animado a saltos." })}</div>
${area(v, "dPersonajes", `Personajes (uno por línea, hasta ${LIMITES_DOODLE.personajes})`, 3, { def: def.personajes, max: 1500, ayuda: `Nombre y, entre paréntesis y en cualquier orden, ropa (${Object.keys(PALETA_DOODLE).join(", ")} o #RRGGBB), peinado (${lista(PELOS)}), accesorio (${lista(ACCESORIOS.filter((x) => x !== "ninguno"))}), piel (${Object.keys(PIELES).join(", ")}) y pelo (${Object.keys(COLORES_PELO).join(", ")}).` })}
${area(v, "dGuion", `Escenas (de 1 a ${LIMITES_DOODLE.escenas}; ${LIMITES_DOODLE.escenasPorDefecto} por defecto)`, 16, { def: def.guion, max: 12000, ayuda: `Separa las escenas con «---». «# Rótulo» pone un cartel arriba; «fondo: ${lista(FONDOS)}»; «duracion: 5». Cada personaje: «Ana (alegre, saltar, izquierda, corazon): ¡Hola!». Expresiones: ${lista(EXPRESIONES)}. Acciones: ${lista(ACCIONES)}. Posición: ${lista(POSICIONES)}. Efectos: ${lista(EFECTOS)}. «Ana piensa: …» y «Ana grita: …» cambian el globo. Máximo ${LIMITES_DOODLE.actoresPorEscena} personajes y ${LIMITES_DOODLE.lineasPorEscena} diálogos por escena; ${LIMITES_DOODLE.texto} caracteres por diálogo.` })}
</fieldset>
<fieldset><legend>Motor de render (Doodle)</legend>
${selector(v, "motorDoodle", "Motor", [["auto", "Automático: Remotion si está disponible; si no, ffmpeg (se avisa)"], ["remotion", "Remotion + ffmpeg (si no está disponible, falla con el motivo)"], ["ffmpeg", "ffmpeg con librsvg"]], "auto")}
<p class="nx-pequeno" data-remotion="${r.disponible ? "disponible" : "no-disponible"}">${esc(textoRemotion(r))} Nunca se cambia a otro motor en silencio.</p>
<p class="nx-pequeno">${esc(LICENCIA_REMOTION)}</p></fieldset>
<fieldset><legend>Vista previa de un fotograma</legend><div class="nx-fila">
${campo(v, "dEscena", "Escena", { tipo: "number", def: "1", extra: `min="1" max="${LIMITES_DOODLE.escenas}"` })}${campo(v, "dSegundo", "Segundo dentro de la escena", { tipo: "number", def: "1.8", extra: 'min="0" max="12" step="0.1"' })}</div>
<div class="nx-acciones"><button type="submit" class="nx-boton" formaction="${ruta("historias")}/fotograma">Ver fotograma</button></div></fieldset></div>`;
}

function formHistorias(c: Ctx, v: Valores, r: EstadoRemotion) {
  return `<fieldset><legend>Historia</legend>
${campo(v, "titulo", "Título de la historia", { max: LIMITES.titulo, def: "El bosque dormido", extra: "required" })}
<div class="nx-fila">${selector(v, "estilo", "Estilo", [["", "Cuento (capas y subtítulos)"], ["doodle", "Doodle 2D (personajes dibujados)"]], "")}${selector(v, "formato", "Formato", FORMATOS, "9:16")}${selector(v, "calidad", "Calidad", CALIDADES, "borrador")}</div></fieldset>
<div data-estilo="clasico"${ocultoSi(esDoodle(v))}><fieldset><legend>Cuento</legend>
<div class="nx-fila">${selector(v, "plantilla", "Plantilla", Object.values(PLANTILLAS_HISTORIA).map((p) => [p.id, p.nombre]), "cuento", `data-paleta-de="plantilla"`)}</div>
${area(v, "personajes", "Personajes (uno por línea: Nombre y, si quieres, un color #RRGGBB)", 3, { def: PERSONAJES_EJEMPLO, max: 2000 })}
${area(v, "guion", "Escenas y diálogos", 10, { def: GUION_EJEMPLO, ayuda: `Separa las escenas con una línea «---». Una línea «# Título» da título a la escena. Cada línea es «Personaje: texto»; sin personaje o con «narrador:» habla el narrador. Máximo ${LIMITES.escenas} escenas y ${LIMITES.lineasPorEscena} líneas por escena.` })}</fieldset>
<fieldset><legend>Ritmo y estilo</legend><div class="nx-fila">
${selector(v, "subtitulos", "Subtítulos", [["", "Según la plantilla"], ["ninguna", "Sin animación"], ["fundido", "Fundido"], ["karaoke", "Karaoke"]], "")}
${selector(v, "transicion", "Transición entre escenas", [["", "Según la plantilla"], ...TRANSICIONES_OP], "")}
${campo(v, "fps", "Fotogramas por segundo", { tipo: "number", def: "24", extra: 'min="1" max="60"' })}
${campo(v, "pausa", "Pausa final por escena (s)", { tipo: "number", def: "0.5", extra: 'min="0" max="10" step="0.1"' })}</div></fieldset></div>
${formDoodle(v, r)}
<fieldset><legend>Audio (opcional)</legend><p class="nx-pequeno">${esc(AVISO_TTS)}</p><div class="nx-fila">
${subida(v, "musicaId", "Música de fondo", "audio", "WAV, MP3, M4A u OGG. Se repite en bucle.")}${subida(v, "vozId", "Pista de voz propia", "audio", "Una grabación tuya; se mezcla sobre el vídeo.")}</div></fieldset>`;
}

function formPublicidad(c: Ctx, v: Valores) {
  return `<fieldset><legend>Anuncio</legend><div class="nx-fila">
${campo(v, "marca", "Marca", { max: 40, def: "Café Aurora", extra: "required" })}${campo(v, "producto", "Producto", { max: 80, def: "Tostado de origen", extra: "required" })}</div>
<div class="nx-fila">${campo(v, "eslogan", "Eslogan (opcional)", { max: 70 })}${campo(v, "oferta", "Oferta (opcional)", { max: 40, def: "-30% solo hoy" })}</div>
<div class="nx-fila">${campo(v, "precio", "Precio", { tipo: "number", def: "9.9", extra: 'min="0" step="0.01" required' })}${campo(v, "precioAnterior", "Precio anterior (opcional)", { tipo: "number", extra: 'min="0" step="0.01"' })}${campo(v, "moneda", "Moneda", { def: "€", max: 4 })}</div>
${campo(v, "cta", "Llamada a la acción", { max: 30, def: "Pídelo ya", extra: "required" })}
<div class="nx-fila">${campo(v, "tarjetaTexto", "Tarjeta final: texto (opcional)", { max: 80 })}${campo(v, "tarjetaSub", "Tarjeta final: subtítulo (opcional)", { max: 120 })}</div></fieldset>
<fieldset><legend>Estilo y formato</legend><div class="nx-fila">
${selector(v, "plantilla", "Plantilla", Object.values(PLANTILLAS_PUBLICIDAD).map((p) => [p.id, p.nombre]), "impacto", `data-paleta-de="plantilla"`)}
${selector(v, "formato", "Formato", FORMATOS, "9:16", "data-solo-sin-variantes")}${selector(v, "calidad", "Calidad", CALIDADES, "borrador")}</div>
<label class="mg-casilla" for="mg-variantes"><input type="checkbox" id="mg-variantes" name="variantes" value="1"${val(v, "variantes") ? " checked" : ""}> Generar las tres variantes (9:16, 1:1 y 16:9) con maquetación adaptada</label>
<div class="nx-fila">${campo(v, "d1", "Duración del gancho (s)", { tipo: "number", def: "2.5", extra: 'min="1" max="30" step="0.5"' })}${campo(v, "d2", "Duración de la oferta (s)", { tipo: "number", def: "3", extra: 'min="1" max="30" step="0.5"' })}${campo(v, "d3", "Duración de la tarjeta final (s)", { tipo: "number", def: "3", extra: 'min="1" max="30" step="0.5"' })}</div>
<div class="nx-fila">${selector(v, "transicion", "Transición", [["", "Según la plantilla"], ...TRANSICIONES_OP], "")}${campo(v, "fps", "Fotogramas por segundo", { tipo: "number", def: "24", extra: 'min="1" max="60"' })}</div></fieldset>
<fieldset><legend>Archivos (opcionales)</legend><div class="nx-fila">
${subida(v, "logotipoId", "Logotipo", "imagen", "PNG, JPEG o WebP de hasta 10 MB; solo se aceptan archivos que hayas subido tú.")}
${subida(v, "musicaId", "Música de fondo", "audio", "WAV, MP3, M4A u OGG.")}${subida(v, "vozId", "Pista de voz propia", "audio", "Una grabación tuya.")}</div></fieldset>`;
}

function formCreativa(c: Ctx, v: Valores) {
  return `<fieldset><legend>Animación</legend>
${area(v, "frase", "Frase o palabras", 3, { def: "Mueve el ritmo", max: 2000, ayuda: `Hasta ${LIMITES.palabras} palabras; cada palabra aparece al ritmo elegido. Con el estilo «formas» no hace falta texto.` })}
<div class="nx-fila">${selector(v, "formato", "Formato", FORMATOS, "9:16")}${selector(v, "calidad", "Calidad", CALIDADES, "borrador")}${campo(v, "duracion", "Duración (s)", { tipo: "number", def: "6", extra: 'min="1" max="120" step="0.5"' })}${campo(v, "fps", "Fotogramas por segundo", { tipo: "number", def: "24", extra: 'min="1" max="60"' })}</div>
<div class="nx-fila">${selector(v, "preset", "Preset", [["", "Ninguno"], ...Object.values(PRESETS_CREATIVA).map((p): [string, string] => [p.id, p.nombre])], "")}
${selector(v, "estilo", "Estilo", [["", "Según el preset"], ["cinetica", "Tipografía cinética"], ["formas", "Formas"], ["mixto", "Mixto"]], "")}
${selector(v, "paleta", "Paleta", [["", "Según el preset"], ...Object.values(PALETAS).map((p): [string, string] => [p.id, p.nombre])], "", `data-paleta-de="paleta"`)}</div>
<div class="nx-fila">${campo(v, "bpm", "BPM (opcional)", { tipo: "number", extra: 'min="30" max="240"' })}${campo(v, "ppp", "Palabras por pulso", { tipo: "number", def: "1", extra: 'min="1" max="8"' })}${campo(v, "formasN", "Número de formas", { tipo: "number", def: "6", extra: 'min="0" max="24"' })}${campo(v, "semilla", "Semilla (opcional)", { tipo: "number", extra: 'step="1"' })}</div></fieldset>
<fieldset><legend>Audio (opcional)</legend><div class="nx-fila">${subida(v, "musicaId", "Música de fondo", "audio", "WAV, MP3, M4A u OGG.")}</div></fieldset>`;
}

/* ---------- lectura del formulario → parámetros ---------- */
const slug = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "");
const num = (s: string | undefined) => (s === undefined || s.trim() === "" ? undefined : Number(s));

function leerHistorias(v: Valores): unknown {
  const personajes = v.personajes.split("\n").map((l) => l.trim()).filter(Boolean).map((l, i) => {
    const m = /^(.*?)\s*(#[0-9a-fA-F]{6})?$/.exec(l)!;
    return { id: `p${i + 1}`, nombre: m[1].trim(), color: m[2] };
  });
  const porNombre = new Map(personajes.map((p) => [slug(p.nombre), p.id]));
  const escenas = v.guion.split(/^\s*-{3,}\s*$/m).map((b) => b.trim()).filter(Boolean).map((b) => {
    let titulo: string | undefined;
    const lineas: { personaje: string; texto: string }[] = [];
    for (const l of b.split("\n").map((x) => x.trim()).filter(Boolean)) {
      if (l.startsWith("#") && titulo === undefined && lineas.length === 0) { titulo = l.replace(/^#+\s*/, ""); continue; }
      const m = /^([^:]{1,40}):\s*(.+)$/.exec(l);
      const id = m ? (slug(m[1]) === "narrador" ? "narrador" : porNombre.get(slug(m[1]))) : undefined;
      lineas.push(m && id ? { personaje: id, texto: m[2] } : { personaje: "narrador", texto: l });
    }
    return { titulo, lineas, pausaFinalSec: num(v.pausa) };
  });
  return { titulo: v.titulo, formato: v.formato, fps: num(v.fps), plantilla: v.plantilla, subtitulos: v.subtitulos || undefined, transicion: v.transicion || undefined, personajes, escenas };
}
/** Estilo Doodle: del formulario a la entrada (lanza Error en español si el guion no se entiende). */
function leerDoodle(v: Valores): EntradaDoodle {
  const l = leerGuionDoodle(v.dPersonajes, v.dGuion);
  if (!l.entrada) throw new Error(l.problemas.slice(0, 8).join(" "));
  return { titulo: v.titulo, formato: v.formato as EntradaDoodle["formato"], fps: num(v.dFps), ...l.entrada };
}
function leerPublicidad(v: Valores): unknown {
  const d = [num(v.d1), num(v.d2), num(v.d3)];
  return {
    marca: v.marca, producto: v.producto, eslogan: v.eslogan, oferta: v.oferta, precio: v.precio === "" ? Number.NaN : Number(v.precio), precioAnterior: num(v.precioAnterior), moneda: v.moneda || undefined,
    cta: v.cta, tarjetaFinal: v.tarjetaTexto || v.tarjetaSub ? { texto: v.tarjetaTexto, subtitulo: v.tarjetaSub } : undefined,
    plantilla: v.plantilla, fps: num(v.fps), transicion: v.transicion || undefined, duracionesSec: d.every((x) => x !== undefined) ? d : undefined,
  };
}
function leerCreativa(v: Valores): unknown {
  return { frase: v.frase, formato: v.formato, fps: num(v.fps), duracionSec: num(v.duracion), paleta: v.paleta || undefined, estilo: v.estilo || undefined, preset: v.preset || undefined, bpm: num(v.bpm), palabrasPorPulso: num(v.ppp), formasN: num(v.formasN), semilla: num(v.semilla) };
}
const CAMPOS: Record<HerramientaMotion, string[]> = {
  historias: ["titulo", "estilo", "dPlantilla", "dFps", "dPersonajes", "dGuion", "motorDoodle", "dEscena", "dSegundo", "plantilla", "formato", "calidad", "personajes", "guion", "subtitulos", "transicion", "fps", "pausa", "musicaId", "vozId"],
  publicidad: ["marca", "producto", "eslogan", "oferta", "precio", "precioAnterior", "moneda", "cta", "tarjetaTexto", "tarjetaSub", "plantilla", "formato", "calidad", "motor", "variantes", "d1", "d2", "d3", "transicion", "fps", "logotipoId", "musicaId", "vozId"],
  creativa: ["frase", "formato", "calidad", "motor", "duracion", "fps", "preset", "estilo", "paleta", "bpm", "ppp", "formasN", "semilla", "musicaId"],
};
function valoresDe(h: HerramientaMotion, f: URLSearchParams): Valores {
  const v: Valores = {};
  for (const k of CAMPOS[h]) v[k] = (f.get(k) ?? "").slice(0, 20000);
  return v;
}
function parametrosDe(h: HerramientaMotion, v: Valores): unknown {
  if (h === "historias" && esDoodle(v)) return { herramienta: h, estilo: "doodle", entrada: leerDoodle(v), calidad: v.calidad, motor: v.motorDoodle || undefined, musicaId: v.musicaId || undefined, vozId: v.vozId || undefined };
  const entrada = h === "historias" ? leerHistorias(v) : h === "publicidad" ? leerPublicidad(v) : leerCreativa(v);
  return { herramienta: h, entrada, calidad: v.calidad, motor: v.motor || undefined, formato: v.formato, variantes: v.variantes === "1", logotipoId: v.logotipoId || undefined, musicaId: v.musicaId || undefined, vozId: v.vozId || undefined };
}

/** Comprueba que las subidas elegidas son del usuario (lo ajeno = no encontrado) y del tipo esperado. */
async function comprobarSubidas(c: Ctx, p: ParametrosMotion) {
  const u = c.v.usuario!;
  const actor = { id: u.id, rol: "guest" as const }; // sin privilegios de administración: solo lo propio
  const pide: [string | undefined, string, string][] = [[p.logotipoId, "imagen", "logotipo"], [p.musicaId, "audio", "música"], [p.vozId, "audio", "voz"]];
  for (const [id, tipo, nombre] of pide) {
    if (!id) continue;
    const f = await c.s.subidas.obtener(actor, id);
    if (f.tipo !== tipo) throw new ErrorHttp(400, `El archivo elegido para ${nombre} debe ser ${tipo === "imagen" ? "una imagen" : "audio"}.`);
    if (tipo === "imagen" && !["png", "jpg", "webp"].includes(f.ext)) throw new ErrorHttp(400, "El logotipo debe ser PNG, JPEG o WebP.");
  }
}

/* ---------- plan ---------- */
const seg = (s: number) => `${s.toFixed(1).replace(".", ",")} s`;
function vistaPlan(plan: PlanMotion, h: HerramientaMotion) {
  const bloques = plan.proyectos.map((x) => {
    const pr = x.proyecto, z = pr.zonaSegura, { width: W, height: H } = pr.size;
    const filas = pr.escenas.map((e, i) => {
      const textos = e.capas.filter((k) => k.tipo === "texto").map((k) => (k.tipo === "texto" ? k.lineas.join(" ") : "")).filter(Boolean);
      return `<tr><td>${i + 1}</td><td>${esc(e.id)}</td><td>${seg(e.duracionSec)}</td><td>${e.capas.length}</td><td>${esc(textos.slice(0, 3).join(" · ").slice(0, 160))}</td></tr>`;
    }).join("");
    return `<div class="mg-plan"><div class="mg-plan__datos"><h3>${esc(x.formato)} · ${W}×${H} px · ${pr.fps} fps</h3>
<p class="nx-pequeno">Duración total: ${seg(pr.escenas.reduce((a, e) => a + e.duracionSec, 0))} · transición: ${esc(pr.transicion.tipo)} (${seg(pr.transicion.duracionSec)})</p>
<div class="nx-tabla-envoltura"><table class="nx-tabla"><thead><tr><th scope="col">N.º</th><th scope="col">Escena</th><th scope="col">Duración</th><th scope="col">Capas</th><th scope="col">Textos</th></tr></thead><tbody>${filas}</tbody></table></div>
<p class="nx-pequeno">Zona segura (px): izquierda ${z.izq}, derecha ${z.der}, arriba ${z.arriba}, abajo ${z.abajo}.</p></div>
<div class="mg-marco" style="aspect-ratio:${W}/${H}" role="img" aria-label="Esquema de la zona segura del formato ${esc(x.formato)}"><div class="mg-seguro" style="left:${(z.izq / W * 100).toFixed(1)}%;right:${(z.der / W * 100).toFixed(1)}%;top:${(z.arriba / H * 100).toFixed(1)}%;bottom:${(z.abajo / H * 100).toFixed(1)}%"><span>Zona segura</span></div></div></div>`;
  }).join("");
  const avisos = plan.avisos.length ? `<ul>${plan.avisos.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>` : `<p class="nx-pequeno">Sin avisos.</p>`;
  const voces = h === "historias" && plan.pistasVoz.length
    ? `<h3>Pistas de voz</h3>${pendiente(AVISO_TTS)}<div class="nx-tabla-envoltura"><table class="nx-tabla"><thead><tr><th scope="col">Personaje</th><th scope="col">Texto</th><th scope="col">Inicio</th><th scope="col">Duración (estimada)</th><th scope="col">Estado</th></tr></thead><tbody>${plan.pistasVoz.slice(0, 80).map((x) => `<tr><td>${esc(x.personaje)}</td><td>${esc(x.texto.slice(0, 120))}</td><td>${seg(x.inicioSec)}</td><td>${seg(x.duracionSec)}</td><td>${insignia(x.estado, x.estado === "lista" ? "ok" : "pendiente")}</td></tr>`).join("")}</tbody></table></div>`
    : "";
  return tarjeta("Vista previa del plan", `<p>El plan es válido. Duración: ${seg(plan.duracionSec)}. Aún no se ha renderizado nada; pulsa «Renderizar» para encolarlo.</p>${bloques}<h3>Avisos</h3>${avisos}${voces}`);
}

/* ---------- Doodle 2D: plan y fotograma ---------- */
type PlanDoodle = ReturnType<typeof construirPlanDoodle>;

/** Fotograma real (el mismo SVG que usan ffmpeg y Remotion) como imagen de datos: un SVG en <img> no ejecuta nada. */
function vistaFotograma(plan: PlanDoodle, escena: number, segundo: number) {
  const h = plan.historia;
  const i = Math.min(h.escenas.length, Math.max(1, Math.round(escena) || 1)) - 1;
  const ini = h.escenas.slice(0, i).reduce((a, e) => a + e.duracionSec, 0);
  const t = ini + Math.min(h.escenas[i].duracionSec, Math.max(0, Number.isFinite(segundo) ? segundo : 0));
  const svg = svgFotograma(h, t, plan.ancho, plan.alto);
  const { escena: e } = escenaEn(h, t);
  const nombres = e.actores.map((a) => `${h.personajes.find((q) => q.id === a.personaje)?.nombre ?? ""} (${a.expresion})`).join(", ");
  return tarjeta("Fotograma de muestra", `<figure class="mg-fotograma"><img class="nx-medio" width="${plan.ancho}" height="${plan.alto}" src="data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}" alt="Fotograma de la escena ${i + 1} en el segundo ${(t - ini).toFixed(1)}: ${esc(nombres)}"><figcaption class="nx-pequeno">Escena ${i + 1}, segundo ${(t - ini).toFixed(1)} · ${plan.ancho}×${plan.alto} px · ${esc(nombres)}</figcaption></figure>`);
}

function vistaPlanDoodle(plan: PlanDoodle) {
  const h = plan.historia;
  const nombre = (id: string) => h.personajes.find((q) => q.id === id)?.nombre ?? id;
  const filas = h.escenas.map((e, i) => `<tr><td>${i + 1}</td><td>${esc(e.fondo)}</td><td>${seg(e.duracionSec)}</td><td>${esc(e.actores.map((a) => `${nombre(a.personaje)}: ${a.expresion}, ${a.accion}`).join(" · "))}</td><td>${esc(e.lineas.map((l) => `${nombre(l.personaje)}: ${l.texto}`).join(" / ").slice(0, 200))}</td></tr>`).join("");
  const avisos = plan.avisos.length ? `<ul>${plan.avisos.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>` : `<p class="nx-pequeno">Sin avisos.</p>`;
  return tarjeta("Vista previa del plan (Doodle 2D)", `<p>El plan es válido: ${h.escenas.length} escenas, ${seg(plan.duracionSec)}, ${plan.ancho}×${plan.alto} px a ${plan.fps} fps. Aún no se ha renderizado nada; pulsa «Renderizar» para encolarlo.</p>
<div class="nx-tabla-envoltura"><table class="nx-tabla"><thead><tr><th scope="col">N.º</th><th scope="col">Fondo</th><th scope="col">Duración</th><th scope="col">Personajes (expresión, acción)</th><th scope="col">Diálogo</th></tr></thead><tbody>${filas}</tbody></table></div>
<h3>Avisos</h3>${avisos}`) + vistaFotograma(plan, 1, 1.8);
}

/* ---------- trabajos ---------- */
const ACTIVO = new Set(["en-cola", "ejecutando"]);
const TONO: Record<string, "ok" | "aviso" | "error" | "pendiente" | "info"> = { completado: "ok", fallido: "error", cancelado: "aviso", "pendiente-validacion": "pendiente", ejecutando: "info", "en-cola": "info" };
const esMotion = (t: TrabajoFila) => t.tipo.startsWith("motion-");

function tarjetaTrabajo(c: Ctx, t: TrabajoFila) {
  const pct = Math.round((t.progreso ?? 0) * 100);
  const mp4 = t.salidas.filter((s) => s.mime === "video/mp4");
  const url = (n: string) => `/motion-graphics/salida/${esc(t.id)}/${esc(n)}`;
  const poster = t.salidas.find((s) => s.nombre === "poster.png");
  const medios = t.estado === "completado" ? mp4.map((s) => `<figure class="mg-resultado"><video class="nx-medio" controls preload="metadata" src="${url(s.nombre)}"${poster ? ` poster="${url("poster.png")}"` : ""}></video><figcaption class="nx-pequeno"><a href="${url(s.nombre)}" download>${esc(s.nombre)}</a> · ${(s.bytes / 1024).toFixed(0)} KB</figcaption></figure>`).join("") : "";
  const voces = t.salidas.some((s) => s.nombre === "voces.json") && t.estado === "completado" ? ` <a href="${url("voces.json")}">Pistas de voz (pendiente-de-tts)</a>` : "";
  const acciones = [
    ACTIVO.has(t.estado) ? botonAccion(c.v, `/motion-graphics/trabajos/${t.id}/cancelar`, "Cancelar", { clase: "nx-boton--peligro nx-boton--pequeno", confirmar: "¿Cancelar este render?" }) : "",
    ["fallido", "cancelado", "pendiente-validacion"].includes(t.estado) ? botonAccion(c.v, `/motion-graphics/trabajos/${t.id}/reintentar`, "Reintentar", { clase: "nx-boton--pequeno" }) : "",
    t.elementoId ? `<a class="nx-boton nx-boton--pequeno" href="/biblioteca">Ver en Mis generaciones</a>` : "",
  ].join(" ");
  return `<article class="mg-trabajo" data-trabajo="${esc(t.id)}" data-recargar><header><strong>${esc(t.titulo)}</strong> <span data-estado>${insignia(t.estado, TONO[t.estado] ?? "info")}</span></header>
<div class="mg-barra" role="progressbar" aria-label="Progreso de ${esc(t.titulo)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><div data-barra style="width:${pct}%"></div></div>
<p class="nx-pequeno"><span data-etapa>${esc(t.etapa ?? "")}</span> <span data-mensaje>${esc(t.mensaje ?? "")}</span>${voces}</p>${medios}<div class="nx-acciones">${acciones}</div></article>`;
}
async function panelTrabajos(c: Ctx, h?: HerramientaMotion) {
  const todos = (await c.s.trabajos.listar(actores(c.v.usuario!).trabajos)).filter((t) => esMotion(t) && t.ownerId === c.v.usuario!.id && (!h || t.tipo === TIPO_TRABAJO[h]));
  return tarjeta("Mis renders", todos.length ? todos.slice(0, 12).map((t) => tarjetaTrabajo(c, t)).join("") : `<p class="nx-vacio-grande">Aún no has renderizado nada aquí.</p>`);
}

async function estadoEjecutor(c: Ctx, h: HerramientaMotion): Promise<string | null> {
  const d = await c.s.trabajos.disponibilidad();
  return d[TIPO_TRABAJO[h]] ?? (c.v.capacidades[CAPACIDAD[h]] ?? null);
}

/** Estado de Remotion en lenguaje llano + aviso de licencia (la selección real del motor la valida el ejecutor). */
function textoRemotion(r: EstadoRemotion): string {
  return r.disponible ? `Remotion disponible (versión ${r.version ?? "desconocida"}).` : `Remotion no disponible: ${r.motivo ?? "sin detalle"}`;
}
function bloqueMotor(v: Valores, r: EstadoRemotion): string {
  return `<fieldset><legend>Motor de render</legend>
${selector(v, "motor", "Motor", [["", "ffmpeg (render actual)"], ["remotion", "Remotion + ffmpeg (composición con capas; el encode final es de ffmpeg)"], ["auto", "Automático (lo decide la operación)"]], "")}
<p class="nx-pequeno" data-remotion="${r.disponible ? "disponible" : "no-disponible"}">${esc(textoRemotion(r))} Si eliges Remotion y no está disponible, el render fallará con el motivo: nunca se cambia a ffmpeg en silencio.</p>
<p class="nx-pequeno">${esc(LICENCIA_REMOTION)}</p></fieldset>`;
}

async function paginaHerramienta(c: Ctx, h: HerramientaMotion, v: Valores, extra = "", estado = 200) {
  const motivo = await estadoEjecutor(c, h);
  const remotionEstado = await detectarRemotion();
  const form = h === "historias" ? formHistorias(c, v, remotionEstado) : h === "publicidad" ? formPublicidad(c, v) : formCreativa(c, v);
  const paletas = h === "historias" ? vistaPaletas(Object.values(PLANTILLAS_HISTORIA).map((p) => p.paleta), Object.fromEntries(Object.values(PLANTILLAS_HISTORIA).map((p) => [p.paleta, p.nombre])))
    : h === "publicidad" ? vistaPaletas(Object.values(PLANTILLAS_PUBLICIDAD).map((p) => p.paleta), Object.fromEntries(Object.values(PLANTILLAS_PUBLICIDAD).map((p) => [p.paleta, p.nombre])))
    : vistaPaletas(Object.keys(PALETAS));
  const cuerpo = `${HEAD}${motivo ? pendiente(`El render no está disponible ahora: ${motivo}`, "Puedes preparar y previsualizar el plan; los trabajos quedarán «pendiente de validación» hasta que el sistema cumpla los requisitos.") : ""}
<p class="nx-texto-2">${esc(DESCRIPCION[h])}</p>${extra}
<form method="post" action="${ruta(h)}/renderizar" class="nx-form mg-form" autocomplete="off">${campoCsrf(c.v)}${form}${h === "historias" ? "" : bloqueMotor(v, remotionEstado)}${botones(h, null)}</form>
${tarjeta("Paletas y contraste", paletas)}${await panelTrabajos(c, h)}`;
  return pagina(c.v, { titulo: ETIQUETA[h], activa: ACTIVA[h], cuerpo, estado });
}

function errores(l: string[]) { return `<div class="nx-flash nx-flash--error" role="alert"><strong>Revisa el formulario:</strong><ul>${l.map((e) => `<li>${esc(e)}</li>`).join("")}</ul></div>`; }

async function preparar(c: Ctx, h: HerramientaMotion): Promise<{ v: Valores; p?: ParametrosMotion; fallo?: string }> {
  const v = valoresDe(h, await c.p.formulario());
  try {
    const p = normalizarParametros(h, parametrosDe(h, v));
    await comprobarSubidas(c, p);
    return { v, p };
  } catch (e) {
    const x = e as { name?: string; codigo?: string };
    if (x.name === "ErrorSubida" || x.name === "ErrorHttp" && (e as ErrorHttp).estado === 404) throw e; // lo ajeno → «no encontrado»
    if (x.name === "ErrorHttp") return { v, fallo: (e as Error).message };
    return { v, fallo: (e as Error).message };
  }
}

function ligadura(r: Rutas, h: HerramientaMotion) {
  r.get(ruta(h), (_p, c) => paginaHerramienta(c, h, {}));
  r.post(`${ruta(h)}/plan`, async (_p, c) => {
    const { v, p, fallo } = await preparar(c, h);
    if (!p) return paginaHerramienta(c, h, v, errores([fallo ?? "Datos no válidos."]), 400);
    try {
      if (p.estilo === "doodle") return await paginaHerramienta(c, h, v, vistaPlanDoodle(construirPlanDoodle(p)));
      return await paginaHerramienta(c, h, v, vistaPlan(construirPlan(p, "/logotipo-pendiente.png"), h));
    } catch (e) { return paginaHerramienta(c, h, v, errores([(e as Error).message]), 400); }
  });
  if (h === "historias") r.post(`${ruta(h)}/fotograma`, async (_p, c) => {
    const { v, p, fallo } = await preparar(c, h);
    if (!esDoodle(v)) return paginaHerramienta(c, h, v, errores(["La vista previa de un fotograma es del estilo Doodle 2D: elige ese estilo."]), 400);
    if (!p) return paginaHerramienta(c, h, v, errores([fallo ?? "Datos no válidos."]), 400);
    try { return await paginaHerramienta(c, h, v, vistaFotograma(construirPlanDoodle(p), Number(v.dEscena), Number(v.dSegundo))); }
    catch (e) { return paginaHerramienta(c, h, v, errores([(e as Error).message]), 400); }
  });
  r.post(`${ruta(h)}/renderizar`, async (_p, c) => {
    const { v, p, fallo } = await preparar(c, h);
    if (!p) return paginaHerramienta(c, h, v, errores([fallo ?? "Datos no válidos."]), 400);
    const actor = actores(c.v.usuario!).trabajos;
    const activos = (await c.s.trabajos.listar(actor)).filter((t) => esMotion(t) && ACTIVO.has(t.estado)).length;
    if (activos >= LIMITES.trabajosActivos) return paginaHerramienta(c, h, v, errores([`Ya tienes ${activos} renders en curso o en cola (máximo ${LIMITES.trabajosActivos}). Espera a que terminen o cancela alguno.`]), 429);
    const titulo = `${ETIQUETA[h]}: ${h === "historias" ? v.titulo : h === "publicidad" ? `${v.marca} · ${v.producto}` : v.frase}`.replace(/\s+/g, " ").slice(0, 120);
    try {
      await c.s.trabajos.encolar(actor, { tipo: TIPO_TRABAJO[h], titulo, parametros: p });
    } catch (e) { return paginaHerramienta(c, h, v, errores([(e as Error).message]), 400); }
    return volver(ruta(h), "ok", "Render en cola. Puedes seguir su progreso abajo.");
  });
}

async function trabajoPropio(c: Ctx, id: string) {
  const t = await c.s.trabajos.obtener({ id: c.v.usuario!.id, rol: "guest" }, id);
  if (!esMotion(t) || t.ownerId !== c.v.usuario!.id) throw new ErrorHttp(404, "Trabajo no encontrado.");
  return t;
}

const MIMES_SALIDA: Record<string, string> = { "video/mp4": "video/mp4", "image/png": "image/png", "application/json": "application/json; charset=utf-8" };

export function registrar(r: Rutas) {
  r.get("/motion-graphics", async (_p, c) => {
    const disp = await c.s.trabajos.disponibilidad();
    const tarjetas = HERRAMIENTAS.map((h) => {
      const m = disp[TIPO_TRABAJO[h]];
      return `<section class="nx-tarjeta"><h2>${esc(ETIQUETA[h])}</h2><p>${esc(DESCRIPCION[h])}</p><p>${m ? insignia("Pendiente de validación", "pendiente") : insignia("Disponible (ffmpeg local)", "ok")}</p>${m ? `<p class="nx-pequeno">${esc(m)}</p>` : ""}<a class="nx-boton nx-boton--primario" href="${ruta(h)}">Abrir ${esc(ETIQUETA[h])}</a></section>`;
    }).join("");
    const rem = await detectarRemotion();
    const cuerpo = `${HEAD}<p class="nx-texto-2">Animaciones programadas con ffmpeg (y, si lo eliges, Remotion para tipografía y capas): no usan GPU ni modelos. Los resultados aparecen aquí y en «Mis generaciones».</p>
<p class="nx-pequeno" data-remotion="${rem.disponible ? "disponible" : "no-disponible"}">${esc(textoRemotion(rem))} ${esc(LICENCIA_REMOTION)}</p>
${pendiente(AVISO_TTS)}<div class="nx-rejilla">${tarjetas}${TARJETA_AUTOMATIZACION}</div>${await panelTrabajos(c)}`;
    return pagina(c.v, { titulo: "Motion Graphics", activa: "motion", cuerpo });
  });
  registrarAutomatizacion(r);
  for (const h of HERRAMIENTAS) ligadura(r, h);
  r.post("/motion-graphics/trabajos/:id/cancelar", async (p, c) => {
    const t = await trabajoPropio(c, p.params.id);
    await c.s.trabajos.cancelar({ id: c.v.usuario!.id, rol: "guest" }, t.id);
    return volver(String(p.cabeceras.referer ? new URL(String(p.cabeceras.referer), "http://x").pathname : "/motion-graphics"), "ok", "Render cancelado.");
  });
  r.post("/motion-graphics/trabajos/:id/reintentar", async (p, c) => {
    const t = await trabajoPropio(c, p.params.id);
    await c.s.trabajos.reintentar({ id: c.v.usuario!.id, rol: "guest" }, t.id);
    return volver(String(p.cabeceras.referer ? new URL(String(p.cabeceras.referer), "http://x").pathname : "/motion-graphics"), "ok", "Render puesto de nuevo en cola.");
  });
  r.get("/motion-graphics/salida/:id/:nombre", async (p, c) => {
    const t = await trabajoPropio(c, p.params.id);
    const s = await c.s.trabajos.rutaSalida({ id: c.v.usuario!.id, rol: "guest" }, t.id, p.params.nombre);
    const mime = MIMES_SALIDA[s.mime];
    if (!mime) throw new ErrorHttp(404, "Archivo no encontrado.");
    return servirArchivo(p, s.ruta, mime, p.params.nombre);
  });
}
