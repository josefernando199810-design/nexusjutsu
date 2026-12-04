// Generador de docs/lab/demo/DEMO.md a partir de lo que MIDIÓ scripts/demo/recorrido.ts (indice.json). Texto explicativo fijo (motores,
// qué es real y qué no) conservado del DEMO.md escrito a mano; todas las cifras salen de la ejecución, nunca se teclean.
export type Tam = "pc" | "tablet" | "telefono";
export type PantallaDoc = { id: string; tam: Tam[]; que: string; real: string };
export type Resultado = {
  pantallas: any[]; doc: PantallaDoc[]; notas: string[]; tamanos: Record<Tam, { w: number; h: number; movil: boolean; tactil: boolean }>;
  duracionVideoS: number | null; totalBytes: number; duracionEjecucionS: number; calidadJpeg: number;
  extra: { montaje: { codec: string; ancho: number; alto: number; duraciones: number; bytes: number } | null; secuencia: { titulo: string; escenas: number } | null };
};
const ETQ: Record<Tam, string> = { pc: "PC", tablet: "Tablet", telefono: "Teléfono" };
const mb = (b: number) => (b / 1048576).toFixed(2).replace(".", ",");

export function generarDemo(r: Resultado): string {
  const tams = Object.keys(r.tamanos) as Tam[];
  const celda = (id: string, t: Tam) => {
    const x = r.pantallas.find((p) => p.pantalla === id && p.dispositivo === t);
    if (!x) return "—";
    const http = x.estadoHttp ?? "ffmpeg";
    const ancho = x.anchoDocumento === null ? "n/a" : `${x.anchoDocumento}/${x.anchoVentana}${x.desbordamientoHorizontal ? " DESBORDA" : ""}`;
    return `[${http} · ${ancho} · ${x.erroresConsola.length} err](${x.archivo})`;
  };
  const filas: string[] = [];
  for (const d of r.doc) filas.push(`| \`${d.id}\` | ${d.que} | ${tams.map((t) => celda(d.id, t)).join(" | ")} | ${d.real} |`);
  for (const id of [...new Set(r.pantallas.map((p) => p.pantalla as string))].filter((id) => !r.doc.some((d) => d.id === id))) {
    const q = id.startsWith("secuencia-video-fotograma") ? "Fotograma del MP4 creado por el montaje real (el navegador de pruebas no reproduce H.264, por eso se extrae con ffmpeg)" : id.startsWith("recursos-asistente") ? "Panel de recursos con el asistente flotante abierto (avisa de que no hay modelo local)" : id.startsWith("chat-flotante-abierto") ? "Chat flotante abierto sobre otra pantalla; avisa de que no hay modelo local" : id.startsWith("chat-flotante-minimizado") ? "Chat flotante minimizado (solo la burbuja)" : "Captura adicional";
    filas.push(`| \`${id}\` | ${q} | ${tams.map((t) => celda(id, t)).join(" | ")} | Verificado en Linux${id.includes("chat") || id.includes("asistente") ? "; sin respuestas del modelo" : ""} |`);
  }
  const total = r.pantallas.length;
  const por = (t: Tam) => r.pantallas.filter((p) => p.dispositivo === t).length;
  const desb = r.pantallas.filter((p) => p.desbordamientoHorizontal);
  const conErr = r.pantallas.filter((p) => p.erroresConsola.length);
  const errTot = r.pantallas.reduce((a, p) => a + p.erroresConsola.length, 0);
  const no200 = r.pantallas.filter((p) => p.estadoHttp !== null && p.estadoHttp !== 200);
  const m = r.extra.montaje;
  return `> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: informe (generado)

<!-- GENERADO por scripts/demo/recorrido.ts + scripts/demo/documento.ts. No editar a mano: se reescribe en cada ejecución. -->

# Demostración visual de la app de laboratorio

Recorrido en Chromium real (Playwright) de la app de laboratorio con datos **ficticios** en una carpeta temporal que se borra al terminar, en **tres tamaños**: PC ${r.tamanos.pc.w}×${r.tamanos.pc.h}, tablet ${r.tamanos.tablet.w}×${r.tamanos.tablet.h} (táctil) y teléfono ${r.tamanos.telefono.w}×${r.tamanos.telefono.h} (móvil, táctil). No hay GPU, ComfyUI ni Ollama en este equipo: lo que depende de ellos aparece con su estado real («no disponible», «pendiente de validación»), no maquillado.

## Cómo reproducir

\`\`\`
node --experimental-strip-types scripts/demo/recorrido.ts [--salida docs/lab/demo]
\`\`\`

Requisitos: Node con \`--experimental-strip-types\`, \`ffmpeg\`/\`ffprobe\` en el PATH y Chromium de Playwright (\`require("playwright")\`). Solo escucha en 127.0.0.1 y no usa la red.

El script (\`scripts/demo/recorrido.ts\`, texto en \`scripts/demo/documento.ts\`) crea datos temporales, servicios y la app en un puerto libre, un admin y una invitada ficticios, y siembra **con las funciones del propio módulo** (nunca HTML falso):

- una conversación del asistente, un flujo de nodos de Motion Graphics, un flujo de «Secuencia» creado desde la plantilla «Secuencia cinematográfica completa», un render de animación creativa (ffmpeg real) y una regla de carpeta vigilada;
- **Secuencia cinematográfica**: la secuencia «${r.extra.secuencia?.titulo ?? "El faro"}» con ${r.extra.secuencia?.escenas ?? 5} escenas cuyas imágenes de versión se generan con ffmpeg (\`testsrc2\`, barras SMPTE, Mandelbrot, \`rgbtestsrc\`, autómata celular) y se guardan con \`agregarVersion\` de \`lib/lab/secuencia/almacen.ts\`; guía visual con bloqueos y paleta; dos escenas aprobadas; una segunda secuencia con «Mejorar a Ultra» ya encolado; «Animar escena» encolado en una escena; y un **montaje real** por la ruta «Unir imágenes y crear video» (ejecutor \`secuencia-video\`, ffmpeg) esperado hasta completarse${m ? ` (resultado medido con ffprobe: ${m.codec}, ${m.ancho}×${m.alto}, ${m.duraciones.toFixed(1).replace(".", ",")} s, ${mb(m.bytes)} MB)` : " (en esta ejecución no se pudo completar: véase «Notas»)"};
- **GENJUTSU**: un vídeo ficticio (ffmpeg \`testsrc2\` + tono) y una imagen de referencia ficticia (Mandelbrot) subidos con \`subidas.guardar\`, un flujo «Crear video con referencia» con controles, consentimiento (declaración sobre datos ficticios, sin personas reales), punto inicial, interpolación y restauración, y el clip de prueba encolado (queda pendiente de validación: no hay ComfyUI);
- dos ubicaciones de modelos ficticias (carpetas temporales «Disco D:» y «Disco E:») para la pantalla multidisco.

Captura JPEG calidad ${r.calidadJpeg}; vídeo de PC (1280×800${r.duracionVideoS ? `, ${r.duracionVideoS.toFixed(0)} s` : ""}) con el paso por Secuencia, convertido a MP4 H.264 crf 30 (\`recorrido.mp4\`); \`indice.json\` con todas las mediciones. El script borra solo \`capturas/\`, \`recorrido.mp4\`, \`indice.json\` y este archivo, y los vuelve a crear.

Salidas: \`docs/lab/demo/capturas/*.jpg\`, \`docs/lab/demo/recorrido.mp4\`, \`docs/lab/demo/indice.json\`, \`docs/lab/demo/DEMO.md\`.

## Pantallas por tamaño

Cada celda: **HTTP · ancho del documento / ancho de la ventana (si coinciden no hay desbordamiento horizontal) · errores de consola** y enlace a la captura. «—» = no capturada en ese tamaño. Las pantallas principales están en los tres tamaños.

| Pantalla (id) | Qué se ve | ${tams.map((t) => `${ETQ[t]} ${r.tamanos[t].w}×${r.tamanos[t].h}`).join(" | ")} | Estado real |
| --- | --- | ${tams.map(() => "---").join(" | ")} | --- |
${filas.join("\n")}

## Resultados medidos (de \`indice.json\`)

- ${total} capturas (PC ${por("pc")}, tablet ${por("tablet")}, teléfono ${por("telefono")}); ${desb.length === 0 ? "0 con desbordamiento horizontal" : `**${desb.length} con desbordamiento horizontal**: ${desb.map((d) => `${d.pantalla} (${d.dispositivo})`).join(", ")}`}; ${no200.length === 0 ? "todas con HTTP 200" : `con HTTP distinto de 200: ${no200.map((d) => `${d.pantalla} (${d.dispositivo}) ${d.estadoHttp}`).join(", ")}`}.
- Errores de consola: **${errTot}**${conErr.length ? ` (${conErr.map((c) => `${c.pantalla}/${c.dispositivo}: ${c.erroresConsola.join("; ")}`).join(" | ")})` : ""}.
- Avisos honestos visibles: chat flotante «El asistente no está disponible: necesita un modelo de chat local»; «Tipos de trabajo no disponibles ahora» en la cola; trabajos de IA (mejora, animar escena, clip de prueba de GENJUTSU) en «pendiente de validación»; menú con «Pendiente» en las pantallas que necesitan ComfyUI/GPU.
- Tamaño de \`docs/lab/demo\` (capturas + vídeo + índice + este documento): ${mb(r.totalBytes)} MB; ejecución completa del script: ${r.duracionEjecucionS} s.
- Notas de la ejecución: ${r.notas.length ? r.notas.map((n) => `\n  - ${n}`).join("") : "ninguna."}

## Qué muestra cada función (y qué queda «no disponible» sin GPU)

**Secuencia cinematográfica** (\`/secuencia-cinematografica\`). Real aquí: la lista de secuencias con miniaturas, la guía visual compartida (personajes, estilo, paleta, iluminación, dirección y 12 bloqueos), el editor de escenas (prompt, aprobar/quitar aprobación, mover, duplicar, insertar, referencias, historial de versiones), el reparto de estados, y **«Unir imágenes y crear video»**: el montaje se encola y se completa de verdad con ffmpeg (transición, movimiento, resolución), con enlaces «Ver vídeo» y «Descargar» y el elemento resultante en «Mis generaciones». No disponible sin ComfyUI/GPU: **generar** las imágenes con IA, **«Mejorar secuencia a Ultra»** (escala + refinado) y **«Animar escena»** (imagen → vídeo): se pueden encolar y quedan *pendientes de validación* con el motivo a la vista; no se simula ningún resultado. Las imágenes de la demo son patrones de prueba de ffmpeg, no obra de la IA.

**GENJUTSU CONTROL** (\`/genjutsu-control\`). Real aquí: alta del flujo con un vídeo subido, primer fotograma extraído con ffmpeg, la tarjeta «Puntos y etapas opcionales» (punto inicial por personaje sobre el fotograma, topología del origen, interpolación RIFE y restauración SeedVR2), consentimiento, validación y plan. No disponible: ejecutar el clip de prueba y las 16 etapas (SAM 2, pose, interpolación, restauración) requiere ComfyUI, GPU y modelos; «Etapas de GENJUTSU» muestra el estado real del trabajo (pendiente de validación), no etapas inventadas.

**Editor de nodos** (\`/motion-graphics/automatizacion/flujo/:id\`). Real aquí: lienzo, paleta con categorías (incluida **«Secuencia»**), validación de tipos y plan, plantillas listas («Secuencia cinematográfica completa», «Continuar secuencia») que se copian a «Mis flujos». Los nodos de secuencia que generan imágenes o vídeo con IA quedan bloqueados/pendientes sin ComfyUI.

**Modelos y recursos.** \`/modelos/ubicaciones\` gestiona varias carpetas/discos de modelos (aquí dos carpetas temporales ficticias); \`/recursos\` muestra RAM, GPU y motores (sin nvidia-smi la GPU sale «sin dato») y el panel del gestor; el asistente flotante se abre sobre él. \`/workflows\` incluye la tarjeta «Flujos de nodos», que enlaza el editor y las plantillas de Secuencia (los flujos de nodos no son workflows de ComfyUI).

## Cómo se conectan los motores y cómo se configura una generación

Leído de \`lib/lab/app/servicios.ts\` (\`crearServicios\`), \`lib/lab/app/ejecutores/index.ts\`, \`lib/lab/app/nucleo/trabajos.ts\`, \`lib/lab/recursos/motores.ts\`, \`lib/lab/recursos/arbitro.ts\` y \`lib/lab/asistente/recursos-gpu.ts\`.

\`\`\`mermaid
flowchart TD
  P["Pantalla (crear-imagen, crear-video, editar-*, genjutsu, motion-graphics, secuencia)"] -->|formulario / prompt| B["Borrador y confirmación del usuario"]
  A["Asistente (chat completo y flotante)"] -->|"solo propone bloques nexus-borrador"| B
  B -->|"POST: valida y normaliza parámetros"| C["Cola de trabajos: lib/lab/app/nucleo/trabajos.ts (encolar)"]
  C -->|"motorDe(tipo): MOTOR_POR_TIPO / motorPorDefecto; clasificarTipo"| G["Gestor de recursos: lib/lab/recursos/motores.ts (amplía arbitro.ts)"]
  G -->|"turno concedido; carga bajo demanda; libera inactivos o antes de otro pesado"| E["Ejecutores: lib/lab/app/ejecutores/index.ts"]
  E --> E1["imagen.ts, video.ts, genjutsu-etapas.ts, secuencia.ts (ComfyUI vía comfy.ts)"]
  E --> E2["motion.ts, motion-flujo.ts, secuencia-montaje.ts (Remotion o ffmpeg)"]
  E1 --> M1["ComfyUI (pesado-gpu): requiere GPU"]
  E2 --> M2["ffmpeg / Remotion (CPU)"]
  G -.->|"registra motores: comfyui y asistente"| M1
  G -.-> M3["Asistente local Ollama (ligero-gpu): se descarga con keep_alive 0"]
  M1 --> S["Salidas en datos/salidas/ (por usuario y trabajo)"]
  M2 --> S
  S -->|"alCompletar en servicios.ts"| L["Biblioteca: Mis generaciones (privado del dueño)"]
  A -->|"disponibilidadPara(tipo)"| G
  G -->|"{ahora, alternativa, motivo}"| A
\`\`\`

Puntos concretos del código:

- **Registro de ejecutores.** \`crearEjecutores\` (\`ejecutores/index.ts\`) une los ejecutores de Motion, flujos de Motion, imagen, vídeo, secuencia (\`secuencia-imagenes\`, \`secuencia-mejora\`) y el montaje (\`secuencia-video\`, ffmpeg). Un ejecutor que necesita GPU/ComfyUI debe devolver un motivo en \`disponible()\` si faltan; la cola lo deja «pendiente de validación» en lugar de simular un resultado (por eso la cola de la demo muestra «Tipos de trabajo no disponibles ahora»).
- **Qué motor usa cada tipo.** \`MOTOR_POR_TIPO\` (\`servicios.ts\`) asigna \`comfyui\` a \`crear-imagen\`, \`editar-imagen-ia\`, \`crear-video\`, \`editar-video-ia\`, \`genjutsu\`, \`secuencia-imagenes\` y \`secuencia-mejora\`, y \`ffmpeg\` a \`secuencia-video\`; el resto va a \`motorPorDefecto\`: «comfyui» si \`clasificarTipo\` lo marca pesado, «local» si no.
- **Gestor de recursos.** \`servicios.ts\` registra en el gestor los motores base \`comfyui\` (pesado-gpu, 8192 MB RAM / 12288 MB VRAM estimados) y \`asistente\` (ligero-gpu, Ollama, \`liberarAntesDePesado\`). Un solo pesado a la vez por defecto; ningún motor con operación activa se libera; los procesos ajenos que usan la GPU se listan (nvidia-smi) y no se cierran. \`motores.ts\` menciona además Remotion, LightX2V, Whisper, SeedVR2 y RIFE/FILM como motores registrables, pero en \`lib/lab/app\` **no hay ejecutor propio de LightX2V** (solo ComfyUI, ffmpeg y Remotion están conectados a ejecutores).
- **Tras completar.** \`alCompletar\` (\`servicios.ts\`) crea el elemento «generación» privado en la biblioteca compartida: así aparecen el render y el vídeo de la secuencia en \`/biblioteca\`.
- **Asistente ↔ recursos.** \`lib/lab/asistente/recursos-gpu.ts\` consulta \`disponibilidadPara(tipo)\` del gestor: si un pesado usa la GPU devuelve \`ahora: false\` con alternativa (\`cpu\` o \`modelo-ligero\`) y motivo, sin interrumpir al pesado. El asistente nunca ejecuta cambios: los propone como bloque \`nexus-borrador\` y el usuario los confirma (\`asistente-comun.ts\`).

## Qué es real y qué no en esta demo

- **Verificado en Linux, real:** navegación, sesiones, formularios, biblioteca, cola, render de «Animación creativa» con ffmpeg, **montaje de la secuencia con ffmpeg (MP4 medido con ffprobe)**, almacén de secuencias y su guía/escenas, subida de vídeo y fotograma de GENJUTSU, regla de carpeta vigilada, editor de flujo (propuesta por reglas, sin IA) y su categoría «Secuencia», ubicaciones de modelos (carpetas temporales), panel de recursos (lecturas del sistema Linux).
- **No disponible aquí (se muestra como tal):** chat del asistente (sin modelo local), generación/mejora de imágenes y vídeo con IA (incluidos «Mejorar a Ultra» y «Animar escena»), GENJUTSU (clip de prueba y 16 etapas) y cualquier cosa con ComfyUI/GPU, voces TTS, lectura de GPU (sin nvidia-smi).
- **Sin verificar:** comportamiento en Windows (discos D:\\/E:\\ reales, vigilancia de discos de red/extraíbles), rendimiento con GPU real, reproducción H.264 dentro del Chromium de pruebas (por eso se muestra un fotograma extraído del MP4).
`;
}
