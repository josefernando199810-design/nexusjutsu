> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: informe (generado)

<!-- GENERADO por scripts/demo/recorrido.ts + scripts/demo/documento.ts. No editar a mano: se reescribe en cada ejecución. -->

# Demostración visual de la app de laboratorio

Recorrido en Chromium real (Playwright) de la app de laboratorio con datos **ficticios** en una carpeta temporal que se borra al terminar, en **tres tamaños**: PC 1440×900, tablet 820×1180 (táctil) y teléfono 390×844 (móvil, táctil). No hay GPU, ComfyUI ni Ollama en este equipo: lo que depende de ellos aparece con su estado real («no disponible», «pendiente de validación»), no maquillado.

## Cómo reproducir

```
node --experimental-strip-types scripts/demo/recorrido.ts [--salida docs/lab/demo]
```

Requisitos: Node con `--experimental-strip-types`, `ffmpeg`/`ffprobe` en el PATH y Chromium de Playwright (`require("playwright")`). Solo escucha en 127.0.0.1 y no usa la red.

El script (`scripts/demo/recorrido.ts`, texto en `scripts/demo/documento.ts`) crea datos temporales, servicios y la app en un puerto libre, un admin y una invitada ficticios, y siembra **con las funciones del propio módulo** (nunca HTML falso):

- una conversación del asistente, un flujo de nodos de Motion Graphics, un flujo de «Secuencia» creado desde la plantilla «Secuencia cinematográfica completa», un render de animación creativa (ffmpeg real) y una regla de carpeta vigilada;
- **Secuencia cinematográfica**: la secuencia «El faro (demo ficticia)» con 5 escenas cuyas imágenes de versión se generan con ffmpeg (`testsrc2`, barras SMPTE, Mandelbrot, `rgbtestsrc`, autómata celular) y se guardan con `agregarVersion` de `lib/lab/secuencia/almacen.ts`; guía visual con bloqueos y paleta; dos escenas aprobadas; una segunda secuencia con «Mejorar a Ultra» ya encolado; «Animar escena» encolado en una escena; y un **montaje real** por la ruta «Unir imágenes y crear video» (ejecutor `secuencia-video`, ffmpeg) esperado hasta completarse (resultado medido con ffprobe: h264, 1280×720, 7,5 s, 1,07 MB);
- **GENJUTSU**: un vídeo ficticio (ffmpeg `testsrc2` + tono) y una imagen de referencia ficticia (Mandelbrot) subidos con `subidas.guardar`, un flujo «Crear video con referencia» con controles, consentimiento (declaración sobre datos ficticios, sin personas reales), punto inicial, interpolación y restauración, y el clip de prueba encolado (queda pendiente de validación: no hay ComfyUI);
- dos ubicaciones de modelos ficticias (carpetas temporales «Disco D:» y «Disco E:») para la pantalla multidisco.

Captura JPEG calidad 75; vídeo de PC (1280×800, 78 s) con el paso por Secuencia, convertido a MP4 H.264 crf 30 (`recorrido.mp4`); `indice.json` con todas las mediciones. El script borra solo `capturas/`, `recorrido.mp4`, `indice.json` y este archivo, y los vuelve a crear.

Salidas: `docs/lab/demo/capturas/*.jpg`, `docs/lab/demo/recorrido.mp4`, `docs/lab/demo/indice.json`, `docs/lab/demo/DEMO.md`.

## Pantallas por tamaño

Cada celda: **HTTP · ancho del documento / ancho de la ventana (si coinciden no hay desbordamiento horizontal) · errores de consola** y enlace a la captura. «—» = no capturada en ese tamaño. Las pantallas principales están en los tres tamaños.

| Pantalla (id) | Qué se ve | PC 1440×900 | Tablet 820×1180 | Teléfono 390×844 | Estado real |
| --- | --- | --- | --- | --- | --- |
| `inicio` | Panel de inicio con accesos | [200 · 1440/1440 · 0 err](capturas/inicio-pc.jpg) | [200 · 820/820 · 0 err](capturas/inicio-tablet.jpg) | [200 · 390/390 · 0 err](capturas/inicio-telefono.jpg) | Verificado en Linux |
| `creacion-prompts` | Asistente completo (chat, conversaciones, adjuntos); el modelo local no está: lo dice con aviso | [200 · 1440/1440 · 0 err](capturas/creacion-prompts-pc.jpg) | [200 · 820/820 · 0 err](capturas/creacion-prompts-tablet.jpg) | [200 · 390/390 · 0 err](capturas/creacion-prompts-telefono.jpg) | Pantalla verificada; el modelo de chat requiere Ollama/llama.cpp, no disponible aquí |
| `creacion-prompts-memoria` | Memoria del asistente (recuerdos propuestos/confirmados) | [200 · 1440/1440 · 0 err](capturas/creacion-prompts-memoria-pc.jpg) | — | — | Verificado en Linux |
| `crear-imagen` | Formulario de imagen; «Pendiente» en el menú | [200 · 1440/1440 · 0 err](capturas/crear-imagen-pc.jpg) | [200 · 820/820 · 0 err](capturas/crear-imagen-tablet.jpg) | — | Pantalla verificada; generar requiere ComfyUI + GPU (no disponible) |
| `crear-video` | Formulario de vídeo; «Pendiente» | [200 · 1440/1440 · 0 err](capturas/crear-video-pc.jpg) | — | — | Pantalla verificada; generar requiere ComfyUI + GPU |
| `editar-imagen` | Editor de imágenes con IA | [200 · 1440/1440 · 0 err](capturas/editar-imagen-pc.jpg) | — | — | Pantalla verificada; la IA requiere ComfyUI + GPU |
| `editar-video` | Editor de vídeo | [200 · 1440/1440 · 0 err](capturas/editar-video-pc.jpg) | — | — | Pantalla verificada; las partes con IA requieren GPU |
| `genjutsu-control` | Índice de GENJUTSU CONTROL | [200 · 1440/1440 · 0 err](capturas/genjutsu-control-pc.jpg) | [200 · 820/820 · 0 err](capturas/genjutsu-control-tablet.jpg) | [200 · 390/390 · 0 err](capturas/genjutsu-control-telefono.jpg) | Pantalla verificada; la ejecución requiere GPU/Windows |
| `genjutsu-video-referencia` | Crear vídeo con referencia (alta del flujo: elegir vídeo subido) | [200 · 1440/1440 · 0 err](capturas/genjutsu-video-referencia-pc.jpg) | — | — | Pantalla verificada; la ejecución requiere GPU |
| `genjutsu-intercambio-movimiento` | Intercambio de movimiento | [200 · 1440/1440 · 0 err](capturas/genjutsu-intercambio-movimiento-pc.jpg) | — | — | Pantalla verificada; la ejecución requiere GPU |
| `genjutsu-puntos-etapas` | Tarjeta «Puntos y etapas opcionales» de un flujo con vídeo subido (ficticio, ffmpeg testsrc2) y su primer fotograma real; opciones de interpolación y restauración | [200 · 1440/1440 · 0 err](capturas/genjutsu-puntos-etapas-pc.jpg) | [200 · 820/820 · 0 err](capturas/genjutsu-puntos-etapas-tablet.jpg) | [200 · 390/390 · 0 err](capturas/genjutsu-puntos-etapas-telefono.jpg) | Verificado en Linux (pantalla, fotograma real con ffmpeg); el seguimiento SAM 2 y el resto de etapas requieren ComfyUI/GPU |
| `genjutsu-etapas` | Tarjeta «Etapas de GENJUTSU» tras encolar el clip de prueba (sin ComfyUI: pendiente de validación, sin simular etapas) | [200 · 1440/1440 · 0 err](capturas/genjutsu-etapas-pc.jpg) | [200 · 820/820 · 0 err](capturas/genjutsu-etapas-tablet.jpg) | [200 · 390/390 · 0 err](capturas/genjutsu-etapas-telefono.jpg) | Verificado en Linux (estado real); las 16 etapas solo se ejecutan con ComfyUI/GPU: no disponible aquí |
| `motion-graphics` | Índice de Motion Graphics | [200 · 1440/1440 · 0 err](capturas/motion-graphics-pc.jpg) | — | — | Verificado en Linux (render con ffmpeg real) |
| `motion-historias-doodle` | Historias animadas con estilo Doodle 2D seleccionado | [200 · 1440/1440 · 0 err](capturas/motion-historias-doodle-pc.jpg) | [200 · 820/820 · 0 err](capturas/motion-historias-doodle-tablet.jpg) | [200 · 390/390 · 0 err](capturas/motion-historias-doodle-telefono.jpg) | Verificado en Linux (plan/fotograma); voces TTS pendientes |
| `motion-publicidad` | Publicidad animada | [200 · 1440/1440 · 0 err](capturas/motion-publicidad-pc.jpg) | — | — | Verificado en Linux (ffmpeg) |
| `motion-creativa` | Animación creativa (tipografía cinética) | [200 · 1440/1440 · 0 err](capturas/motion-creativa-pc.jpg) | — | — | Verificado en Linux: el render sembrado se completó con ffmpeg real |
| `motion-automatizacion` | Automatización: describir vídeo, flujos guardados y plantillas de Secuencia | [200 · 1440/1440 · 0 err](capturas/motion-automatizacion-pc.jpg) | [200 · 820/820 · 0 err](capturas/motion-automatizacion-tablet.jpg) | — | Verificado en Linux (flujo propuesto por reglas, sin IA) |
| `motion-plantillas-secuencia` | Tarjeta «Plantillas de Secuencia cinematográfica» (incluye «Secuencia cinematográfica completa») | [200 · 1440/1440 · 0 err](capturas/motion-plantillas-secuencia-pc.jpg) | [200 · 820/820 · 0 err](capturas/motion-plantillas-secuencia-tablet.jpg) | — | Verificado en Linux |
| `motion-editor-nodos` | Editor visual de un flujo guardado de Motion Graphics (lienzo y paleta); sus nodos listos se ejecutan con ffmpeg | [200 · 1440/1440 · 0 err](capturas/motion-editor-nodos-pc.jpg) | — | — | Verificado en Linux; los nodos de IA/voz/3D quedan bloqueados, no simulados |
| `editor-nodos-secuencia` | Editor de nodos con la categoría «Secuencia» en la paleta y el flujo creado desde la plantilla «Secuencia cinematográfica completa» | [200 · 1440/1440 · 0 err](capturas/editor-nodos-secuencia-pc.jpg) | [200 · 820/820 · 0 err](capturas/editor-nodos-secuencia-tablet.jpg) | [200 · 390/390 · 0 err](capturas/editor-nodos-secuencia-telefono.jpg) | Verificado en Linux (editor, validación y plan); los nodos que generan imágenes requieren ComfyUI/GPU |
| `secuencia-lista` | Lista «Mis secuencias» (dos secuencias con miniaturas reales) y formulario de nueva secuencia con guía visual | [200 · 1440/1440 · 0 err](capturas/secuencia-lista-pc.jpg) | [200 · 820/820 · 0 err](capturas/secuencia-lista-tablet.jpg) | [200 · 390/390 · 0 err](capturas/secuencia-lista-telefono.jpg) | Verificado en Linux; generar imágenes requiere ComfyUI + modelo (aviso visible) |
| `secuencia-escenas` | Secuencia «El faro» con 5 escenas (imágenes de versión creadas con ffmpeg: testsrc2, barras, Mandelbrot…), dos aprobadas | [200 · 1440/1440 · 0 err](capturas/secuencia-escenas-pc.jpg) | [200 · 820/820 · 0 err](capturas/secuencia-escenas-tablet.jpg) | [200 · 390/390 · 0 err](capturas/secuencia-escenas-telefono.jpg) | Almacén y pantalla verificados en Linux; las imágenes son patrones de prueba de ffmpeg (no las genera la IA) |
| `secuencia-guia` | Guía visual compartida: personaje, estilo, paleta de colores y bloqueos activos (identidad, rostro, vestimenta, paleta, iluminación, continuidad) | [200 · 1440/1440 · 0 err](capturas/secuencia-guia-pc.jpg) | [200 · 820/820 · 0 err](capturas/secuencia-guia-tablet.jpg) | [200 · 390/390 · 0 err](capturas/secuencia-guia-telefono.jpg) | Verificado en Linux |
| `secuencia-editor-escena` | Editor de una escena: prompt, aprobar, regenerar, mejorar, mover, duplicar, referencias y «Animar escena» desplegado | [200 · 1440/1440 · 0 err](capturas/secuencia-editor-escena-pc.jpg) | [200 · 820/820 · 0 err](capturas/secuencia-editor-escena-tablet.jpg) | — | Verificado en Linux; regenerar/mejorar/animar necesitan ComfyUI (quedan pendientes de validación) |
| `secuencia-mejorar-animar` | Botones «Mejorar secuencia a Ultra» / «Mejorar a Medio» con el aviso de que falta ComfyUI y el trabajo «Animar escena» ya encolado (pendiente de validación) | [200 · 1440/1440 · 0 err](capturas/secuencia-mejorar-animar-pc.jpg) | [200 · 820/820 · 0 err](capturas/secuencia-mejorar-animar-tablet.jpg) | [200 · 390/390 · 0 err](capturas/secuencia-mejorar-animar-telefono.jpg) | Verificado en Linux (estado real sin ComfyUI: se puede encolar y queda pendiente, no se simula) |
| `secuencia-unir-imagenes` | Formulario «Unir imágenes y crear video» (transición, movimiento, resolución, audio opcional) | [200 · 1440/1440 · 0 err](capturas/secuencia-unir-imagenes-pc.jpg) | [200 · 820/820 · 0 err](capturas/secuencia-unir-imagenes-tablet.jpg) | — | Verificado en Linux (ffmpeg real) |
| `secuencia-video-trabajo` | «Trabajos de esta secuencia»: montaje REAL completado con ffmpeg (ejecutor secuencia-video) con enlaces «Ver vídeo» y «Descargar» | [200 · 1440/1440 · 0 err](capturas/secuencia-video-trabajo-pc.jpg) | [200 · 820/820 · 0 err](capturas/secuencia-video-trabajo-tablet.jpg) | [200 · 390/390 · 0 err](capturas/secuencia-video-trabajo-telefono.jpg) | Verificado en Linux: MP4 H.264 generado y medido con ffprobe |
| `biblioteca` | Mis generaciones (incluye el render sembrado y el vídeo de la secuencia) | [200 · 1440/1440 · 0 err](capturas/biblioteca-pc.jpg) | [200 · 820/820 · 0 err](capturas/biblioteca-tablet.jpg) | — | Verificado en Linux |
| `personajes` | Mis personajes | [200 · 1440/1440 · 0 err](capturas/personajes-pc.jpg) | — | — | Verificado en Linux |
| `proyectos` | Mis proyectos | [200 · 1440/1440 · 0 err](capturas/proyectos-pc.jpg) | — | — | Verificado en Linux |
| `modelos` | Modelos y LoRA (catálogo vacío) | [200 · 1440/1440 · 0 err](capturas/modelos-pc.jpg) | — | — | Verificado en Linux; sin modelos reales |
| `modelos-descargas` | Descargas de modelos | [200 · 1440/1440 · 0 err](capturas/modelos-descargas-pc.jpg) | — | — | Verificado en Linux; sin descargas reales |
| `modelos-ubicaciones` | Ubicaciones de modelos (multidisco): dos «discos» ficticios registrados como carpetas temporales, con sus avisos | [200 · 1440/1440 · 0 err](capturas/modelos-ubicaciones-pc.jpg) | [200 · 820/820 · 0 err](capturas/modelos-ubicaciones-tablet.jpg) | [200 · 390/390 · 0 err](capturas/modelos-ubicaciones-telefono.jpg) | Verificado en Linux con carpetas temporales; el comportamiento con D:\ y E:\ de Windows solo está simulado en pruebas |
| `workflows` | Biblioteca de workflows de ComfyUI | [200 · 1440/1440 · 0 err](capturas/workflows-pc.jpg) | [200 · 820/820 · 0 err](capturas/workflows-tablet.jpg) | — | Verificado en Linux |
| `workflows-flujos-nodos` | Tarjeta «Flujos de nodos» (Secuencia y Motion Graphics): enlace al editor, plantillas de Secuencia y mis flujos | [200 · 1440/1440 · 0 err](capturas/workflows-flujos-nodos-pc.jpg) | [200 · 820/820 · 0 err](capturas/workflows-flujos-nodos-tablet.jpg) | [200 · 390/390 · 0 err](capturas/workflows-flujos-nodos-telefono.jpg) | Verificado en Linux |
| `cola` | Cola con el render y el montaje «Completado» y los trabajos de IA «pendiente de validación» | [200 · 1440/1440 · 0 err](capturas/cola-pc.jpg) | [200 · 820/820 · 0 err](capturas/cola-tablet.jpg) | [200 · 390/390 · 0 err](capturas/cola-telefono.jpg) | Verificado en Linux (ffmpeg real); tipos pesados «no disponibles ahora» |
| `recursos` | Panel de recursos (RAM, GPU, motores) | [200 · 1440/1440 · 0 err](capturas/recursos-pc.jpg) | [200 · 820/820 · 0 err](capturas/recursos-tablet.jpg) | [200 · 390/390 · 0 err](capturas/recursos-telefono.jpg) | Linux real; sin nvidia-smi la GPU sale «sin dato» |
| `recursos-limpieza` | Limpieza de temporales | [200 · 1440/1440 · 0 err](capturas/recursos-limpieza-pc.jpg) | — | — | Verificado en Linux |
| `buscar-recursos` | Buscador de recursos (proveedores apagados por defecto) | [200 · 1440/1440 · 0 err](capturas/buscar-recursos-pc.jpg) | — | — | Pantalla verificada; las búsquedas reales requieren activar proveedores y red |
| `carpetas-vigiladas` | Regla sembrada «Vigilando» + formulario | [200 · 1440/1440 · 0 err](capturas/carpetas-vigiladas-pc.jpg) | — | — | Verificado en Linux; discos de red/extraíbles de Windows sin verificar |
| `usuarios` | Gestión de usuarios (admin + invitada-demo) | [200 · 1440/1440 · 0 err](capturas/usuarios-pc.jpg) | — | — | Verificado en Linux |
| `configuracion` | Configuración (ComfyUI, chat local, perfil) | [200 · 1440/1440 · 0 err](capturas/configuracion-pc.jpg) | — | — | Verificado en Linux |
| `secuencia-video-fotograma` | Fotograma del MP4 creado por el montaje real (el navegador de pruebas no reproduce H.264, por eso se extrae con ffmpeg) | [ffmpeg · n/a · 0 err](capturas/secuencia-video-fotograma-pc.jpg) | — | — | Verificado en Linux |
| `chat-flotante-abierto` | Chat flotante abierto sobre otra pantalla; avisa de que no hay modelo local | [200 · 1440/1440 · 0 err](capturas/chat-flotante-abierto-pc.jpg) | [200 · 820/820 · 0 err](capturas/chat-flotante-abierto-tablet.jpg) | [200 · 390/390 · 0 err](capturas/chat-flotante-abierto-telefono.jpg) | Verificado en Linux; sin respuestas del modelo |
| `chat-flotante-minimizado` | Chat flotante minimizado (solo la burbuja) | [200 · 1440/1440 · 0 err](capturas/chat-flotante-minimizado-pc.jpg) | [200 · 820/820 · 0 err](capturas/chat-flotante-minimizado-tablet.jpg) | [200 · 390/390 · 0 err](capturas/chat-flotante-minimizado-telefono.jpg) | Verificado en Linux; sin respuestas del modelo |
| `recursos-asistente-abierto` | Panel de recursos con el asistente flotante abierto (avisa de que no hay modelo local) | [200 · 1440/1440 · 0 err](capturas/recursos-asistente-abierto-pc.jpg) | [200 · 820/820 · 0 err](capturas/recursos-asistente-abierto-tablet.jpg) | [200 · 390/390 · 0 err](capturas/recursos-asistente-abierto-telefono.jpg) | Verificado en Linux; sin respuestas del modelo |

## Resultados medidos (de `indice.json`)

- 91 capturas (PC 46, tablet 26, teléfono 19); 0 con desbordamiento horizontal; todas con HTTP 200.
- Errores de consola: **0**.
- Avisos honestos visibles: chat flotante «El asistente no está disponible: necesita un modelo de chat local»; «Tipos de trabajo no disponibles ahora» en la cola; trabajos de IA (mejora, animar escena, clip de prueba de GENJUTSU) en «pendiente de validación»; menú con «Pendiente» en las pantallas que necesitan ComfyUI/GPU.
- Tamaño de `docs/lab/demo` (capturas + vídeo + índice + este documento): 10,72 MB; ejecución completa del script: 181 s.
- Notas de la ejecución: ninguna.

## Qué muestra cada función (y qué queda «no disponible» sin GPU)

**Secuencia cinematográfica** (`/secuencia-cinematografica`). Real aquí: la lista de secuencias con miniaturas, la guía visual compartida (personajes, estilo, paleta, iluminación, dirección y 12 bloqueos), el editor de escenas (prompt, aprobar/quitar aprobación, mover, duplicar, insertar, referencias, historial de versiones), el reparto de estados, y **«Unir imágenes y crear video»**: el montaje se encola y se completa de verdad con ffmpeg (transición, movimiento, resolución), con enlaces «Ver vídeo» y «Descargar» y el elemento resultante en «Mis generaciones». No disponible sin ComfyUI/GPU: **generar** las imágenes con IA, **«Mejorar secuencia a Ultra»** (escala + refinado) y **«Animar escena»** (imagen → vídeo): se pueden encolar y quedan *pendientes de validación* con el motivo a la vista; no se simula ningún resultado. Las imágenes de la demo son patrones de prueba de ffmpeg, no obra de la IA.

**GENJUTSU CONTROL** (`/genjutsu-control`). Real aquí: alta del flujo con un vídeo subido, primer fotograma extraído con ffmpeg, la tarjeta «Puntos y etapas opcionales» (punto inicial por personaje sobre el fotograma, topología del origen, interpolación RIFE y restauración SeedVR2), consentimiento, validación y plan. No disponible: ejecutar el clip de prueba y las 16 etapas (SAM 2, pose, interpolación, restauración) requiere ComfyUI, GPU y modelos; «Etapas de GENJUTSU» muestra el estado real del trabajo (pendiente de validación), no etapas inventadas.

**Editor de nodos** (`/motion-graphics/automatizacion/flujo/:id`). Real aquí: lienzo, paleta con categorías (incluida **«Secuencia»**), validación de tipos y plan, plantillas listas («Secuencia cinematográfica completa», «Continuar secuencia») que se copian a «Mis flujos». Los nodos de secuencia que generan imágenes o vídeo con IA quedan bloqueados/pendientes sin ComfyUI.

**Modelos y recursos.** `/modelos/ubicaciones` gestiona varias carpetas/discos de modelos (aquí dos carpetas temporales ficticias); `/recursos` muestra RAM, GPU y motores (sin nvidia-smi la GPU sale «sin dato») y el panel del gestor; el asistente flotante se abre sobre él. `/workflows` incluye la tarjeta «Flujos de nodos», que enlaza el editor y las plantillas de Secuencia (los flujos de nodos no son workflows de ComfyUI).

## Cómo se conectan los motores y cómo se configura una generación

Leído de `lib/lab/app/servicios.ts` (`crearServicios`), `lib/lab/app/ejecutores/index.ts`, `lib/lab/app/nucleo/trabajos.ts`, `lib/lab/recursos/motores.ts`, `lib/lab/recursos/arbitro.ts` y `lib/lab/asistente/recursos-gpu.ts`.

```mermaid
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
```

Puntos concretos del código:

- **Registro de ejecutores.** `crearEjecutores` (`ejecutores/index.ts`) une los ejecutores de Motion, flujos de Motion, imagen, vídeo, secuencia (`secuencia-imagenes`, `secuencia-mejora`) y el montaje (`secuencia-video`, ffmpeg). Un ejecutor que necesita GPU/ComfyUI debe devolver un motivo en `disponible()` si faltan; la cola lo deja «pendiente de validación» en lugar de simular un resultado (por eso la cola de la demo muestra «Tipos de trabajo no disponibles ahora»).
- **Qué motor usa cada tipo.** `MOTOR_POR_TIPO` (`servicios.ts`) asigna `comfyui` a `crear-imagen`, `editar-imagen-ia`, `crear-video`, `editar-video-ia`, `genjutsu`, `secuencia-imagenes` y `secuencia-mejora`, y `ffmpeg` a `secuencia-video`; el resto va a `motorPorDefecto`: «comfyui» si `clasificarTipo` lo marca pesado, «local» si no.
- **Gestor de recursos.** `servicios.ts` registra en el gestor los motores base `comfyui` (pesado-gpu, 8192 MB RAM / 12288 MB VRAM estimados) y `asistente` (ligero-gpu, Ollama, `liberarAntesDePesado`). Un solo pesado a la vez por defecto; ningún motor con operación activa se libera; los procesos ajenos que usan la GPU se listan (nvidia-smi) y no se cierran. `motores.ts` menciona además Remotion, LightX2V, Whisper, SeedVR2 y RIFE/FILM como motores registrables, pero en `lib/lab/app` **no hay ejecutor propio de LightX2V** (solo ComfyUI, ffmpeg y Remotion están conectados a ejecutores).
- **Tras completar.** `alCompletar` (`servicios.ts`) crea el elemento «generación» privado en la biblioteca compartida: así aparecen el render y el vídeo de la secuencia en `/biblioteca`.
- **Asistente ↔ recursos.** `lib/lab/asistente/recursos-gpu.ts` consulta `disponibilidadPara(tipo)` del gestor: si un pesado usa la GPU devuelve `ahora: false` con alternativa (`cpu` o `modelo-ligero`) y motivo, sin interrumpir al pesado. El asistente nunca ejecuta cambios: los propone como bloque `nexus-borrador` y el usuario los confirma (`asistente-comun.ts`).

## Qué es real y qué no en esta demo

- **Verificado en Linux, real:** navegación, sesiones, formularios, biblioteca, cola, render de «Animación creativa» con ffmpeg, **montaje de la secuencia con ffmpeg (MP4 medido con ffprobe)**, almacén de secuencias y su guía/escenas, subida de vídeo y fotograma de GENJUTSU, regla de carpeta vigilada, editor de flujo (propuesta por reglas, sin IA) y su categoría «Secuencia», ubicaciones de modelos (carpetas temporales), panel de recursos (lecturas del sistema Linux).
- **No disponible aquí (se muestra como tal):** chat del asistente (sin modelo local), generación/mejora de imágenes y vídeo con IA (incluidos «Mejorar a Ultra» y «Animar escena»), GENJUTSU (clip de prueba y 16 etapas) y cualquier cosa con ComfyUI/GPU, voces TTS, lectura de GPU (sin nvidia-smi).
- **Sin verificar:** comportamiento en Windows (discos D:\/E:\ reales, vigilancia de discos de red/extraíbles), rendimiento con GPU real, reproducción H.264 dentro del Chromium de pruebas (por eso se muestra un fotograma extraído del MP4).
