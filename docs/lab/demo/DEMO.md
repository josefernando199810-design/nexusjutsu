> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: informe

# Demostración visual de la app de laboratorio

Recorrido en Chromium real (Playwright) de la app de laboratorio con datos **ficticios** en una carpeta temporal que se borra al terminar. No hay GPU, ComfyUI ni Ollama en este equipo: lo que depende de ellos aparece con su estado real («no disponible», «Pendiente»), no maquillado.

## Cómo reproducir

```
node --experimental-strip-types scripts/demo/recorrido.ts [--salida docs/lab/demo]
```

El script (`scripts/demo/recorrido.ts`) crea datos temporales, servicios y app en un puerto libre de 127.0.0.1, un admin y un invitado ficticios, siembra una conversación del asistente, un flujo de nodos, un trabajo de cola (animación creativa, que se renderiza con ffmpeg real) y una regla de carpeta vigilada; captura JPEG (calidad 80; PC 1440×900, teléfono 390×844), graba un vídeo de PC (1280×800, ~65 s) convertido a MP4 H.264 crf 30, y escribe `indice.json`.

Salidas: `docs/lab/demo/capturas/*.jpg`, `docs/lab/demo/recorrido.mp4`, `docs/lab/demo/indice.json`.

## Pantallas

Columnas: HTTP, ancho del documento / ancho de ventana (si coinciden no hay desbordamiento horizontal), errores de consola.

| Ruta (dispositivo) | Captura | Qué se ve | Estado real | HTTP | Ancho | Err. |
| --- | --- | --- | --- | --- | --- | --- |
| `/` (pc) | [inicio-pc.jpg](capturas/inicio-pc.jpg) | Panel de inicio con accesos | Verificado en Linux | 200 | 1440/1440 | 0 |
| `/creacion-prompts` (pc) | [creacion-prompts-pc.jpg](capturas/creacion-prompts-pc.jpg) | Asistente completo (chat, conversaciones, adjuntos); el modelo local no está: lo dice con aviso | Verificado en Linux (pantalla); el modelo de chat requiere Ollama/llama.cpp, no disponible aquí | 200 | 1440/1440 | 0 |
| `/creacion-prompts/memoria` (pc) | [creacion-prompts-memoria-pc.jpg](capturas/creacion-prompts-memoria-pc.jpg) | Memoria del asistente (recuerdos propuestos/confirmados) | Verificado en Linux | 200 | 1440/1440 | 0 |
| `/crear-imagen` (pc) | [crear-imagen-pc.jpg](capturas/crear-imagen-pc.jpg) | Formulario de imagen; marcada «Pendiente» en el menú | Pantalla verificada; generar requiere ComfyUI + GPU (no disponible) | 200 | 1440/1440 | 0 |
| `/crear-video` (pc) | [crear-video-pc.jpg](capturas/crear-video-pc.jpg) | Formulario de vídeo; «Pendiente» | Pantalla verificada; generar requiere ComfyUI + GPU | 200 | 1440/1440 | 0 |
| `/editar-imagen` (pc) | [editar-imagen-pc.jpg](capturas/editar-imagen-pc.jpg) | Editor de imágenes con IA | Pantalla verificada; la IA requiere ComfyUI + GPU | 200 | 1440/1440 | 0 |
| `/editar-video` (pc) | [editar-video-pc.jpg](capturas/editar-video-pc.jpg) | Editor de vídeo | Pantalla verificada; partes con IA requieren GPU | 200 | 1440/1440 | 0 |
| `/genjutsu-control` (pc) | [genjutsu-control-pc.jpg](capturas/genjutsu-control-pc.jpg) | Índice de GENJUTSU CONTROL | Pantalla verificada; ejecución requiere GPU/Windows | 200 | 1440/1440 | 0 |
| `/genjutsu-control/video-referencia` (pc) | [genjutsu-video-referencia-pc.jpg](capturas/genjutsu-video-referencia-pc.jpg) | Crear vídeo con referencia | Pantalla verificada; ejecución requiere GPU | 200 | 1440/1440 | 0 |
| `/genjutsu-control/intercambio-movimiento` (pc) | [genjutsu-intercambio-movimiento-pc.jpg](capturas/genjutsu-intercambio-movimiento-pc.jpg) | Intercambio de movimiento | Pantalla verificada; ejecución requiere GPU | 200 | 1440/1440 | 0 |
| `/motion-graphics` (pc) | [motion-graphics-pc.jpg](capturas/motion-graphics-pc.jpg) | Índice de Motion Graphics | Verificado en Linux (render con ffmpeg real) | 200 | 1440/1440 | 0 |
| `/motion-graphics/historias` (pc) | [motion-historias-doodle-pc.jpg](capturas/motion-historias-doodle-pc.jpg) | Historias animadas con estilo Doodle 2D seleccionado | Verificado en Linux (plan/fotograma); voces TTS pendientes | 200 | 1440/1440 | 0 |
| `/motion-graphics/publicidad` (pc) | [motion-publicidad-pc.jpg](capturas/motion-publicidad-pc.jpg) | Publicidad animada | Verificado en Linux (ffmpeg) | 200 | 1440/1440 | 0 |
| `/motion-graphics/creativa` (pc) | [motion-creativa-pc.jpg](capturas/motion-creativa-pc.jpg) | Animación creativa (tipografía cinética) | Verificado en Linux: el render sembrado se completó con ffmpeg real | 200 | 1440/1440 | 0 |
| `/motion-graphics/automatizacion` (pc) | [motion-automatizacion-pc.jpg](capturas/motion-automatizacion-pc.jpg) | Automatización: describir vídeo y flujos guardados | Verificado en Linux (flujo propuesto por reglas, sin IA) | 200 | 1440/1440 | 0 |
| `/motion-graphics/automatizacion/flujo/f-mx96w27l-ctmmmh` (pc) | [motion-editor-nodos-pc.jpg](capturas/motion-editor-nodos-pc.jpg) | Editor de flujo guardado: 12 nodos «Listo» | Verificado en Linux; nodos de IA/voz/3D bloqueados, no simulados | 200 | 1440/1440 | 0 |
| `/biblioteca` (pc) | [biblioteca-pc.jpg](capturas/biblioteca-pc.jpg) | Mis generaciones (incluye el render sembrado) | Verificado en Linux | 200 | 1440/1440 | 0 |
| `/personajes` (pc) | [personajes-pc.jpg](capturas/personajes-pc.jpg) | Mis personajes | Verificado en Linux | 200 | 1440/1440 | 0 |
| `/proyectos` (pc) | [proyectos-pc.jpg](capturas/proyectos-pc.jpg) | Mis proyectos | Verificado en Linux | 200 | 1440/1440 | 0 |
| `/modelos` (pc) | [modelos-pc.jpg](capturas/modelos-pc.jpg) | Modelos y LoRA (catálogo vacío) | Verificado en Linux; sin modelos reales | 200 | 1440/1440 | 0 |
| `/modelos/descargas` (pc) | [modelos-descargas-pc.jpg](capturas/modelos-descargas-pc.jpg) | Descargas de modelos | Verificado en Linux; sin descargas reales | 200 | 1440/1440 | 0 |
| `/modelos/ubicaciones` (pc) | [modelos-ubicaciones-pc.jpg](capturas/modelos-ubicaciones-pc.jpg) | Ubicaciones de modelos (multidisco) | Linux; comportamiento en Windows (D:\, E:\) solo simulado en pruebas | 200 | 1440/1440 | 0 |
| `/workflows` (pc) | [workflows-pc.jpg](capturas/workflows-pc.jpg) | Biblioteca de workflows de ComfyUI | Verificado en Linux | 200 | 1440/1440 | 0 |
| `/cola` (pc) | [cola-pc.jpg](capturas/cola-pc.jpg) | Cola con el trabajo sembrado «Completado» | Verificado en Linux (ffmpeg real); tipos pesados «no disponibles ahora» | 200 | 1440/1440 | 0 |
| `/recursos` (pc) | [recursos-pc.jpg](capturas/recursos-pc.jpg) | Panel de recursos (RAM, GPU, motores) | Linux real; sin nvidia-smi la GPU sale «sin dato» | 200 | 1440/1440 | 0 |
| `/recursos/limpieza` (pc) | [recursos-limpieza-pc.jpg](capturas/recursos-limpieza-pc.jpg) | Limpieza de temporales | Verificado en Linux | 200 | 1440/1440 | 0 |
| `/buscar-recursos` (pc) | [buscar-recursos-pc.jpg](capturas/buscar-recursos-pc.jpg) | Buscador de recursos (proveedores apagados por defecto) | Pantalla verificada; búsquedas reales requieren activar proveedores y red | 200 | 1440/1440 | 0 |
| `/carpetas-vigiladas` (pc) | [carpetas-vigiladas-pc.jpg](capturas/carpetas-vigiladas-pc.jpg) | Regla sembrada «Vigilando» + formulario | Verificado en Linux; discos de red/extraíbles de Windows sin verificar | 200 | 1440/1440 | 0 |
| `/usuarios` (pc) | [usuarios-pc.jpg](capturas/usuarios-pc.jpg) | Gestión de usuarios (admin + invitada-demo) | Verificado en Linux | 200 | 1440/1440 | 0 |
| `/configuracion` (pc) | [configuracion-pc.jpg](capturas/configuracion-pc.jpg) | Configuración (ComfyUI, chat local, perfil) | Verificado en Linux | 200 | 1440/1440 | 0 |
| `/biblioteca` (pc) | [chat-flotante-abierto-pc.jpg](capturas/chat-flotante-abierto-pc.jpg) | Chat flotante abierto sobre otra pantalla; avisa de que no hay modelo local | Verificado en Linux; sin respuestas del modelo | 200 | 1440/1440 | 0 |
| `/biblioteca` (pc) | [chat-flotante-minimizado-pc.jpg](capturas/chat-flotante-minimizado-pc.jpg) | Chat flotante minimizado (solo la burbuja) | Verificado en Linux | 200 | 1440/1440 | 0 |
| `/` (telefono) | [inicio-telefono.jpg](capturas/inicio-telefono.jpg) | Panel de inicio con accesos | Verificado en Linux | 200 | 390/390 | 0 |
| `/creacion-prompts` (telefono) | [creacion-prompts-telefono.jpg](capturas/creacion-prompts-telefono.jpg) | Asistente completo (chat, conversaciones, adjuntos); el modelo local no está: lo dice con aviso | Verificado en Linux (pantalla); el modelo de chat requiere Ollama/llama.cpp, no disponible aquí | 200 | 390/390 | 0 |
| `/motion-graphics/historias` (telefono) | [motion-historias-doodle-telefono.jpg](capturas/motion-historias-doodle-telefono.jpg) | Historias animadas con estilo Doodle 2D seleccionado | Verificado en Linux (plan/fotograma); voces TTS pendientes | 200 | 390/390 | 0 |
| `/cola` (telefono) | [cola-telefono.jpg](capturas/cola-telefono.jpg) | Cola con el trabajo sembrado «Completado» | Verificado en Linux (ffmpeg real); tipos pesados «no disponibles ahora» | 200 | 390/390 | 0 |
| `/recursos` (telefono) | [recursos-telefono.jpg](capturas/recursos-telefono.jpg) | Panel de recursos (RAM, GPU, motores) | Linux real; sin nvidia-smi la GPU sale «sin dato» | 200 | 390/390 | 0 |
| `/` (telefono) | [chat-flotante-abierto-telefono.jpg](capturas/chat-flotante-abierto-telefono.jpg) | Chat flotante abierto sobre otra pantalla; avisa de que no hay modelo local | Verificado en Linux; sin respuestas del modelo | 200 | 390/390 | 0 |
| `/` (telefono) | [chat-flotante-minimizado-telefono.jpg](capturas/chat-flotante-minimizado-telefono.jpg) | Chat flotante minimizado (solo la burbuja) | Verificado en Linux | 200 | 390/390 | 0 |

Rutas pedidas que no existen como tal: `/motion-graphics/historias`, `/publicidad` y `/creativa` sí existen; el editor visual de nodos vive en `/motion-graphics/automatizacion/flujo/:id`. Ninguna ruta dio 404. «Buscar recursos», «Usuarios» y «Carpetas vigiladas» son solo de administración.

## Resultados medidos (de `indice.json`)

- 39 capturas (31 PC + 8 teléfono incluidas las del chat flotante): 0 con desbordamiento horizontal; todas con HTTP 200.
- Errores de consola: **0** en la ejecución final. En la primera había 1: `HTTP 404 en /api/asistente/conversaciones/memoria` en `/crear-imagen`. El chat flotante (`lib/lab/app/estatico/chat-flotante.js`, `enChatCompleto`) tomaba `/creacion-prompts/memoria` por una conversación. **Corregido por el coordinador:** las subpantallas `memoria` y `herramientas` ya no se guardan como conversación activa, y el flotante sigue oculto en ellas. `chat-flotante-navegador` y `asistente-espera-navegador` pasan (2/2). Después se volvió a ejecutar la demo.
- Avisos honestos visibles: chat flotante «El asistente no está disponible: necesita un modelo de chat local»; «Tipos de trabajo no disponibles ahora (6)» en la cola; menú con «Pendiente» en las pantallas que necesitan ComfyUI/GPU.
- Tamaño: capturas + vídeo + índice ≈ 5,5 MB; vídeo 64,8 s y ≈ 2 MB.

## Cómo se conectan los motores y cómo se configura una generación

Leído de `lib/lab/app/servicios.ts` (`crearServicios`), `lib/lab/app/ejecutores/index.ts`, `lib/lab/app/nucleo/trabajos.ts`, `lib/lab/recursos/motores.ts`, `lib/lab/recursos/arbitro.ts` y `lib/lab/asistente/recursos-gpu.ts`.

```mermaid
flowchart TD
  P["Pantalla (crear-imagen, crear-video, editar-*, genjutsu, motion-graphics)"] -->|formulario / prompt| B["Borrador y confirmación del usuario"]
  A["Asistente (chat completo y flotante)"] -->|"solo propone bloques nexus-borrador"| B
  B -->|"POST: valida y normaliza parámetros"| C["Cola de trabajos: lib/lab/app/nucleo/trabajos.ts (encolar)"]
  C -->|"motorDe(tipo): MOTOR_POR_TIPO / motorPorDefecto; clasificarTipo"| G["Gestor de recursos: lib/lab/recursos/motores.ts (amplía arbitro.ts)"]
  G -->|"turno concedido; carga bajo demanda; libera inactivos o antes de otro pesado"| E["Ejecutores: lib/lab/app/ejecutores/index.ts"]
  E --> E1["imagen.ts, video.ts, genjutsu-etapas.ts (ComfyUI vía comfy.ts)"]
  E --> E2["motion.ts, motion-flujo.ts (Remotion o ffmpeg)"]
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

- **Registro de ejecutores.** `crearEjecutores` (`ejecutores/index.ts`) une `ejecutoresMotion`, `ejecutoresMotionFlujo`, `ejecutoresImagen` y `ejecutoresVideo`. Un ejecutor que necesita GPU/ComfyUI debe devolver un motivo en `disponible()` si faltan; la cola lo deja «pendiente de validación» en lugar de simular un resultado (por eso la cola de la demo muestra «Tipos de trabajo no disponibles ahora»).
- **Qué motor usa cada tipo.** `MOTOR_POR_TIPO` (`servicios.ts`) asigna `comfyui` a `crear-imagen`, `editar-imagen-ia`, `crear-video`, `editar-video-ia` y `genjutsu`; el resto va a `motorPorDefecto`: «comfyui» si `clasificarTipo` lo marca pesado, «local» si no.
- **Gestor de recursos.** `servicios.ts` registra en el gestor los motores base `comfyui` (pesado-gpu, 8192 MB RAM / 12288 MB VRAM estimados) y `asistente` (ligero-gpu, Ollama, `liberarAntesDePesado`). Un solo pesado a la vez por defecto; ningún motor con operación activa se libera; los procesos ajenos que usan la GPU se listan (nvidia-smi) y no se cierran. `motores.ts` menciona además ffmpeg, Remotion, LightX2V, Whisper, SeedVR2 y RIFE/FILM como motores registrables, pero en `lib/lab/app` **no hay ejecutor propio de LightX2V** (solo ComfyUI, ffmpeg y Remotion están conectados a ejecutores).
- **Tras completar.** `alCompletar` (`servicios.ts`) crea el elemento «generación» privado en la biblioteca compartida: así aparece el render de la demo en `/biblioteca`.
- **Asistente ↔ recursos.** `lib/lab/asistente/recursos-gpu.ts` consulta `disponibilidadPara(tipo)` del gestor (`motores.ts`): si un pesado usa la GPU devuelve `ahora: false` con alternativa (`cpu` o `modelo-ligero`) y motivo, sin interrumpir al pesado. El asistente nunca ejecuta cambios: los propone como bloque `nexus-borrador` y el usuario los confirma (`asistente-comun.ts`).

## Qué es real y qué no en esta demo

- **Verificado en Linux, real:** navegación, sesiones, formularios, biblioteca, cola, render de «Animación creativa» con ffmpeg, regla de carpeta vigilada, editor de flujo (propuesta por reglas, sin IA), panel de recursos (lecturas del sistema Linux).
- **No disponible aquí (se muestra como tal):** chat del asistente (sin modelo local), generación de imagen/vídeo, GENJUTSU y cualquier cosa con ComfyUI/GPU, voces TTS, lectura de GPU (sin nvidia-smi).
- **Sin verificar:** comportamiento en Windows (discos D:\/E:\, vigilancia de discos de red/extraíbles), rendimiento con GPU real.
