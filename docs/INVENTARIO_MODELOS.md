# Inventario de modelos de IA de Nexusjutsu

**Fecha de verificación:** 2026-12-02 · **Región principal del usuario:** EE. UU. (`US`) · **Catálogo:** `lib/models/catalog.json` (34 entradas, 116 archivos).

Licencias completas y citas: [`INVENTARIO_LICENCIAS.md`](INVENTARIO_LICENCIAS.md). Cómo conectar cada herramienta con su plantilla: [`arquitectura/TOOL_WORKFLOWS.md`](arquitectura/TOOL_WORKFLOWS.md).

## 1. Método y fuentes

- **Plantillas oficiales de ComfyUI**: paquete PyPI `comfyui-workflow-templates-json` 0.1.149. De cada plantilla se leyeron las propiedades `models` (URL y carpeta de cada archivo), los tipos de nodo con su `cnr_id`, las notas y `minComfyUIVersion` del índice. **Todas las plantillas elegidas usan solo nodos `comfy-core`** (no hay `cnr_id` de terceros en ninguna plantilla del paquete).
- **Hugging Face**: `https://huggingface.co/api/models/<repo>?blobs=true` para el commit de `main`, el tamaño y el `sha256` LFS de cada archivo; `README.md` y `LICENSE` de los repositorios originales de cada fabricante. GitHub no es accesible desde la sesión: lo que solo está en GitHub queda marcado como **no verificado**.
- **Reproducible**: `tools/catalog/fetch_hf_api.sh` guarda las respuestas de la API y `tools/catalog/build_catalog.py` genera el catálogo (URL fijadas al commit, tamaños y hashes reales). `test/catalog.test.ts` valida el resultado.
- **Archivos compartidos**: cada entrada lista todos sus archivos (codificadores, VAE, CLIP vision). Cuando el mismo archivo aparece en dos repos se usa una sola fuente (p. ej. `Wan2_1_VAE_bf16` y la LoRA LightX2V de `Comfy-Org/Wan-Animate-2` tienen el mismo `sha256` que las de `Kijai/WanVideo_comfy` que citan algunas plantillas). La prueba comprueba que un mismo `carpeta/archivo` tiene siempre el mismo contenido.

### Memoria (VRAM/RAM)
Ningún fabricante publica mediciones en ComfyUI para Windows, salvo la ficha de `ZhengmingYu/DMAD` para MiniMax H3. Las cifras son **aproximaciones** razonadas a partir del tamaño real de los pesos (API de HF) y del offload dinámico de ComfyUI, y cada entrada lo explica en `estimatesSource`. Regla de RAM mínima: `1,25 × tamaño total de archivos + 4 GB`, redondeado a 8 GB. **Hay que medirlas en el PC del usuario.**

### Escala de calidad y velocidad (1–5, relativa dentro de Nexusjutsu)
- **Calidad**: 5 = estado del arte abierto en su tarea según su ficha y su uso como plantilla destacada de Comfy (SCAIL-2, Wan-Animate-2, FLUX 3 Klein, Qwen-Image-Edit-2511, SeedVR2 7B, RMBG 3.0, H3); 4 = muy bueno con límites conocidos (destilados, 5B, 720p); 3 = correcto/rápido; 2 = clásico (Real-ESRGAN). No hay benchmark propio: es una valoración documentada, no una medida.
- **Velocidad**: 5 = segundos (modelos destilados de imagen, utilidades); 4 = destilado en pocos pasos o modelo de 5B; 3 = 14B con LoRA de 4–10 pasos; 2 = muchos pasos o pesos fp16 grandes; 1 = cargas excepcionales (Wan-Dancer: 149 fotogramas de golpe).

## 2. Elección por herramienta

Leyenda: ✅ disponible en local y permitido en EE. UU. · ⚠️ disponible con condiciones · ⛔ bloqueado en EE. UU. · ❌ no disponible.

| Herramienta (`ToolId`) | Rápido | Equilibrado | Máxima calidad | Estado en EE. UU. |
|---|---|---|---|---|
| Texto a imagen (`text-to-image`) | `flux-2-klein-4b` | `z-image-turbo-int8` | `flux-3-image-klein-base-int8` (o `z-image-turbo-bf16` si se quiere Apache) | ✅ (FLUX 3: ⚠️ comercial < 5 M USD) |
| Imagen a imagen (`image-to-image`) | `flux-2-klein-4b-fp8` | `flux-3-image-klein-int8` | `qwen-image-edit-2511-int8` | ✅ / ⚠️ FLUX 3 |
| Editar imagen (`image-edit`) | `flux-2-klein-4b-fp8` | `flux-3-image-klein-int8` | `qwen-image-edit-2511-int8` | ✅ / ⚠️ FLUX 3 |
| Cambiar persona en imagen (`image-person-swap`) | `flux-3-image-klein-int8` | `qwen-image-edit-2511-int8` | `flux-3-image-klein-base-int8` | ✅ (Qwen) / ⚠️ FLUX 3 (prohíbe procesamiento biométrico: ver licencias) |
| Cambiar ropa (`image-outfit`) | `flux-2-klein-4b-fp8` | `qwen-image-edit-2511-int8` | `flux-3-image-klein-base-int8` | ✅ / ⚠️ |
| Fondo de imagen (`image-background`) | `birefnet` | `qwen-image-edit-2511-int8` (sustituir fondo) | `rmbg-3-int8` (solo **no comercial**) | ✅ / ⚠️ RMBG |
| Quitar objeto de imagen (`image-object-remove`) | `flux-3-image-klein-int8` | `qwen-image-edit-2511-int8` | `flux-3-image-klein-base-int8` | ✅ / ⚠️ |
| Ampliar imagen (`image-upscale`) | `real-esrgan-x4plus` | `seedvr2-3b-int8` | `seedvr2-7b-int8` | ✅ |
| Restaurar caras (`image-face-restore`) | — | `qwen-image-edit-2511-int8` (por instrucción) | `seedvr2-7b-int8` (restauración general) | ⚠️ aproximación: no hay plantilla oficial de restauración facial |
| Texto a vídeo (`text-to-video`) | `wan-2.2-ti2v-5b` | `wan-2.2-t2v-14b-fp8` | `hunyuanvideo-1.5-t2v-720p` | ✅ (Hunyuan permitido en EE. UU.) |
| Imagen a vídeo (`image-to-video`) | `wan-2.2-ti2v-5b` | `hunyuanvideo-1.5-i2v-720p-fp8` | `wan-2.2-i2v-14b-fp8` | ✅ |
| Vídeo a vídeo (`video-to-video`) | `wan-2.2-fun-control-5b` | `wan-2.2-fun-control-14b-fp8` | `wan-2.2-fun-control-14b-fp8` | ✅ (H3 ⛔) |
| Transferir movimiento (`motion-transfer`) | `wan-animate-2-distill-int8` | `wan-animate-2-int8` | `scail-2-int8` (fp16 con ≥ 32 GB) | ✅ (H3 ⛔) |
| Sustituir personaje (`character-swap`) | `scail-2-int8` (LoRA LightX2V, modo turbo) | `scail-2-int8` | `scail-2-fp16` | ✅ (H3 ⛔) |
| Sustituir varios personajes (`multi-character-swap`) | `scail-2-int8` (una pasada por persona) | `scail-2-int8` | `scail-2-fp16` | ⚠️ no verificado en local (H3, que sí lo hace hoy, ⛔) |
| Objeto en vídeo (`video-object`) | `sam-3.1` (solo máscara/seguimiento) | — | — | ⚠️ parcial: quitar o cambiar un objeto necesita H3 (⛔) o VOID (descartado, ver §4) |
| Fondo de vídeo (`video-background`) | `sam-3.1` (máscara + composición con un fondo nuevo) | — | — | ✅ parcial (sin regenerar el fondo) |
| Extender vídeo (`video-extend`) | `wan-2.2-ti2v-5b` (desde el último fotograma) | `wan-2.2-i2v-14b-fp8` (I2V/FLF2V) | `wan-2.2-i2v-14b-fp8` | ✅ (H3 context loop ⛔) |
| Ampliar vídeo (`video-upscale`) | `real-esrgan-x4plus` | `seedvr2-3b-int8` / `relayvsr-x2-int8` | `relayvsr-x4-int8` | ✅ |
| Corregir caras en vídeo (`video-face-fix`) | — | — | — | ❌ no disponible: no hay plantilla oficial; el flujo heredado usa YOLO (AGPL-3.0) e InsightFace (no comercial) |
| Interpolar fotogramas (`video-interpolate`) | `rife-4.26` | `film-net` | `film-net` | ✅ |
| Audio para vídeo (`video-audio`) | — | — | — | ❌ no disponible: ningún modelo abierto con plantilla oficial añade audio a un vídeo existente (H3 genera audio pero ⛔; LTX-2.3 genera audio solo en vídeos nuevos y su licencia no se pudo verificar) |

Modelos auxiliares sin herramienta propia (`tasks: []`): `qwen3-vl-8b-int8` (describidor y traductor), `qwen3-vl-4b-fp8` (describidor ligero de «Desde imagen») y `qwen3.5-9b-w4a8` (traductor multilingüe). `wan-dancer-14b-fp8` figura en `image-to-video` porque no existe un `ToolId` de «baile desde música»; se recomienda al coordinador añadir uno (p. ej. `music-to-dance`).

## 3. Prioridad: sustitución de personajes, transferencia de movimiento y baile

Comparativa basada en las fichas oficiales y en las notas de las plantillas oficiales (todas leídas el 2026-12-02):

| | **SCAIL-2** (`zai-org/SCAIL-2`) | **Wan-Animate-2** (`Wan-AI/Wan2.2-Animate-2-14B`) | **Wan-Dancer** (`Wan-AI/Wan-Dancer-14B`) | **Wan 2.2 Animate 14B** (v1) | **MiniMax H3** (actual) |
|---|---|---|---|---|---|
| Qué hace | Anima o **sustituye** a la persona de un vídeo por un personaje de referencia, sin poses intermedias | Anima un personaje con el movimiento de un vídeo, sin extraer poses | Genera baile desde **música** + foto (sin vídeo guía) | Animación o sustitución con esqueleto/máscara | Sustitución de 1–4 personajes, objetos y fondo con audio |
| Varias personas | Sí: «supports character replacement and multi-character scenarios»; la plantilla usa **una** referencia y SAM 3.1 por texto → varias personas = varias pasadas o texto SAM específico | No documentado | No documentado | No documentado | Sí (1–4, flujo actual) |
| Fondo y cámara del vídeo original | **Se conservan** en modo sustitución (`replace_mode=true`, por defecto en la plantilla) | **No**: «the output background is generated from the prompt»; cámara controlable por texto | No aplica (escena generada) | Se conservan en modo «replacement» (ficha v1) | Se conservan |
| Audio original | La plantilla pasa el audio del vídeo a `CreateVideo` | La plantilla pasa el audio del vídeo a `CreateVideo` | La música de entrada | — | Genera audio |
| Duración por tramo | 81 fotogramas, con subgrafo «Extend» (solape 5) | 81 fotogramas (~3,4 s a 24 fps); para más hay que duplicar el subgrafo | 5 s por defecto (149 fotogramas de golpe) | — | Hasta 15 s por clip (context loop) |
| Resolución | 512p y 704p; sustitución mejor a 704p; lados múltiplos de 32 | 480p/720p (ficha) | — | 720p | Hasta 1080p (flujo actual) |
| Plantilla oficial | `video_wan21_scail2_character_replacement(_int8)` | `video_wan_animate2(_distilled)` | `video_wan_dancer` | **Ninguna** en 0.1.149 (pesos `wan2.2_animate_14B_int8_convrot` sí están en `Comfy-Org/Wan-2.2`) | `video_minimax_h3_*` + nodos propios |
| Licencia | MIT | Apache-2.0 | Apache-2.0 | Apache-2.0 | MiniMax H3 Community (⛔ EE. UU.) |
| Archivos (variante elegida) | 28,6 GB (int8) | 25,6 GB (int8) / 24,9 GB (destilado) | 50,3 GB | — | 50,8 GB |

**Conclusión para EE. UU.**: H3 no se puede usar, así que **SCAIL-2 int8 pasa a ser el motor de «Sustituir personaje»** (conserva fondo, cámara y audio, y es el único abierto que declara escenas multipersonaje). **Wan-Animate-2** cubre «Transferir movimiento/baile con vídeo guía» cuando se quiere un fondo nuevo (su versión destilada es la opción rápida). **Wan-Dancer** es una herramienta distinta (baile desde música) y es demasiado pesada para 12–16 GB según la propia nota de la plantilla. Wan 2.2 Animate v1 queda descartado: sin plantilla oficial actual y superado por los dos anteriores.

Para varias personas con SCAIL-2 se propone: detectar a las personas con SAM 3.1, y ejecutar una pasada por personaje con un texto SAM específico (o una máscara inicial) y la salida de la pasada anterior como vídeo guía. **No verificado en local**: hay que probarlo en el PC del usuario.

## 4. Modelos evaluados y no incluidos en el catálogo

| Modelo | Motivo |
|---|---|
| LTX-2.3 (Lightricks) — plantillas `video_ltx2_3_t2v/i2v/ia2v` | La licencia («LTX-2 Community License Agreement») solo está publicada en GitHub (`Lightricks/LTX-2/blob/main/LICENSE-2`), inaccesible desde la sesión. **No verificada**: umbrales y territorios sin confirmar. Además: checkpoint `ltx-2.3-22b-dev-fp8` + Gemma 3 12B, demasiado para 12–16 GB. Revisar cuando se pueda leer la licencia. |
| VOID (`netflix/void-model`) — `utility_void_video_inpainting` | Su ficha pide **GPU de 40 GB o más**; está basado en `alibaba-pai/CogVideoX-Fun-V1.5-5b-InP` (licencia «other», no leída) y usa `t5xxl_fp16`. Candidato futuro para «Objeto en vídeo» en GPU grandes. |
| Wan 2.1 VACE 14B (`video_wan_vace_*`) | Solo hay `wan2.1_vace_14B_fp16` (34,7 GB) en `Comfy-Org/Wan-2.1`; sin variante fp8/int8 oficial. |
| Wan 2.2 Animate 14B (v1) | Sin plantilla oficial en 0.1.149; superado por SCAIL-2 y Wan-Animate-2. |
| MiniMax H3-Image (character swap de imagen) | Misma familia de licencia que H3 (no leída en detalle); con H3 bloqueado en EE. UU. no aporta nada al usuario. |
| Qwen-Image 2.1 (quitar fondo) | `Comfy-Org/Qwen-Image-2.1` declara licencia `qwen-research` (no leída); BiRefNet y Qwen-Image-Edit-2511 cubren la tarea con licencias abiertas. |
| HunyuanVideo 1.5 superresolución 1080p | 16,7 GB extra; se omite (salida 720p). Puede añadirse como entrada aparte. |
| FLUX.2 dev / klein 9B | Licencias no comerciales según la auditoría previa (no releídas aquí). |

## 5. Archivos que usa el código actual (workflows/*.api.json)

| Archivo en el código | Dónde está | Notas |
|---|---|---|
| `minimax_h3_ref2va_pruned_int8_convrot.safetensors` | `Comfy-Org/MiniMax-H3` | Oficial de Comfy-Org. |
| `qwen3vl_32b_minimax_h3_int4_convrot.safetensors` | `Merserk/MiniMax-H3-INT4-ConvRot` (terceros) | **No está en `Comfy-Org/MiniMax-H3`**, que ofrece `bf16`, `int8_convrot` y `nvfp4_awq` (la plantilla oficial usa `nvfp4_awq`, formato NVFP4; su compatibilidad con GPU sin FP4 nativo no se ha verificado). Se cataloga la de Merserk, que declara la licencia de H3. |
| `minimax_h3_video_vae_int8_convrot.safetensors`, `minimax_h3_audio_vae_fp32.safetensors` | `Comfy-Org/MiniMax-H3` | Oficiales. |
| `minimax_h3_DMAD_4step_full_lora_avg_rank_39_bf16.safetensors` | `Kijai/MiniMax-H3-experimental` (terceros) | Extracción de rango reducido de `ZhengmingYu/DMAD` (según el README de Kijai). El repo de Kijai **no declara licencia**; el original DMAD declara la MiniMax H3 Community License. |
| `qwen3vl_8b_int8_convrot.safetensors` | `Comfy-Org/Qwen3-VL` | Apache-2.0. |
| `sam3.1_multiplex_fp16.safetensors` | `Comfy-Org/sam3.1` | SAM License. (`facebook/sam3.1` tiene acceso manual; la copia de Comfy-Org no.) |
| `flux3_image_klein_sd_int8_convrot.safetensors` | **No aparece en ningún repo accesible** | Omitido. Equivalente oficial: `flux3-image-klein-int8-convrot.safetensors` (la versión destilada; el GGUF de `Abiray/flux-3-image-klein-sd-GGUF` confirma que «sd» es el checkpoint destilado de 16 pasos). La entrada `flux-3-image-klein-desde-imagen` usa el oficial: **el equipo de motor debe cambiar el nombre en `workflows/picture/*.api.json`**. |
| `qwen3vl_4b_fp8_scaled.safetensors` | `Comfy-Org/Qwen3-VL` | Apache-2.0. La plantilla oficial de FLUX 3 usa `qwen3vl_4b_int8_convrot` (repo de BFL). |
| `qwen3.5_9b_flux3_prompt_upsampler_int8_convrot.safetensors` | `black-forest-labs/flux-3-image-klein-comfy` | El mejorador base (`flux-3-image-klein-pup`) es Apache-2.0, pero se distribuye en el repo de BFL bajo la FLUX Kommunity License. |
| `flux2-vae.safetensors` | `black-forest-labs/flux-3-image-klein-comfy` | Ojo: **hay dos archivos distintos con este nombre** en HF (`sha256 868fe7b3…` en BFL, `Comfy-Org/Flux-2-Klein-4B` y RMBG; `d64f3a68…` en `Comfy-Org/Flux-2-Dev`, que citan las plantillas de FLUX.2 klein). El catálogo usa siempre el `868fe7b3…` para que no se pisen. |
| `solarrenderer_*_lora.safetensors` | `Enderfga/SolarRenderer` | Opcionales; no catalogados (no se pidió; licencia por confirmar). |
| `face_yolov8m.pt`, `person_yolov8m-seg.pt`, `sam_vit_b_01ec64.pth`, InsightFace `buffalo_l` | Flujo heredado «Fix faces» | No catalogados: ver licencias (AGPL-3.0 y no comercial). |

## 6. Idioma de las instrucciones

| Modelo | Codificador de texto | ¿Entiende español? | Fuente |
|---|---|---|---|
| Z-Image-Turbo | Qwen3 4B (`qwen_3_4b`) | **No verificado**. La ficha solo destaca texto bilingüe chino/inglés. | Ficha Tongyi-MAI |
| FLUX.2 klein 4B | Qwen3 4B | **No verificado**. Ficha etiquetada `language: en`. | Ficha BFL |
| FLUX 3 Image Klein | Qwen3-VL-4B-Instruct + mejorador Qwen3.5 9B | **Sí, vía el mejorador**: «Output is English. The request can be in any language.» | Ficha `flux-3-image-klein-pup` |
| Qwen-Image-Edit-2511 | Qwen2.5-VL 7B | **No verificado** (ficha: `en`, `zh`). | Ficha Qwen |
| Wan 2.2 (TI2V, T2V, I2V, Fun), SCAIL-2, Wan-Animate-2, Wan-Dancer | umT5-XXL | **No verificado** (fichas Wan: `en`, `zh`; Wan-Animate-2 recomienda describir la imagen en chino con un LLM). | Fichas Wan-AI |
| HunyuanVideo 1.5 | Qwen2.5-VL 7B + byT5 (glifos) | **No verificado** (ficha: `en`, `zh`). | Ficha Tencent |
| MiniMax H3 | Qwen3-VL 32B | Diálogo hablado estable en 11 idiomas, **incluido el español** (para el audio generado); la comprensión del prompt en español no está documentada. | `h3_readme` (MiniMaxAI) |
| RMBG 3.0 | Qwen3-VL 4B (escribe la instrucción de recorte) | No verificado; el usuario solo añade una frase opcional. | Plantilla |
| SAM 3.1 | Texto de concepto («human») | No verificado; usar sustantivos en inglés. | Plantilla |
| SeedVR2, RelayVSR, BiRefNet, Real-ESRGAN, RIFE, FILM | Sin texto | — | — |

**Propuesta (ajuste `translatePrompts`)**: traducir siempre al inglés, en local, antes de enviar el prompt a cualquier modelo marcado «no verificado», con el nodo core `TextGenerateV2` (plantilla `llm_qwen3_5_text_gen`):
- Modelo recomendado: **Qwen3.5 9B w4a8** (`qwen3.5-9b-w4a8`, 7,3 GB, Apache-2.0); su ficha declara «support to 201 languages and dialects».
- Alternativa sin descarga extra cuando ya está instalado: **Qwen3-VL 8B int8** (el describidor actual).
- Instrucción de sistema sugerida: «Translate the user's video/image prompt to English. Keep names, quoted dialogue and numbers unchanged. Output only the translation.» Para Wan-Animate-2, generar además la descripción «Character appearance description … Background description …» que exige su plantilla.
- FLUX 3 Klein no necesita traducción (su mejorador ya la hace). Los diálogos que deban oírse en español (H3) no se traducen.
- Mostrar al usuario el texto traducido en «Detalles» para que pueda corregirlo.

## 7. Catálogo completo

Tamaños de la API de HF (GB decimales). Memoria: VRAM mín./recomendada y RAM mínima (aproximaciones salvo H3). Calidad/velocidad en la escala de §1.

| id | Nombre | Plantilla | Archivos | Total | Memoria | C/V | Licencia |
|---|---|---|---|---|---|---|---|
| `z-image-turbo-int8` | Z-Image-Turbo (int8) | `image_z_image_turbo_int8` | `diffusion_models/z_image_turbo_int8_convrot.safetensors` (6.20 GB)<br>`text_encoders/qwen_3_4b_fp8_mixed.safetensors` (5.63 GB)<br>`vae/ae.safetensors` (0.34 GB) | 12.2 GB | 8/12 GB · RAM 24 GB | 4/5 | Apache-2.0 |
| `z-image-turbo-bf16` | Z-Image-Turbo (bf16) | `image_z_image_turbo` | `diffusion_models/z_image_turbo_bf16.safetensors` (12.31 GB)<br>`text_encoders/qwen_3_4b.safetensors` (8.04 GB)<br>`vae/ae.safetensors` (0.34 GB) | 20.7 GB | 12/16 GB · RAM 32 GB | 4/4 | Apache-2.0 |
| `flux-2-klein-4b` | FLUX.2 [klein] 4B | `image_flux2_klein_text_to_image` | `diffusion_models/flux-2-klein-4b.safetensors` (7.75 GB)<br>`text_encoders/qwen_3_4b.safetensors` (8.04 GB)<br>`vae/flux2-vae.safetensors` (0.34 GB) | 16.1 GB | 8/12 GB · RAM 32 GB | 3/5 | Apache-2.0 |
| `flux-2-klein-4b-fp8` | FLUX.2 [klein] 4B fp8 | `image_flux2_klein_image_edit_4b_distilled` | `diffusion_models/flux-2-klein-4b-fp8.safetensors` (4.07 GB)<br>`text_encoders/qwen_3_4b.safetensors` (8.04 GB)<br>`vae/flux2-vae.safetensors` (0.34 GB) | 12.5 GB | 6/12 GB · RAM 24 GB | 3/5 | Apache-2.0 |
| `flux-3-image-klein-int8` | FLUX 3 Image Klein (destilado, int8) | `image_flux3_klein_distilled_image_edit` | `diffusion_models/flux3-image-klein-int8-convrot.safetensors` (5.83 GB)<br>`text_encoders/qwen3vl_4b_int8_convrot.safetensors` (4.86 GB)<br>`text_encoders/qwen3.5_9b_flux3_prompt_upsampler_w4a8.safetensors` (6.72 GB)<br>`vae/flux2-vae.safetensors` (0.34 GB) | 17.7 GB | 10/16 GB · RAM 32 GB | 5/4 | FLUX Kommunity License v.1.0 |
| `flux-3-image-klein-base-int8` | FLUX 3 Image Klein Base (int8) | `image_flux3_klein_image_edit` | `diffusion_models/flux3-image-klein-base-int8-convrot.safetensors` (5.81 GB)<br>`text_encoders/qwen3vl_4b_int8_convrot.safetensors` (4.86 GB)<br>`text_encoders/qwen3.5_9b_flux3_prompt_upsampler_w4a8.safetensors` (6.72 GB)<br>`vae/flux2-vae.safetensors` (0.34 GB) | 17.7 GB | 10/16 GB · RAM 32 GB | 5/2 | FLUX Kommunity License v.1.0 |
| `qwen-image-edit-2511-int8` | Qwen-Image-Edit-2511 (int8) | `image_qwen_image_edit_2511_int8` | `diffusion_models/qwen_image_edit_2511_int8_convrot.safetensors` (20.50 GB)<br>`text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors` (9.38 GB)<br>`vae/qwen_image_vae.safetensors` (0.25 GB)<br>`loras/Qwen-Image-Edit-2511-Lightning-4steps-V1.0-bf16.safetensors` (0.85 GB) | 31.0 GB | 12/24 GB · RAM 48 GB | 5/3 | Apache-2.0 |
| `birefnet` | BiRefNet | `utility_birefnet_remove_background` | `background_removal/birefnet.safetensors` (0.44 GB) | 0.4 GB | 2/4 GB · RAM 8 GB | 3/5 | MIT |
| `rmbg-3-int8` | RMBG 3.0 (int8) | `utility_rmbg3_remove_background` | `diffusion_models/rmbg3_int8_convrot.safetensors` (8.41 GB)<br>`text_encoders/qwen3vl_4b_int8_convrot.safetensors` (4.86 GB)<br>`vae/flux2-vae.safetensors` (0.34 GB) | 13.6 GB | 10/16 GB · RAM 24 GB | 5/3 | CC BY-NC 4.0 (Bria) |
| `real-esrgan-x4plus` | Real-ESRGAN x4plus | `utility-gan_upscaler` | `upscale_models/RealESRGAN_x4plus.safetensors` (0.07 GB) | 0.1 GB | 1/4 GB · RAM 8 GB | 2/5 | BSD-3-Clause |
| `seedvr2-3b-int8` | SeedVR2 3B (int8) | `utility_seedvr2_3b_int8_upscale_video` | `diffusion_models/seedvr2_3b_int8_convrot.safetensors` (3.46 GB)<br>`vae/seedvr2_ema_vae_fp16.safetensors` (0.50 GB) | 4.0 GB | 8/12 GB · RAM 16 GB | 4/4 | Apache-2.0 |
| `seedvr2-7b-int8` | SeedVR2 7B (int8) | `utility_seedvr2_7b_int8_upscale_image` | `diffusion_models/seedvr2_7b_int8_convrot.safetensors` (8.33 GB)<br>`vae/seedvr2_ema_vae_fp16.safetensors` (0.50 GB) | 8.8 GB | 12/16 GB · RAM 16 GB | 5/3 | Apache-2.0 |
| `relayvsr-x2-int8` | RelayVSR x2 (int8) | `utility_relayvsr_video_x2_upscale` | `diffusion_models/relayvsr_x2_lightx2v_int8_convrot.safetensors` (5.16 GB)<br>`vae/relayvsr_flash_vae_x2_fp32.safetensors` (0.13 GB) | 5.3 GB | 8/12 GB · RAM 16 GB | 4/4 | Apache-2.0 |
| `relayvsr-x4-int8` | RelayVSR x4 (int8) | `utility_relayvsr_video_x4_upscale` | `diffusion_models/relayvsr_x4_int8_convrot.safetensors` (5.16 GB)<br>`vae/relayvsr_flash_vae_x4_fp32.safetensors` (0.13 GB) | 5.3 GB | 10/16 GB · RAM 16 GB | 4/3 | Apache-2.0 |
| `rife-4.26` | RIFE v4.26 | `utility_video_frame_interpolation` | `frame_interpolation/rife_v4.26.safetensors` (0.02 GB) | 0.0 GB | 1/4 GB · RAM 8 GB | 3/5 | MIT (según Comfy-Org) |
| `film-net` | FILM | `utility_video_frame_interpolation` | `frame_interpolation/film_net_fp16.safetensors` (0.07 GB) | 0.1 GB | 2/6 GB · RAM 8 GB | 4/3 | Apache-2.0 (según Comfy-Org) |
| `sam-3.1` | SAM 3.1 Multiplex | `utility_video_segment_sam3` | `checkpoints/sam3.1_multiplex_fp16.safetensors` (1.75 GB) | 1.7 GB | 4/8 GB · RAM 8 GB | 4/4 | SAM License |
| `qwen3-vl-8b-int8` | Qwen3-VL 8B Instruct (int8) | `llm_qwen3vl_text_gen` | `text_encoders/qwen3vl_8b_int8_convrot.safetensors` (9.35 GB) | 9.4 GB | 10/12 GB · RAM 16 GB | 4/3 | Apache-2.0 |
| `qwen3-vl-4b-fp8` | Qwen3-VL 4B Instruct (fp8) | `llm_qwen3vl_text_gen` | `text_encoders/qwen3vl_4b_fp8_scaled.safetensors` (5.24 GB) | 5.2 GB | 6/8 GB · RAM 16 GB | 3/4 | Apache-2.0 |
| `qwen3.5-9b-w4a8` | Qwen3.5 9B (w4a8) | `llm_qwen3_5_text_gen` | `text_encoders/qwen3.5_9b_w4a8_gptq.safetensors` (7.34 GB) | 7.3 GB | 8/10 GB · RAM 16 GB | 4/3 | Apache-2.0 |
| `wan-2.2-ti2v-5b` | Wan 2.2 TI2V 5B | `video_wan2_2_5B_ti2v` | `diffusion_models/wan2.2_ti2v_5B_fp16.safetensors` (10.00 GB)<br>`text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors` (6.74 GB)<br>`vae/wan2.2_vae.safetensors` (1.41 GB) | 18.1 GB | 10/16 GB · RAM 32 GB | 3/4 | Apache-2.0 |
| `wan-2.2-t2v-14b-fp8` | Wan 2.2 T2V A14B (fp8) | `video_wan2_2_14B_t2v` | `diffusion_models/wan2.2_t2v_high_noise_14B_fp8_scaled.safetensors` (14.29 GB)<br>`diffusion_models/wan2.2_t2v_low_noise_14B_fp8_scaled.safetensors` (14.29 GB)<br>`loras/wan2.2_t2v_lightx2v_4steps_lora_v1.1_high_noise.safetensors` (1.23 GB)<br>`loras/wan2.2_t2v_lightx2v_4steps_lora_v1.1_low_noise.safetensors` (1.23 GB)<br>`text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors` (6.74 GB)<br>`vae/wan_2.1_vae.safetensors` (0.25 GB) | 38.0 GB | 12/24 GB · RAM 56 GB | 4/3 | Apache-2.0 |
| `wan-2.2-i2v-14b-fp8` | Wan 2.2 I2V A14B (fp8) | `video_wan2_2_14B_i2v` | `diffusion_models/wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors` (14.29 GB)<br>`diffusion_models/wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors` (14.29 GB)<br>`loras/wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors` (1.23 GB)<br>`loras/wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors` (1.23 GB)<br>`text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors` (6.74 GB)<br>`vae/wan_2.1_vae.safetensors` (0.25 GB) | 38.0 GB | 12/24 GB · RAM 56 GB | 4/3 | Apache-2.0 |
| `wan-2.2-fun-control-5b` | Wan 2.2 Fun Control 5B | `video_wan2_2_5B_fun_control` | `diffusion_models/wan2.2_fun_control_5B_bf16.safetensors` (10.00 GB)<br>`text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors` (6.74 GB)<br>`vae/wan2.2_vae.safetensors` (1.41 GB) | 18.1 GB | 10/16 GB · RAM 32 GB | 3/4 | Apache-2.0 |
| `wan-2.2-fun-control-14b-fp8` | Wan 2.2 Fun Control A14B (fp8) | `video_wan2_2_14B_fun_control` | `diffusion_models/wan2.2_fun_control_high_noise_14B_fp8_scaled.safetensors` (14.30 GB)<br>`diffusion_models/wan2.2_fun_control_low_noise_14B_fp8_scaled.safetensors` (14.30 GB)<br>`loras/wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors` (1.23 GB)<br>`loras/wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors` (1.23 GB)<br>`text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors` (6.74 GB)<br>`vae/wan_2.1_vae.safetensors` (0.25 GB) | 38.0 GB | 12/24 GB · RAM 56 GB | 4/3 | Apache-2.0 |
| `hunyuanvideo-1.5-t2v-720p` | HunyuanVideo 1.5 T2V 720p | `video_hunyuan_video_1.5_720p_t2v` | `diffusion_models/hunyuanvideo1.5_720p_t2v_fp16.safetensors` (16.65 GB)<br>`text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors` (9.38 GB)<br>`text_encoders/byt5_small_glyphxl_fp16.safetensors` (0.44 GB)<br>`vae/hunyuanvideo15_vae_fp16.safetensors` (2.52 GB) | 29.0 GB | 14/24 GB · RAM 48 GB | 4/2 | Tencent Hunyuan Community License Agreement |
| `hunyuanvideo-1.5-i2v-720p-fp8` | HunyuanVideo 1.5 I2V 720p (fp8, CFG destilado) | `video_hunyuan_video_1.5_720p_i2v` | `diffusion_models/hunyuanvideo1.5_720p_i2v_cfg_distilled_fp8_scaled.safetensors` (8.33 GB)<br>`text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors` (9.38 GB)<br>`text_encoders/byt5_small_glyphxl_fp16.safetensors` (0.44 GB)<br>`vae/hunyuanvideo15_vae_fp16.safetensors` (2.52 GB)<br>`clip_vision/sigclip_vision_patch14_384.safetensors` (0.86 GB) | 21.5 GB | 10/16 GB · RAM 32 GB | 4/3 | Tencent Hunyuan Community License Agreement |
| `scail-2-int8` | SCAIL-2 (int8) | `video_wan21_scail2_character_replacement_int8` | `diffusion_models/wan2.1_14B_SCAIL_2_int8_convrot.safetensors` (16.65 GB)<br>`loras/wan2.1_SCAIL_2_DPO_lora_bf16.safetensors` (1.23 GB)<br>`loras/lightx2v_I2V_14B_480p_cfg_step_distill_rank64_bf16.safetensors` (0.74 GB)<br>`text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors` (6.74 GB)<br>`clip_vision/clip_vision_h.safetensors` (1.26 GB)<br>`vae/Wan2_1_VAE_bf16.safetensors` (0.25 GB)<br>`checkpoints/sam3.1_multiplex_fp16.safetensors` (1.75 GB) | 28.6 GB | 12/24 GB · RAM 40 GB | 5/3 | MIT |
| `scail-2-fp16` | SCAIL-2 (fp16) | `video_wan21_scail2_character_replacement` | `diffusion_models/wan2.1_14B_SCAIL_2_fp16.safetensors` (32.79 GB)<br>`loras/wan2.1_SCAIL_2_DPO_lora_bf16.safetensors` (1.23 GB)<br>`loras/lightx2v_I2V_14B_480p_cfg_step_distill_rank64_bf16.safetensors` (0.74 GB)<br>`text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors` (6.74 GB)<br>`clip_vision/clip_vision_h.safetensors` (1.26 GB)<br>`vae/Wan2_1_VAE_bf16.safetensors` (0.25 GB)<br>`checkpoints/sam3.1_multiplex_fp16.safetensors` (1.75 GB) | 44.8 GB | 24/40 GB · RAM 64 GB | 5/2 | MIT |
| `wan-animate-2-int8` | Wan-Animate-2 14B (int8) | `video_wan_animate2` | `diffusion_models/wan_animate_2_int8_convrot.safetensors` (16.65 GB)<br>`loras/lightx2v_I2V_14B_480p_cfg_step_distill_rank64_bf16.safetensors` (0.74 GB)<br>`text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors` (6.74 GB)<br>`clip_vision/clip_vision_h.safetensors` (1.26 GB)<br>`vae/Wan2_1_VAE_bf16.safetensors` (0.25 GB) | 25.6 GB | 12/24 GB · RAM 40 GB | 5/3 | Apache-2.0 |
| `wan-animate-2-distill-int8` | Wan-Animate-2 14B Distillation (int8) | `video_wan_animate2_distilled` | `diffusion_models/wan_animate_2_distill_int8_convrot.safetensors` (16.65 GB)<br>`text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors` (6.74 GB)<br>`clip_vision/clip_vision_h.safetensors` (1.26 GB)<br>`vae/Wan2_1_VAE_bf16.safetensors` (0.25 GB) | 24.9 GB | 12/24 GB · RAM 40 GB | 4/4 | Apache-2.0 |
| `wan-dancer-14b-fp8` | Wan-Dancer 14B (fp8) | `video_wan_dancer` | `diffusion_models/wan2.2_dancer_14b_global_fp8_scaled.safetensors` (18.34 GB)<br>`diffusion_models/wan2.2_dancer_14b_local_fp8_scaled.safetensors` (18.34 GB)<br>`loras/lightx2v_I2V_14B_480p_cfg_step_distill_rank64_bf16.safetensors` (0.74 GB)<br>`text_encoders/umt5_xxl_fp16.safetensors` (11.37 GB)<br>`clip_vision/clip_vision_h.safetensors` (1.26 GB)<br>`vae/Wan2_1_VAE_bf16.safetensors` (0.25 GB) | 50.3 GB | 24/48 GB · RAM 72 GB | 4/1 | Apache-2.0 |
| `minimax-h3-ref2va-int8-dmad` | MiniMax H3 Ref2VA (pruned int8 + DMAD) | `video_minimax_h3_multiframe_reference` | `diffusion_models/minimax_h3_ref2va_pruned_int8_convrot.safetensors` (20.97 GB)<br>`text_encoders/qwen3vl_32b_minimax_h3_int4_convrot.safetensors` (14.95 GB)<br>`vae/minimax_h3_video_vae_int8_convrot.safetensors` (2.81 GB)<br>`vae/minimax_h3_audio_vae_fp32.safetensors` (0.61 GB)<br>`loras/minimax_h3_DMAD_4step_full_lora_avg_rank_39_bf16.safetensors` (0.37 GB)<br>`text_encoders/qwen3vl_8b_int8_convrot.safetensors` (9.35 GB)<br>`checkpoints/sam3.1_multiplex_fp16.safetensors` (1.75 GB) | 50.8 GB | 16/24 GB · RAM 64 GB | 5/2 | MiniMax H3 Community License Agreement |
| `flux-3-image-klein-desde-imagen` | FLUX 3 Image Klein para «Desde imagen» | `image_flux3_klein_distilled_image_edit` | `diffusion_models/flux3-image-klein-int8-convrot.safetensors` (5.83 GB)<br>`text_encoders/qwen3vl_4b_fp8_scaled.safetensors` (5.24 GB)<br>`text_encoders/qwen3.5_9b_flux3_prompt_upsampler_int8_convrot.safetensors` (9.75 GB)<br>`vae/flux2-vae.safetensors` (0.34 GB) | 21.2 GB | 10/16 GB · RAM 32 GB | 5/4 | FLUX Kommunity License v.1.0 |

## 8. Avisos para el gestor de modelos

1. `black-forest-labs/flux-3-image-klein-comfy` tiene **acceso condicionado** (`gated: auto`): la descarga exige que el usuario acepte la licencia en Hugging Face y un token. La interfaz debe pedirlo antes de descargar FLUX 3.
2. Las URL están fijadas al commit; si un repo borra un archivo en `main`, la URL fijada sigue funcionando mientras HF conserve el commit.
3. Deduplicar por `sha256` y por `carpeta/archivo`; la prueba garantiza que no hay colisiones de nombre con contenido distinto dentro del catálogo.
4. Plantillas con nombres de archivo distintos del catálogo (el motor debe ajustarlas): `video_hunyuan_video_1.5_720p_i2v` (catálogo usa el fp8 de CFG destilado), SCAIL-2/Wan-Dancer (VAE y LoRA de `Comfy-Org/Wan-Animate-2`, mismo hash), FLUX.2 klein (VAE `868fe7b3…`), Qwen-Image-Edit (codificador de `Comfy-Org/Qwen-Image`, mismo hash que el de Hunyuan).
5. Versión mínima de ComfyUI según el índice de plantillas: 0.46.0 para RMBG 3.0; 0.45.0 RelayVSR; 0.44.0 FLUX 3 Klein y `TextGenerateV2`; 0.36.0 Wan-Animate-2; 0.25.0 SCAIL-2. Recomendado: **ComfyUI ≥ 0.46.0**.
