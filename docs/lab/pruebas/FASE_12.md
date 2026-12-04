# Informe de pruebas — Fase 12: Videos largos
**Fecha:** 2026-12-03 · **Rama local:** `lab/nube-fases-5-17` · Componentes aislados, **no integrados**.

| `test/lab/largos.test.ts` | 9 | 8 unitarias + **1 real con ffmpeg en CPU** | 9/9 |
|---|---|---|---|

Prueba real: vídeo sintético de 12 s con 3 escenas → 2 cortes detectados (≈4 s y 8 s) → fragmentos por escena con solapamiento solo dentro de la escena → unión → 288 fotogramas, 24 fps, audio presente.
**Cinco minutos NO verificados** (solo aritmética de planificación para 300 s). Pendiente: clips cortos, 30 s y duraciones mayores con un modelo real en GPU; 1080p/2160p reales; interpolación a 60 fps.

## Revisión independiente (2026-12-03)
La prueba real cortaba cada fragmento con `usefulFrames`, así que ocultaba que la unión **no recortaba la cola del último fragmento** de cada escena (con la salida real de un modelo, 4k+1 fotogramas, salían 294 en vez de 288 y el audio se desfasaba). En corrección: la unión recorta a `usefulFrames` y la prueba corta con `frames`, como devolvería el modelo. También: `completeFragment` aceptaba resultados tardíos o de trabajos cancelados (en corrección).
