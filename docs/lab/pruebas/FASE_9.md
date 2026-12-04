# Informe de pruebas — Fase 9: Crear y editar imágenes
**Fecha:** 2026-12-03 · **Rama local:** `lab/nube-fases-5-17` · Componentes aislados, **no integrados**.

| `test/lab/edicion-imagen.test.ts` | planificación pura | todas pasan (33 en total en `edicion-*`) |
|---|---|---|

Plan secuencial base → corrección localizada (manos, rostros, ojos, piel, cabello, proporciones; prioridad en Live Action y Anime 2.5D) → detalles → ampliación → verificación, con descarga de modelos e intermedio por etapa. 8K por ampliación queda marcado como **más resolución, no más detalle real**. Capacidades ausentes → "no disponible".
**Pendiente (GPU):** calidad real; investigación de Krea 2, Stable Yogi, Z-Image, FLUX, Qwen Image, Illustrious XL y SeedVR2 (Hugging Face/Civitai bloqueados aquí; no se descargó nada).
