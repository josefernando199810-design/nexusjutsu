// Interpretación de errores de trabajos para la herramienta `explicarError` del asistente (solo lectura).
// Qué hace: junta (1) el trabajo fallido DEL PROPIO usuario (el mensaje es dato no confiable), (2) lo que se midió en experiencias parecidas
// del usuario (errores con solución registrada) y (3) fragmentos de la documentación del repositorio (RAG) para proponer causa y solución
// CITANDO FUENTES. Cada afirmación lleva su certeza: «medido» (una experiencia real del usuario), «documentado» (texto de un documento del
// repositorio, con su ruta) o «supuesto» (patrón por el texto del error: es una hipótesis, no un diagnóstico). Nunca se inventan comandos
// ni rutas: las soluciones de patrón son pasos genéricos y comprobables. Función pura (sin E/S): el proveedor reúne los datos.
export type TrabajoFallido = { id: string; tipo: string; titulo: string; estado: string; error: string | null };
export type ExperienciaSimilar = { tipo: string; resultado: string; error?: unknown; solucion?: unknown; duracion?: string; modelo?: unknown };
export type FragmentoDoc = { fuente: string; titulo: string; texto: string };
export type Certeza = "medido" | "documentado" | "supuesto";
export type Hallazgo = { certeza: Certeza; texto: string; fuente?: string };

const PATRONES: { id: string; re: RegExp; causa: string; solucion: string }[] = [
  { id: "memoria-gpu", re: /out of memory|cuda.*memory|oom|memoria de v[ií]deo|vram/i, causa: "Se acabó la memoria de la GPU (VRAM).", solucion: "Reduce la resolución, la duración o el número de variantes; cierra otras aplicaciones que usen la GPU; vuelve a intentarlo cuando no haya otra generación en marcha. No se baja la calidad sin tu confirmación." },
  { id: "sin-modelo", re: /no se encontr[oó].*modelo|model.*not found|sin modelo|no hay un modelo|checkpoint.*(falta|missing)|ckpt_name/i, causa: "Falta un modelo (o su archivo no está donde ComfyUI lo espera).", solucion: "Comprueba en «Modelos» que el modelo esté registrado y que su archivo exista; vuelve a analizar los recursos. Nexusjutsu no descarga modelos por su cuenta." },
  { id: "comfyui-apagado", re: /comfyui.*(no responde|apagado|connection|conectar)|econnrefused|fetch failed|no se pudo conectar/i, causa: "No hay conexión con ComfyUI (apagado o con otra dirección).", solucion: "Enciende ComfyUI y revisa la dirección en Sistema; el trabajo puede reintentarse desde la cola." },
  { id: "ffmpeg", re: /ffmpeg|ffprobe/i, causa: "Un paso con ffmpeg falló o ffmpeg no está disponible.", solucion: "Comprueba que ffmpeg y ffprobe estén instalados y en el PATH (la pantalla Sistema lo indica) y que el archivo de entrada no esté dañado." },
  { id: "nodo-faltante", re: /missing.*node|nodo.*(falta|no existe)|class_type|node.*not.*found|unknown node/i, causa: "El workflow usa un nodo que ComfyUI no tiene instalado.", solucion: "Instala el nodo personalizado que indica el workflow (con el gestor de ComfyUI) o usa otro workflow validado de la Biblioteca." },
  { id: "pendiente-validacion", re: /pendiente.*validaci[oó]n|necesita comfyui/i, causa: "El trabajo espera a que haya ComfyUI y un modelo utilizables (no es un fallo del archivo).", solucion: "Enciende ComfyUI con el modelo registrado y pulsa «Reintentar» en la cola." },
  { id: "parametros", re: /no es v[aá]lid|debe ser|indica entre|demasiado largo|no v[aá]lida?/i, causa: "Un parámetro del trabajo no pasó la validación.", solucion: "Corrige el parámetro que nombra el mensaje (el texto del error lo indica) y envía de nuevo." },
  { id: "disco", re: /enospc|no space|espacio en disco|disk full/i, causa: "Se acabó el espacio en disco.", solucion: "Libera espacio en el disco de datos (la pantalla Recursos muestra el espacio libre) y reintenta. No se borra nada solo." },
];

export type EntradaExplicacion = { trabajo: TrabajoFallido | null; consulta?: string; experiencias: ExperienciaSimilar[]; documentos: FragmentoDoc[]; avisoDocumentos?: string | null };
export type Explicacion = {
  trabajo: TrabajoFallido | null; mensajeAnalizado: string | null;
  causas: Hallazgo[]; soluciones: Hallazgo[]; fuentes: { fuente: string; titulo: string; fragmento: string }[];
  /** Lo que NO se pudo comprobar (para que el asistente lo diga). */
  limitaciones: string[]; nota: string;
};

const texto = (v: unknown): string => (typeof v === "string" ? v : "");

export function explicarErrorDeTrabajo(e: EntradaExplicacion): Explicacion {
  const mensaje = (e.trabajo?.error ?? e.consulta ?? "").trim() || null;
  const causas: Hallazgo[] = [], soluciones: Hallazgo[] = [], limitaciones: string[] = [];
  if (!e.trabajo && !e.consulta) limitaciones.push("No hay ningún trabajo tuyo con error ni un texto de error que analizar.");
  if (mensaje) {
    for (const p of PATRONES) if (p.re.test(mensaje)) {
      causas.push({ certeza: "supuesto", texto: `${p.causa} (hipótesis por el texto del error; no está confirmada).` });
      soluciones.push({ certeza: "supuesto", texto: p.solucion });
    }
    if (!causas.length) limitaciones.push("El texto del error no coincide con ningún patrón conocido: no se propone una causa por reglas.");
  }
  for (const x of e.experiencias) {
    const sol = texto(x.solucion).trim(), err = texto(x.error).trim();
    if (x.resultado === "completado" && sol) soluciones.push({ certeza: "medido", texto: `En un trabajo tuyo parecido (${x.tipo}${x.duracion ? `, ${x.duracion}` : ""}) un fallo previo se resolvió así: ${sol.slice(0, 300)}` });
    else if (x.resultado === "fallido" && err) causas.push({ certeza: "medido", texto: `Un trabajo tuyo parecido (${x.tipo}) también falló con: ${err.slice(0, 200)}.` });
  }
  if (!e.experiencias.length) limitaciones.push("No hay experiencias tuyas parecidas registradas: no hay una solución medida.");
  const fuentes = e.documentos.slice(0, 3).map((d) => ({ fuente: d.fuente, titulo: d.titulo, fragmento: d.texto.replace(/\s+/g, " ").slice(0, 400) }));
  for (const f of fuentes) soluciones.push({ certeza: "documentado", texto: `La documentación del proyecto trata este tema en «${f.titulo}»: ${f.fragmento.slice(0, 200)}`, fuente: f.fuente });
  if (!fuentes.length) limitaciones.push(e.avisoDocumentos ?? "La documentación del repositorio no tiene un fragmento relacionado con este error.");
  return {
    trabajo: e.trabajo, mensajeAnalizado: mensaje, causas, soluciones, fuentes, limitaciones,
    nota: "«supuesto» = hipótesis por patrón, no diagnóstico; «medido» = ocurrió en un trabajo real tuyo; «documentado» = texto del repositorio (cita su ruta). Presenta cada punto con su certeza y no afirmes lo supuesto como cierto.",
  };
}
