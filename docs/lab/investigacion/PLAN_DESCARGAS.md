# Plan de descargas de modelos — Nexusjutsu (imagen y vídeo locales)

**Fecha:** 2026-12-04 · **Equipo objetivo:** Windows, RTX 5070 Ti 16 GB (Blackwell, sm_120), 32 GB de RAM (posible ampliación a 64 GB), modelos en el disco D:. **Motor fijado:** ComfyUI v0.47.0 (ver `F5_MEMORIA_COMFYUI.md`).

**Estado de validación de TODO el documento: "no verificado en el PC".** No se ha descargado ni ejecutado ningún modelo. Ninguna cifra de VRAM/RAM es una medición propia.

## Cómo se obtuvieron los datos (leer antes de usar)
- Desde esta sesión en la nube **no se pudo abrir** `huggingface.co`, `docs.comfy.org` ni `ollama.com` (la red de la sesión no los resuelve). Sí se pudo abrir GitHub.
- Los nombres de archivo y tamaños proceden de **resultados de búsqueda web** que citan esas páginas (fichas de Hugging Face, listados de carpetas, documentación de ComfyUI, comfy.org/hub). Por eso:
  - **"(fuente)"** = tamaño o nombre visto en un listado de la página oficial o de una réplica que la cita.
  - **"(réplica)"** = visto solo en una réplica/copia comunitaria del repositorio oficial.
  - **"(estimación, no verificado)"** = cálculo propio por analogía (mismo número de parámetros y formato) o dato de memoria. **Comprobar en la pestaña "Files" del repo antes de descargar.**
- Regla para la descarga real: abrir el repo oficial, copiar el nombre exacto y el tamaño de la pestaña "Files and versions", y anotar el hash SHA-256 (skill `modelos-lora`).
- Unidades: GB = 10⁹ bytes salvo que se indique GiB.

## Conclusiones rápidas
1. **Con 32 GB de RAM, la regla práctica es: suma de pesos que el grafo mantiene vivos ≤ ~22-24 GB.** Windows + navegador + Electron + Ollama ocupan 6-10 GB (estimación, no verificado). Por encima de eso ComfyUI tira del archivo de paginación y todo se vuelve lento o falla.
2. **Wan 2.2 A14B (T2V/I2V) son DOS modelos de 14B** (experto de ruido alto + experto de ruido bajo). En fp8 son ~2 × 14,3 GB = 28,6 GB más el codificador UMT5 (6,74 GB): **no cabe cómodamente en 32 GB de RAM**. Para 32 GB: **GGUF Q4_K_M (2 × 9,65 GB)**. Con 64 GB: fp8_scaled o INT8.
3. **Qwen-Image-Edit-2511 INT8 (ConvRot)** existe y es **oficial de Comfy-Org**, pero pesa ~20 GB (estimación) + 9,38 GB del codificador Qwen2.5-VL 7B fp8 ≈ 30 GB: **justo en el límite con 32 GB**. Con 32 GB es más seguro **GGUF Q4_K_M/Q5_K_M**; el INT8 encaja mejor con 64 GB. Además, su ventaja de velocidad en Blackwell **no está demostrada** (ver §6).
4. **Qwen 3.5 9B** existe (oficial `Qwen/Qwen3.5-9B`, Apache-2.0, **con visión**). Como asistente, usar **GGUF Q4_K_M (~6,6 GB en Ollama)**, no la versión BF16 de ~19 GB que usa el nodo TextGenerate de ComfyUI. Detalle en `ASISTENTE_LOCAL.md`.
5. **Aplazar hasta 64 GB:** FLUX.2 [dev] (33 GB + 18 GB de codificador), Wan 2.2 A14B en fp8/INT8, Qwen-Image(-Edit) INT8/FP8/BF16, HiDream-I1, MiniMax-H3 (además con licencia que excluye la UE, EE. UU., Reino Unido y Corea).
6. **Existen** (verificado en fuentes): SCAIL-2, Wan Animate 2, RelayVSR, SwiftVR, MiniMax-H3 con pesos abiertos, LightVAE/LightTAE, FLUX.2 klein, Qwen-Image-2512, Gemma 4, Qwen3.6. **No se encontró**: un "Qwen-Image 2.1" oficial (aparece en la lista de LightX2V y en un nombre de archivo de comfy.org/hub, pero sin ficha oficial localizada → no verificado), una versión FP8 oficial de HiDream-E1, ni un INT8 oficial de Qwen (el INT8 es de Comfy-Org, no de Qwen).

---

## 1. Componentes compartidos (se descargan una vez)

| Archivo exacto | Repo oficial | Tamaño | Formato | Licencia | Lo usan | Prioridad |
|---|---|---|---|---|---|---|
| `umt5_xxl_fp8_e4m3fn_scaled.safetensors` | [Comfy-Org/Wan_2.2_ComfyUI_Repackaged](https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged) (`split_files/text_encoders/`) | 6,74 GB (fuente) | FP8 | Apache-2.0 (UMT5) (no verificado) | Wan 2.1/2.2, VACE, Animate, InfiniteTalk, SCAIL-2 | P1 |
| `wan_2.1_vae.safetensors` | [Comfy-Org/Wan_2.2_ComfyUI_Repackaged](https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged) (`split_files/vae/`) | ~0,25 GB (estimación, no verificado) | BF16 | Apache-2.0 | Wan 2.1, Wan 2.2 A14B, SCAIL-2, InfiniteTalk, Animate | P1 |
| `wan2.2_vae.safetensors` | mismo repo | ~1,4 GB (estimación, no verificado) | BF16 | Apache-2.0 | **solo** Wan 2.2 TI2V 5B | P1 |
| `clip_vision_h.safetensors` | [Comfy-Org/Wan_2.1_ComfyUI_repackaged](https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged) | ~1,3 GB (estimación, no verificado) | FP16 | (no verificado) | Wan 2.1 I2V, InfiniteTalk, Wan 2.2 Animate (antiguo) | P2 |
| `qwen_2.5_vl_7b_fp8_scaled.safetensors` | [Comfy-Org/Qwen-Image_ComfyUI](https://huggingface.co/Comfy-Org/Qwen-Image_ComfyUI) (`split_files/text_encoders/`) | 9,38 GB (fuente); BF16 = 16,6 GB | FP8 | Apache-2.0 | Qwen-Image, Qwen-Image-2512, Qwen-Image-Edit 2509/2511 | P1 |
| `qwen_image_vae.safetensors` | [Comfy-Org/Qwen-Image_ComfyUI](https://huggingface.co/Comfy-Org/Qwen-Image_ComfyUI) (`split_files/vae/`) | 0,25 GB (réplica) | BF16 | Apache-2.0 | Qwen-Image y Edit | P1 |
| `qwen_3_4b.safetensors` | [Comfy-Org/z_image_turbo](https://huggingface.co/Comfy-Org/z_image_turbo) (`split_files/text_encoders/`) | 7,49 GiB ≈ 8,0 GB (fuente); existe `qwen_3_4b_fp8_mixed.safetensors` (tamaño no verificado) | BF16 / FP8 mixto | Apache-2.0 | Z-Image Turbo, FLUX.2 klein 4B | P1 |
| `ae.safetensors` (Z-Image) | [Comfy-Org/z_image_turbo](https://huggingface.co/Comfy-Org/z_image_turbo) (`split_files/vae/`) | 0,31 GiB (fuente) | BF16 | Apache-2.0 | Z-Image | P1 |

---

## 2. Imagen

| Modelo / archivo exacto | Repo oficial | Tamaño | Formato | Licencia | Dependencias | Motor | 16 GB VRAM / 32 GB RAM | Con 64 GB RAM | Prioridad |
|---|---|---|---|---|---|---|---|---|---|
| **Z-Image Turbo** `z_image_turbo_bf16.safetensors` | [Tongyi-MAI/Z-Image-Turbo](https://huggingface.co/Tongyi-MAI/Z-Image-Turbo) · ComfyUI: [Comfy-Org/z_image_turbo](https://huggingface.co/Comfy-Org/z_image_turbo) | 12,3 GB (fuente); conjunto `split_files` 20,7 GB (fuente) | BF16 (comunitarios: FP8 6,15 GB, GGUF Q8_0 7,22 GB) | Apache-2.0 (fuente) | `qwen_3_4b`, `ae` | ComfyUI nativo | **Sí** (cabe entero en VRAM; 8 pasos) | Sí | **P1** |
| **Qwen-Image-Edit-2511** — opción 32 GB: GGUF `Qwen-Image-Edit-2511-Q4_K_M.gguf` / `-Q5_K_M.gguf` | Oficial: [Qwen/Qwen-Image-Edit-2511](https://huggingface.co/Qwen/Qwen-Image-Edit-2511) · GGUF: [unsloth/Qwen-Image-Edit-2511-GGUF](https://huggingface.co/unsloth/Qwen-Image-Edit-2511-GGUF) | Q4_K_M ~13 GB, Q5_K_M ~15 GB (estimación por analogía: Qwen-Image-Edit Q4_K_M = 13,1 GB y Qwen-Image Q5_K_M = 14,9 GB en QuantStack; no verificado para 2511) | GGUF Q4/Q5 | Apache-2.0 (fuente) | `qwen_2.5_vl_7b_fp8_scaled`, `qwen_image_vae`, LoRA Lightning; nodo [city96/ComfyUI-GGUF](https://github.com/city96/ComfyUI-GGUF) | ComfyUI + ComfyUI-GGUF | **Sí** (~23 GB de pesos en total; descarga parcial a RAM) | Sí | **P1** |
| Qwen-Image-Edit-2511 INT8 `qwen_image_edit_2511_int8_convrot.safetensors` | [Comfy-Org/Qwen-Image-Edit_ComfyUI](https://huggingface.co/Comfy-Org/Qwen-Image-Edit_ComfyUI) (`split_files/diffusion_models/`) | ~20 GB (estimación: 20B parámetros × 1 byte; no verificado) | INT8 ConvRot (requiere ComfyUI ≥ 0.27.0) | Apache-2.0 | igual que arriba | ComfyUI nativo | **Límite** (~30 GB de pesos con el codificador) | **Sí** | P2 (P1 si hay 64 GB) |
| Qwen-Image-Edit-2511 FP8 `qwen_image_edit_2511_fp8mixed.safetensors` | Civitai / Comfy-Org (no verificado el repo exacto) | 19,12 GB (Civitai) | FP8 mixto | Apache-2.0 | igual | ComfyUI nativo | Límite | Sí | **No descargar si se baja el INT8** (redundante) |
| Qwen-Image-Edit-2511 BF16 `qwen_image_edit_2511_bf16.safetensors` | Comfy-Org/Qwen-Image-Edit_ComfyUI | ~40,9 GB (estimación: igual que 2509 BF16 = 40,9 GB) | BF16 | Apache-2.0 | igual | — | **No** | No recomendable | — |
| Qwen-Image-Edit-2509 | [Qwen/Qwen-Image-Edit-2509](https://huggingface.co/Qwen/Qwen-Image-Edit-2509) · GGUF [QuantStack/Qwen-Image-Edit-2509-GGUF](https://huggingface.co/QuantStack/Qwen-Image-Edit-2509-GGUF) | FP8 20,4 GB (fuente, 2509) | FP8/GGUF | Apache-2.0 | igual | ComfyUI nativo | Igual que 2511 | Sí | **No** (2511 la sustituye) |
| **Qwen-Image-2512** (T2I) GGUF Q4_K_M | [Qwen/Qwen-Image-2512](https://huggingface.co/Qwen/Qwen-Image-2512) · [unsloth/Qwen-Image-2512-GGUF](https://huggingface.co/unsloth/Qwen-Image-2512-GGUF) (no verificado el nombre) · ComfyUI: `qwen_image_2512_fp8_e4m3fn.safetensors` | GGUF ~13 GB (estimación); FP8 ~20,4 GB (estimación) | GGUF / FP8 | Apache-2.0 (no verificado para 2512) | mismo codificador y VAE que Edit | ComfyUI (+GGUF) | Sí (GGUF) | Sí (FP8) | P2 |
| **FLUX.2 klein 4B** `flux-2-klein-4b-fp8.safetensors` (destilado, 4 pasos) | [black-forest-labs](https://huggingface.co/black-forest-labs) (repo exacto no verificado) · ComfyUI docs FLUX.2 klein | ~4-5 GB (estimación, no verificado); VRAM 8,4 GB en RTX 5090 según blog de Comfy (fuente) | FP8 | Apache-2.0 para 4B (no verificado); 9B con licencia no comercial (no verificado) | `qwen_3_4b` (compartido con Z-Image), VAE FLUX.2 | ComfyUI nativo | **Sí** | Sí | P2 |
| **FLUX.2 [dev]** `flux2_dev_fp8mixed.safetensors` | [Comfy-Org/flux2-dev](https://huggingface.co/Comfy-Org/flux2-dev) · BFL `black-forest-labs/FLUX.2-dev` | 33,02 GB (Civitai) + `mistral_3_small_flux2_fp8.safetensors` 18,03 GB (fuente) | FP8 mixto (también NVFP4 de NVIDIA, no verificado) | FLUX [dev] Non-Commercial (no verificado) | Mistral Small 3.1 24B como codificador, VAE FLUX.2 | ComfyUI nativo | **No** (51 GB de pesos) | Lento pero posible (informes comunitarios: 10 GB VRAM + 64 GB RAM) | **P3 / aplazar** |
| **FLUX.1 Kontext [dev]** `flux1-dev-kontext_fp8_scaled.safetensors` | [black-forest-labs/FLUX.1-Kontext-dev](https://huggingface.co/black-forest-labs/FLUX.1-Kontext-dev) · Comfy-Org/flux1-kontext-dev_ComfyUI | ~11,9 GB (estimación, no verificado) | FP8 | FLUX.1 [dev] Non-Commercial | `t5xxl_fp8_e4m3fn_scaled` (~4,9 GB, no verificado), `clip_l` (~0,25 GB), `ae` FLUX (~0,33 GB) | ComfyUI nativo | Sí | Sí | P3 (Qwen-Edit-2511 cubre la edición) |
| FLUX.1 [dev] / [schnell] | [black-forest-labs/FLUX.1-dev](https://huggingface.co/black-forest-labs/FLUX.1-dev) · [FLUX.1-schnell](https://huggingface.co/black-forest-labs/FLUX.1-schnell) | fp8 ~11,9 GB cada uno (estimación, no verificado) | FP8 | dev: no comercial; schnell: Apache-2.0 | igual que Kontext | ComfyUI nativo | Sí | Sí | P3 (superados por Z-Image/Qwen/FLUX.2) |
| **FLUX.1 Krea [dev]** `flux1-krea-dev_fp8_scaled.safetensors` | [black-forest-labs/FLUX.1-Krea-dev](https://huggingface.co/black-forest-labs/FLUX.1-Krea-dev) | ~11,9 GB (réplica unsloth, formato .pt; no verificado para el oficial) | FP8 | FLUX.1 [dev] Non-Commercial (fuente) | igual que FLUX.1 | ComfyUI nativo | Sí | Sí | P3 |
| **Illustrious XL v2.0** | [OnomaAIResearch/Illustrious-XL-v2.0](https://huggingface.co/OnomaAIResearch/Illustrious-XL-v2.0) | ~6,9 GB (estimación: v0.1 = 6,94 GB) | FP16 (SDXL, checkpoint único) | **En conflicto**: CreativeML OpenRAIL-M según una réplica; verificar en la ficha | ninguna (incluye CLIP y VAE) | ComfyUI nativo | Sí | Sí | P2 (estilo anime/ilustración; base de muchos LoRA) |
| **HiDream-I1** `hidream_i1_dev_fp8.safetensors` (también full/fast) | [HiDream-ai/HiDream-I1-Dev](https://huggingface.co/HiDream-ai) · [Comfy-Org/HiDream-I1_ComfyUI](https://huggingface.co/Comfy-Org/HiDream-I1_ComfyUI) | 17,1 GB cada uno (fuente) | FP8 | MIT (fuente) | 4 codificadores: clip_l, clip_g, t5xxl, Llama 3.1 8B fp8 (~9 GB, no verificado) | ComfyUI nativo | **No recomendable** (fuente: FP8 requiere >16 GB VRAM; ~32 GB de pesos) | Posible | P3 |
| HiDream-E1.1 `hidream_e1_1_bf16.safetensors` | Comfy-Org/HiDream-I1_ComfyUI | 34,2 GB (fuente) | BF16 (no se encontró FP8 oficial) | MIT (no verificado para E1) | igual | ComfyUI | No | No recomendable | — |

**LoRA de pocos pasos para imagen**

| Archivo | Repo | Tamaño | Uso | Prioridad |
|---|---|---|---|---|
| `Qwen-Image-Edit-2511-Lightning-4steps-V1.0-bf16.safetensors` | [lightx2v/Qwen-Image-Edit-2511-Lightning](https://huggingface.co/lightx2v/Qwen-Image-Edit-2511-Lightning) | ~0,85 GB (estimación, no verificado) | Edit 2511 en 4 pasos (también hay versión fp32 y un checkpoint FP8 fusionado) | **P1** |
| `Qwen-Image-Lightning-4steps-V2.0.safetensors` / `-8steps-V2.0` | [lightx2v/Qwen-Image-Lightning](https://huggingface.co/lightx2v/Qwen-Image-Lightning) · código [ModelTC/Qwen-Image-Lightning](https://github.com/ModelTC/Qwen-Image-Lightning) | ~0,85 GB (estimación) | Qwen-Image / 2512 T2I (V2.0 reduce la sobresaturación, según el repo) | P2 |
| Z-Image Turbo | — | — | ya es destilado (8 pasos); no necesita LoRA | — |

---

## 3. Vídeo

| Modelo / archivo exacto | Repo oficial | Tamaño | Formato | Licencia | Dependencias | Motor | 16 GB / 32 GB RAM | Con 64 GB | Prioridad |
|---|---|---|---|---|---|---|---|---|---|
| **Wan 2.2 I2V A14B** — opción 32 GB: `Wan2.2-I2V-A14B-HighNoise-Q4_K_M.gguf` + `Wan2.2-I2V-A14B-LowNoise-Q4_K_M.gguf` | Oficial [Wan-AI/Wan2.2-I2V-A14B](https://huggingface.co/Wan-AI/Wan2.2-I2V-A14B) · GGUF [QuantStack/Wan2.2-I2V-A14B-GGUF](https://huggingface.co/QuantStack/Wan2.2-I2V-A14B-GGUF) | 9,65 GB + 9,65 GB (fuente) = 19,3 GB. Q5_K_M: 10,8 GB por experto (fuente para LowNoise). Q8_0: 15,4 GB por experto | GGUF | Apache-2.0 | UMT5 fp8, `wan_2.1_vae`, LoRA lightx2v I2V; nodo ComfyUI-GGUF | ComfyUI nativo + GGUF | **Sí** (con LoRA 4 pasos) | Sí | **P1** |
| Wan 2.2 I2V A14B fp8 `wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors` + `..._low_noise_14B_fp8_scaled.safetensors` | [Comfy-Org/Wan_2.2_ComfyUI_Repackaged](https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged) | 14,3 GB cada uno (réplica) = 28,6 GB; fp16 28,6 GB cada uno | FP8 scaled (también INT8 ConvRot comunitario ~14,5 GB) | Apache-2.0 | igual | ComfyUI nativo / WanVideoWrapper | **Límite/no** (≈35 GB con UMT5) | **Sí** | P3 (sustituye al GGUF al tener 64 GB) |
| **Wan 2.2 T2V A14B** GGUF Q4_K_M (pareja) | [Wan-AI/Wan2.2-T2V-A14B](https://huggingface.co/Wan-AI/Wan2.2-T2V-A14B) · [QuantStack/Wan2.2-T2V-A14B-GGUF](https://huggingface.co/QuantStack/Wan2.2-T2V-A14B-GGUF) | ~19,3 GB (estimación: igual que I2V) | GGUF | Apache-2.0 | UMT5, `wan_2.1_vae`, LoRA lightx2v T2V | ComfyUI + GGUF | Sí | Sí | P2 (con imagen inicial de Z-Image + I2V se cubre casi todo) |
| **Wan 2.2 TI2V 5B** `wan2.2_ti2v_5B_fp16.safetensors` | [Wan-AI/Wan2.2-TI2V-5B](https://huggingface.co/Wan-AI/Wan2.2-TI2V-5B) · Comfy-Org repackaged | 10 GB (réplica) | FP16 (GGUF en [QuantStack/Wan2.2-TI2V-5B-GGUF](https://huggingface.co/QuantStack/Wan2.2-TI2V-5B-GGUF)) | Apache-2.0 | UMT5, **`wan2.2_vae`** | ComfyUI nativo | **Sí** (cabe entero; 720p) | Sí | **P1** (borradores rápidos) |
| **Wan 2.1** (T2V/I2V 14B, 1.3B) | [Wan-AI/Wan2.1-I2V-14B-480P](https://huggingface.co/Wan-AI/Wan2.1-I2V-14B-480P) · Comfy-Org/Wan_2.1_ComfyUI_repackaged | 14B fp8 ~14-17 GB (estimación, no verificado; Kijai 14,9 GB vs Comfy-Org 14,3 GB según un hilo) | FP8 / GGUF | Apache-2.0 | UMT5, `wan_2.1_vae`, `clip_vision_h` | ComfyUI / WanVideoWrapper | Sí (GGUF) | Sí | P2 **solo como base de InfiniteTalk** (Wan 2.2 lo supera para lo demás) |
| **Wan Animate 2** `wan_animate_2_int8_convrot.safetensors` (requerido por la plantilla oficial) | [Comfy-Org/Wan-Animate-2](https://huggingface.co/Comfy-Org/Wan-Animate-2) · blog [Comfy](https://blog.comfy.org/p/wan-animate-2-is-now-available-in) | ~14,5 GB (estimación por analogía con otros 14B INT8 ConvRot; no verificado) | INT8 ConvRot (también BF16, y variantes destiladas INT8/BF16) | (no verificado) | LoRA `lightx2v_I2V_14B_480p_cfg_step_distill_rank64_bf16.safetensors`, UMT5, VAE (lista completa no verificada) | ComfyUI nativo (nightly reciente) | Probable (no verificado) | Sí | P2 |
| Wan 2.2 Animate (antiguo) `Wan2_2-Animate-14B_fp8_e4m3fn_scaled_KJ.safetensors` | [Kijai/WanVideo_comfy_fp8_scaled](https://huggingface.co/Kijai/WanVideo_comfy_fp8_scaled) (`Wan22Animate/`) · GGUF [QuantStack/Wan2.2-Animate-14B-GGUF](https://huggingface.co/QuantStack/Wan2.2-Animate-14B-GGUF) | 18,4 GB (metadatos citados) | FP8 / GGUF | Apache-2.0 | `clip_vision_h`, UMT5, `wan_2.1_vae` | ComfyUI nativo o WanVideoWrapper | Límite (usar GGUF) | Sí | **No** (Wan Animate 2 / SCAIL-2 lo sustituyen) |
| **SCAIL-2** (animación de personaje con vídeo guía) | [zai-org/SCAIL-2](https://huggingface.co/zai-org/SCAIL-2) · código [zai-org/SCAIL-2](https://github.com/zai-org/SCAIL-2) · ComfyUI: [Comfy-Org/SCAIL-2](https://huggingface.co/Comfy-Org/SCAIL-2) · GGUF comunitario [Abiray/SCAIL-2-GGUF](https://huggingface.co/Abiray/SCAIL-2-GGUF) | **no verificado** (base Wan 2.1 14B → fp8 ~14-16 GB, estimación) | FP16/FP8; GGUF comunitario | (no verificado) | `wan_2.1_vae`, SAM3 `sam3.1_multiplex_fp16.safetensors` (tamaño no verificado), UMT5; LoRA DPO opcional | **ComfyUI nativo** (`WanSCAILToVideo`, `SCAIL2ColoredMask`) | Probable con GGUF (no verificado) | Sí | P2 |
| **Wan VACE** — módulos Kijai: `Wan2_2_Fun_VACE_module_A14B_HIGH_fp8_e4m3fn_scaled_KJ.safetensors` + `..._LOW_...` | [Kijai/WanVideo_comfy_fp8_scaled](https://huggingface.co/Kijai/WanVideo_comfy_fp8_scaled) (`VACE/`) | 3,05 GB cada uno (fuente) — **son módulos que se suman al modelo Wan 2.2 base** | FP8 | Apache-2.0 (no verificado) | Wan 2.2 T2V A14B base, UMT5, VAE | **ComfyUI-WanVideoWrapper** | Límite (base + módulo) | Sí | P3 |
| Wan 2.1 VACE 14B completo | Comfy-Org (docs VACE) · GGUF [QuantStack/Wan2.1_14B_VACE-GGUF](https://huggingface.co/QuantStack/Wan2.1_14B_VACE-GGUF) | ~32 GB fp16 (fuente: docs de ComfyUI) | FP16 / GGUF | Apache-2.0 | UMT5, `wan_2.1_vae` | ComfyUI nativo | Solo GGUF | GGUF/fp8 | P3 |
| **InfiniteTalk** (avatar hablando con audio) — nativo: `wan2.1_infiniteTalk_single_fp16.safetensors` (`models/model_patches/`) · Kijai: `Wan2_1-InfiniteTalk-Single_fp8_e4m3fn_scaled_KJ.safetensors` | Oficial [MeiGen-AI/InfiniteTalk](https://github.com/MeiGen-AI/InfiniteTalk) · Comfy-Org/Wan_2.1_ComfyUI_repackaged · [Kijai/WanVideo_comfy_fp8_scaled](https://huggingface.co/Kijai/WanVideo_comfy_fp8_scaled) (`InfiniteTalk/`) | Multi fp8 KJ = 2,71 GB (réplica); Single fp8 ~2,7 GB y fp16 ~5,4 GB (estimación, no verificado) | FP16 / FP8 / GGUF Q8 (réplica) | Apache-2.0 (no verificado) | **Wan 2.1 I2V 14B 480p** como base, `clip_vision_h`, UMT5, `wan_2.1_vae`, codificador de audio wav2vec2 (nombre y tamaño no verificados), LoRA lightx2v Wan 2.1 | ComfyUI nativo (model patch) o WanVideoWrapper | Sí con base GGUF (no verificado) | Sí | P2 |
| **MiniMax-H3** (33B, vídeo+audio) | [MiniMaxAI/MiniMax-H3](https://huggingface.co/MiniMaxAI/MiniMax-H3) · ComfyUI: Comfy-Org/MiniMax-H3 (podado + INT8/NVFP4) · guía [platform.minimax.io](https://platform.minimax.io/docs/guides/local-deploy-h3) | Pesos completos ~115 GB (fuente secundaria); versión podada+cuantizada 31,7 GB en 4 archivos (blog RTX 5090); GGUF comunitario 8,9-21,6 GB | INT8 / NVFP4 / GGUF | **MiniMax H3 Community License**: no es open source; **excluye UE, EE. UU., Reino Unido y Corea** salvo permiso de MiniMax; obliga a mostrar el nombre del modelo en uso comercial | codificadores propios (no verificados) | ComfyUI nativo / LightX2V | **No** (26,9 GB de VRAM pico medidos en RTX 5090; ~75 GB de RAM según un repack INT8) | Dudoso | **No descargar** (licencia + hardware). Si el usuario está en la UE, no usar sin permiso escrito. |

**LoRA de pocos pasos para vídeo**

| Archivo exacto | Repo | Tamaño | Uso | Prioridad |
|---|---|---|---|---|
| I2V A14B: `wan2.2_i2v_A14B_high_noise_lora_rank64_lightx2v_4step_1022.safetensors` + `..._low_noise_..._1022.safetensors` | [lightx2v/Wan2.2-Distill-Loras](https://huggingface.co/lightx2v/Wan2.2-Distill-Loras) (también en [Comfy-Org/Wan_2.2_ComfyUI_Repackaged/split_files/loras](https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged)) | ~0,6 GB cada uno (estimación, no verificado) | 4 pasos, CFG 1; el sufijo `1022` es la versión/fecha: **comprobar la más reciente** | **P1** |
| T2V A14B: `..._t2v_..._4step_1217` (alto) + bajo | [lightx2v/Wan2.2-Distill-Loras](https://huggingface.co/lightx2v/Wan2.2-Distill-Loras) | ~0,6 GB cada uno (estimación) | 4 pasos (el archivo de ruido bajo no apareció en la búsqueda: no verificado) | P2 |
| Wan2.2-Lightning (alternativa) | [ModelTC/Wan2.2-Lightning](https://github.com/ModelTC/Wan2.2-Lightning) | no verificado | 4 pasos sin CFG; versión anterior a Distill-Loras (la diferencia exacta no está documentada) | P3 |
| Wan 2.1: `lightx2v_I2V_14B_480p_cfg_step_distill_rank64_bf16.safetensors`, `wan2.1_t2v_14b_lora_rank64_lightx2v_4step.safetensors` | [lightx2v/Wan2.1-Distill-Loras](https://huggingface.co/lightx2v/Wan2.1-Distill-Loras) · Kijai/WanVideo_comfy (`Lightx2v/`) | ~0,7 GB (estimación) | InfiniteTalk, Wan Animate 2 (la plantilla oficial usa la I2V 480p) | P2 |
| FusionX `Wan2.1_T2V_14B_FusionX_LoRA.safetensors` / `Wan2.1_I2V_14B_FusionX_LoRA.safetensors` | [vrgamedevgirl84/Wan14BT2VFusioniX](https://huggingface.co/vrgamedevgirl84/Wan14BT2VFusioniX) (Apache-2.0 según metadatos) | no verificado | Fusión de varios LoRA para Wan **2.1**; composición exacta no verificada | P3 (Wan 2.1 solamente) |
| Kijai | [Kijai/WanVideo_comfy](https://huggingface.co/Kijai/WanVideo_comfy) (`Lightx2v/`, `LoRAs/`) | — | Kijai **re-empaqueta** los LoRA de lightx2v (no son modelos distintos). Usar el original de lightx2v o el de Comfy-Org; no duplicar | — |

---

## 4. Restauración, superresolución e interpolación

| Modelo / archivo | Repo oficial | Tamaño | Formato | Licencia | Dependencias / nodos | Motor | 16 GB / 32 GB | Prioridad |
|---|---|---|---|---|---|---|---|---|
| **SeedVR2 3B** `seedvr2_ema_3b_fp8_e4m3fn.safetensors` + VAE | Nativo ComfyUI: Comfy-Org/SeedVR2 (docs: soporte nativo, PR #14424; también INT8 ConvRot) · nodo comunitario [numz/ComfyUI-SeedVR2_VideoUpscaler](https://github.com/numz/ComfyUI-SeedVR2_VideoUpscaler) + pesos [numz/SeedVR2_comfyUI](https://huggingface.co/numz/SeedVR2_comfyUI) | 3,39 GB (réplica numz) + VAE 0,50 GB (réplica); GGUF Q4_K_M 1,91 GB (réplica) | FP8 / FP16 / GGUF / INT8 | Apache-2.0 (repo numz) | ninguna extra (nativo) | **ComfyUI nativo** (preferible a nodo de terceros) | Sí | **P1** |
| SeedVR2 7B `seedvr2_ema_7b_fp8_e4m3fn.safetensors` (existe variante `_sharp`) | igual | 8,24 GB (réplica); fp16 16,5 GB | FP8 / GGUF 4,64 GB | Apache-2.0 | igual | ComfyUI nativo | Sí (con teselas/BlockSwap) | P2 |
| **RelayVSR** (2x y 4x) | Paper [arXiv 2609.37850](https://arxiv.org/pdf/2609.37850) · plantillas ComfyUI "Video Upscale: RelayVSR 2x/4x" ([comfy.org/hub](https://comfy.org/hub/workflows/video-upscale-relayvsr-4x/)) · repo oficial: **no localizado** (un blog da dos nombres distintos de organización en GitHub) | **no verificado** (basado en Wan 2.2 5B de un paso + decodificador pequeño) | no verificado | Apache-2.0 según un blog de terceros (no verificado) | nativo ComfyUI (según docs) | ComfyUI nativo | Probable (blog: 16-24 GB, no verificado) | P2 |
| **SwiftVR** (restauración en tiempo real) | [H-oliday/SwiftVR](https://github.com/H-oliday/SwiftVR/) · [H-oliday/SwiftVR (HF)](https://huggingface.co/H-oliday/SwiftVR) · paper arXiv 2606.09516 | no verificado (base Wan 2.2 TI2V 5B) | BF16 | **En conflicto**: "SwiftVR Research License" en HF vs Apache-2.0 en un blog | API Python propia; **no se encontró nodo de ComfyUI** | script Python aparte | No verificado (26 FPS a 1080p en RTX 5090 según el paper) | P3 (los propios autores dicen que la calidad es menor que métodos offline) |
| **LightVAE / LightTAE** | [lightx2v/Autoencoders](https://huggingface.co/lightx2v/Autoencoders) · [lightx2v/LightVAE](https://huggingface.co/lightx2v/LightVAE) · nodo [ModelTC/ComfyUI-LightVAE](https://github.com/ModelTC/ComfyUI-LightVAE) | no verificado (son pequeños; decenas a cientos de MB, estimación) | BF16 | Apache-2.0 (LightX2V; no verificado para los pesos) | VAE Wan 2.1 solo vale para Wan 2.1 y VAE Wan 2.2 solo para Wan 2.2 (fuente) | nodo ComfyUI-LightVAE | Sí | P3 — **aviso**: la página actual dice que el nodo es "solo H3"; hay informes de errores de importación. Probar en entorno aislado. |
| **FILM** `film_net_fp16.safetensors` | [Comfy-Org/frame_interpolation](https://huggingface.co/Comfy-Org/frame_interpolation) (`frame_interpolation/`) | ~0,07 GB (estimación, no verificado) | FP16 | Apache-2.0 (Google Research, según ComfyUI Wiki) | **nodo nativo** `FrameInterpolationModelLoader` (`models/frame_interpolation/`) | ComfyUI nativo | Sí | **P1** |
| **RIFE** (variantes 4.x en el mismo repo) | [Comfy-Org/frame_interpolation](https://huggingface.co/Comfy-Org/frame_interpolation) · alternativa [Fannovel16/ComfyUI-Frame-Interpolation](https://github.com/Fannovel16/ComfyUI-Frame-Interpolation) (MIT según réplica) | ~0,02-0,03 GB (estimación) | FP16/FP32 | MIT (según ComfyUI Wiki; verificar Practical-RIFE) | nodo nativo (detecta FILM/RIFE solo) | ComfyUI nativo | Sí | **P1** (RIFE rápido para previsualizar, FILM para calidad) |

---

## 5. Motores: cuándo usar cada uno

| Motor | Repo | Licencia | Cuándo |
|---|---|---|---|
| **ComfyUI nativo** | [Comfy-Org/ComfyUI](https://github.com/Comfy-Org/ComfyUI) | GPL-3.0 | Por defecto para todo: Z-Image, Qwen-Image(-Edit), FLUX, Wan 2.2, Wan Animate 2, SCAIL-2, InfiniteTalk, SeedVR2, RelayVSR, FILM/RIFE. INT8 ConvRot requiere ≥ 0.27.0 (v0.47.0 cumple). |
| ComfyUI-GGUF (city96) | [city96/ComfyUI-GGUF](https://github.com/city96/ComfyUI-GGUF) | Apache-2.0 (no verificado) | **Imprescindible con 32 GB de RAM** para Wan 2.2 A14B y Qwen-Image-Edit en GGUF. Único nodo de terceros P1. |
| ComfyUI-WanVideoWrapper (kijai) | [kijai/ComfyUI-WanVideoWrapper](https://github.com/kijai/ComfyUI-WanVideoWrapper) | Apache-2.0 (fuente) | Modelos que aún no son nativos (VACE Fun módulos, MoCha, Bindweave, SteadyDancer, LongCat…) y "block swap" fino. Admite GGUF y fp8 scaled; los archivos de Kijai sirven también en nodos nativos. Prueba citada: 512×512×81 con ~16 GB y 20/40 bloques descargados. P2. |
| LightX2V | [ModelTC/LightX2V](https://github.com/ModelTC/LightX2V) | Apache-2.0 (fuente) | Motor alternativo con W8A8 (INT8/FP8), **W4A4 NVFP4 (Blackwell)**, offload disco→CPU→GPU por bloques; soporta Wan 2.1/2.2 (VACE, S2V, Animate), Qwen-Image(-Edit), Z-Image, FLUX.2, MiniMax-H3. Tiene guía de despliegue en Windows e integración ComfyUI en modo servidor. **P3: experimento** cuando lo nativo funcione; no añade modelos que ComfyUI no tenga ya. |

---

## 6. Análisis del plan del usuario (~185 GB, `D:\descargas_nexusjutsu`)

No tenemos la lista; se analizan los elementos citados.

### 6.1 Qwen-Image-Edit 2511 INT8
- **Existe y es oficial de Comfy-Org**: `qwen_image_edit_2511_int8_convrot.safetensors` en [Comfy-Org/Qwen-Image-Edit_ComfyUI](https://huggingface.co/Comfy-Org/Qwen-Image-Edit_ComfyUI). Qwen no publica INT8 propio. Hay copias comunitarias ([Winnougan/Qwen-Image-INT8](https://huggingface.co/Winnougan/Qwen-Image-INT8)); **no usar** [ApexArtist/qwenEdit2511int8](https://huggingface.co/ApexArtist/qwenEdit2511int8) (es un LoRA fusionado, 5 descargas, ejemplo de carga con errores).
- **Memoria:** ~20 GB (estimación) + codificador 9,38 GB + VAE 0,25 GB ≈ 30 GB. ComfyUI suelta el codificador tras codificar el texto, pero con 32 GB de RAM el pico al cargar es arriesgado (Windows + app + navegador). → **Viable pero en el límite; medir.**
- **Velocidad:** comfyanonymous dice que en tarjetas 30/40/50 las operaciones INT8 son ~4x frente a FP16. Pero el issue [#14824](https://github.com/Comfy-Org/ComfyUI/issues/14824) muestra resultados contradictorios (33-50 % de la velocidad de FP8 en A100 en un entorno; 1,4x más rápido en otro limpio) y se cerró sin arreglo. **Sin datos para RTX 50.** Ventaja segura: algo menos de VRAM que BF16.
- **Para 32 GB es mejor:** GGUF **Q4_K_M** (~13 GB, estimación) o **Q5_K_M** (~15 GB, estimación) de [unsloth/Qwen-Image-Edit-2511-GGUF](https://huggingface.co/unsloth/Qwen-Image-Edit-2511-GGUF) + LoRA Lightning 4 pasos. Total ≈ 23-25 GB de pesos.
- **Con 64 GB:** quedarse con el INT8 (plantilla oficial) **o** el FP8 mixto (19,12 GB); **no ambos**.
- **Recomendación:** si ya está descargado, **conservarlo** (será el principal con 64 GB) y añadir el GGUF Q4_K_M para el día a día con 32 GB. Si aún no se ha descargado, bajar primero el GGUF.

### 6.2 Qwen 3.5 9B (asistente)
- **Existe**: [Qwen/Qwen3.5-9B](https://huggingface.co/Qwen/Qwen3.5-9B), Apache-2.0, modelo con codificador de visión (imagen+texto). Hay también Qwen3.6 (27B y 35B-A3B), demasiado grandes para convivir con la generación.
- **Conviene**, pero en **GGUF Q4_K_M (~6,6 GB en Ollama, incluye el proyector de visión de ~0,9 GB)** o Q5_K_M. **No** descargar la versión BF16 de ~19 GB (la del nodo TextGenerate de ComfyUI) salvo que se quiera ese flujo concreto.
- Descargarlo de la RAM/VRAM antes de cada trabajo de vídeo (`keep_alive: 0`). Detalle y alternativas en `ASISTENTE_LOCAL.md`.

### 6.3 "Wan 14B"
- Ambiguo: puede ser Wan 2.1 14B (un modelo) o Wan 2.2 A14B (dos expertos de 14B). **Comprobar qué archivos hay en la carpeta.**
- Si son los **fp16** (28,6 GB por experto) → **borrar o no descargar**: no caben ni en 64 GB de forma práctica.
- Si son **fp8_scaled** (14,3 GB por experto) → **conservar para cuando haya 64 GB**; con 32 GB funcionan solo con un experto cargado a la vez y riesgo alto de paginación.
- **Para 32 GB:** GGUF **Q4_K_M** (2 × 9,65 GB = 19,3 GB) + LoRA lightx2v 4 pasos. Q5_K_M (2 × 10,8 GB = 21,6 GB) es la siguiente opción si la RAM medida lo permite. Q8_0 (2 × 15,4 GB) solo con 64 GB.
- Wan 2.1 14B solo hace falta como base de InfiniteTalk (y SCAIL-2 trae su propio modelo).

### 6.4 "Todo lo que requiera más de 32 GB de RAM" → qué hacer
| Elemento | Pesos que deben estar en RAM | Con 32 GB | Alternativa para 32 GB | Con 64 GB |
|---|---|---|---|---|
| FLUX.2 [dev] fp8 + Mistral 24B fp8 | ~51 GB | **No** | FLUX.2 klein 4B (fp8) | Probar (lento) — P3 |
| Qwen-Image / Edit BF16 | ~41 + 9,4 GB | **No** | GGUF Q4/Q5 | INT8/FP8 (no BF16) |
| Qwen-Image-Edit INT8/FP8 | ~30 GB | Límite | GGUF Q4_K_M/Q5_K_M | **Sí** |
| Wan 2.2 A14B fp8/INT8 (pareja) | ~35 GB con UMT5 | No práctico | GGUF Q4_K_M | **Sí** |
| Wan 2.2 A14B fp16 | ~64 GB | No | GGUF | No |
| Wan VACE 14B fp16 | ~32 GB + UMT5 | No | GGUF / módulos fp8 Kijai | fp8 |
| HiDream-I1 fp8 + 4 codificadores | ~30-32 GB (estimación) | No | Z-Image Turbo | Posible — P3 |
| MiniMax-H3 | 31,7 GB podado; ~75 GB de RAM según un repack | No | — | Dudoso; **licencia excluye la UE** |
| SeedVR2 7B fp16 | 16,5 GB | Sí, pero innecesario | fp8 (8,24 GB) | fp8 |
| Asistente Qwen3.6 27B / 35B-A3B | 17-22 GB (estimación) | No (compite con ComfyUI) | Qwen3.5 9B Q4 | 35B-A3B en CPU+GPU, posible |

---

## 7. Orden de descarga recomendado por fases

Totales sumando los tamaños de las tablas (los marcados como estimación incluidos); margen de error ±10-15 %.

### Fase 1 — P1 imprescindible, funciona con 32 GB de RAM (~94 GB)
| # | Elemento | GB |
|---|---|---|
| 1 | Nodo ComfyUI-GGUF (código, no modelo) | ~0 |
| 2 | Compartidos Wan: `umt5_xxl_fp8_e4m3fn_scaled` 6,74 + `wan_2.1_vae` 0,25 + `wan2.2_vae` ~1,4 | ~8,4 |
| 3 | Z-Image Turbo: `z_image_turbo_bf16` 12,3 + `qwen_3_4b` 8,0 + `ae` 0,33 | ~20,6 |
| 4 | Qwen-Image-Edit-2511 GGUF Q4_K_M ~13 + `qwen_2.5_vl_7b_fp8_scaled` 9,38 + `qwen_image_vae` 0,25 + Lightning 4 pasos ~0,85 | ~23,5 |
| 5 | Wan 2.2 I2V A14B GGUF Q4_K_M (alto+bajo) 19,3 + LoRA lightx2v I2V 4 pasos (pareja) ~1,2 | ~20,5 |
| 6 | Wan 2.2 TI2V 5B fp16 | 10,0 |
| 7 | Asistente Qwen3.5 9B Q4_K_M (Ollama, con visión) | 6,6 |
| 8 | SeedVR2 3B fp8 3,39 + VAE 0,50 | ~3,9 |
| 9 | FILM `film_net_fp16` + un RIFE | ~0,1 |
| | **Total fase 1** | **~93,6 GB** |

### Fase 2 — P2, sigue funcionando con 32 GB (~109 GB)
| Elemento | GB |
|---|---|
| Wan 2.2 T2V A14B GGUF Q4_K_M (pareja) ~19,3 + LoRA T2V 4 pasos ~1,2 | ~20,5 |
| Wan Animate 2 INT8 ConvRot (~14,5) + LoRA lightx2v I2V 480p Wan 2.1 (~0,7) | ~15,2 |
| SCAIL-2 (GGUF/fp8, ~14-16) + SAM3 (no verificado, ~1-3) | ~17 |
| InfiniteTalk: Wan 2.1 I2V 14B 480p GGUF Q4_K_M (~9,6, estimación) + parche InfiniteTalk single fp16 (~5,4) + `clip_vision_h` (~1,3) + wav2vec2 (~0,4) | ~16,7 |
| SeedVR2 7B fp8 | 8,2 |
| RelayVSR (2x/4x; no verificado) | ~6 |
| FLUX.2 klein 4B fp8 (reutiliza `qwen_3_4b`) + VAE | ~5 |
| Qwen-Image-2512 GGUF Q4_K_M (~13) + Lightning 4/8 pasos (~0,85) | ~13,9 |
| Illustrious XL v2.0 | ~6,9 |
| **Total fase 2** | **~109 GB** |

Fase 1 + Fase 2 ≈ **200 GB**, del mismo orden que el plan de ~185 GB del usuario.

### Fase 3 — P3 / al tener 64 GB de RAM (~150-170 GB, opcional)
| Elemento | GB |
|---|---|
| Qwen-Image-Edit-2511 INT8 ConvRot (sustituye al GGUF como principal) | ~20 |
| Wan 2.2 I2V A14B fp8_scaled (pareja) | 28,6 |
| FLUX.2 [dev] fp8mixed 33,0 + Mistral fp8 18,0 + VAE | ~51,4 |
| VACE Fun A14B módulos Kijai (alto+bajo) | 6,1 |
| HiDream-I1 dev fp8 17,1 + codificadores (~15, estimación) | ~32 |
| FLUX.1 Kontext dev / Krea dev fp8 + T5/CLIP/AE | ~17-29 |
| LightVAE/LightTAE, FusionX (Wan 2.1), Wan2.2-Lightning | ~2-3 |
| **Total fase 3** | **~157-170 GB** |

**No descargar:** versiones BF16/FP16 de modelos de 14B o más (Wan, Qwen-Image, HiDream-E1), Wan 2.2 Animate antiguo, Qwen-Image-Edit-2509, MiniMax-H3, duplicados (INT8 **y** FP8 del mismo modelo; LoRA de lightx2v **y** su copia de Kijai).

---

## 8. Pendiente de verificar (antes de descargar / en el PC)
1. Tamaños marcados "(estimación, no verificado)": abrir la pestaña "Files" de cada repo (especialmente: `qwen_image_edit_2511_int8_convrot`, GGUF de Qwen-Image-Edit-2511, `wan_animate_2_int8_convrot`, SCAIL-2, RelayVSR, InfiniteTalk single, `wan2.2_vae`, `clip_vision_h`, FLUX.2 klein).
2. Licencias no confirmadas: Wan Animate 2, SCAIL-2, InfiniteTalk, Illustrious XL v2.0 (conflicto), SwiftVR (conflicto), FLUX.2 klein 4B/9B y FLUX.2 dev, pesos LightVAE.
3. Qué contiene realmente `D:\descargas_nexusjutsu` (nombres exactos) para cruzarlo con este plan y evitar duplicados.
4. En el PC: pico de VRAM y RAM por flujo (Z-Image, Edit GGUF vs INT8, Wan 2.2 Q4 vs Q5), velocidad INT8 ConvRot vs FP8 vs GGUF en la RTX 5070 Ti, y si NVFP4 aporta algo con la versión de PyTorch/CUDA instalada (requiere CUDA 13 según guías comunitarias).
5. Archivo de paginación de Windows en el SSD (recomendable ≥ 32 GB con 32 GB de RAM; no verificado) y la opción `--fast-disk` de ComfyUI con el disco D:.

## Fuentes principales consultadas (vía buscador)
- ComfyUI: docs de Z-Image Turbo, Qwen-Image-2512, Qwen-Image-Edit, FLUX.2 klein/dev, Wan 2.2, Wan Animate 2, SCAIL-2, VACE, InfiniteTalk, SeedVR2, RelayVSR, Frame Interpolation, Qwen3 TextGenerate (docs.comfy.org; leídas a través de resultados de búsqueda).
- GitHub (leído directamente): [ModelTC/LightX2V](https://github.com/ModelTC/LightX2V), [kijai/ComfyUI-WanVideoWrapper](https://github.com/kijai/ComfyUI-WanVideoWrapper), [Comfy-Org/ComfyUI#14824](https://github.com/Comfy-Org/ComfyUI/issues/14824).
- Hugging Face (fichas y listados citados por el buscador): Comfy-Org/*, Qwen/*, Wan-AI/*, lightx2v/*, Kijai/*, QuantStack/*, unsloth/*, numz/SeedVR2_comfyUI, zai-org/SCAIL-2, MiniMaxAI/MiniMax-H3, H-oliday/SwiftVR.
- Otros: blog de ComfyUI (NVFP4, FLUX.2 klein, Wan Animate 2), NVIDIA blog (FLUX.2 FP8), DeepLearning.AI The Batch (licencia MiniMax-H3), arXiv (RelayVSR 2609.37850, SwiftVR 2606.09516).
