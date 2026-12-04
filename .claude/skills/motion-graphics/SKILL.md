---
name: motion-graphics
description: Motion graphics y vídeo generado por código: Remotion, Three.js, Blender (Python/bpy), Manim, FFmpeg, animaciones, narración (TTS) y composición multimedia. Úsala para crear vídeos explicativos, demos, intros, composiciones o postproceso de vídeo y audio.
---
<!-- Última actualización: 2026-12-04 · Sesión: recuperación ZIP 65766f9 (cabecera añadida; contenido original del laboratorio) · Tipo: normativo -->

# Motion Graphics

## Elegir herramienta
| Necesidad | Herramienta |
|---|---|
| Vídeo con UI/tipografía/datos, componible en React | **Remotion** (`npx create-video`, `npx remotion render`). Revisa su licencia: gratuita para individuos y empresas pequeñas, de pago por encima de cierto tamaño. |
| 3D en tiempo real o escenas web | **Three.js** (renderizar fotogramas con Playwright si hace falta vídeo) |
| 3D de calidad, física, materiales | **Blender** en modo `blender -b -P script.py` |
| Animación matemática/diagramas | **Manim** (Community Edition) |
| Cortar, unir, escalar, codificar, mezclar audio, subtítulos | **FFmpeg** |

## FFmpeg: recetas fiables
- Compatibilidad máxima: `-c:v libx264 -pix_fmt yuv420p -movflags +faststart -c:a aac -b:a 160k`.
- Reducir tamaño para web: `-crf 23..28 -preset slow`, escalar con `-vf scale=-2:720`.
- Unir clips iguales: demuxer `concat` con lista de archivos; distintos: filtro `concat`.
- Extraer último fotograma: `-sseof -0.1 -i in.mp4 -frames:v 1 last.png`.
- Mezclar narración con música atenuada: `amix` + `sidechaincompress` o `volume`.
- Subtítulos quemados: `-vf subtitles=subs.srt`.
- Inspeccionar siempre con `ffprobe -v error -show_streams -of json` antes y después.

## Narración
TTS local (ver `ia-local`), guion por escenas con duración objetivo, sincronizar cortes con los tiempos del audio. Revisa la licencia de voces y modelos.

## Flujo
1. Guion y storyboard (escenas, duración, texto en pantalla).
2. Prototipo corto (5 s) para validar estilo antes del render completo.
3. Render completo; comprueba con `ffprobe` y mirando fotogramas clave (extrae 3–4 PNG y revísalos).
4. Entrega en el formato pedido; los recursos pesados, fuera del repositorio salvo que se pida.
No instales dependencias globales: usa `npx`, entornos virtuales o la carpeta del proyecto.
