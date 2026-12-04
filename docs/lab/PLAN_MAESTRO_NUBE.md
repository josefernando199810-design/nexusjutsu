# PLAN MAESTRO DE LA NUBE — Nexusjutsu (laboratorio)

**Actualizado:** 2026-12-04 (conciliado tras recuperar el ZIP; rama de trabajo `ccr-121d3786-khqmzu`) · **Rama original:** `lab/nube-fases-5-17` (sin push: el origin es público) · El `PLAN_MAESTRO.md` real solo existe en el PC del usuario (`D:\claude\nexusjutsu`); este archivo es su equivalente para el trabajo de la nube y debe fusionarse con él.

**Orden de prioridades del usuario:** 1 Estabilidad · 2 Calidad visual · 3 Protección de recursos · 4 Privacidad · 5 Compatibilidad · 6 Automatización · 7 Velocidad.

**Cómo continuar sin el historial:** leer `MAPA_PROYECTO.md` (sección Laboratorio) → `docs/lab/RELEVO_NUBE.md` (última sesión y «siguiente paso exacto») → este plan → `docs/lab/arquitectura/CONEXIONES.md`. Reglas: `docs/lab/REGLAS_LAB.md` (incluida la regla permanente 11–15: documentar y hacer commit tras cada tarea).

Etiquetas de estado: Implementado · Integrado · Probado automáticamente · Probado mediante simulación · Probado con hardware real · Pendiente de Windows · Pendiente de GPU · Experimental · No compatible.

## Bloques del encargo «Desarrollo integral, LightX2V y Nexus AI Engine» (2026-12-04)
| # | Bloque | Estado | Dónde | Pendiente / siguiente paso |
|---|---|---|---|---|
| 1 | Continuidad (verificar 537/388/tsc, 17 pantallas, 58 capturas) | Probado automáticamente | — | — |
| 2 | Detección y adaptación de hardware | Implementado · Probado mediante simulación | `lib/lab/recursos/hardware.ts`, `snapshot.ts` | Pendiente de Windows/GPU: salida real de nvidia-smi en la RTX 5070 Ti |
| 3 | Análisis de LightX2V | Investigado (código, commit 0e5e721) | `docs/lab/investigacion/LIGHTX2V.md` | Probar servidor real (Pendiente de GPU); Windows sin build oficial de kernels |
| 4 | Nexus AI Engine multimotor | Implementado · adaptadores reales (ffmpeg real; ComfyUI/LightX2V simulados) · etapas ejecutables con manifiesto (2026-12-04) | `lib/lab/motores/`, `lib/lab/motores/adaptadores/`, `lib/lab/etapas/ejecutar.ts` | Cablear en `ejecutores/video.ts`/`imagen.ts`; conservar carpeta con manifiesto en `trabajos.ts`; Pendiente de GPU: nodos y flags reales |
| 5 | Administrador de recursos y cola compartida | Integrado (admisión, árbitro y recuperación OOM en la cola, 2026-12-04) · Probado mediante simulación | `lib/lab/recursos/`, `lib/lab/app/nucleo/{recursos,trabajos}.ts` | Aplicar `ctx.estrategia` en `ejecutores/comfy.ts`; `guardarProgreso` con manifiesto; calibrar reservas con mediciones (Pendiente de GPU) |
| 6 | Biblioteca central y plan de descargas | Integrado (varias raíces, 12 clases, firmas ampliables, workflows, duplicados; 2026-12-04) · Probado mediante simulación | `lib/lab/modelos/`, `lib/lab/importador/`, `lib/lab/app/paginas/modelos.ts`, `docs/lab/investigacion/PLAN_DESCARGAS.md` | Pendiente del PC: escanear D:\lora, D:\text_encoders, D:\descargas_nexusjutsu, ComfyUI\models (sin mover nada) y verificar firmas con archivos reales |
| 7 | GENJUTSU CONTROL (2 herramientas) | Implementado · Probado mediante simulación | `lib/lab/genjutsu/`, `lib/lab/edicion/genjutsu-control.ts`, app | Detección real (DWPose/SAM 2) y workflow de vídeo real: Pendiente de GPU · 2026-12-04: anatomía por identidad (humanoide/cuadrúpedo/ave/serpentiforme/otro) y `etapas.json` planificado integrados (`lib/lab/app/ejecutores/genjutsu-etapas.ts`, 788/788); ave/serpentiforme/otro sin mapa de esqueleto → error explícito |
| 8 | Producción por 16 etapas con caché | Ejecutable (`ejecutarEtapasGenjutsu`; etapas 1, 6, 16 con ffmpeg real; resto bloqueadas sin motor) | `lib/lab/genjutsu/etapas.ts` + `lib/lab/etapas/` | Llamarla desde `ejecutores/video.ts`; manejadores de ComfyUI con GPU |
| 9 | Vídeos largos (≤5 min) | Implementado · Probado mediante simulación | `lib/lab/genjutsu/plan-largo.ts`, `lib/lab/largos/`, `lib/lab/video/` | Generación real: Pendiente de GPU |
| 10 | Calidad automática | Integrado (informe + decisión + reintento selectivo propuesto, 2026-12-04) · Probado automáticamente (ffmpeg real) | `lib/lab/calidad/`, `lib/lab/app/ejecutores/calidad.ts` | Detectores de cara/extremidades/identidad/labios: requieren modelo (no evaluados) |
| 11 | Laboratorio de benchmarking | Implementado · Probado mediante simulación | `lib/lab/benchmark/` | Sin datos medidos: ejecutar `generarPlan` en el PC |
| 12 | Workflows y asistente | Integrado (app) · Investigado (asistente) | `lib/lab/workflows/`, `lib/lab/prompts/`, `docs/lab/investigacion/ASISTENTE_LOCAL.md` | Ollama qwen3.5:9b real con `keep_alive: 0` antes de trabajos pesados |
| 13 | Seguridad y privacidad | Revisión independiente INTERRUMPIDA por límite de uso (pendiente); cliente LightX2V ya endurecido | — | Revisar módulos nuevos (cliente LightX2V, lectura de cabeceras, rutas) |
| 14 | Orquestación | En curso | — | — |
| 15 | Documentación y respaldo para Codex | Respaldo completo generado y restaurado en limpio | `docs/lab/paquete/crear-respaldo-completo.sh`, `docs/lab/INSTRUCCIONES_CLAUDE_CODEX.md` | Subir a repositorio PRIVADO cuando se autorice |

## Pasos para Codex en el PC (cuando se entregue el paquete)
1. Verificar archivos (sha256 del paquete y del bundle). 2. Integrar el paquete (bundle → rama `integracion/lab-nube`, cherry-pick sobre la base de Codex). 3. Instalar dependencias autorizadas (ninguna nueva en npm; Python de LightX2V solo con autorización). 4. Configurar rutas reales (`D:\Nexusjutsu` app, `D:\NexusjutsuData` datos). 5. Detectar modelos descargados (`lib/lab/modelos/inventario.ts`, solo registrar en sitio). 6. Validar Windows y la GPU (nvidia-smi, ComfyUI). 7. Pruebas reales de calidad y rendimiento (`benchmark/plan.ts`). 8. Ajustar estrategias de memoria (`calibrarReservas`, perfiles). 9. Validar el acceso móvil. 10. Construir el instalador.
