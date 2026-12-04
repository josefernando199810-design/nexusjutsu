---
name: ia-local
description: IA ejecutada en local: modelos de lenguaje, visión, generación de imágenes, vídeo y audio, cuantización (GGUF, fp8, int8, NF4) y procesamiento sin nube. Úsala para elegir modelos y formatos según el hardware, estimar memoria y tiempos, integrar runtimes locales o diagnosticar calidad y rendimiento.
---
<!-- Última actualización: 2026-12-04 · Sesión: recuperación ZIP 65766f9 (cabecera añadida; contenido original del laboratorio) · Tipo: normativo -->

# IA local

## Elegir modelo y formato
1. **Requisito real**: tarea, calidad mínima, latencia aceptable, licencia y región de uso.
2. **Hardware real** (no supuesto): VRAM, RAM, disco, GPU y driver/CUDA. Si no se puede medir aquí, pídelo o usa el diagnóstico del proyecto (`tools/diagnostico/`).
3. **Memoria aproximada de pesos** = parámetros × bytes por parámetro (fp16/bf16 = 2, fp8/int8 = 1, 4 bits ≈ 0,5–0,6) + activaciones/caché (contexto en LLM, resolución × fotogramas en vídeo) + encoders de texto y VAE si se cargan a la vez.
4. **Cuantización**: fp8/int8 suele conservar bien la calidad en difusión; 4 bits (GGUF Q4_K_M, NF4) es razonable en LLM, más arriesgado en difusión de vídeo. Comprueba que el runtime soporta el formato (p. ej. fp8 nativo requiere GPU Ada/Blackwell para ir rápido; en otras se convierte al vuelo).

## Familias y runtimes habituales
- **Lenguaje**: llama.cpp (GGUF), Ollama, vLLM (Linux), transformers. Visión-lenguaje (Qwen-VL y similares) para describir/traducir instrucciones.
- **Imagen**: FLUX, Z-Image, Qwen-Image, SDXL; edición (Qwen-Image-Edit, FLUX Kontext/klein). Runtime: ComfyUI o diffusers.
- **Vídeo**: Wan 2.x (T2V, I2V, Animate, Fun Control), HunyuanVideo; reescalado (SeedVR2), interpolación (RIFE).
- **Segmentación/utilidad**: SAM, BiRefNet, Real-ESRGAN.
- **Audio**: TTS (p. ej. Kokoro, F5-TTS), ASR (Whisper/faster-whisper); revisa licencias, muchas son no comerciales.

## Reglas
- Antes de recomendar una descarga, aplica la skill `modelos-lora` (licencia, tamaño, hash, compatibilidad).
- Nunca envíes datos del usuario a servicios externos para "probar": todo en local.
- Mide (tiempo, VRAM pico con `nvidia-smi --query-gpu=memory.used --format=csv -l 1`) en lugar de estimar cuando haya GPU.
- Distingue en los informes: probado en CPU, probado en GPU, solo validado el grafo, no probado.
