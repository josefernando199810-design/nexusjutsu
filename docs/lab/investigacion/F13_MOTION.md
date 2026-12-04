# F13: motion graphics y animación programada

Estado: investigación breve. Las licencias y precios se citan de memoria y están **a verificar en la fuente** antes de adoptar nada. Solo FFmpeg está probado en este repositorio (lib/lab/motion/render.ts, CPU).

## Comparativa

| Herramienta | Qué aporta | Historias animadas | Publicidad animada | Animación creativa | Licencia |
|---|---|---|---|---|---|
| Remotion | Vídeo programado con React; muy buen control de texto/plantillas | Medio (plantillas de escenas) | Alto (plantillas de marca, textos) | Medio | Gratuita para individuos y empresas pequeñas; de pago por encima de cierto tamaño: a verificar en la fuente |
| Three.js | 3D en navegador/Node con WebGL | Bajo | Medio (producto 3D) | Alto (escenas 3D) | MIT: a verificar en la fuente |
| Blender | 3D completo, render offline por línea de comandos | Medio | Medio | Alto | GPL: a verificar en la fuente (el contenido generado es del usuario) |
| Manim | Animación matemática/explicativa en Python | Bajo | Bajo | Alto (explicaciones) | MIT (comunidad) / variante de 3Blue1Brown: a verificar en la fuente |
| FFmpeg | Fondos, texto, subtítulos, mezcla y unión; ya presente en el proyecto | Alto (cartelas, subtítulos) | Alto (textos animados simples) | Bajo-medio (limitado a filtros) | LGPL/GPL según compilación: a verificar en la fuente |
| Kokoro | Síntesis de voz local ligera | Alto (voces de personajes) | Alto (locución) | Medio | Pesos y código: a verificar en la fuente |
| Piper | Síntesis de voz local rápida (CPU) | Alto | Alto | Medio | Licencia del motor y de cada voz: a verificar en la fuente |
| Whisper | Transcripción con tiempos por palabra para subtítulos | Medio | Medio | Bajo | MIT (modelos de OpenAI): a verificar en la fuente |
| ComfyUI | Difusión de imagen/vídeo (fondos, personajes, planos) | Alto (imágenes/clips) | Medio | Alto | GPL: a verificar en la fuente; los modelos tienen licencias propias |

## Cuándo preferir animación programada frente a difusión

- Texto legible exacto (títulos, precios, subtítulos): programada. La difusión deforma el texto.
- Consistencia de marca, colores y tipografías, plantillas repetibles por lote: programada.
- Coste y velocidad: programada funciona en CPU en segundos; la difusión necesita GPU y minutos por clip.
- Reproducibilidad exacta (mismo resultado siempre) y edición por escena sin regenerar: programada.
- Imágenes ricas, personajes, movimiento natural de cámara o de personas, estilos artísticos: difusión.
- Combinar: fondos o planos con difusión (ComfyUI) + texto, subtítulos y unión programados (FFmpeg), con voz de Kokoro/Piper y tiempos de Whisper.

## Decisiones de la primera versión (lib/lab/motion)

- Solo FFmpeg (sin dependencias nuevas): fondo de color o degradado vertical (geq), título con `drawtext` y subtítulos ASS con `ass`.
- Si no hay fuente disponible (fc-list o rutas típicas), se omite `drawtext` y el título se dibuja como evento ASS animado.
- La fuente `gradients` de ffmpeg 6.1 se descartó: rota con el tiempo y usa semilla aleatoria (resultado no determinista).
- Voz y música: el contrato guarda voz y pista, pero la síntesis (Kokoro/Piper) y la mezcla de música no están conectadas; el render usa tono, silencio o un archivo de audio.
- No verificado: Windows, 1080p/2160p, rendimiento con muchas escenas, idiomas con escritura compleja, integración con Remotion/Three.js/Blender/Manim.
