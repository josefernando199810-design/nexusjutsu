/*
 * Flujos de nodos de Motion Graphics — traducción de un flujo guardado a lo que SÍ se puede ejecutar hoy.
 * Qué hace: `traducirFlujo(flujo, plan)` recorre el plan (listo/bloqueado por nodo, ver grafo.ts) y convierte los nodos «listo» en
 *   (1) los parámetros de UN render con las herramientas existentes (`construirHistoria` / `construirPublicidad` /
 *   `construirCreativa` + `renderizarProyecto`, que invoca el ejecutor de la cola) y (2) opcionalmente los metadatos de texto.
 *   Devuelve además un informe por nodo: ejecutado · contexto (solo aporta datos) · bloqueado (con el motivo del plan) · omitido.
 *   Lógica PURA, sin E/S ni ffmpeg: la ejecución real está en lib/lab/app/ejecutores/motion-flujo.ts.
 * Reglas honestas: los nodos bloqueados (IA, voz, 3D, entradas sin conectar, parámetros inválidos) NUNCA se simulan: se informan
 *   con su motivo. No existe ningún nodo de publicación (PUBLICA_EN_REDES = false): solo se produce vídeo y texto locales.
 * Cómo se leen los datos: el nodo «Guion» alimenta el render. Historias: formato del guion («# Escena», «personaje: frase», «---»);
 *   Publicidad: líneas «marca: …», «producto: …», «precio: …», «cta: …» (+ eslogan, oferta, moneda, precio anterior);
 *   Creativa: el texto es la frase. «Estilo» elige plantilla/preset (y paleta en Creativa); «Animación 2D» aporta formato y
 *   calidad; «Exportación» sustituye la calidad; «Efectos» la transición; «Subtítulos» el estilo (solo Historias);
 *   «Música» el id de una subida de audio del dueño.
 *   Nodos «Archivo de entrada: vídeo/imagen/audio» (entrada de una carpeta vigilada): se traducen a `usosEntrada` (los procesa el ejecutor con ffmpeg sobre el archivo
 *   REAL del trabajo); si el tipo del archivo no coincide con el del nodo, el nodo queda «omitido» con el motivo; el audio de entrada suena como música del render. «Segundos por escena» y el volumen de «Música» no se aplican (se avisa).
 * Sin verificar: calidad del resultado con guiones muy largos o ambiguos; con varias «Animación 2D» solo se renderiza la primera.
 */
import { PALETAS, PLANTILLAS_HISTORIA, PLANTILLAS_PUBLICIDAD, PRESETS_CREATIVA, TRANSICIONES } from "../herramientas/index.ts";
import { planificar, type Flujo, type NodoFlujo, type PlanFlujo } from "./grafo.ts";
import type { HerramientaFlujo } from "./modo-sencillo.ts";
import type { RedDestino } from "./metadatos.ts";

export type EstadoPaso = "ejecutado" | "contexto" | "bloqueado" | "omitido";
export interface PasoFlujo { id: string; tipo: string; etiqueta: string; estado: EstadoPaso; detalle: string }
export interface RenderFlujo {
  herramienta: HerramientaFlujo;
  /** Forma esperada por `normalizarParametros` de ejecutores/motion.ts (se vuelve a validar allí). */
  parametros: { entrada: Record<string, unknown>; calidad: "borrador" | "final"; formato?: string; musicaId?: string };
}
export interface MetadatosFlujo { guion: string; titulo?: string; canal?: string; red: RedDestino }
export type MedioEntrada = "video" | "imagen" | "audio";
/** Qué archivo trae el trabajo (lo decide el ejecutor a partir de `entrada`); sin él, los nodos «Archivo de entrada» no se ejecutan. */
export interface ContextoEntrada { tipo: MedioEntrada | null; subidaId?: string; nombre?: string }
/** Un nodo «Archivo de entrada» que SÍ debe procesar el archivo real (ffmpeg, en el ejecutor). */
export interface UsoEntrada { nodoId: string; tipo: MedioEntrada; formato: string; inicio: number; fin: number; salida: string }
export const NODO_ENTRADA: Readonly<Record<string, MedioEntrada>> = { "entrada-video": "video", "entrada-imagen": "imagen", "entrada-audio": "audio" };
const ETIQUETA_MEDIO: Record<MedioEntrada, string> = { video: "un vídeo", imagen: "una imagen", audio: "un audio" };
const EXT_SALIDA: Record<MedioEntrada, string> = { video: "mp4", imagen: "png", audio: "m4a" };
export interface TraduccionFlujo {
  herramienta?: HerramientaFlujo;
  /** Nodos «Archivo de entrada» listos (de cualquier tipo): si hay alguno, el trabajo DEBE traer un archivo. */
  entradasEsperadas: MedioEntrada[];
  /** Hay algún nodo «Archivo de entrada» en el flujo (aunque esté bloqueado). */
  tieneNodoEntrada: boolean;
  /** Los nodos que procesan el archivo recibido (su tipo coincide con el del archivo). */
  usosEntrada: UsoEntrada[];
  render: RenderFlujo | null;
  /** Por qué no hay render (nodo ausente o bloqueado). */
  motivoSinRender: string | null;
  metadatos: MetadatosFlujo | null;
  pasos: PasoFlujo[];
  avisos: string[];
  /** Datos que faltan para renderizar (p. ej. «precio» en Publicidad); si hay alguno, el ejecutor no renderiza y falla con ellos. */
  problemas: string[];
  /** Errores de los nodos «Archivo de entrada» (p. ej. recorte con el fin antes del inicio); impiden ejecutar aunque no haya render. */
  problemasEntrada: string[];
}

const sinAcentos = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");
const slug = (s: string) => sinAcentos(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32);
const MAX_LINEA = 380;
const trozos = (t: string): string[] => {
  const out: string[] = [];
  let resto = t.trim();
  while (resto.length > MAX_LINEA) {
    let corte = resto.lastIndexOf(" ", MAX_LINEA);
    if (corte < MAX_LINEA / 2) corte = MAX_LINEA;
    out.push(resto.slice(0, corte).trim());
    resto = resto.slice(corte).trim();
  }
  if (resto) out.push(resto);
  return out;
};

type Linea = { personaje: string; texto: string };
type EscenaGuion = { titulo?: string; lineas: Linea[] };

/** «Nombre #rrggbb» por línea → personajes con id seguro. El «narrador» es reservado (siempre existe). */
export function parsearPersonajes(texto: string, max = 12): { personajes: { id: string; nombre: string; color?: string }[]; avisos: string[] } {
  const personajes: { id: string; nombre: string; color?: string }[] = [];
  const avisos: string[] = [];
  for (const crudo of texto.split("\n")) {
    const l = crudo.trim();
    if (!l) continue;
    const m = /^(.*?)(?:\s+(#[0-9a-fA-F]{6}))?$/.exec(l)!;
    const nombre = m[1].trim().slice(0, 40);
    const id = slug(nombre);
    if (!id || id === "narrador") continue;
    if (personajes.some((p) => p.id === id)) { avisos.push(`Personaje repetido «${nombre}»: se ignora.`); continue; }
    if (personajes.length >= max) { avisos.push(`Hay más de ${max} personajes: se ignoran los últimos.`); break; }
    personajes.push({ id, nombre, ...(m[2] ? { color: m[2] } : {}) });
  }
  return { personajes, avisos };
}

/** Guion de Historias: «# Título» abre escena, «---» la cierra, «personaje: frase» o texto suelto (narrador). */
export function parsearGuionHistoria(texto: string, idsPersonajes: string[]): { escenas: EscenaGuion[]; problemas: string[] } {
  const escenas: EscenaGuion[] = [];
  const problemas: string[] = [];
  let actual: EscenaGuion = { lineas: [] };
  const cerrar = () => { if (actual.lineas.length) escenas.push(actual); actual = { lineas: [] }; };
  const conocidos = new Set(["narrador", ...idsPersonajes]);
  for (const crudo of texto.split("\n")) {
    const l = crudo.trim();
    if (!l) continue;
    if (/^-{3,}$/.test(l)) { cerrar(); continue; }
    const t = /^#+\s*(.*)$/.exec(l);
    if (t) { cerrar(); actual = { titulo: t[1].trim().slice(0, 120) || undefined, lineas: [] }; continue; }
    const d = /^([^:]{1,40}):\s*(.+)$/.exec(l);
    let personaje = "narrador", frase = l;
    if (d) {
      const id = slug(d[1]);
      if (conocidos.has(id)) { personaje = id; frase = d[2]; }
      else problemas.push(`El guion usa al personaje «${d[1].trim()}», que no está en el nodo «Personajes» (añádelo o usa «narrador»).`);
    }
    for (const c of trozos(frase)) actual.lineas.push({ personaje, texto: c });
  }
  cerrar();
  return { escenas, problemas: [...new Set(problemas)] };
}

const CLAVES_PUBLICIDAD: Record<string, string> = {
  marca: "marca", producto: "producto", eslogan: "eslogan", lema: "eslogan", oferta: "oferta", precio: "precio",
  "precio-anterior": "precioAnterior", anterior: "precioAnterior", moneda: "moneda", cta: "cta", "llamada-a-la-accion": "cta", llamada: "cta",
};
const numero = (v: string): number => { const m = /-?\d+(?:[.,]\d+)?/.exec(v); return m ? Number(m[0].replace(",", ".")) : Number.NaN; };

/** Publicidad: líneas «clave: valor». Devuelve la entrada (precio NaN si falta) y las claves obligatorias ausentes. */
export function parsearGuionPublicidad(texto: string): { entrada: Record<string, unknown>; faltan: string[] } {
  const e: Record<string, unknown> = {};
  for (const crudo of texto.split("\n")) {
    const m = /^([^:]{1,30}):\s*(.+)$/.exec(crudo.trim());
    const clave = m ? CLAVES_PUBLICIDAD[slug(m[1])] : undefined;
    if (!m || !clave) continue;
    const v = m[2].trim();
    e[clave] = clave === "precio" || clave === "precioAnterior" ? numero(v) : v;
  }
  const faltan = ["marca", "producto", "precio", "cta"].filter((k) => e[k] === undefined || (k === "precio" && Number.isNaN(e[k])));
  if (e.precio === undefined) e.precio = Number.NaN;
  return { entrada: e, faltan };
}

export function traducirFlujo(f: Flujo, plan: PlanFlujo = planificar(f), opciones: { entrada?: ContextoEntrada } = {}): TraduccionFlujo {
  const estado = new Map(plan.nodos.map((n) => [n.id, n]));
  const nodo = (id: string) => f.nodos.find((n) => n.id === id);
  const listo = (n?: NodoFlujo) => !!n && estado.get(n.id)?.estado === "listo";
  const origen = (hasta: string, puerto: string): NodoFlujo | undefined => {
    const c = f.conexiones.find((x) => x.hasta === hasta && x.puertoEntrada === puerto);
    const n = c ? nodo(c.desde) : undefined;
    return listo(n) ? n : undefined;
  };
  const str = (n: NodoFlujo | undefined, k: string): string | undefined => { const v = n?.parametros[k]; return typeof v === "string" && v.trim() ? v : undefined; };
  const listos = (tipo: string) => f.nodos.filter((n) => n.tipo === tipo && listo(n));
  const avisos: string[] = [...plan.avisos.filter((a) => !/determinista/.test(a))];
  const problemas: string[] = [];

  const pasos = new Map<string, PasoFlujo>();
  for (const n of plan.nodos) {
    pasos.set(n.id, { id: n.id, tipo: n.tipo, etiqueta: n.etiqueta, estado: n.estado === "listo" ? "omitido" : "bloqueado",
      detalle: n.estado === "listo" ? "Listo, pero sin efecto en esta ejecución." : n.motivos.join(" ") });
  }
  const marcar = (n: NodoFlujo | undefined, estadoPaso: EstadoPaso, detalle: string) => { const p = n && pasos.get(n.id); if (p && p.estado !== "bloqueado") { p.estado = estadoPaso; p.detalle = detalle; } };
  for (const n of f.nodos) if (listo(n) && ["proyecto", "nicho", "tema", "idea", "personajes", "estilo", "guion"].includes(n.tipo)) marcar(n, "contexto", "Aporta datos al render (ver el nodo que lo consume).");

  const herramienta = f.herramienta;
  const proyecto = listos("proyecto")[0];
  const tituloProyecto = str(proyecto, "nombre");

  /* ---------- archivo de entrada (carpeta vigilada): el ejecutor lo procesa con ffmpeg ---------- */
  const entradasEsperadas: MedioEntrada[] = [];
  const usosEntrada: UsoEntrada[] = [];
  const problemasEntrada: string[] = [];
  const tieneNodoEntrada = f.nodos.some((n) => n.tipo in NODO_ENTRADA);
  const ce = opciones.entrada;
  for (const n of f.nodos) {
    const tipo = NODO_ENTRADA[n.tipo];
    if (!tipo || !listo(n)) continue;
    entradasEsperadas.push(tipo);
    if (!ce) { marcar(n, "omitido", "Necesita el archivo que entrega una carpeta vigilada; este trabajo no trae ninguno."); continue; }
    if (ce.tipo !== tipo) { marcar(n, "omitido", `Espera ${ETIQUETA_MEDIO[tipo]}, pero el archivo recibido es ${ce.tipo ? ETIQUETA_MEDIO[ce.tipo] : "de otro tipo"}: no se usa en este nodo.`); continue; }
    const num = (k: string) => (typeof n.parametros[k] === "number" ? (n.parametros[k] as number) : 0);
    const formato = typeof n.parametros.formato === "string" ? n.parametros.formato : "original";
    const salida = `${n.tipo}${usosEntrada.some((u) => u.tipo === tipo) ? `-${n.id}` : ""}.${EXT_SALIDA[tipo]}`;
    if (tipo !== "imagen" && num("fin") > 0 && num("fin") <= num("inicio")) { problemasEntrada.push(`En «${n.id}» el fin del recorte debe ser posterior al inicio.`); }
    usosEntrada.push({ nodoId: n.id, tipo, formato, inicio: num("inicio"), fin: num("fin"), salida });
    marcar(n, "ejecutado", `Procesa el archivo real recibido (${ce.nombre ?? "carpeta vigilada"}) con ffmpeg y lo guarda como «${salida}».`);
  }

  for (const x of listos("exportacion")) {
    const o = origen(x.id, "video");
    if (o && usosEntrada.some((u) => u.nodoId === o.id)) marcar(x, "ejecutado", "El vídeo derivado del archivo de entrada queda en «Mis generaciones» (solo local).");
  }

  /* ---------- metadatos (texto local; no se publica nada) ---------- */
  let metadatos: MetadatosFlujo | null = null;
  const mNodo = listos("metadatos")[0];
  if (mNodo) {
    const fuente = origen(mNodo.id, "guion");
    const guion = str(fuente, "texto") ?? str(fuente, "tema") ?? str(fuente, "idea") ?? "";
    if (guion.trim()) {
      const red = (["youtube", "tiktok", "instagram"].includes(String(mNodo.parametros.red)) ? mNodo.parametros.red : "youtube") as RedDestino;
      metadatos = { guion, titulo: tituloProyecto, canal: str(proyecto, "canal"), red };
      marcar(mNodo, "ejecutado", `Se genera «metadatos.json» (${red}); es texto para copiar, no se publica nada.`);
    } else marcar(mNodo, "omitido", "El nodo conectado no tiene texto; no se generan metadatos.");
  }

  /* ---------- render ---------- */
  const anims = listos("animacion-2d");
  const anim = anims[0];
  let render: RenderFlujo | null = null;
  let motivoSinRender: string | null = null;
  if (!herramienta) motivoSinRender = "El flujo no indica la herramienta (Historias, Publicidad o Creativa).";
  else if (!anim) {
    const b = f.nodos.find((n) => n.tipo === "animacion-2d");
    motivoSinRender = b ? `El nodo «Animación 2D» está bloqueado: ${estado.get(b.id)?.motivos.join(" ") || "sin motivo"}` : "El flujo no tiene un nodo «Animación 2D»: no hay nada que renderizar.";
  } else {
    for (const extra of anims.slice(1)) marcar(extra, "omitido", "Solo se renderiza la primera «Animación 2D» del flujo.");
    const escenasN = origen(anim.id, "escenas");
    const guionN = escenasN ? origen(escenasN.id, "guion") : undefined;
    const estiloN = origen(anim.id, "estilo") ?? (escenasN ? origen(escenasN.id, "estilo") : undefined);
    const personajesN = escenasN ? origen(escenasN.id, "personajes") : undefined;
    const texto = str(guionN, "texto") ?? "";
    const exp = listos("exportacion")[0];
    const calidad = (exp ? exp.parametros.calidad : anim.parametros.calidad) === "final" ? "final" : "borrador";
    const formato = typeof anim.parametros.formato === "string" ? anim.parametros.formato : "9:16";
    const efectos = listos("efectos")[0];
    const transicion = str(efectos, "transicion");
    const subs = listos("subtitulos")[0];
    const musica = listos("musica")[0];
    const usoAudio = usosEntrada.find((u) => u.tipo === "audio");
    const musicaId = str(musica, "archivo") ?? (usoAudio ? ce?.subidaId : undefined);
    if (usoAudio && !ce?.subidaId && !str(musica, "archivo")) avisos.push("El audio de entrada no suena como música del render (no quedó registrado como subida: supera el límite automático).");
    const plantilla = str(estiloN, "plantilla");
    const paleta = str(estiloN, "paleta");
    const dur = escenasN && typeof escenasN.parametros.duracionEscena === "number" ? escenasN.parametros.duracionEscena : undefined;
    if (dur !== undefined) avisos.push("«Segundos por escena» no se aplica: la duración la fija la herramienta (según el texto o su plantilla).");
    if (!texto.trim()) problemas.push("El nodo «Guion» conectado a «Escenas» está vacío.");
    const entrada: Record<string, unknown> = { formato };
    if (transicion && herramienta !== "creativa") { if ((TRANSICIONES as string[]).includes(transicion)) entrada.transicion = transicion; else problemas.push(`La transición «${transicion}» no existe (opciones: ${TRANSICIONES.join(", ")}).`); }
    else if (transicion) marcar(efectos, "omitido", "Las transiciones no se usan en Animación creativa.");
    const usaPlantilla = (cat: object, que: string): string | undefined => {
      if (!plantilla) return undefined;
      if (plantilla in cat) return plantilla;
      avisos.push(`La plantilla «${plantilla}» no existe en ${que}: se usa la predeterminada.`);
      return undefined;
    };
    if (herramienta === "historias") {
      const per = parsearPersonajes(str(personajesN, "lista") ?? "");
      avisos.push(...per.avisos);
      const g = parsearGuionHistoria(texto, per.personajes.map((p) => p.id));
      problemas.push(...g.problemas);
      const pl = usaPlantilla(PLANTILLAS_HISTORIA, "Historias");
      Object.assign(entrada, { titulo: tituloProyecto ?? str(origen(guionN?.id ?? "", "tema"), "tema") ?? f.nombre, personajes: per.personajes, escenas: g.escenas.map((e) => ({ ...(e.titulo ? { titulo: e.titulo } : {}), lineas: e.lineas })), ...(pl ? { plantilla: pl } : {}) });
      if (subs) { const m = { palabra: "karaoke", karaoke: "karaoke", fundido: "fundido", ninguna: "ninguna" }[String(subs.parametros.estilo ?? "")]; if (m) entrada.subtitulos = m; marcar(subs, "ejecutado", `Subtítulos quemados en el vídeo (estilo ${m ?? "de la plantilla"}).`); }
      else entrada.subtitulos = "ninguna";
    } else if (herramienta === "publicidad") {
      const pub = parsearGuionPublicidad(texto);
      Object.assign(entrada, pub.entrada);
      delete entrada.formato;
      if (pub.faltan.length) problemas.push(`Faltan datos de la publicidad: ${pub.faltan.join(", ")}. Escríbelos en el nodo «Guion», una línea por dato (p. ej. «marca: Mi marca», «precio: 19,90»).`);
      const pl = usaPlantilla(PLANTILLAS_PUBLICIDAD, "Publicidad");
      if (pl) entrada.plantilla = pl;
      if (subs) marcar(subs, "omitido", "Publicidad no usa subtítulos.");
    } else {
      const palabras = texto.split("\n").filter((l) => !/^\s*(#|-{3,})/.test(l)).join(" ").split(/\s+/).filter(Boolean);
      if (palabras.length > 64) avisos.push("El texto tiene más de 64 palabras: solo se usan las 64 primeras.");
      entrada.palabras = palabras.slice(0, 64);
      const pl = usaPlantilla(PRESETS_CREATIVA, "Animación creativa");
      if (pl) entrada.preset = pl;
      if (paleta) { if (paleta in PALETAS) entrada.paleta = paleta; else avisos.push(`La paleta «${paleta}» no existe: se usa la del preset.`); }
      if (subs) marcar(subs, "omitido", "Animación creativa no usa subtítulos.");
    }
    if (herramienta !== "creativa" && paleta) avisos.push("La paleta del nodo «Estilo» solo se aplica en Animación creativa; aquí manda la plantilla.");
    marcar(anim, "ejecutado", `Render real con ffmpeg (${herramienta}, ${formato}, ${calidad}).`);
    marcar(escenasN, "ejecutado", "Define las escenas del render a partir del guion.");
    if (exp) marcar(exp, "ejecutado", `Calidad «${calidad}»; el vídeo queda en «Mis generaciones» (solo local).`);
    if (efectos && herramienta !== "creativa" && entrada.transicion) marcar(efectos, "ejecutado", `Transición «${String(entrada.transicion)}».`);
    for (const p of listos("produccion")) marcar(p, "ejecutado", "Une escenas, audio y subtítulos: lo hace el render.");
    if (musica) {
      if (musicaId) { marcar(musica, "ejecutado", "Se mezcla la música subida (volumen fijo del render)."); avisos.push("El volumen del nodo «Música» no se aplica: el render usa un volumen fijo."); }
      else marcar(musica, "omitido", "Sin id de subida de audio: no se añade música (no se genera ninguna).");
    }
    for (const n of f.nodos) if (n.tipo === "voz" && estado.get(n.id)?.estado === "bloqueado") avisos.push("El vídeo se genera sin voz sintética (no hay TTS).");
    render = { herramienta, parametros: { entrada, calidad, ...(herramienta === "publicidad" ? { formato } : {}), ...(musicaId ? { musicaId } : {}) } };
  }
  if (!render) problemas.length = 0;
  return { herramienta, entradasEsperadas, tieneNodoEntrada, usosEntrada, render, motivoSinRender, metadatos, pasos: plan.nodos.map((n) => pasos.get(n.id)!), avisos: [...new Set(avisos)], problemas, problemasEntrada };
}

