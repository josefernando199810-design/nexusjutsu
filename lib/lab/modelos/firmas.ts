// Firmas de familias de modelos: tabla INTEGRADA + firmas del USUARIO (archivo JSON en la carpeta de datos, validado de
// forma estricta) para incorporar modelos nuevos sin reconstruir el programa.
//
// REGLA DE HONESTIDAD (no se declara compatibilidad sin evidencia): cada firma lleva `evidencia`:
//   - "nombres de tensores": hay nombres de tensores concretos que la identifican;
//   - "metadatos de cabecera": solo metadatos (modelspec.*, ss_*, general.architecture de GGUF);
//   - "solo nombre de archivo (débil)": únicamente el nombre o la carpeta. Es una PISTA, no una identificación.
// y `verificado: false` salvo que exista prueba con un archivo real. Ninguna firma integrada está verificada: se escribieron
// de memoria sobre código y fichas públicas, SIN ningún archivo real a mano (sesión en la nube). Las firmas del usuario solo
// cuentan como verificadas si aportan `sha256Prueba` (el SHA-256 del archivo real con el que las probó).
//
// Seguridad del JSON del usuario: tamaño ≤ 256 KB, se abre solo si es archivo regular (no tuberías), claves desconocidas
// o «__proto__» → se rechaza TODO el archivo (nada parcial), sin expresiones regulares ni código: solo fragmentos de texto
// (subcadenas) → sin ReDoS. Las cadenas se muestran siempre escapadas en la interfaz.
// Dependencias: solo node:* y ../importador/rutas.ts (abrirArchivoRegular).
import { abrirArchivoRegular } from "../importador/rutas.ts";

export const CLASES_MODELO = [
  "checkpoint", "modelo-imagen", "modelo-video", "lora", "vae", "controlnet", "codificador-texto", "audio", "restaurador",
  "asistente-local", "workflow", "desconocido",
] as const;
export type ClaseModelo = (typeof CLASES_MODELO)[number];

export const ETIQUETA_CLASE: Readonly<Record<ClaseModelo, string>> = {
  checkpoint: "Checkpoint", "modelo-imagen": "Modelo de imagen", "modelo-video": "Modelo de vídeo", lora: "LoRA / LyCORIS", vae: "VAE",
  controlnet: "ControlNet / adaptadores", "codificador-texto": "Codificador de texto / CLIP", audio: "Audio", restaurador: "Restaurador (ampliación, interpolación)",
  "asistente-local": "Asistente local (LLM GGUF)", workflow: "Workflow JSON", desconocido: "Desconocido",
};

export type TipoEvidencia = "nombres de tensores" | "metadatos de cabecera" | "solo nombre de archivo (débil)";

export type Firma = {
  id: string;
  etiqueta: string;
  rol: "familia" | "variante";
  /** Si se indica, fija la clase SOLO cuando la lectura de tensores no pudo clasificar el archivo (nunca la pisa). */
  clase?: ClaseModelo;
  /** Variante: solo se aplica si la familia base (por tensores/metadatos) es una de estas. */
  soloFamilias?: string[];
  /** Solo se aplica si la clase provisional (por tensores) es una de estas. */
  soloClases?: ClaseModelo[];
  tensorAlguno?: string[];
  tensorTodos?: string[];
  nombreContiene?: string[]; // en minúsculas
  nombreRegex?: RegExp; // SOLO firmas integradas (escritas aquí, revisadas); las del usuario no pueden traer regex
  carpetaContiene?: string[]; // segmento de carpeta exacto, en minúsculas
  dependencias?: string[];
  nota?: string;
  evidencia: TipoEvidencia;
  verificado: boolean;
  origen: "integrada" | "usuario";
  sha256Prueba?: string;
};

export type ContextoFirma = {
  nombre: string; // nombre de archivo en minúsculas
  segmentosCarpeta: string[]; // minúsculas
  tensores: readonly string[];
  claseBase: ClaseModelo;
  familiaBase: string | null;
};

const base = (f: Omit<Firma, "verificado" | "origen" | "evidencia"> & { evidencia?: TipoEvidencia }): Firma => ({
  ...f,
  evidencia: f.evidencia ?? (f.tensorAlguno || f.tensorTodos ? "nombres de tensores" : "solo nombre de archivo (débil)"),
  verificado: false,
  origen: "integrada",
});

/**
 * Firmas integradas de familias SIN detector propio en clasificar.ts (las familias con detector por tensores — SD1.5, SDXL,
 * FLUX.1/2, Qwen-Image, Z-Image, HiDream, Wan 2.1/2.2, HunyuanVideo, T5/umT5, CLIP — se aprovechan de ese módulo).
 * Nombres de tensores de VACE y Wan Animate: tomados de memoria del código publicado; sin archivo real → verificado:false.
 * El resto (InfiniteTalk, SCAIL, MiniMax H3, LightX2V, SeedVR2, RelayVSR, SwiftVR, RIFE, FILM, Krea, Qwen Image Edit,
 * IllustriousXL) se queda como «solo nombre de archivo (débil)»: no hay certeza de sus nombres de tensores.
 */
export const FIRMAS_INTEGRADAS: readonly Firma[] = [
  // --- variantes de Wan (tensores) ---
  base({ id: "wan-vace", etiqueta: "Wan VACE", rol: "variante", clase: "modelo-video", tensorAlguno: ["vace_blocks.", "vace_patch_embedding"], soloFamilias: ["wan2.1", "wan2.2", "wan"],
    nota: "Bloques VACE añadidos a Wan; nombres de tensores de memoria del código publicado, sin archivo real." }),
  base({ id: "wan-animate", etiqueta: "Wan Animate", rol: "variante", clase: "modelo-video", tensorAlguno: ["face_adapter.", "pose_patch_embedding", "motion_encoder."], soloFamilias: ["wan2.1", "wan2.2", "wan"],
    nota: "Adaptador facial / codificador de pose y movimiento; nombres de tensores de memoria, sin archivo real." }),
  // --- variantes de modelos de imagen (nombre; misma arquitectura que el modelo base) ---
  base({ id: "flux-krea", etiqueta: "FLUX.1 Krea", rol: "variante", nombreRegex: /krea/, soloFamilias: ["flux1"], nota: "Misma arquitectura que FLUX.1 dev: por tensores no se distingue; solo se ve en el nombre." }),
  base({ id: "qwen-image-edit", etiqueta: "Qwen Image Edit", rol: "variante", nombreRegex: /qwen[-_ ]?image[-_ ]?edit/, soloFamilias: ["qwen-image"], nota: "Misma arquitectura que Qwen-Image; solo se ve en el nombre." }),
  base({ id: "illustrious", etiqueta: "IllustriousXL / NoobAI (SDXL)", rol: "variante", nombreRegex: /illustrious|noobai|(?:^|[^a-z0-9])(?:il|ill)xl/, soloFamilias: ["sdxl", "sdxl-illustrious"], nota: "Es SDXL; la variante solo se sabe por nombre (o por metadatos, que clasificar.ts ya considera)." }),
  // --- vídeo (nombre) ---
  base({ id: "infinitetalk", etiqueta: "InfiniteTalk", rol: "variante", clase: "modelo-video", nombreRegex: /infinite[-_ ]?talk/, nota: "Parche de audio sobre Wan 2.1 I2V; tensores sin confirmar." }),
  base({ id: "scail", etiqueta: "SCAIL", rol: "variante", clase: "modelo-video", nombreRegex: /(?:^|[^a-z0-9])scail/ }),
  base({ id: "minimax-h3", etiqueta: "MiniMax H3", rol: "variante", clase: "modelo-video", nombreRegex: /minimax[-_ ]?h3/, nota: "Licencia con exclusión regional (EE. UU., UE, Reino Unido, Corea del Sur): revisar antes de usar." }),
  base({ id: "lightx2v", etiqueta: "LightX2V (destilación / pocos pasos)", rol: "variante", soloClases: ["lora"], nombreRegex: /lightx2v|light[-_]?x2v|lightning|step[-_]?distill/, nota: "LoRA de destilación por nombre: no se sabe a qué modelo base sirve sin comprobarlo." }),
  // --- restauradores (nombre) ---
  base({ id: "seedvr2", etiqueta: "SeedVR2", rol: "familia", clase: "restaurador", nombreRegex: /seedvr/ }),
  base({ id: "relayvsr", etiqueta: "RelayVSR", rol: "familia", clase: "restaurador", nombreRegex: /relay[-_ ]?vsr/ }),
  base({ id: "swiftvr", etiqueta: "SwiftVR", rol: "familia", clase: "restaurador", nombreRegex: /swift[-_ ]?vr/ }),
  base({ id: "rife", etiqueta: "RIFE (interpolación de fotogramas)", rol: "familia", clase: "restaurador", nombreRegex: /(?:^|[^a-z0-9])rife(?:[-_ ]?v?\d|$|[-_.])/, nota: "Los pesos de RIFE suelen ser .pth/.pkl (pickle): no se abren." }),
  base({ id: "film", etiqueta: "FILM (interpolación de fotogramas)", rol: "familia", clase: "restaurador", nombreRegex: /^film(?:[-_ ]?net.*|[-_ ](?:fp\d+|style|l1)\b.*)?\.[a-z0-9]+$/ }),
  base({ id: "carpeta-upscale", etiqueta: "Carpeta de ampliadores", rol: "familia", clase: "restaurador", carpetaContiene: ["upscale_models"], nota: "Solo por la carpeta." }),
  // --- audio y asistentes (nombre / carpeta) ---
  base({ id: "carpeta-audio", etiqueta: "Carpeta de audio", rol: "familia", clase: "audio", carpetaContiene: ["audio_encoders", "audio_models"], nota: "Solo por la carpeta." }),
  base({ id: "audio-nombre", etiqueta: "Modelo de audio (por nombre)", rol: "familia", clase: "audio", nombreRegex: /whisper|wav2vec|hubert|vocoder|hifigan|bigvgan|kokoro|musicgen|stable[-_ ]?audio|ace[-_ ]?step|f5[-_ ]?tts|(?:^|[^a-z0-9])tts(?:[^a-z0-9]|$)/ }),
  base({ id: "mmproj", etiqueta: "Proyector de visión de un LLM (mmproj)", rol: "familia", clase: "asistente-local", nombreRegex: /mmproj/ }),
];

/** ¿Cumple la firma TODOS los criterios que declara? (los tensores se comparan con distinción de mayúsculas). */
export function coincideFirma(f: Firma, x: ContextoFirma): boolean {
  if (f.soloFamilias && (x.familiaBase === null || !f.soloFamilias.includes(x.familiaBase))) return false;
  if (f.tensorTodos && !f.tensorTodos.every((frag) => x.tensores.some((t) => t.includes(frag)))) return false;
  if (f.tensorAlguno && !f.tensorAlguno.some((frag) => x.tensores.some((t) => t.includes(frag)))) return false;
  if (f.nombreContiene && !f.nombreContiene.some((frag) => x.nombre.includes(frag))) return false;
  if (f.nombreRegex && !f.nombreRegex.test(x.nombre)) return false;
  if (f.carpetaContiene && !f.carpetaContiene.some((seg) => x.segmentosCarpeta.includes(seg))) return false;
  return true;
}

/**
 * Evalúa las firmas aplicables. Una firma que fija `clase` (sin `soloFamilias`) solo se aplica si la lectura no pudo
 * clasificar el archivo ("desconocido") o ya coincide con esa clase: la evidencia de tensores nunca se pisa con un nombre.
 */
export function evaluarFirmas(firmas: readonly Firma[], x: ContextoFirma): Firma[] {
  const out: Firma[] = [];
  for (const f of firmas) {
    if (f.soloClases && !f.soloClases.includes(x.claseBase)) continue;
    if (f.clase && !f.soloFamilias && x.claseBase !== "desconocido" && x.claseBase !== f.clase) continue;
    if (coincideFirma(f, x)) out.push(f);
  }
  return out;
}

// ---------- firmas del usuario (JSON) ----------

export const MAX_BYTES_FIRMAS = 256 * 1024;
export const MAX_FIRMAS_USUARIO = 200;
const CLAVES_FIRMA = new Set(["id", "etiqueta", "rol", "clase", "soloFamilias", "tensorAlguno", "tensorTodos", "nombreContiene", "carpetaContiene", "dependencias", "nota", "sha256Prueba"]);
const RE_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const RE_CTRL = /[\u0000-\u001f\u007f]/;

export type CargaFirmas = { existe: boolean; firmas: Firma[]; errores: string[] };

function texto(v: unknown, max: number, donde: string, errores: string[]): string | null {
  if (typeof v !== "string" || v.length === 0 || v.length > max || RE_CTRL.test(v)) { errores.push(`${donde}: debe ser un texto de 1 a ${max} caracteres, sin caracteres de control.`); return null; }
  return v;
}
function lista(v: unknown, donde: string, errores: string[], minus = false, maxElem = 120): string[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > 20) { errores.push(`${donde}: debe ser una lista de 1 a 20 textos.`); return null; }
  const out: string[] = [];
  for (const x of v) { const t = texto(x, maxElem, donde, errores); if (t === null) return null; out.push(minus ? t.toLowerCase() : t); }
  return out;
}

/** Valida el contenido ya parseado del JSON de firmas. Estricto: cualquier error invalida TODO el archivo. */
export function validarFirmasUsuario(datos: unknown, idsReservados: ReadonlySet<string> = new Set(FIRMAS_INTEGRADAS.map((f) => f.id))): CargaFirmas {
  const errores: string[] = [];
  const raiz = datos as Record<string, unknown> | null;
  if (typeof datos !== "object" || datos === null || Array.isArray(datos)) return { existe: true, firmas: [], errores: ["El archivo debe ser un objeto JSON {\"version\":1,\"firmas\":[…]}."] };
  for (const k of Object.keys(raiz!)) if (k !== "version" && k !== "firmas") errores.push(`Clave desconocida en la raíz: «${k.slice(0, 40)}».`);
  if (raiz!.version !== 1) errores.push("«version» debe ser 1.");
  const arr = raiz!.firmas;
  if (!Array.isArray(arr)) errores.push("«firmas» debe ser una lista.");
  else if (arr.length > MAX_FIRMAS_USUARIO) errores.push(`Hay demasiadas firmas (máximo ${MAX_FIRMAS_USUARIO}).`);
  if (errores.length) return { existe: true, firmas: [], errores };
  const firmas: Firma[] = [];
  const vistos = new Set<string>();
  (arr as unknown[]).forEach((e, i) => {
    const d = `firmas[${i}]`;
    if (typeof e !== "object" || e === null || Array.isArray(e)) { errores.push(`${d}: debe ser un objeto.`); return; }
    const o = e as Record<string, unknown>;
    for (const k of Object.keys(o)) if (!CLAVES_FIRMA.has(k)) errores.push(`${d}: clave desconocida «${k.slice(0, 40)}».`);
    const id = typeof o.id === "string" && RE_ID.test(o.id) ? o.id : null;
    if (!id) errores.push(`${d}.id: solo minúsculas, números, punto, guion y guion bajo (1-64).`);
    else if (vistos.has(id) || idsReservados.has(id)) errores.push(`${d}.id: «${id}» está repetido o choca con una firma integrada.`);
    else vistos.add(id);
    const etiqueta = texto(o.etiqueta, 80, `${d}.etiqueta`, errores);
    const rol = o.rol === undefined ? "familia" : o.rol;
    if (rol !== "familia" && rol !== "variante") errores.push(`${d}.rol: «familia» o «variante».`);
    let clase: ClaseModelo | undefined;
    if (o.clase !== undefined) {
      if (typeof o.clase === "string" && (CLASES_MODELO as readonly string[]).includes(o.clase) && o.clase !== "workflow") clase = o.clase as ClaseModelo;
      else errores.push(`${d}.clase: valor no permitido.`);
    }
    const f: Partial<Firma> = {};
    if (o.soloFamilias !== undefined) { const l = lista(o.soloFamilias, `${d}.soloFamilias`, errores, false, 40); if (l) f.soloFamilias = l; }
    if (o.tensorAlguno !== undefined) { const l = lista(o.tensorAlguno, `${d}.tensorAlguno`, errores); if (l) f.tensorAlguno = l; }
    if (o.tensorTodos !== undefined) { const l = lista(o.tensorTodos, `${d}.tensorTodos`, errores); if (l) f.tensorTodos = l; }
    if (o.nombreContiene !== undefined) { const l = lista(o.nombreContiene, `${d}.nombreContiene`, errores, true); if (l) f.nombreContiene = l; }
    if (o.carpetaContiene !== undefined) { const l = lista(o.carpetaContiene, `${d}.carpetaContiene`, errores, true, 60); if (l) f.carpetaContiene = l; }
    if (o.dependencias !== undefined) { const l = lista(o.dependencias, `${d}.dependencias`, errores, false, 160); if (l) f.dependencias = l; }
    const nota = o.nota === undefined ? undefined : texto(o.nota, 300, `${d}.nota`, errores) ?? undefined;
    let sha: string | undefined;
    if (o.sha256Prueba !== undefined) { if (typeof o.sha256Prueba === "string" && /^[0-9a-fA-F]{64}$/.test(o.sha256Prueba)) sha = o.sha256Prueba.toLowerCase(); else errores.push(`${d}.sha256Prueba: debe tener 64 caracteres hexadecimales.`); }
    if (!f.tensorAlguno && !f.tensorTodos && !f.nombreContiene && !f.carpetaContiene) errores.push(`${d}: indica al menos un criterio (tensorAlguno, tensorTodos, nombreContiene o carpetaContiene).`);
    if (id && etiqueta && (rol === "familia" || rol === "variante")) {
      const porTensor = Boolean(f.tensorAlguno || f.tensorTodos);
      firmas.push({ id, etiqueta, rol, ...(clase ? { clase } : {}), ...f, ...(nota ? { nota } : {}), ...(sha ? { sha256Prueba: sha } : {}),
        evidencia: porTensor ? "nombres de tensores" : "solo nombre de archivo (débil)", verificado: sha !== undefined, origen: "usuario" });
    }
  });
  if (errores.length) return { existe: true, firmas: [], errores: errores.slice(0, 12) };
  return { existe: true, firmas, errores: [] };
}

/** Lee y valida el JSON de firmas del usuario. NUNCA lanza: sin archivo → vacío; inválido → vacío + errores en español. */
export async function cargarFirmasUsuario(ruta: string): Promise<CargaFirmas> {
  let fh;
  try { fh = await abrirArchivoRegular(ruta); } catch (e) {
    const cod = (e as NodeJS.ErrnoException).code;
    if (cod === "ENOENT") return { existe: false, firmas: [], errores: [] };
    return { existe: true, firmas: [], errores: [`No se pudo abrir el archivo de firmas: ${(e as Error).message}`] };
  }
  try {
    const { size } = await fh.stat();
    if (size > MAX_BYTES_FIRMAS) return { existe: true, firmas: [], errores: [`El archivo de firmas es demasiado grande (máximo ${MAX_BYTES_FIRMAS / 1024} KB).`] };
    const buf = Buffer.alloc(size);
    let hecho = 0;
    while (hecho < size) { const { bytesRead } = await fh.read(buf, hecho, size - hecho, hecho); if (bytesRead === 0) break; hecho += bytesRead; }
    let datos: unknown;
    try { datos = JSON.parse(buf.toString("utf8", 0, hecho)); } catch { return { existe: true, firmas: [], errores: ["El archivo de firmas no es JSON válido."] }; }
    return validarFirmasUsuario(datos);
  } finally { await fh.close().catch(() => undefined); }
}
