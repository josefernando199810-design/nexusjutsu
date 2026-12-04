// Diagnóstico de dependencias del asistente (Bloque E): para CADA capacidad dice si está disponible y, si no, EXACTAMENTE qué falta y con qué comando
// de Windows se instala. Función pura (sin E/S) a partir de lo detectado de verdad (Ollama /api/tags, visión, embeddings, herramientas locales).
// Los comandos son TEXTO para que el usuario los ejecute: Nexusjutsu no instala ni descarga nada por su cuenta (regla del proyecto) y no se han
// ejecutado en Windows desde esta sesión («pendiente de Windows»). Sugerencias de modelos: la lista de Ollama cambia; vale cualquier modelo con
// la capacidad indicada. Rutas del modelo ggml: el comando oficial de whisper.cpp (models/download-ggml-model.cmd) usa huggingface.co/ggerganov/whisper.cpp.
import type { EstadoHerramientas } from "./analisis/herramientas.ts";
import { MODELO_OLLAMA_POR_DEFECTO } from "./ollama.ts";
import type { EstadoReranker } from "./conocimiento/reranker.ts";

export type Dependencia = {
  id: "chat" | "vision" | "embeddings" | "reranker" | "whisper" | "pdftotext" | "ffmpeg";
  nombre: string;
  /** Qué deja de funcionar si falta. */
  capacidad: string;
  estado: "disponible" | "falta" | "no-comprobado";
  detalle: string;
  /** Piezas concretas que faltan (vacío si está disponible). */
  falta: string[];
  /** Cómo instalarlas en Windows (no se ejecuta nada). */
  instalar: { descripcion: string; comandos: string[] }[];
  nota?: string;
};
export type EntradaDiagnostico = {
  esOllama: boolean; modeloChat: string | null;
  /** Modelos instalados en Ollama; null = no se pudo consultar (apagado o no es Ollama). */
  modelosOllama: string[] | null;
  vision: { disponible: true; modelo: string } | { disponible: false; motivo: string } | null;
  embeddings: { disponible: true; modelo: string } | { disponible: false; motivo: string } | null;
  reranker: EstadoReranker;
  herramientas: EstadoHerramientas;
};

const base = (n: string) => n.toLowerCase().replace(/:latest$/, "");
const WIN = "Ruta del modelo de ejemplo: cámbiala por la tuya.";

export function construirDependencias(e: EntradaDiagnostico): Dependencia[] {
  const out: Dependencia[] = [];
  const chat = e.modeloChat ?? MODELO_OLLAMA_POR_DEFECTO;
  const hayOllama = e.esOllama && e.modelosOllama !== null;
  const tieneChat = !!e.modelosOllama?.some((m) => base(m) === base(chat));
  out.push({
    id: "chat", nombre: `Modelo de chat (${chat})`, capacidad: "Todo el asistente (chat, herramientas, planes de secuencia).",
    estado: !e.esOllama ? "no-comprobado" : !hayOllama ? "falta" : tieneChat ? "disponible" : "falta",
    detalle: !e.esOllama ? "El chat local no es Ollama (puerto 11434): se usa el servidor configurado; no se puede comprobar el modelo." : !hayOllama ? "No se pudo consultar Ollama (¿está apagado?)." : tieneChat ? `«${chat}» está instalado en Ollama.` : `«${chat}» no está instalado en Ollama.`,
    falta: !e.esOllama || tieneChat ? [] : hayOllama ? [`modelo «${chat}»`] : ["Ollama en marcha"],
    instalar: !e.esOllama || tieneChat ? [] : [{ descripcion: hayOllama ? "Descargar el modelo (varios GB; lo ejecutas tú)." : "Instalar y arrancar Ollama, luego descargar el modelo.", comandos: [...(hayOllama ? [] : ["winget install Ollama.Ollama", "ollama serve"]), `ollama pull ${chat}`] }],
  });
  const v = e.vision;
  out.push({
    id: "vision", nombre: "Visión (describir imágenes y fotogramas)", capacidad: "Analizar imágenes y vídeos adjuntos.",
    estado: !e.esOllama ? "falta" : v?.disponible ? "disponible" : "falta",
    detalle: v?.disponible ? `Modelo con capacidad «vision»: ${v.modelo}.` : v ? v.motivo : "El chat local no es Ollama: sin descripción de imágenes ni vídeo.",
    falta: v?.disponible ? [] : e.esOllama ? ["un modelo de Ollama con capacidad «vision»"] : ["Ollama como servidor de chat local"],
    instalar: v?.disponible ? [] : [{ descripcion: "Descargar un modelo con visión (varios GB; sugerencia, vale cualquiera con la capacidad «vision»; compruébalo con «ollama show <modelo>»).", comandos: ["ollama pull qwen2.5vl:7b", "ollama show qwen2.5vl:7b"] }],
  });
  const m = e.embeddings;
  out.push({
    id: "embeddings", nombre: "Embeddings (búsqueda semántica)", capacidad: "Búsqueda semántica en la documentación (sin ellos: búsqueda por palabras BM25).",
    estado: !e.esOllama ? "falta" : m?.disponible ? "disponible" : "falta",
    detalle: m?.disponible ? `Modelo de embeddings: ${m.modelo}.` : m ? m.motivo : "El chat local no es Ollama: búsqueda por palabras.",
    falta: m?.disponible ? [] : ["un modelo de embeddings de Ollama (p. ej. bge-m3 o nomic-embed-text)"],
    instalar: m?.disponible ? [] : [{ descripcion: "Descargar un modelo de embeddings pequeño (unos cientos de MB; lo ejecutas tú).", comandos: ["ollama pull bge-m3"] }],
  });
  out.push({
    id: "reranker", nombre: "Reranker (reordenar resultados)", capacidad: "Reordenar los mejores resultados por similitud de embeddings.",
    estado: e.reranker.disponible ? "disponible" : "falta",
    detalle: e.reranker.disponible ? `${e.reranker.nota} Modelo: ${e.reranker.modelo}.` : e.reranker.motivo,
    falta: e.reranker.disponible ? [] : ["el modelo de embeddings (el reranker lo usa por coseno)"],
    instalar: e.reranker.disponible ? [] : [{ descripcion: "Se activa solo al instalar un modelo de embeddings (Ollama no tiene un endpoint de reranking dedicado; no hay nada más que instalar).", comandos: ["ollama pull bge-m3"] }],
    nota: "Sin reranker, la búsqueda sigue con BM25 y la fusión de rangos.",
  });
  const t = e.herramientas.transcriptor;
  const faltaWhisper = t.disponible ? [] : t.tipo === "whisper-cli" ? ["modelo ggml (variable NEXUS_WHISPER_MODELO)"] : ["whisper-cli (whisper.cpp) en el PATH", "modelo ggml (variable NEXUS_WHISPER_MODELO)"];
  out.push({
    id: "whisper", nombre: "Transcripción (whisper-cli + modelo ggml)", capacidad: "Transcribir el audio de los adjuntos.",
    estado: t.disponible ? "disponible" : "falta",
    detalle: t.disponible ? `Transcriptor local: ${t.tipo}${t.modelo ? ` con modelo ${t.modelo}` : ""}.` : t.motivo ?? "No hay transcriptor local.",
    falta: faltaWhisper,
    instalar: t.disponible ? [] : [
      ...(t.tipo === "whisper-cli" ? [] : [{ descripcion: "Descargar whisper.cpp para Windows (binarios de la página de versiones, o compilarlo según su README) y dejar whisper-cli.exe en una carpeta del PATH.", comandos: ["start https://github.com/ggml-org/whisper.cpp/releases"] }]),
      { descripcion: `Descargar un modelo ggml (comando oficial de whisper.cpp; «base» ≈ 150 MB) y apuntar la variable. ${WIN}`, comandos: [
        'mkdir "%USERPROFILE%\\modelos"',
        'powershell -NoProfile -Command "Start-BitsTransfer -Source https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin -Destination $env:USERPROFILE\\modelos\\ggml-base.bin"',
        'setx NEXUS_WHISPER_MODELO "%USERPROFILE%\\modelos\\ggml-base.bin"'] },
    ],
    nota: "Si whisper-cli no usa la GPU en tu compilación, el motor «whisper» del gestor se registra como CPU (NEXUS_WHISPER_SIN_GPU=1 añade la bandera -ng).",
  });
  const p = e.herramientas.pdftotext;
  out.push({
    id: "pdftotext", nombre: "pdftotext (poppler)", capacidad: "Leer el texto de los PDF adjuntos.",
    estado: p.disponible ? "disponible" : "falta", detalle: p.disponible ? "pdftotext encontrado." : p.motivo ?? "pdftotext no encontrado.",
    falta: p.disponible ? [] : ["pdftotext (poppler) en el PATH"],
    instalar: p.disponible ? [] : [{ descripcion: "Instalar poppler con un gestor de paquetes (elige uno).", comandos: ["scoop install poppler", "choco install poppler"] }],
  });
  const f = e.herramientas.ffmpeg, fp = e.herramientas.ffprobe;
  out.push({
    id: "ffmpeg", nombre: "FFmpeg y ffprobe", capacidad: "Datos técnicos, fotogramas y audio de vídeos y audios adjuntos.",
    estado: f.disponible && fp.disponible ? "disponible" : "falta", detalle: f.disponible && fp.disponible ? "ffmpeg y ffprobe encontrados." : [f.motivo, fp.motivo].filter(Boolean).join(" "),
    falta: [...(f.disponible ? [] : ["ffmpeg"]), ...(fp.disponible ? [] : ["ffprobe"])],
    instalar: f.disponible && fp.disponible ? [] : [{ descripcion: "Instalar FFmpeg (incluye ffprobe).", comandos: ["winget install Gyan.FFmpeg"] }],
  });
  return out;
}
