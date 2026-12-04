# PLAN_MAESTRO.md — PROVISIONAL (versión de la nube)

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: normativo
> **PROVISIONAL.** El `PLAN_MAESTRO.md` real existe solo en el PC del usuario (`D:\claude\nexusjutsu`, base de Codex)
> y esta sesión no lo ha visto. Este archivo NO lo sustituye: recoge el encargo que el usuario dio a la nube el
> 2026-12-04 para conciliarlo después con el real (fusionar sin perder nada de ninguno; ante contradicción, decide
> el usuario). Estado detallado por bloque: `docs/lab/PLAN_MAESTRO_NUBE.md`. Avance por tarea: `docs/lab/RELEVO_NUBE.md`.

## Orden obligatorio de ejecución (encargo 2026-12-04)

| Prioridad | Bloque | Archivos clave existentes | Necesita PC/GPU para validar |
| --- | --- | --- | --- |
| 0 | Recuperación del ZIP, reglas permanentes, mapas, relevo y respaldos | `docs/continuidad/`, `scripts/continuidad/` | — |
| 1 | Auditoría de seguridad (cliente LightX2V, modelos, importador, recursos, cola, calidad, permisos de pantallas) | `lib/lab/motores/lightx2v-cliente.ts`, `lib/lab/modelos/`, `lib/lab/importador/`, `lib/lab/recursos/`, `lib/lab/app/nucleo/` | junctions reales de Windows |
| 2 | GENJUTSU CONTROL y anatomías (humanoide, cuadrúpedo, ave, serpentiforme, otro; ejemplo 3 bailarines → 3 gatos) | `lib/lab/genjutsu/`, `lib/lab/app/paginas/genjutsu*.ts`, `lib/lab/app/ejecutores/genjutsu-etapas.ts` | modelos de pose/vídeo |
| 3 | Administrador de recursos: árbitro + recuperación OOM en la cola, detección RAM/VRAM, reservas Windows | `lib/lab/recursos/arbitro.ts`, `recuperacion.ts`, `lib/lab/app/nucleo/trabajos.ts` | RTX 5070 Ti 16 GB, 32→64 GB RAM |
| 4 | Canalización multimotor (ComfyUI, LightX2V, FFmpeg, RIFE, FILM, SeedVR2) con ejecutores reales; 16 etapas ejecutables con artefactos, estados, recuperación | `lib/lab/motores/canalizacion.ts`, `lib/lab/genjutsu/etapas.ts`, `lib/lab/etapas/` | GPU |
| 5 | Biblioteca universal de modelos/LoRA/workflows con varias carpetas (D:\lora, D:\text_encoders, D:\descargas_nexusjutsu, ComfyUI, Pinokio, Forge-Neo) | `lib/lab/modelos/`, `lib/lab/importador/`, `lib/lab/app/paginas/modelos.ts` | discos D: |
| 6 | Evaluación de calidad y reintentos selectivos | `lib/lab/calidad/reintentos.ts`, `lib/lab/app/ejecutores/calidad.ts` | GPU para regenerar |
| 7 | Herramientas de imagen, vídeo (5 escenas, edición por regiones, versiones) y asistente local en español (Ollama qwen3.5:9b) | `lib/lab/edicion/`, `lib/lab/prompts/` | GPU, Ollama |
| 8 | Edición inteligente de vídeo (silencios, cortes, escenas, reencuadre vertical, subtítulos, clips cortos) | `lib/lab/largos/`, `lib/lab/video/` | Whisper para subtítulos |
| 9 | Motion Graphics avanzado (Historias, Publicidad, Animación creativa) y automatización visual (modo sencillo y editor de nodos) | `lib/lab/motion/` | — / Remotion, Blender, TTS |
| 10 | Interfaz (17 pantallas, español, oscuro, azul eléctrico y violeta), pruebas, documentación e integración para Codex | `lib/lab/app/`, `docs/lab/INSTRUCCIONES_CLAUDE_CODEX.md` | Windows, Electron, Tailscale |

## Requisitos transversales del encargo

- Nunca bajar la calidad en silencio; no tocar BIOS, voltajes ni protecciones térmicas.
- LightX2V no sustituye a ComfyUI si da menos calidad, no admite la operación o no está validado: son aliados.
- No usar penalizaciones estimadas como mediciones; benchmark separa real / simulado / estimado y no recomienda sin
  mediciones comparables.
- No ejecutar archivos desconocidos para identificarlos; no declarar compatibilidad sin evidencia.
- Organización futura en el PC (la ejecuta Codex): aplicación en `D:\Nexusjutsu`, datos en `D:\NexusjutsuData`;
  revisar `D:\lora` sin borrar ni sobrescribir; lo dudoso se queda en `D:\lora` para que decida el usuario.
- Multiusuario: perfiles, conversaciones e imágenes privadas por usuario; acceso privado por Tailscale, nunca Funnel.
- Integración con Codex: almacén ↔ `lib/store`, sesiones ↔ `lib/auth`, cola ↔ `lib/queue`, motores ↔ `lib/engine`,
  hardware ↔ `lib/system/hardware.ts`; instalador Electron validado solo tras pruebas reales en Windows.
- Pruebas: conservar 388 originales + las del laboratorio; añadir pruebas a cada función nueva.

## Conciliación pendiente (en el PC, con Codex)

1. Comparar este provisional con el `PLAN_MAESTRO.md` real.
2. Fusionar en el real: lo que falte de aquí se añade con la marca `(de la nube, 2026-12-04)`.
3. Sustituir este archivo por una línea que remita al real, anotándolo en `docs/continuidad/RELEVO.md`.
