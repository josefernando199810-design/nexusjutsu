# Informe de pruebas — Fase 13: Motion Graphics
**Fecha:** 2026-12-03 · **Rama local:** `lab/nube-fases-5-17` · Componentes aislados, **no integrados**.

| `test/lab/motion.test.ts` | 9 | 7 unitarias + **2 reales con ffmpeg en CPU** | 9/9 |
|---|---|---|---|

Render real 9:16 (540x960), 2 escenas × 2 s, degradado, título animado y subtítulos ASS con karaoke; fotogramas distintos por escena y en el tiempo (hay animación); variante sin fuente (solo ASS).
**Pendiente:** voces (Kokoro/Piper), Whisper, mezcla de música, mascotas parlantes, integración con fotos/vídeos reales y sincronización labial. Licencias en [F13_MOTION.md](../investigacion/F13_MOTION.md) **a verificar**.

## Revisión independiente (2026-12-03)
`drawtext` usaba la expansión por defecto: un título con `%` («50% de descuento») **no se dibujaba** sin dar error, y `%{pts}` se evaluaba. La prueba solo usaba `:`. En corrección con `expansion=none` y una prueba real con `%`, `%{pts}` y `\`. También: `\r` suelto en subtítulos y rutas con `'`.
