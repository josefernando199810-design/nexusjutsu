# Informe de pruebas — Fase 5 (laboratorio en la nube, no integrado)

**Fecha:** 2026-12-03 · **Rama local:** `lab/nube-fases-5-17` · **Base:** `f3896ce`
Comando: `node --test --experimental-strip-types test/lab/<archivo>.test.ts`

| Archivo | Pruebas | Tipo | Resultado |
|---|---|---|---|
| `test/lab/recursos.test.ts` | 15 | simuladas (perfiles de hardware inventados: 8/16, 12/32, 16/32, 16/64, 24/64, sin GPU) | 15/15 |
| `test/lab/etapas.test.ts` | 11 | simuladas (directorio temporal, motor doble) | 11/11 |
| `test/lab/video-fragmentos.test.ts` + `video-ffmpeg.test.ts` | 15 | 14 unitarias + **1 real local con ffmpeg 6.1 en CPU** | 15/15 |
| `test/lab/progreso-eta.test.ts` | 11 | simuladas (reloj inyectado) | 11/11 |

La suite original (`npm test`) sigue en **388/388** (no ejecuta `test/lab/`, que va aparte para no alterar el recuento al integrar).

## No verificado (requiere el PC)
- Mediciones de VRAM/RAM por herramienta y calibración de márgenes (RTX 5070 Ti 16 GB, 32 GB RAM).
- Falta de memoria real, liberación con `POST /free` contra ComfyUI real, reinicio del motor con flags nuevos.
- Fragmentación con un modelo de vídeo real y referencias de continuidad.
- Regresiones Normal/Medio/Ultra y edición encadenada.
- Integración con Nexus AI Engine, cola y recuperación de la versión de Codex (no disponible aquí).
