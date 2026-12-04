# Asistente local (español + imágenes + planes JSON) — comparación

**Fecha:** 2026-12-04 · Sustituye en lo que se solape a `F7_MODELOS_LOCALES.md` (que se escribió de memoria).
**Equipo:** RTX 5070 Ti 16 GB, 32 GB de RAM (quizá 64 GB), Windows. El asistente **comparte la GPU con ComfyUI**.
**Estado: no verificado en el PC.** Ningún modelo se ha descargado ni probado. Desde esta sesión no se pudieron abrir `huggingface.co`, `ollama.com` ni `docs.comfy.org`; los datos vienen de resultados de búsqueda que citan esas páginas. "(no verificado)" = sin fuente localizada o dato de memoria.

## 1. Requisitos
1. Buen español (instrucciones largas, tono natural).
2. Visión: describir/analizar imágenes adjuntas (referencias para prompts, revisar un fotograma).
3. Planes estructurados en **JSON válido contra un esquema** (lo consume `lib/lab/prompts/adaptador.ts`).
4. Caber en VRAM junto a la interfaz y **soltarse por completo** antes de un trabajo pesado de ComfyUI.
5. Licencia que permita uso local (y, si algún día se distribuye, comercial).
6. API local compatible con OpenAI en 127.0.0.1.

## 2. Modelos candidatos

| Modelo | Existe / repo oficial | Visión | Licencia | GGUF Q4_K_M | Q5_K_M | Q8_0 | Notas |
|---|---|---|---|---|---|---|---|
| **Qwen3.5 9B** | Sí — [Qwen/Qwen3.5-9B](https://huggingface.co/Qwen/Qwen3.5-9B) (denso, 32 capas, codificador de visión "early fusion") | **Sí** (imagen y vídeo) | **Apache-2.0** (fuente) | **6,6 GB** en Ollama `qwen3.5:9b-q4_K_M` (fuente; incluye proyector de visión ~0,92 GB) | ~7,5 GB (estimación) | ~10,5 GB (estimación) | La ficha dice que supera a Qwen3-VL en comprensión visual. Modo "thinking" y herramientas. Contexto hasta 256K (no usar tanto: la caché KV crece). |
| Qwen3.5 4B / 2B / 0.8B | Sí — familia "small" (NVIDIA y Unsloth los listan como VLM densos) | Sí | Apache-2.0 (no verificado por tamaño) | 4B ~3,4 GB (estimación) | — | — | 4B: opción de emergencia si la VRAM está ocupada. Español más pobre (no verificado). |
| Qwen3.5 27B / 35B-A3B | Sí (serie "medium") | Sí | Apache-2.0 (no verificado) | 27B ~17 GB; 35B-A3B ~22 GB (estimación) | — | — | No conviven con ComfyUI en 16 GB. 35B-A3B (MoE, 3B activos) podría ir en CPU+GPU con 64 GB de RAM (no verificado). |
| Qwen3.6 27B / 35B-A3B | Sí (Apache-2.0 según fichas réplica) | Sí | Apache-2.0 (no verificado en ficha oficial) | igual que 3.5 | — | — | No se encontró un Qwen3.6 pequeño (≤ 9B): no verificado que exista. |
| **Qwen3-VL 8B Instruct** | Sí — GGUF oficial [Qwen/Qwen3-VL-8B-Instruct-GGUF](https://huggingface.co/Qwen/Qwen3-VL-8B-Instruct-GGUF) | Sí | **Apache-2.0** (fuente) | **6,1 GB** en Ollama `qwen3-vl:8b` (fuente; requiere Ollama ≥ 0.12.7) | ~6 GB (réplica comunitaria) | ~9 GB (estimación) | Alternativa madura si Qwen3.5 da problemas de visión en el runtime elegido. |
| Qwen2.5-VL 7B | Sí — `Qwen/Qwen2.5-VL-7B-Instruct` | Sí | Apache-2.0 para 7B; **3B y 72B con licencias propias** (no verificado) | ~5-6 GB (estimación) | — | — | Superado por Qwen3-VL y Qwen3.5. Es además el codificador de texto de Qwen-Image (pero ese archivo de ComfyUI **no** sirve como chat). |
| **Gemma 4** (E2B, E4B, 12B, 26B A4B, 31B) | Sí — [ficha oficial](https://ai.google.dev/gemma/docs/core/model_card_4), blog de Google (abril 2026) | Sí (todas; audio en E2B/E4B/12B) | **Apache-2.0** (fuente) | 12B ~7-8 GB (estimación) | — | — | Alternativa seria a Qwen3.5 9B con licencia igual de abierta. Calidad en español: no verificada. Soporte en llama.cpp/Ollama de la 12B "unificada": no verificado. |
| Gemma 3 (4B, 12B, 27B) | Sí — `google/gemma-3-12b-it` | Sí (4B+) | **Gemma Terms of Use** (propia, con política de uso; no es Apache) (no verificado en esta sesión) | 12B ~8 GB (estimación) | — | — | Superado por Gemma 4, que además cambia a Apache-2.0. |
| Llama 3.2 Vision 11B | Sí — `meta-llama/Llama-3.2-11B-Vision-Instruct` | Sí | Llama 3.2 Community License; **los modelos multimodales tenían restricciones para residentes en la UE** (no verificado en esta sesión) | ~7 GB (estimación) | — | — | Español aceptable, visión inferior a Qwen3.5/Qwen3-VL (no verificado). No recomendado. |
| Llama 4 Scout | Sí (MoE 17B activos/109B) | Sí | Llama 4 Community License (fuente) | **65,4 GB** (fuente) | — | — | Inviable en este equipo. |

## 3. Runtimes

| Criterio | **Ollama** | **llama.cpp (`llama-server`)** | **LM Studio** | **ComfyUI `TextGenerate` (nativo)** |
|---|---|---|---|---|
| Licencia del programa | MIT (no verificado en esta sesión) | MIT (no verificado en esta sesión) | Propietaria, gratuita (no verificado) | GPL-3.0 (ComfyUI) |
| API compatible OpenAI | Sí, `/v1/chat/completions` (fuente) | Sí, `/v1/chat/completions` (no verificado en esta sesión) | Sí, `/v1` (fuente: TTL funciona en la API OpenAI) | **No** (grafo de ComfyUI) |
| Visión con Qwen3.5 | Sí con la etiqueta oficial `qwen3.5:9b` (lista "vision") (fuente). **Ojo:** Unsloth avisa de que sus GGUF de Qwen3.5 descargados de HF no funcionan en Ollama por el `mmproj` separado → usar la librería oficial de Ollama, no `hf.co/...` | Sí, con `--mmproj` (archivo de proyector aparte) (fuente: fichas GGUF) | Sí (Unsloth lo recomienda para visión con GGUF) | Texto confirmado; visión en TextGenerate: no verificado |
| JSON con esquema | **Sí**: `format: <JSON Schema>` en `/api/chat` y `response_format: {type: "json_schema"}` en `/v1` (fuente) | Sí, gramáticas GBNF / `json_schema` (no verificado en esta sesión) | Sí, `response_format` json_schema (no verificado en esta sesión) | No hay garantía de esquema (no verificado): habría que validar y reintentar |
| Liberar memoria | **`keep_alive: 0`** con `messages: []` en `/api/chat` (o prompt vacío en `/api/generate`) → descarga inmediata, `done_reason: "unload"` (fuente). En `/v1` el `keep_alive` **no** se transmitía según issues antiguos → usar la API nativa para descargar | Modo "router": `--models-max`, `--no-models-autoload`, endpoint `/models/unload` (por modelo; sin "descargar todo" documentado) (fuente secundaria). Alternativa robusta: parar el proceso | `lms unload <modelo>` / `lms unload --all`; TTL por petición (por defecto 60 min con carga JIT); Auto-Evict (fuente) | Lo gestiona el propio gestor de memoria de ComfyUI (`POST /free {unload_models:true}` entre trabajos) |
| Tamaño del modelo usado | GGUF Q4_K_M 6,6 GB | GGUF a elegir | GGUF a elegir | **`qwen3.5_4b_bf16` / 9B BF16 ~19 GB** (fuente: docs de ComfyUI). Demasiado para 16 GB junto a otro modelo |
| Instalación Windows | Instalador; servicio en segundo plano | Binarios precompilados CUDA | Instalador con interfaz | Ya instalado con ComfyUI |
| Encaje con Nexusjutsu | El adaptador ya contempla `keep_alive: 0` (`beforeHeavyGeneration`) | Bueno, más control, más trabajo | Bueno para el usuario, peor para automatizar (licencia propietaria) | Útil solo para generar prompts dentro de un grafo; no como asistente de chat |

## 4. Presupuesto de memoria (estimación, no verificado)
- Qwen3.5 9B Q4_K_M: 6,6 GB de pesos (+ proyector incluido) + caché KV ~1-2 GB con 8-16K de contexto + ~0,5 GB de sobrecarga ≈ **8-9 GB de VRAM**. Deja ~7 GB a ComfyUI: suficiente para Z-Image Turbo **no**; para trabajos ligeros sí. → **Siempre descargar el asistente antes de generar** imagen o vídeo pesados.
- Q5_K_M ≈ 9-10 GB de VRAM; Q8_0 ≈ 12-13 GB: solo si el asistente trabaja **en exclusiva** (cola de ComfyUI vacía).
- En 32 GB de RAM, Ollama mantiene los pesos en RAM mientras el modelo está cargado: con `keep_alive: 0` también se libera la RAM (comportamiento esperado; no verificado en Windows).

## 5. Recomendación (no verificada en hardware)
1. **Runtime: Ollama** (ya previsto en el adaptador): API OpenAI en `127.0.0.1:11434/v1`, JSON con esquema por `response_format`, y descarga explícita con una llamada nativa `POST /api/chat {"model": ..., "messages": [], "keep_alive": 0}` antes de cada trabajo pesado (y comprobar con `GET /api/ps` que no queda nada cargado).
2. **Modelo principal: `qwen3.5:9b` en Q4_K_M** (6,6 GB, visión + herramientas, Apache-2.0) desde la **librería oficial de Ollama**, no desde un GGUF de Hugging Face. Para JSON, desactivar el modo "thinking" o separarlo de la respuesta (parámetro exacto no verificado) y validar siempre contra el esquema en la app.
3. **Alternativa 1:** `qwen3-vl:8b` (6,1 GB, Apache-2.0) si la visión de Qwen3.5 falla en la versión de Ollama instalada.
4. **Alternativa 2 (comparar en español):** Gemma 4 12B (Apache-2.0) cuando su soporte en Ollama esté confirmado.
5. **Con 64 GB de RAM:** probar Qwen3.5/3.6 35B-A3B en GGUF Q4 con capas en CPU, **solo** con la cola de ComfyUI vacía.
6. **No usar** el nodo TextGenerate de ComfyUI como asistente (modelo BF16 de ~19 GB, sin API OpenAI ni esquema garantizado); sí puede servir para "mejorar prompt" dentro de un grafo concreto.
7. Descartar Llama (licencia y restricciones de la visión en la UE; calidad visual inferior) y Gemma 3 (superado por Gemma 4).

## 6. Pruebas pendientes en el PC
1. Español: 10 peticiones reales de prompts de imagen/vídeo con Qwen3.5 9B Q4_K_M vs Q5_K_M vs Qwen3-VL 8B vs Gemma 4 12B.
2. Visión: describir 5 imágenes de referencia por `/v1/chat/completions` con `image_url` en data URL (lo que envía el adaptador).
3. JSON: 20 peticiones con `response_format` json_schema; contar fallos de validación con y sin "thinking".
4. Memoria: VRAM/RAM antes y después de `keep_alive: 0` (nvidia-smi + `/api/ps`), y tiempo de recarga en frío desde el disco D:.
5. Versión de Ollama instalada (≥ 0.12.7 para Qwen3-VL; versión mínima para Qwen3.5: no verificada).

## Fuentes (vía buscador; HF/Ollama/docs.comfy no abiertos directamente)
- [Qwen/Qwen3.5-9B](https://huggingface.co/Qwen/Qwen3.5-9B) · [docs Unsloth Qwen3.5](https://unsloth.ai/docs/models/qwen3.5) · [NVIDIA Megatron-Bridge Qwen3.5-VL](https://docs.nvidia.com/nemo/megatron-bridge/nightly/models/vlm/qwen35-vl.html)
- [Ollama qwen3.5:9b-q4_K_M](https://ollama.com/library/qwen3.5:9b-q4_K_M) · [Ollama qwen3-vl:8b](https://ollama.com/library/qwen3-vl:8b) · [Ollama structured outputs](https://docs.ollama.com/capabilities/structured-outputs) · [Ollama OpenAPI](https://docs.ollama.com/openapi.yaml) · [ollama#2508](https://github.com/ollama/ollama/issues/2508)
- [Gemma 4 model card](https://ai.google.dev/gemma/docs/core/model_card_4) · [blog Gemma 4](https://blog.google/innovation-and-ai/technology/developers-tools/gemma-4/)
- [LM Studio TTL y auto-evict](https://lmstudio.ai/docs/app/api/ttl-and-auto-evict) · [lms unload](https://lmstudio.ai/docs/cli/unload)
- llama.cpp router: [ggml-org/llama.cpp#18035](https://github.com/ggml-org/llama.cpp/issues/18035), [guía router mode](https://glukhov.org/llm-hosting/llama-cpp/llama-server-router-mode/)
- [ComfyUI Qwen3 TextGenerate](https://docs.comfy.org/tutorials/llm/qwen/qwen3)
- [Llama 4 en HF](https://huggingface.co/blog/llama4-release)
