<!-- Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: referencia técnica (Bloque I) -->
# Catálogo de motores, nodos y modelos por función

Regla «lo más reciente gana». Este catálogo se obtuvo LEYENDO el código de los proyectos (clones superficiales, sin ejecutar nada ni descargar modelos).
Referencias (commit exacto):

| Proyecto | Commit leído | Para qué se leyó |
| --- | --- | --- |
| comfyanonymous/ComfyUI | `d57b9d0` (d57b9d0ab8a695304490d90afdad026af1cabfe1) | `nodes.py`, `comfy_extras/nodes_*.py`, `folder_paths.py`, `comfy/sd.py`, `comfy/model_detection.py`, `blueprints/*.json` |
| city96/ComfyUI-GGUF | `6ea2651` | `loader.py` (IMG_ARCH_LIST), nodos GGUF |
| ModelTC/LightX2V | `0e5e721` | `lightx2v/server/**` (rutas y argumentos) |
| ollama/ollama | `e0e7301` | `docs/api.md` |
| ggml-org/whisper.cpp | `1978877` | `examples/cli/cli.cpp` |

Estado: **verificado en código** = la clase/ruta/argumento existe en ese commit; **sin verificar** = no se pudo comprobar aquí; **pendiente PC** = solo se confirma
ejecutando en el equipo del usuario (GPU, modelos reales). VRAM: **ESTIMADO** (orden de magnitud con pesos fp8/bf16; no medido).

## 1. Carpetas de modelos de ComfyUI (folder_paths.py @ d57b9d0, verificado en código)

| Categoría de la biblioteca | Carpeta ComfyUI | Notas |
| --- | --- | --- |
| checkpoint | `checkpoints` | SD1.5, SDXL (cargador todo-en-uno) |
| diffusion-image / diffusion-video | `diffusion_models` (también `unet`) | UNETLoader; Z-Image, FLUX, Qwen-Image, Wan… |
| text-encoder | `text_encoders` (también `clip`) | CLIPLoader / DualCLIPLoader |
| vae | `vae` | VAELoader |
| lora | `loras` | LoraLoader / LoraLoaderModelOnly |
| controlnet | `controlnet` (también `t2i_adapter`) | |
| clip-vision | `clip_vision` | |
| upscaler | `upscale_models` | UpscaleModelLoader |
| frame_interpolation | `frame_interpolation` | FrameInterpolationModelLoader (nuevo, sin RIFE externo) |
| detection | `detection` | SAM3 y detectores |
| background_removal | `background_removal` | |
| audio_encoders | `audio_encoders` | Wan S2V / HuMo / InfiniteTalk |
| model_patches, optical_flow, geometry_estimation, latent_upscale_models | carpeta homónima | |

## 2. Imagen (Bloque I, implementado)

Los grafos salen de `lib/lab/workflows/plantillas-imagen.ts` y se validan contra el `/object_info` con `lib/lab/motores/validar-workflow.ts` antes de enviarse.
`CLIPLoader.type` verificado en `nodes.py` @ d57b9d0.

| Arquitectura | Cargadores | `type` | Nodos clave | Pasos / cfg (fuente) | Text encoder | VAE | VRAM (ESTIMADO) | Estado |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| SD1.5 / SDXL | CheckpointLoaderSimple | — | KSampler, EmptyLatentImage | los del usuario (sin cambios) | en el checkpoint | en el checkpoint | 4–8 GB | verificado (regresión idéntica) |
| Z-Image Turbo | UNETLoader + CLIPLoader + VAELoader | `lumina2` | ModelSamplingAuraFlow (shift 3), ConditioningZeroOut, EmptySD3LatentImage, res_multistep/simple | 8 / 1 (blueprint) | Qwen3-4B | 16 canales (`ae`) | 12–16 GB bf16 | verificado en código; ejecución pendiente PC |
| Z-Image Base | idem | `lumina2` | idem con negativo real | 25 / 4 | Qwen3-4B | `ae` | 12–16 GB | verificado en código |
| FLUX.1 dev | UNETLoader + DualCLIPLoader + VAELoader | `flux` | FluxGuidance, EmptySD3LatentImage, euler/simple | 20 / guidance 3.5, cfg 1 | CLIP-L + T5-XXL | `ae` | 16–24 GB (fp8 ~12) | verificado en código |
| FLUX.1 schnell | idem | `flux` | sin FluxGuidance | 4 / 1 | idem | `ae` | idem | pasos **sin verificar** |
| FLUX.2 Klein base | UNETLoader + CLIPLoader + VAELoader | `flux2` | Flux2Scheduler, EmptyFlux2LatentImage, CFGGuider, SamplerCustomAdvanced | 20 / 5 | Qwen3-4B (4B) o Qwen3-8B (9B) | VAE FLUX.2 | 10–20 GB | topología T2I **derivada** del blueprint de edición |
| FLUX.2 Klein destilado | idem | `flux2` | BasicGuider | 4 / 1 | idem | idem | idem | **sin verificar** (aviso en la salida) |
| FLUX.2 Dev | idem | `flux2` | FluxGuidance + BasicGuider | 20 / 4 | Mistral3-24B | VAE FLUX.2 | 32+ GB | verificado en código |
| Qwen-Image | UNETLoader + CLIPLoader + VAELoader | `qwen_image` | ModelSamplingAuraFlow (shift 3.1), euler/simple | 20 / 4 | Qwen2.5-VL 7B | VAE de Wan 2.1 / Qwen-Image | 20+ GB fp8 | verificado en código; resoluciones nativas de la ficha del modelo (sin verificar) |
| Qwen-Image Edit | idem + LoadImage | `qwen_image` | FluxKontextImageScale, CFGNorm, TextEncodeQwenImageEdit / …Plus, VAEEncode | 20 / 4 | idem | idem | 20+ GB fp8 | verificado en código |
| GGUF (UNet/encoder) | UnetLoaderGGUF / CLIPLoaderGGUF | igual | paquete ComfyUI-GGUF | igual | igual | igual | menor | `general.architecture`: flux, sd1, sdxl, sd3, lumina2, qwen_image…; **FLUX.2 no figura** → sin plantilla |

Qué NO existe todavía (bloquea con «arquitectura sin plantilla verificada»): edición FLUX.2 Klein, inpaint con máscara en arquitecturas nuevas, SD3 y FLUX.1 con ControlNet.
Las LoRA de imagen no se tocan; solo se aplican si su arquitectura coincide con la base (`compatibilidadLoraImagen`). Cada variante se reconoce por el nombre del archivo
(turbo/base, klein 4b/9b, dev, schnell, edit) porque los tensores no la distinguen; Klein 4B/9B/Dev se deduce de `txt_in.weight[1]` (7680/12288/15360).

## 3. Vídeo, movimiento, segmentación, restauración (clases verificadas en `comfy_extras` @ d57b9d0)

| Función | Motor | Paquete | class_types verificados | Modelos y carpeta | VRAM (ESTIMADO) | Estado |
| --- | --- | --- | --- | --- | --- | --- |
| txt2vid / img2vid Wan | ComfyUI | núcleo (`nodes_wan.py`) | WanImageToVideo, WanFirstLastFrameToVideo, Wan22ImageToVideoLatent, WanFunControlToVideo, WanCameraImageToVideo, WanTrackToVideo, WanSoundImageToVideo, WanHuMoImageToVideo, WanInfiniteTalkToVideo, WanPhantomSubjectToVideo, TrimVideoLatent | `diffusion_models`, `text_encoders` (UMT5), `vae`, `clip_vision` | 12–24 GB (14B fp8) | clases verificadas; ejecución pendiente PC |
| Motion swap / animar personaje | ComfyUI | núcleo | WanAnimateToVideo, WanAnimate2ToVideo, WanAnimate2Cache, WanVaceToVideo | `diffusion_models` (Wan Animate / VACE) | 16–24 GB | clases verificadas |
| txt2vid / img2vid LTX | ComfyUI | núcleo (`nodes_lt.py`) | LTXVImgToVideo, LTXVConditioning | `diffusion_models` | 12–24 GB | clases verificadas |
| Otros img2vid | ComfyUI | núcleo | HunyuanVideo15ImageToVideo, CosmosPredict2ImageToVideoLatent | `diffusion_models` | 16+ GB | clases verificadas |
| Salida de vídeo | ComfyUI | núcleo (`nodes_video.py`) | LoadVideo, GetVideoComponents, CreateVideo, SaveVideo | — | — | verificado |
| Segmentación imagen (SAM3) | ComfyUI | núcleo (`nodes_sam3.py`) | CheckpointLoaderSimple → SAM3_Detect (blueprint «Image Segmentation (SAM3)») | checkpoint SAM3 en `checkpoints` | 4–8 GB | verificado en código |
| Segmentación / seguimiento vídeo | ComfyUI | núcleo | SAM3_VideoTrack, SAM3_TrackPreview, SAM3_TrackToMask (blueprint «Video Segmentation (SAM3)») | idem | 6–12 GB | verificado en código |
| Interpolación de fotogramas | ComfyUI | núcleo (`nodes_frame_interpolation.py`) | FrameInterpolationModelLoader, FrameInterpolate (blueprint «Frame Interpolation») | `frame_interpolation` (RIFE `ifnet.py` / FILM `film_net.py` incluidos) | 2–6 GB | verificado en código. Los nodos RIFE_VFI / FILM_VFI de paquetes externos **no** están en el núcleo |
| Upscaling GAN | ComfyUI | núcleo (`nodes_upscale_model.py`) | UpscaleModelLoader, ImageUpscaleWithModel (blueprint «Video Upscale(GAN x4)») | `upscale_models` | 2–6 GB | verificado |
| Restauración de vídeo SeedVR2 | ComfyUI | núcleo (`nodes_seedvr.py`) | SeedVR2Preprocess, SeedVR2Conditioning, SeedVR2TemporalChunk, SeedVR2TemporalMerge, SeedVR2PostProcessing + UNETLoader, VAELoader, VAEEncodeTiled/VAEDecodeTiled | `diffusion_models`, `vae` | 12–24 GB | verificado en código |
| Restauración de rostros (GFPGAN/CodeFormer) | ComfyUI | paquete externo | **sin verificar** (no hay nodo en el núcleo) | `facerestore_models` (paquete) | 2–4 GB | sin verificar |
| ControlNet / IP-Adapter | ComfyUI | núcleo / ComfyUI_IPAdapter_plus | ControlNetLoader, ControlNetApplyAdvanced; IPAdapter* (paquete) | `controlnet`, `ipadapter` | 1–4 GB | núcleo verificado; IP-Adapter sin verificar |

## 4. LightX2V (servidor local, ModelTC/LightX2V @ 0e5e721, verificado en código; cliente corregido en `lib/lab/motores/lightx2v-cliente.ts`)

- Arranque: `python -m lightx2v.server --model_path … --model_cls … --config_json …`; `--task` es **opcional** (modelos multitarea la eligen por petición), `--model-variant` (con guion), `--lora_dir`, `--host` (por defecto 0.0.0.0: se fuerza 127.0.0.1), `--port 8000`, `--metric_port`, `--max_queue_size`.
- Rutas: `GET /health`; `/v1/service/status`, `/v1/service/metadata`; `POST /v1/tasks/`, `/v1/tasks/video/`, `/v1/tasks/image/` (+ `/form`); `POST /v1/tasks/sync`, `/v1/tasks/image/sync`; `GET /v1/tasks/queue/status`, `/{id}/status`, `/{id}/result`, `/{id}/results`, `/{id}/results/{name}`; `DELETE /{id}`, `/v1/tasks/all/running`; `POST /v1/images/generations` y `/v1/images/edits` (compatibles OpenAI, solo si el modelo tiene t2i/i2i); `GET /v1/files/download/{ruta}`.
- El cuerpo depende del modelo desplegado (`/openapi.json`). Aviso permanente: el puerto de métricas puede escuchar en todas las interfaces (sin verificar con servidor real): cortafuegos de Windows.
- Estado: rutas y argumentos verificados en código; ejecución con modelos pendiente PC. VRAM ESTIMADO: 8–24 GB según modelo (con cuantización/offload menos).

## 5. Asistente, visión, embeddings, reranker (Ollama @ e0e7301, `docs/api.md`)

| Función | Endpoint verificado | Campos relevantes | Notas |
| --- | --- | --- | --- |
| Asistente (chat) | `POST /api/chat` | `model`, `messages[{role: system/user/assistant/tool, content, images, thinking, tool_calls, tool_name}]`, `tools`, `think` (bool o «low/medium/high/max»), `format` (json o esquema), `options`, `stream`, `keep_alive` | |
| Visión | `POST /api/chat` con `images` (base64) | solo modelos con capacidad `vision` | |
| Capacidades del modelo | `POST /api/show` | `{model, verbose?}` → `capabilities` (p. ej. `completion`, `vision`), `details`, `model_info`, `licenses` | usar para no enviar imágenes a un modelo sin visión |
| Embeddings | `POST /api/embed` | `{model, input: string \| string[] \| [{text,image,audio}], truncate, dimensions, keep_alive}` → `embeddings[][]` | `/api/embeddings` es el antiguo |
| Reranker | **no existe endpoint en Ollama** | — | `asistente/conocimiento/reranker.ts` usa coseno de embeddings (bi-encoder). Un reranker dedicado (p. ej. cross-encoder tipo bge-reranker) necesitaría otro runtime: **no se descarga ni se integra**; posibles candidatos locales a evaluar en el PC: bge-reranker-v2-m3, Qwen3-Reranker (sin verificar) |

Estado: protocolo verificado en documentación; modelos instalados y rendimiento pendientes PC. VRAM ESTIMADO: 4–8 GB para un modelo de 7–8B en Q4.

## 6. Voz (whisper.cpp @ 1978877, `examples/cli/cli.cpp`, verificado en código)

Binario `whisper-cli`. Opciones reales: `-m/--model`, `-f/--file`, `-l/--language`, `-dl/--detect-language`, `-tr/--translate`, `-t/--threads`, `-p/--processors`, `-ng/--no-gpu`, `-dev/--device`, `-fa/--flash-attn`, `-nt/--no-timestamps`, `-ml/--max-len`, `-sow/--split-on-word`, `--prompt`, `-di/--diarize`, `--vad` (`-vm/--vad-model`), y salidas `-otxt`, `-ovtt`, `-osrt`, `-olrc`, `-ocsv`, `-oj` (`-ojf` completo), `-of/--output-file`, `-np/--no-prints`, `-pp/--print-progress`. Entrada: WAV 16 kHz (convertir antes con ffmpeg). VRAM ESTIMADO: ~1–4 GB (modelos small–large). Estado: banderas verificadas; transcripción real pendiente PC.

## 7. Composición y montaje

- **ffmpeg** (motor `ffmpeg` del catálogo): extracción de fotogramas/audio, normalización de entrada (WAV 16 kHz), unión y codificación final. Verificado por las pruebas del laboratorio con binarios simulados; el binario real se confirma en el PC.
- **Remotion** (motion graphics): paquete Node declarado en el laboratorio (junto a ffmpeg); no es un nodo de ComfyUI. Renderiza con `npx remotion render`; el navegador Chromium que usa se descarga al primer uso (el laboratorio no lo descarga). Estado: sin verificar en ejecución real.

## 8. Cómo se usa este catálogo en el código

1. `lib/lab/modelos/firmas-familias.ts` reconoce la familia por claves de tensores/GGUF (commit `d57b9d0`, `6ea2651`).
2. `lib/lab/seleccion/componentes-imagen.ts` busca text encoder y VAE en TODAS las carpetas de la biblioteca; si falta uno bloquea con «falta el text encoder X».
3. `lib/lab/workflows/plantillas-imagen.ts` arma el grafo; si la arquitectura no tiene plantilla falla con «arquitectura sin plantilla verificada».
4. `lib/lab/motores/validar-workflow.ts` comprueba clases, entradas obligatorias, tipos, rangos y combos contra el `/object_info` antes de enviar.
