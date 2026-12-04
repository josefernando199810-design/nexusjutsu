# LightX2V: análisis del código fuente para Nexus AI Engine

Estado: investigación de **solo lectura**. Repositorio clonado en `/tmp/claude-0/ext/lightx2v`, commit `0e5e721e1242f3bfb4a29a5ee842353fd3ebfa62` (paquete `lightx2v` versión `0.5.0` según `pyproject.toml`). No se ha instalado ni ejecutado nada del repositorio; todo lo que sigue sale de leer código, configs y documentación del propio repo. **Nada está verificado en hardware real** (ni Windows, ni RTX 5070 Ti, ni 16 GB VRAM).

Convenciones: las rutas son relativas a la raíz del repo clonado. "(doc)" indica que el dato sale de documentación del repo y no del código. "No encontrado" significa que se buscó con grep y no aparece.

Destino: Nexusjutsu (Windows, Ryzen 7 7800X3D, RTX 5070 Ti 16 GB Blackwell sm_120, 32 GB RAM, quizá 64 GB), hoy con ComfyUI; se quiere un "Nexus AI Engine" multimotor donde ComfyUI y LightX2V convivan.

---

## 0. Resumen ejecutivo

- LightX2V es un **motor de inferencia propio** (no un conjunto de nodos de ComfyUI): carga los pesos con sus propias clases (`lightx2v/models/networks/*`), sus propios operadores de matmul cuantizado (`lightx2v/common/ops/mm/mm_weight.py`), su propio offload por bloques (`lightx2v/common/offload/manager.py`) y su propio servidor FastAPI (`lightx2v/server/`).
- La forma más limpia de integrarlo en Nexus es **como proceso aparte con su servidor HTTP**, exactamente como hace su propio plugin de ComfyUI (`lightx2v_comfyui/lightx2v_comfy_server/manager.py`): un proceso por modelo, escuchando en `127.0.0.1`, cola de tamaño 1, y descarga de los modelos de ComfyUI antes de cada inferencia.
- El servidor **no tiene autenticación**, escucha por defecto en `0.0.0.0:8000` (+ métricas Prometheus en `0.0.0.0:8001`), acepta rutas locales del servidor como entrada y rutas absolutas como salida. Hay que arrancarlo siempre con `--host 127.0.0.1` y tratarlo como un backend interno.
- La **cancelación** (`DELETE /v1/tasks/{id}`) marca la tarea como cancelada pero **no detiene el trabajo de GPU en curso** en este commit (ver sección 10.6). El propio plugin de ComfyUI lo reconoce y, si hace falta cortar, mata el proceso.
- Lo más valioso para 16 GB: modelos **destilados a 4 pasos** (DMD2), **FP8 por canal**, **offload por bloque/fase con doble búfer y streams CUDA**, **T5/CLIP cuantizados y en CPU**, **VAE con tiling o TAE**. Los kernels NVFP4/MXFP de `lightx2v_kernel` se compilan para **sm_120a** (la familia de la 5070 Ti), pero sin wheels ni instrucciones para Windows.
- Soporte Windows: existe pero es **frágil**: dos `.bat` (`scripts/win/`), una guía (`docs/EN/source/deploy_guides/deploy_local_windows.md`) que referencia un `requirements_win.txt` **que no existe en el repo**, y dependencias (`sgl-kernel`, `vllm`, `q8_kernels`, `lightx2v_kernel`) sin wheels oficiales para Windows. El plugin de ComfyUI es **solo Linux** (`fcntl`, `/proc`, `os.killpg`, `prctl`).

---

## 1. Mapa del repositorio

| Ruta | Qué contiene |
| --- | --- |
| `lightx2v/` | Paquete principal. `infer.py` (CLI `python -m lightx2v.infer`), `pipeline.py` (clase `LightX2VPipeline`: API Python), `server/` (FastAPI), `models/` (runners, networks, schedulers, encoders, VAE), `common/` (offload, ops de atención/matmul/norm/rope, kvcache), `utils/` (config, rutas de modelos, LoRA, GGUF, IO de vídeo/imagen), `disagg/` (despliegue desagregado), `shot_runner/`. |
| `lightx2v/models/runners/registry.py` | `RUNNER_MODULES`: mapa `model_cls` → módulo del runner y cargador de config. Es la lista autoritativa de modelos. |
| `lightx2v/models/runners/*/request_spec.py` | Campos de petición admitidos por modelo/tarea (los usa CLI, Python y HTTP). |
| `lightx2v/common/offload/` | Offload: `manager.py` (`WeightAsyncStreamManager`), `event_manager.py`, `resident.py` (bloques residentes), `cpu_weight_store.py`, `numa_weights.py`, `shared_pinned_arena.py`, `block_layout.py`, `block_slab.py`. |
| `lightx2v/common/ops/mm/mm_weight.py` | Todos los esquemas de cuantización de matmul (`MM_WEIGHT_REGISTER`). |
| `lightx2v/common/ops/attn/` | Backends de atención (`ATTN_WEIGHT_REGISTER`). |
| `lightx2v_comfyui/` | Plugin de ComfyUI que **lanza servidores LightX2V** como subprocesos y habla con ellos por HTTP. |
| `lightx2v_kernel/` | Kernels propios: `nvidia/` (CUTLASS: NVFP4, MXFP4/6/8, FP8 con acumulación FP16, conv3d FP8; paquete `lightx2v_kernel_nvidia`), `intel_xpu/`, `apple/`. |
| `lightx2v_platform/` | Capa de abstracción de dispositivos no NVIDIA (ROCm, Ascend, MLU, MUSA, XPU, MPS…); `set_ai_device.py` elige plataforma (variable `PLATFORM`, por defecto `cuda`). |
| `configs/` | ~70 carpetas de JSON de ejemplo por modelo y por técnica (`offload/`, `quantization/`, `caching/`, `attentions/`, `distill/`, `bench/`, `wan/`, `wan22/`, `qwen_image/`, `z_image/`, `hunyuan_video_15/`…). |
| `scripts/` | Lanzadores `.sh` por modelo; `scripts/server/` (arranque y clientes de ejemplo del servidor); `scripts/win/` (`run_wan_t2v.bat`, `run_wan_i2v.bat`). |
| `tools/` | `convert/` (conversión y cuantización de pesos, `converter.py`), `extract/` (extracción/fusión de LoRA), `estimate_offload_residency.py`, `benchmarks/`, `profile/`, `preprocess/` (DWPose ONNX para Animate). |
| `dockerfiles/` | Imágenes de referencia (CUDA 12.4/12.8/13.0, una específica 5090). |
| `third_party/verl-omni` | Submódulo git (vacío en el clon). Otros submódulos en `lightx2v_ros/` (LIBERO, RoboTwin, RoboLab). Ver `.gitmodules`. |
| `lightx2v_train/`, `lightx2v_rl/`, `lightx2v_ros/` | Entrenamiento, RL y robótica: fuera del alcance de Nexus. |
| `setup_vae.py` | `setup()` alternativo "solo VAE" (ver sección 7). |

### Dependencias y versiones fijadas

- `pyproject.toml`: `requires-python = ">=3.10"`, `torch>=2.1` (**sin fijar versión ni CUDA**), `torchvision`, `torchaudio`, `diffusers`, `transformers`, `safetensors`, `gguf`, `fastapi`, `uvicorn`, `python-multipart>=0.0.18`, `comfy-kitchen>=0.2.15`, `torchada>=0.1.10`, `av>=17`, `pillow-heif>=1.0`, y dependencias de despliegue en la nube que Nexus no necesita: `redis==6.4.0`, `alibabacloud_dypnsapi20170525==1.2.2`, `aio-pika`, `asyncpg>=0.27.0`, `aioboto3>=12.0.0`, `tos`, `swanlab`, `PyJWT`, `prometheus-client`.
- `requirements.txt` añade `torchao`, `sgl-kernel`, `zmq`, `jsonschema`, `pymongo`, `modelscope`, `langdetect>=1.0.9`.
- Ningún archivo fija versión de PyTorch ni de CUDA. Las versiones concretas solo aparecen en Dockerfiles: `dockerfiles/Dockerfile` (`pytorch/pytorch:2.8.0-cuda12.8`), `dockerfiles/Dockerfile_cu124` (`2.6.0-cuda12.4`), `dockerfiles/Dockerfile_cu130` (`2.11.0-cuda13.0`, comentario "ubuntu 24.04 python 3.12 torch 2.11 cuda 13.0"), `dockerfiles/Dockerfile_5090_cu130_fix_sage2` (base `lightx2v/lightx2v:26062001-cu130-5090`).
- `lightx2v_kernel/nvidia/pyproject.toml`: `torch>=2.7.0`, `scikit-build-core>=0.10`.

---

## 2. Modelos soportados (runners y configs)

La lista autoritativa es `RUNNER_MODULES` en `lightx2v/models/runners/registry.py`. Relevantes para Nexus (imagen/vídeo):

| `model_cls` | Clase runner (archivo) | Tareas (request_spec) | Configs de ejemplo |
| --- | --- | --- | --- |
| `wan2.1` | `WanRunner` (`lightx2v/models/runners/wan/wan_runner.py`, `@RUNNER_REGISTER("wan2.1")`) | `t2v`, `i2v`, `flf2v` (`WAN` en `lightx2v/models/runners/wan/request_spec.py`) | `configs/wan/wan_t2v.json`, `configs/wan/wan_i2v.json`, `configs/wan/wan_flf2v.json`, `configs/wan/wan_t2v_nvfp4.json`, `configs/offload/*`, `configs/distill/wan21/*` |
| `wan2.1_vace` | `WanVaceRunner` (`wan/wan_vace_runner.py`) | `vace` | `configs/wan/wan_vace.json` |
| `wan2.1_sf`, `wan2.1_realtime` | Self-Forcing / tiempo real (`wan/wan_sf_runner.py`, `wan/wan_realtime_video_runner.py`) | `t2v` | `configs/self_forcing/`, `configs/realtime_video/` |
| `wan2.2_moe` | `Wan22MoeRunner` (`wan/wan_runner.py`) | `t2v`/`i2v`/`flf2v` | `configs/wan22/wan_moe_t2v.json`, `wan_moe_i2v.json`, `wan_moe_i2v_4090.json`, `configs/distill/wan22/*` |
| `wan2.2` (TI2V 5B, denso) | `Wan22DenseRunner` (`wan/wan_runner.py`) | `t2v`, `i2v` (**multitarea**: `MultiTaskSpec`, el campo `task` va en cada petición) | `configs/wan22/wan_ti2v.json`, `wan_ti2v_4090.json` |
| `wan2.2_animate` | `WanAnimateRunner` (`wan/wan_animate_runner.py`) | `animate` (+ `mask_path`, `background_video_path` si `replace_flag`) | `configs/wan22/wan_animate.json`, `wan_animate_4090.json`, `wan_animate_lora.json`, `wan_animate_replace*.json` |
| `wan2.2_animate2_distilled` | `WanAnimate2Runner` (`wan/wan_animate2_runner.py`) | `animate` | `configs/wan22/wan_animate2_distill.json` |
| `wan2.2_s2v` | `WanS2VRunner` (`wan/wan_s2v_runner.py`) | `s2v` (audio) | `configs/wan22/wan_s2v.json` |
| `wan2.2_moe_vace` | `Wan22MoeVaceRunner` | `vace` | `configs/wan22_vace/` |
| `qwen_image` | `QwenImageRunner` (`lightx2v/models/runners/qwen_image/qwen_image_runner.py`) | `t2i`, `i2i` (una por arranque) | `configs/qwen_image/qwen_image_t2i_2512*.json`, `qwen_image_i2i_2511*.json`, `configs/offload/block/qwen_image_t2i_block.json` |
| `qwen_image_21` | `QwenImage21Runner` (`qwen_image_21/qwen_image_21_runner.py`) | imagen | `configs/qwen_image_21/` |
| `z_image` | `ZImageRunner` (`z_image/z_image_runner.py`) | `t2i`, `i2i` (multitarea) | `configs/z_image/z_image_turbo_t2i.json`, `_fp8.json`, `_offload.json`, `z_image_turbo_i2i.json` |
| `hunyuan_video_1.5` | `HunyuanVideo15Runner` (`hunyuan_video/hunyuan_video_15_runner.py`) | t2v/i2v | `configs/hunyuan_video_15/*.json`, subcarpetas `4090/`, `5090/`, `offload/`, `lightae/`, `quant/` |
| `flux2` | `Flux2Runner` (`flux2/flux2_runner.py`) | imagen (multitarea) | `configs/flux2/` |
| `ltx2`, `ltx2_5` | `LTX2Runner` (`ltx2/ltx2_runner.py`), `ltx2/ltx25_runner.py` | vídeo/audio (multitarea) | `configs/ltx2/` |

Otros registrados (fuera del foco): `seedvr2`, `relayvsr_x2/x4`, `swiftvr` (superresolución de vídeo), `infinitetalk`, `seko_talk*` (avatares hablantes), `longcat_image`, `longcat_video_avatar`, `ernie_image`, `hidream_o1_image`, `hunyuan_image3`, `bagel`, `minimax_h3*`, `taomate_h3`, `streamrender_h3`, `cosmos3`, `lingbot_*`, `matrix_game4`, `worldplay_*`, `worldmirror`, `depth_anything3`, `hunyuan3d`, `dreamzero`, `fastwam`, `realtimewam`, `motus`, `neopp`, `yingmusic`, `yue2`, `seedvc`, `tbdub`, `wan_dancer`, `wan21_edenlive*`, `wan22_edenlive*`.

**HunyuanVideo (1.0) no está registrado**; solo `hunyuan_video_1.5`.

Parámetros por petición frente a parámetros de arranque (`lightx2v/models/runners/request_args.py`): por petición solo se aceptan `seed`, `save_result_path`, `prompt`, `negative_prompt`, `size` (`[alto, ancho]`), `num_frames` (vídeo), `aspect_ratio` (imagen) y entradas del modelo (`image_path`, `last_frame_path`, `audio_path`…). **`infer_steps`, `sample_guide_scale`, `sample_shift`, `enable_cfg`, cuantización, offload, atención y caché son de arranque** (JSON de `--config_json`); los valores por defecto de petición van en `"request_defaults"` (`lightx2v/utils/set_config.py`, `merge_config`). Cambiar pasos o CFG exige reiniciar el proceso.

Variables de entorno de precisión (`lightx2v/utils/envs.py`, `scripts/base/base.sh`): `DTYPE` (`BF16` por defecto, o `FP16`), `SENSITIVE_LAYER_DTYPE` (`None` o `FP32`), `LORA_DTYPE`. `scripts/base/base.sh` además fija `PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True` y `TOKENIZERS_PARALLELISM=false`.

---

## 3. Cuantización

### 3.1 Esquemas registrados (`dit_quant_scheme`)

Registro: `MM_WEIGHT_REGISTER` en `lightx2v/common/ops/mm/mm_weight.py`. Lista blanca para DiT en `BaseTransformerModel._check_dit_quantized` (`lightx2v/models/networks/base_model.py`).

| Esquema | Clase (mm_weight.py) | Pesos / activaciones | Kernel | Requisito |
| --- | --- | --- | --- | --- |
| `Default` | `MMWeight` | BF16/FP16 (según `DTYPE`) | `torch` | Ninguno |
| `fp8-vllm` | `MMWeightWfp8channelAfp8channeldynamicVllm` | FP8 e4m3 por canal / FP8 dinámico por token | `torch.ops._C.cutlass_scaled_mm` (vLLM) | vLLM instalado. Valida `torch.float8_e4m3fn`. |
| `int8-vllm` | `MMWeightWint8channelAint8channeldynamicVllm` | INT8 por canal / INT8 dinámico | vLLM | vLLM |
| `fp8-sgl` / `int8-sgl` | `MMWeightWfp8channelAfp8channeldynamicSgl` / `...Wint8...SglActVllm` | idem | `sgl-kernel` (`lightx2v/common/ops/mm/sgl_kernel.py`) | `sgl-kernel` (sin wheel Windows conocido en el repo) |
| `fp8-q8f` / `int8-q8f` | `MMWeightWfp8channelAfp8channeldynamicQ8F` / `...Wint8...Q8F` | idem | `q8_kernels.functional.linear` (`fp8_linear`/`q8_linear`); cuantización de activación con vLLM o, si falta, Triton (`fp8_quantize_triton`) | q8_kernels (doc: "RTX 40 series, L40S") |
| `fp8-triton` / `int8-triton` | `MMWeightWfp8channelAfp8channeldynamicTriton` / `...Wint8...Triton` | idem | Triton propio (`lightx2v/common/ops/mm/triton_kernels.py`) | Triton (`triton-windows` en Windows según la guía) |
| `fp8-torchao` / `int8-torchao` | `MMWeightWfp8channelAfp8channeldynamicTorchao` / `...Wint8...Torchao` | idem | torchao | torchao |
| `fp8-pertensor` | `MMWeightWfp8tensorAfp8tensordynamic` | FP8 por tensor | — | Ruta de carga especial (incompatible con NUMA) |
| `fp8-b128-deepgemm` | `MMWeightWfp8block128Afp8channelgroup128dynamicDeepgemmActSgl` | FP8 por bloque 128 / grupo 128 | DeepGEMM | Hopper (doc) |
| `fp8-f16-accum` / `fp8-f32-accum` | `MMWeightWfp8channelAfp8channelF16Accum` / `...F32Accum` | FP8 con acumulación FP16/FP32 | `lightx2v_kernel_nvidia` (`lightx2v/common/ops/mm/fp8_f16_accum.py`) | "SM90 or SM120 is required" (`fp8_f16_accum.py`). Checkpoints propios (perfil `h3-fp8-f16-accum`, pensado para MiniMax-H3). |
| `int8-convrot` | `MMWeightWint8ConvRot` | INT8 con rotación | `comfy_kitchen.int8_linear` | Ruta caliente solo sm_120 (`projection_group.py`, `fused_gelu_linear.py` comprueban `get_device_capability == (12, 0)`). Formato **solo LightX2V** (el conversor rechaza `--comfyui_mode`). |
| `nvfp4` / `nvfp4-split-n-workaround` | `MMWeightWnvfp4Anvfp4dynamic` | FP4 E2M1, grupo 16, escala FP8 e4m3 + escala global | `cutlass_scaled_nvfp4_mm` de `lightx2v_kernel_nvidia` | Compilar `lightx2v_kernel/nvidia` para `120a` |
| `mxfp4`, `mxfp6-mxfp8`, `mxfp8` | `MMWeightWmxfp4Amxfp4dynamic`, etc. | MX (grupo 1×32, escala E8M0) | `lightx2v_kernel_nvidia` | sm_120a |
| `int4-g128-marlin` | `MMWeightWint4group128Marlin` | INT4 grupo 128 / FP16 | Marlin | (doc) A100/RTX 30/40, H200 |
| `gguf-Q8_0` … `gguf-Q3_K_S`, `gguf-BF16` | `MMWeightGGUFTemplate` y subclases | GGUF | **Descuantiza y usa `torch.nn.functional.linear`** (`MMWeightGGUFTemplate.apply`) | `gguf`. **No admite offload por bloque** (`assert not self.create_cuda_buffer, "GGUF Unsupported offload block"` en `MMWeightGGUFTemplate.load`); el ejemplo `configs/quantization/gguf/wan_i2v_q4_k.json` usa `"offload_granularity": "model"`. |

Escalas: las clases FP8/INT8 usan `scale_force_fp32 = True`; la cuantización de activaciones es dinámica por token (`act_quant_fp8_perchannel_sym_vllm`, `_sgl`, `_torchao`, o Triton).

Requisitos de arquitectura según el código:
- `lightx2v_kernel/nvidia/CMakeLists.txt`: `LIGHTX2V_GPU_ARCH` solo admite `90a` (Hopper) o `120a` (Blackwell consumo, por defecto). En `120a` se compilan `nvfp4_scaled_mm_kernels_sm120.cu`, `nvfp4_quant_kernels_sm120.cu`, `mxfp4/6/8_*_sm120.cu`, `fp8_conv3d_kernels_sm120.cu`. **No hay objetivo `100a`** (B200) ni `89` (Ada). La RTX 5070 Ti es de la familia sm_120, la misma que la RTX 5090 para la que están escritos los ejemplos.
- La tabla de `docs/EN/source/method_tutorials/quantization.md` (doc) da hardware orientativo: `fp8-vllm`/`fp8-sgl` "H100/H200/H800, RTX 40 series"; `fp8-q8f`/`int8-q8f` "RTX 40 series, L40S"; `fp8-f16-accum` "RTX 5090 (SM120)". FP8 en tensor cores requiere sm_89 o superior; INT8 funciona desde Ampere.
- Atención SageAttention 2 en sm_120 tiene ruta propia (`lightx2v/common/ops/attn/sage_attn.py`, función que comprueba `get_device_capability(device) == (12, 0)`).

### 3.2 Codificadores cuantizados

- T5 (umT5-XXL) de Wan: `t5_quantized`, `t5_quant_scheme` (p. ej. `fp8-q8f`, `fp8-sgl`, `int8-torchao`), `t5_quantized_ckpt`. Si no se da ruta, busca `models_t5_umt5-xxl-enc-{fp8|int8}.pth` (`WanRunner.load_text_encoder`, `lightx2v/models/runners/wan/wan_runner.py`, líneas ~349–383; `find_torch_model_path` en `lightx2v/utils/model_paths.py` mira subcarpetas `original/`, `fp8/`, `int8/`, `distill_models/`…).
- CLIP de Wan 2.1 I2V: `clip_quantized`, `clip_quant_scheme`, `clip_quantized_ckpt`; nombre por defecto `models_clip_open-clip-xlm-roberta-large-vit-huge-14-{fp8|int8}.pth` (mismo archivo, ~líneas 304–330). Implementaciones `fp8-triton`/`int8-triton` en `lightx2v/models/input_encoders/hf/wan/xlm_roberta/model.py`.
- Qwen2.5-VL (Qwen-Image): `qwen25vl_quantized` con `qwen25vl_quant_scheme == "int4"` obligatorio (`assert` en `lightx2v/models/input_encoders/hf/qwen25/qwen25_vlforconditionalgeneration.py`), checkpoint `qwen25vl_quantized_ckpt` cargado con `from_pretrained`. HunyuanVideo 1.5 usa `qwen25vl_quant_scheme: "fp8-q8f"` con su propio encoder (`configs/hunyuan_video_15/4090/hy15_t2v_480p_fp8.json`).
- Qwen3 (Z-Image): `qwen3_quantized`, `qwen3_quant_scheme: "int4"`, `qwen3_quantized_ckpt: "JunHowie/Qwen3-4B-GPTQ-Int4"` (`configs/z_image/z_image_turbo_t2i_offload.json`).

### 3.3 Herramientas de conversión

`tools/convert/converter.py` (documentado en `tools/convert/readme.md`). Parámetros clave: `--source`, `--output`, `--output_ext .safetensors|.pth`, `--model_type` (`wan_dit` por defecto, `wan_animate_dit`, `qwen_image_dit`, `qwen_image_21_dit`, `hunyuan_dit`, `wan_t5`, `wan_clip`, `h3`…), `--quantized`, `--linear_type int8|fp8|nvfp4|mxfp4|mxfp6|mxfp8|int8-convrot`, `--non_linear_dtype torch.bfloat16`, `--single_file` o `--save_by_block` (necesario para `lazy_load`), `--comfyui_mode`, `--full_quantized`, `--lora_path`/`--lora_strength` (fusionar LoRA), `--direction forward|backward` (LightX2V ↔ Diffusers), `--device cuda|cpu`. Cuantizadores en `tools/convert/quant/quant.py` (`QuantWeightINT8`, `QuantWeightFP8` con `qtorch.float_quantize`, `QuantWeightMxFP4`, etc.).

Formato de salida (`tools/convert/converter.py`, bucle de cuantización ~líneas 100–195):
- **Modo LightX2V (por defecto)**: escala **por canal** (`amax(dim=1)`), guardada como `<clave>.weight_scale` (`weights[key + "_scale"]`), más `_global_scale` para NVFP4 y `.convrot_groupsize` para ConvRot.
- **`--comfyui_mode`** (solo int8/fp8): escala **por tensor** (`w.abs().max()`), guardada como `<clave>.scale_weight`, y añade el marcador `scaled_fp8` (`torch.zeros(2, dtype=torch.float8_e4m3fn)`). Es el formato "scaled_fp8" heredado de ComfyUI. `--full_quantized` cuantiza también capas que el modo ComfyUI deja sin cuantizar.

Compatibilidad con ComfyUI:
- Los checkpoints FP8 **nativos de LightX2V** (escala por canal en `weight_scale`) **no** son el formato `scaled_fp8` de ComfyUI; para ComfyUI hay que convertir con `--comfyui_mode`. No verificado aquí si versiones recientes de ComfyUI leen el formato por canal.
- NVFP4/MXFP/INT8-ConvRot/fp8-f16-accum son formatos **solo LightX2V**.
- GGUF: LightX2V lee GGUF (`lightx2v/utils/ggml_tensor.py`, `load_gguf_sd_ckpt`), pero el repo no incluye conversor a GGUF y no documenta compatibilidad con los GGUF de ComfyUI-GGUF (no verificado).
- Carga de pesos del DiT: `BaseTransformerModel._load_safetensor_to_dict` (`base_model.py`) **no quita prefijos** del tipo `model.diffusion_model.`; solo `_load_lora_file` quita `diffusion_model.`, `transformer.`, `model.diffusion_model.` y renombra `lora_A/lora_B` a `lora_down/lora_up`. Consecuencia probable (no verificada): los LoRA en formato ComfyUI se cargan, pero un DiT "reempaquetado para ComfyUI" con prefijo puede no cargarse sin convertir.

---

## 4. Offloading

### 4.1 Parámetros de config

| Clave | Por defecto | Dónde se lee | Efecto |
| --- | --- | --- | --- |
| `cpu_offload` | `false` | `BaseTransformerModel.__init__` (`base_model.py`) | Activa offload del DiT. |
| `offload_granularity` | `"block"` | `base_model.py`; `WanOffloadTransformerInfer.__init__` (`lightx2v/models/networks/wan/infer/offload/transformer_infer.py`) | `"block"`, `"phase"` o `"model"`. |
| `lazy_load` | `false` | `base_model.py`, `default_runner.py` | Lectura de bloques desde disco a búferes de RAM (exige `cpu_offload`, assert en `DefaultRunner.init_modules`). Requiere pesos guardados por bloque (`--save_by_block`). |
| `num_disk_workers` | `4` | `WanOffloadTransformerInfer.__init__` → `WeightAsyncStreamManager.init_lazy_load` | Hilos de lectura de disco (`ThreadPoolExecutor`). |
| `unload_modules` | `false` | `DefaultRunner.init_modules`, `end_run`, `run_vae_decoder` | Carga DiT/VAE por petición y los libera al terminar (menos RAM residente, más tiempo de carga). Incompatible con warmup. |
| `t5_cpu_offload` | = `cpu_offload` | `WanRunner.load_text_encoder` | T5 en CPU. |
| `clip_cpu_offload` | = `cpu_offload` | `WanRunner.load_image_encoder` | CLIP en CPU. |
| `vae_cpu_offload` | = `cpu_offload` | `WanRunner.load_vae_encoder/decoder` | VAE en CPU. |
| `qwen25vl_cpu_offload` | = `cpu_offload` | `qwen25_vlforconditionalgeneration.py` | Qwen2.5-VL en CPU. |
| `t5_lazy_load` | `false` | `WanRunner.load_text_encoder` | Carga diferida de T5. |
| `offload_resident_blocks` | (ausente) | `WanOffloadTransformerInfer`; `lightx2v/common/offload/resident.py` (`ResidentBlocks`, `uniform_resident_indices`) | N bloques fijos en GPU repartidos uniformemente; usa `EventSlotWeightAsyncStreamManager`. Solo con offload `block`, CUDA/NPU, sin `lazy_load`, sin LoRA, sin caché de características, sin resolución variable, sin CUDA graphs (`validate_residency_config`). |
| `cpu_offload_block_contiguous`, `offload_use_block_slab` | `false` | `lightx2v/common/offload/block_loader.py`, `block_slab.py` | Disposición contigua de bloques en RAM y dos "slots" en GPU (`ContiguousBlockTransfer`). |
| `cpu_weight_store` | (ausente) | `lightx2v/common/offload/cpu_weight_store.py` | Almacén de pesos en RAM compartida entre procesos. **Solo Linux** (`sys.platform != "linux"` → error) y solo Wan2.1 T2V, Wan2.2 MoE I2V y MiniMax-H3. |
| `cpu_offload_numa`, `shared_cpu_weights`, `shared_cpu_weight_*` | `false` | `numa_weights.py`, `shared_pinned_arena.py` | Arenas NUMA / System V IPC. Servidores Linux; irrelevante en un Ryzen de escritorio. |
| `clean_cuda_cache` | `false` | `lightx2v/models/networks/wan/infer/transformer_infer.py` | Vacía la caché CUDA entre fases. |
| `use_tiling_vae` | `false` | `WanRunner.load_vae_*` | Tiling del VAE. |

### 4.2 Mecanismo (código)

- **Doble búfer en GPU con streams**: `WeightAsyncStreamManager` (`lightx2v/common/offload/manager.py`) crea `cuda_load_stream` y `compute_stream` (prioridad 1 con PyTorch ≥ 2.7). `prefetch_weights` copia el bloque `i+1` al búfer 1 en el stream de carga mientras se calcula el bloque `i`; `swap_blocks` sincroniza ambos streams e intercambia búferes.
- **Granularidad block**: `register_offload_buffers` (`lightx2v/models/networks/wan/weights/transformer_weights.py`) crea **2 bloques** búfer en GPU (`offload_blocks_num = 2`). VRAM de pesos del DiT ≈ pesos fuera de bloques (embeddings, cabeza) + 2 × tamaño de un bloque.
- **Granularidad phase**: un bloque se divide en `compute_phases` = `WanSelfAttention`, `WanCrossAttention`, `WanFFN` (mismo archivo, clase `WanTransformerAttentionBlock`); en GPU vive solo el juego de fases de un bloque y se precarga fase a fase (`prefetch_phase`, `swap_phases`). Menos VRAM que `block`, más sincronizaciones.
- **Granularidad model**: todo el DiT pasa a GPU al inicio de la inferencia y vuelve a CPU al final (`lightx2v/models/networks/wan/model.py`, ramas `offload_granularity == "model"` en `step_index == 0` y en el último paso). Solo ahorra VRAM mientras corren encoders/VAE.
- **Lazy load (disco → RAM → VRAM)**: con `lazy_load`, además hay **2 búferes de bloque en RAM** (`offload_block_cpu_buffers`); `start_prefetch_block` lanza la lectura de disco del bloque siguiente en el `ThreadPoolExecutor` y `swap_cpu_buffers` espera los futuros (`manager.py`). La RAM residente del DiT baja a ~2 bloques, a cambio de depender del ancho de banda del SSD.
- Estimación de bloques residentes: `tools/estimate_offload_residency.py` mide cómputo y transferencia de un bloque y propone `offload_resident_blocks = num_blocks - floor(num_blocks * compute_ms / transfer_ms)` (`estimate_resident_count`).

### 4.3 VRAM/RAM que se deduce (estimación, no medida)

- VRAM ≈ (pesos no-bloque) + 2 bloques (o 1 juego de fases) + activaciones (dependen de resolución, nº de frames y backend de atención; el offload no las reduce, lo dice `docs/EN/source/method_tutorials/offload.md`) + encoders/VAE que no estén en CPU.
- RAM ≈ DiT completo en memoria fijada (pinned) si no hay `lazy_load` + T5/CLIP si están en CPU + búferes. Cálculo aritmético orientativo: un DiT de 14 B parámetros ocupa del orden de 14 GB en FP8/INT8 y del orden de 28 GB en BF16; con 32 GB de RAM, **BF16 de 14B sin lazy_load no cabe** razonablemente, FP8 va justo si T5 también está en RAM.
- Cifras publicadas por el repo (doc, `docs/EN/source/getting_started/benchmark_source.md`, sección RTX 4090, marcadas por el propio documento como "historical measurements"): Wan2.1-I2V-14B 480P, 81 frames, config `configs/bench/wan_i2v_fp8_offload.json` (FP8 `fp8-sgl`, offload block, T5 en CPU, tiling VAE): **12 GB** de GPU con `SENSITIVE_LAYER_DTYPE=BF16` ("LightX2V_6": 630 s a 40 pasos; "LightX2V_6-Distill": 63 s) y 16 GB con sensibles en FP32; en 720P, 18 GB y 23 GB respectivamente. Entorno de esa medida: Python 3.9.16, PyTorch 2.5.1+cu124, SageAttention 2.1.0, vLLM 0.6.6, sgl-kernel 0.0.5. No se publica RAM.

---

## 5. Cachés de características

Selección por `feature_caching` (por defecto `"NoCaching"`) en `WanModel._init_infer_class` (`lightx2v/models/networks/wan/model.py`). Clases en `lightx2v/models/networks/wan/infer/feature_caching/transformer_infer.py` (todas heredan de `WanOffloadTransformerInfer`, por lo que se combinan con offload, pero **no** con `offload_resident_blocks`). También hay cachés en `flux2`, `hunyuan_video`, `minimax_h3`, `qwen_image`, `z_image` (carpetas `infer/feature_caching/`).

| Valor | Clase | Parámetros (config de ejemplo) |
| --- | --- | --- |
| `Tea` | `WanTransformerInferTeaCaching` | `teacache_thresh` (0.26 por defecto en código), `use_ret_steps` (`true`: coeficientes `[0]`, 5 pasos de calentamiento; `false`: coeficientes `[1]`), `coefficients` (2 polinomios de 5 términos; calibrados por modelo/resolución). `configs/caching/teacache/wan_i2v_tea_480p.json`, `wan_i2v_tea_720p.json`, `wan_t2v_1_3b_tea_480p.json`, `wan_ti2v_tea_720p.json`. |
| `Mag` | `WanTransformerInferMagCaching` | `magcache_calibration` (`true` para calibrar), `magcache_thresh` (0.12 en el ejemplo), `magcache_K` (4), `magcache_retention_ratio` (0.2), `magcache_ratios` (2 listas, una por paso para cond/uncond). `configs/caching/magcache/wan_t2v_mag_1_3b.json`, `wan_i2v_mag_480p.json`, `*_calibration*.json`; scripts `scripts/cache/run_wan_*_mag_calibration.sh`. |
| `Ada` | `WanTransformerInferAdaCaching` (+ `AdaArgs`) | Sin parámetros en el ejemplo. `configs/caching/adacache/wan_t2v_ada.json`. |
| `Custom` | `WanTransformerInferCustomCaching` | Igual que Tea (`coefficients`, `teacache_thresh`, `use_ret_steps`) + Taylor. `configs/caching/custom/*.json`. |
| `TaylorSeer` | `WanTransformerInferTaylorCaching` | Sin parámetros en el ejemplo. `configs/caching/taylorseer/wan_t2v_taylorseer.json`. |
| `FirstBlock` | `WanTransformerInferFirstBlock` | `residual_diff_threshold` (0.02), `downsample_factor` (2). |
| `DualBlock` | `WanTransformerInferDualBlock` | `residual_diff_threshold` (0.03), `downsample_factor` (2). |
| `DynamicBlock` | `WanTransformerInferDynamicBlock` | `residual_diff_threshold` (0.003), `downsample_factor` (2). |

Nota práctica: los ejemplos de caché usan 40–50 pasos; con modelos destilados a 4 pasos el beneficio esperable es mínimo (inferencia, no medido). Los coeficientes son específicos de modelo y número de pasos.

---

## 6. Atención

Selección por config, por capa: Wan usa `self_attn_1_type`, `cross_attn_1_type` y `cross_attn_2_type` (este último solo en I2V/FLF2V de Wan2.1 y Animate); Qwen-Image, Z-Image y HunyuanVideo 1.5 usan `attn_type`. Lectura en `lightx2v/models/networks/wan/weights/transformer_weights.py` (`ATTN_WEIGHT_REGISTER[self.config["self_attn_1_type"]]`, se accede con `[]`: **la clave es obligatoria**, no hay valor por defecto en ese punto).

Backends registrados (`lightx2v/common/ops/attn/`): `flash_attn2`, `flash_attn2_varlen`, `flash_attn3`, `flash_attn3_paged`, `flash_attn4` (`flash_attn.py`), `sage_attn2`, `sage_attn2_k_int8_v_fp8`, `sage_attn3`, `spas_sage_attn2`, `spas_sage_attn3` (`sage_attn.py`), `torch_sdpa`, `torch_sdpa_varlen`, `torch_sdpa_mps`, `radial_attn`, `nbhd_attn`, `nbhd_attn_flashinfer`, `sparge_attn`, `svg_attn`, `svg2_attn`, `draft_attn`, `flex_attn`, `sol_attn`, `general_sparse_attn`, `dynamic_sparse_attn`, `rainfusion_attn`, `ring`, `ulysses`, `spas_flash_attn4`.

Requisitos que se deducen:
- `flash_attn3`: interfaz Hopper (`flash_attn_interface`); la guía la presenta "for Hopper architecture GPUs" (`docs/EN/source/getting_started/quickstart.md`). **Muchos JSON de ejemplo usan `flash_attn3`: en una 5070 Ti hay que cambiarlo.**
- `sage_attn2`: paquete `sageattention`; el Dockerfile compila con `CUDA_ARCHITECTURES="8.0,8.6,8.9,9.0,12.0"`; hay ruta específica sm_120 en `sage_attn.py`. La guía Windows recomienda wheels de terceros (`woct0rdho/SageAttention`, `sdbds/SageAttention-for-windows`).
- `sage_attn3`: `sageattn3.sageattn3_blackwell` (compilado desde `SageAttention-1104/sageattention3_blackwell` en `dockerfiles/Dockerfile_cu130`); usado en `configs/distill/wan22/wan_moe_i2v_distill_5090.json`. Sin wheel Windows en el repo.
- `radial_attn`, `nbhd_attn`: usan MagiAttention (`magi_attention.functional.flex_flash_attn_func`), que el Dockerfile compila solo para `TORCH_CUDA_ARCH_LIST="9.0"`. En la práctica, Hopper.
- `sparge_attn`: `spas_sage_attn`; el Dockerfile tiene la compilación sm_120 comentada (`# RUN cd SpargeAttn && TORCH_CUDA_ARCH_LIST="12.0"`).
- `sol_attn`: ruta "compile once" para sm_120 (`sol_attn_sm120_compile_once.py`), entorno Docker propio (`dockerfiles/Dockerfile_5090_cu130_sol_attn`).
- `torch_sdpa`: siempre disponible; es el que usa `configs/offload/block/wan_t2v_14b_store.json`.

Recomendación para Windows + Blackwell: `sage_attn2` si hay wheel compatible con la versión exacta de Python/PyTorch/CUDA; si no, `torch_sdpa` (o `flash_attn2` si hay wheel). No usar `flash_attn3`, `radial_attn` ni `sage_attn3` sin compilar y probar.

---

## 7. VAE / TAE

- Wan 2.1: `Wan2.1_VAE.pth` (`WanRunner.__init__`: `self.vae_name = config.get("vae_name", "Wan2.1_VAE.pth")`), TAE `taew2_1.pth` (`self.tiny_vae_name`). Wan 2.2 TI2V: `Wan2.2_VAE.pth` y `taew2_2.pth` (`Wan22DenseRunner`, `wan_runner.py` ~línea 1295).
- Claves: `vae_path`, `tae_path`, `use_tae` (sustituye el decodificador por el TAE; `load_tiny_vae_decoder`), `tae_decoder_path` (decodificador TAE alternativo, p. ej. LightTAE), `tae_dtype` (BF16 por defecto), `use_tiling_vae`, `vae_cpu_offload`, `vae_dtype`, `vae_weight_dtype`, `vae_use_compile`, `use_lightvae` (`WanRunner.load_vae_encoder/load_vae_decoder`).
- **LightVAE para Wan2.1**: dentro de la misma clase VAE (`lightx2v/models/video_encoders/hf/wan/vae.py`, constructor ~línea 918): `use_lightvae=True` fija `pruning_rate = 0.75` (canales podados). El checkpoint correspondiente se descarga de `lightx2v/Autoencoders` en Hugging Face (enlace del README); el nombre exacto de archivo no aparece en los configs.
- **LightVAE Wan2.2**: `vae_type` = `wan2.2` | `mg_lightvae` (`MG-LightVAE.pth`, poda 0.5) | `mg_lightvae_v2` (`MG-LightVAE_v2.pth`, poda 0.75); `lightvae_pruning_rate`, `lightvae_encoder_vae_pth` (`Wan22DenseRunner._resolve_wan22_vae_paths`). Existe además `WanLightVAEDecoder` (`lightx2v/models/video_encoders/hf/wan/lightvae.py`) que requiere el paquete pip `lightvae` (no listado en dependencias).
- **LightTAE**: archivos `lighttaew2_1.safetensors`, `lighttaew2_2.safetensors`, `lighttaehy1_5.safetensors` referenciados en configs (`configs/realtime_video/*lighttae*`, `configs/edenlive/*`, `configs/matrix_game4/*lighttae*`) y en el README. Implementación TAE en `lightx2v/models/video_encoders/hf/tae.py` y `lightx2v/models/video_encoders/hf/wan/vae_tiny.py`.
- Calidad: `docs/EN/source/deploy_guides/for_low_resource.md` (doc) advierte del "Tiny VAE's quality tradeoff".
- `setup_vae.py`: script `setuptools` alternativo que instala el paquete `lightx2v` (versión "1.0.0", distinta de la `0.5.0` del `pyproject.toml`) con dependencias mínimas (`torch>=2.0.0`, `numpy`, `einops`, `loguru`) y extra `full`. Pensado para reutilizar los VAE como librería; no aísla módulos (empaqueta todo `lightx2v.*`), así que importar otras partes fallará sin dependencias.

---

## 8. Modelos destilados / pocos pasos

- Planificador: `distill_method: "dmd2"` → `WanStepDistillScheduler` (`lightx2v/models/schedulers/wan/step_distill/`), modelo `WanDistillModel` (`lightx2v/models/networks/wan/distill_model.py`; selección en `get_wan_model_class`, `wan_runner.py`). Claves: `infer_steps: 4`, `denoising_step_list: [1000, 750, 500, 250]`, `sample_shift: 5`, `enable_cfg: false` (CFG destilado). La doc pide no tocarlas (`docs/EN/source/method_tutorials/step_distill.md`).
- Dos formas de carga:
  1. **Modelo destilado completo** (BF16/FP8/INT8): `configs/distill/wan21/wan_i2v_distill_model_4step_cfg.json`, `wan_i2v_distill_fp8_4step_cfg.json`, `wan_i2v_distill_int8_4step_cfg.json`; HF `lightx2v/Wan2.1-Distill-Models`, `lightx2v/Wan2.2-Distill-Models`, `lightx2v/Wan-NVFP4`, `lightx2v/LightWan2.2-A14B`.
  2. **LoRA de destilación** sobre el modelo base: `lora_configs: [{"path": ..., "strength": 1.0}]` (`configs/distill/wan21/wan_*_distill_lora_4step_cfg.json`); HF `lightx2v/Wan2.1-Distill-Loras`, `lightx2v/Wan2.2-Distill-Loras`.
- `lora_mode`: `merge` (por defecto: fusión estática al cargar; en Wan el modelo se inicializa vacío y se fusiona, `WanModel._should_init_empty_model`), `separate` (rama LoRA aparte; permite cambiar LoRA por petición en el servidor), `consumer` (solo MiniMax-H3). Fuente: `docs/EN/source/deploy_guides/lora_deploy.md` y `lightx2v/server/services/inference/worker.py` (`switch_lora` exige `separate`/`consumer`).
- **Incoherencia a vigilar**: la doc dice que la fusión estática de Wan "cannot be combined with `dit_quantized` or `lazy_load`" (`lora_deploy.md`, línea ~97), pero `configs/distill/wan_i2v_distill_lora_4step_cfg_4090.json` combina `lora_configs` con `dit_quantized: true` (`fp8-q8f`). Recomendación: usar el **modelo destilado ya cuantizado** en vez de LoRA + DiT cuantizado.
- Wan2.2 MoE destilado: `configs/distill/wan22/wan_moe_i2v_distill_4090.json` (`fp8-q8f`, `sage_attn2`, offload block, 720×1280, `boundary_step_index: 2`) y `..._5090.json` (`int8-q8f`, `sage_attn3`).
- Qwen-Image: Lightning a 8 pasos (`configs/qwen_image/qwen_image_t2i_2512_distill.json` con LoRA; `..._distill_fp8.json` con DiT FP8 `fp8-sgl`). Z-Image Turbo: 9 pasos (`configs/z_image/*`).
- Velocidad: la doc afirma "approximately 20-24x" (`step_distill.md`); la tabla RTX 4090 del benchmark muestra 630 s → 63 s (sección 4.3).

---

## 9. Codificadores

| Codificador | Modelo | Offload | Cuantización | Archivo |
| --- | --- | --- | --- | --- |
| T5 umT5-XXL (Wan) | `models_t5_umt5-xxl-enc-bf16.pth` / `-fp8.pth` / `-int8.pth` | `t5_cpu_offload` (por defecto = `cpu_offload`), `t5_lazy_load` | `t5_quantized`, `t5_quant_scheme`, `t5_quantized_ckpt` | `lightx2v/models/input_encoders/hf/wan/t5/model.py`; carga en `WanRunner.load_text_encoder` |
| CLIP xlm-roberta ViT-H/14 (Wan2.1 I2V) | `models_clip_open-clip-xlm-roberta-large-vit-huge-14-*.pth` | `clip_cpu_offload` | `clip_quantized`, `clip_quant_scheme` (`fp8-triton`/`int8-triton` en el propio modelo), `clip_quantized_ckpt` | `lightx2v/models/input_encoders/hf/wan/xlm_roberta/model.py`; `use_image_encoder` lo desactiva (Wan2.2) |
| Qwen2.5-VL (Qwen-Image) | `text_encoder/` del modelo | `qwen25vl_cpu_offload` | `qwen25vl_quantized` + `qwen25vl_quant_scheme: "int4"` | `lightx2v/models/input_encoders/hf/qwen25/qwen25_vlforconditionalgeneration.py` |
| Qwen3-4B (Z-Image) | — | `qwen3_cpu_offload` | `qwen3_quantized` (`int4`, GPTQ) | `lightx2v/models/input_encoders/hf/z_image/` |
| Qwen2.5-VL + ByT5 (HunyuanVideo 1.5) | — | `qwen25vl_cpu_offload`, `byt5_cpu_offload` | `qwen25vl_quant_scheme: "fp8-q8f"` | `lightx2v/models/input_encoders/hf/hunyuan15/` |

Precarga de pesos para encoders (servicio Qwen-Image): `docs/EN/source/deploy_guides/qwen_image_encoder.md` (no analizado en detalle).

---

## 10. Servidor / API local (para el adaptador cliente)

### 10.1 Arranque

- Punto de entrada: `python -m lightx2v.server` → `lightx2v/server/__main__.py` (`main`) → `lightx2v/server/main.py` (`run_server`).
- Argumentos (`__main__.py`): `--model_path` (obligatorio), `--model_cls` (obligatorio), `--config_json` (obligatorio), `--task`, `--model-variant`, `--lora_dir`, `--host` (**por defecto `0.0.0.0`**), `--port` (**por defecto `8000`**), `--metric_port` (si se omite, `LIGHTX2V_METRIC_PORT` o **8001**), `--max_queue_size` (por defecto 10; cuenta pendientes + en proceso).
- Variables de entorno (`lightx2v/server/config.py`, `ServerConfig.from_env`): `LIGHTX2V_HOST`, `LIGHTX2V_PORT`, `LIGHTX2V_MAX_QUEUE_SIZE`, `LIGHTX2V_CACHE_DIR` (por defecto `<repo>/save_results/server_cache`), `LIGHTX2V_RESULT_PNG_KEEP_COUNT` (imágenes en memoria conservadas, 50; `task_manager.py`). `task_timeout` (300) y `max_upload_size` (500 MB) **están definidos pero no se usan** en el código del servidor (grep sin usos).
- Uvicorn: `uvicorn.run(app, host=server_config.host, port=server_config.port, log_level="info")` (`main.py`). Métricas Prometheus: `prometheus_client.start_http_server(self.port)` (`lightx2v/server/metrics/metrics.py`), sin dirección → **todas las interfaces**.
- Multi-GPU: `torchrun --nproc_per_node N -m lightx2v.server`; solo rank 0 sirve HTTP (`main.py`). Irrelevante con una GPU.
- El modelo se carga **al arrancar** (`TorchrunInferenceWorker.init` → `build_runner`, `lightx2v/server/services/inference/worker.py`); el servidor no responde hasta terminar la carga. El plugin ComfyUI detecta "listo" consultando `GET /v1/service/metadata` (`manager.py`, `_wait_ready`).
- **Autenticación: ninguna.** No hay middleware de auth ni CORS (`lightx2v/server/api/server.py`, `ApiServer._setup_routes`; grep de `auth|jwt|api_key|CORSMiddleware` en `lightx2v/server` sin resultados). `PyJWT` figura en dependencias pero no se importa en el código Python.
- OpenAPI: FastAPI por defecto expone `/docs` y `/openapi.json`; `GET /` redirige a `/docs`. El esquema de petición se genera dinámicamente según el modelo/tarea arrancados (`build_task_request` en `lightx2v/server/schema.py`), por lo que `/openapi.json` es la fuente fiable de campos. El plugin de ComfyUI lo usa así (`_task_payload` en `manager.py`).

### 10.2 Rutas (de `lightx2v/server/api/router.py`, `create_api_router`)

| Método y ruta | Handler (archivo) | Cuerpo / respuesta |
| --- | --- | --- |
| `GET /` | `redirect_to_docs` (`api/server.py`) | 307 a `/docs` |
| `GET /health` | `health_check` (`api/server.py`) | `{"status": "ok"}` |
| `POST /v1/tasks/` | `create_task` (`api/tasks/generation.py`) | JSON (modelo de petición dinámico) → `TaskResponse` |
| `POST /v1/tasks/form` | `create_task_form` (`api/tasks/generation.py`) | multipart; ficheros `image_file`, `last_frame_file`, `audio_file`, `video_file`, `state_file`, `action_file` (mapa `UPLOADS`) |
| `POST /v1/tasks/sync` | `create_image_task_sync` (`api/tasks/sync.py`) | Imagen síncrona; query `timeout_seconds` (600) y `poll_interval_seconds` (0.5); devuelve bytes `image/png|jpeg|webp` o recibo JSON si `presigned_url` |
| `POST /v1/tasks/video/` | `create_video_task` (`api/tasks/video.py`) | JSON; exige que la salida sea vídeo (si no, la tarea falla tras ejecutar) |
| `POST /v1/tasks/video/form` | `create_video_task_form` | multipart: `image_file`, `last_frame_file`, `audio_file` |
| `POST /v1/tasks/image/` | `create_image_task` (`api/tasks/image.py`) | JSON; exige salida imagen |
| `POST /v1/tasks/image/form` | `create_image_task_form` | multipart: `image_file` |
| `POST /v1/tasks/image/sync` | `create_image_task_sync` (vía `api/tasks/sync.py`) | igual que `/v1/tasks/sync` |
| `GET /v1/tasks/` | `list_tasks` (`api/tasks/common.py`) | dict `{task_id: estado}` |
| `GET /v1/tasks/queue/status` | `get_queue_status` | `{is_processing, current_task, pending_count, active_count, queue_size, queue_available}` |
| `GET /v1/tasks/{task_id}/status` | `get_task_status` | `{task_id, status, start_time, end_time, error, error_type, save_result_path}`; 404 si no existe |
| `GET /v1/tasks/{task_id}/result` | `get_task_result` | Descarga en streaming del fichero principal; 404 "Task not completed" si no está completada; 403 si el fichero está fuera de `<cache>/outputs` |
| `GET /v1/tasks/{task_id}/results` | `get_task_results` | `TaskResults {task_id, results: [{name, type, media_type, url}]}`; 409 si no completada |
| `GET /v1/tasks/{task_id}/results/{name}` | `download_task_result` | Bytes del artefacto; 410 si la imagen en memoria fue expulsada |
| `DELETE /v1/tasks/{task_id}` | `stop_task` | `StopTaskResponse {stop_status: "success"|"do_nothing"|"error", reason}` (siempre HTTP 200) |
| `DELETE /v1/tasks/all/running` | `stop_all_running_tasks` | idem |
| `GET /v1/service/status` | `get_service_status` (`api/service_routes.py`) | `{service_status: "busy"|"idle", current_task, active_tasks, pending_tasks, queue_size, total_tasks, completed_tasks, failed_tasks}` |
| `GET /v1/service/metadata` | `get_service_metadata` | `{nproc_per_node, model_cls, model_path}` (`DistributedInferenceService.server_metadata`) — **expone la ruta local del modelo** |
| `GET /v1/files/download/{file_path:path}` | `download_file` (`api/files.py`) | Streaming; protegido contra salir de `<cache>/outputs` (`resolve().relative_to`, 403) |
| `POST /v1/images/generations` | `create_openai_image_generation` (`api/openai_images.py`) | Solo si la tarea incluye `t2i`. Cuerpo `{prompt, model?, n=1, size?: "WxH", user?, response_format: "b64_json"}` + campos del modelo; devuelve `{created, data:[{b64_json}], output_format, size, usage}` |
| `POST /v1/images/edits` | `create_openai_image_edit` | Solo si hay `i2i` con `image_path`. multipart `image`/`image[]`, `mask`; `response_format` `url` (por defecto) o `b64_json` |

### 10.3 Cuerpo de petición (Wan I2V como ejemplo)

El modelo Pydantic se crea con `create_request_model` sobre la base `TaskRequest` (`lightx2v/server/schema.py`) y `ConfigDict(extra="forbid")`: **campos desconocidos → 422**. Campos:
- Comunes (`TaskRequest`): `task_id` (autogenerado si se omite; si se repite → 503 "already exists"), `image_mask_path`, `presigned_url`, `reuse`, `lora_name` (fichero dentro de `--lora_dir`; exige `lora_mode` `separate`), `lora_strength` (1.0), `reuse_prefix_segments`, `talk_objects`.
- Del modelo (`lightx2v/models/runners/request_args.py` + `wan/request_spec.py`): `prompt`, `negative_prompt`, `seed`, `save_result_path`, `size` (`[alto, ancho]`), `num_frames`, `image_path` (i2v/flf2v), `last_frame_path` (flf2v). En modelos multitarea (`wan2.2` TI2V, `z_image`, `flux2`, `ltx2`) se añade `task` como discriminador obligatorio; en monotarea **no** se debe enviar `task` (`docs/EN/source/deploy_guides/deploy_service.md`).
- Campos omitidos o `null` toman los `request_defaults` del JSON de arranque.
- `image_path` admite URL `http(s)` (el servidor la descarga con `httpx` y `verify=False`, `services/file_service.py`), base64 (data URL o base64 "desnudo", `server/media/base.py`, `MediaHandler.resolve_path`) o **ruta local del servidor**.

Ejemplo mínimo (de `scripts/server/post.py`, adaptado):
```json
POST http://127.0.0.1:8000/v1/tasks/video/
{"prompt": "...", "negative_prompt": "...", "seed": 42, "image_path": "data:image/png;base64,....", "save_result_path": "<id>.mp4"}
→ {"task_id": "...", "task_status": "pending", "save_result_path": "<id>.mp4"}
```

### 10.4 Estados y ciclo de vida

- `TaskStatus` (`lightx2v/server/task_manager.py`): `pending`, `processing`, `completed`, `failed`, `cancelled`.
- Cola: hilo único `_task_processing_loop` (`api/server.py`) que procesa en orden FIFO; `acquire_processing_lock` garantiza una tarea a la vez. Cola llena → **HTTP 503** "Task queue is full" (`submission._enqueue_task`).
- Historial en memoria (máx. 1000 tareas, `_cleanup_old_tasks`); se pierde al reiniciar.

### 10.5 Archivos de salida

- Directorio: `<LIGHTX2V_CACHE_DIR>/outputs` (`FileService.output_video_dir`); entradas subidas en `inputs/imgs` e `inputs/audios`.
- `save_result_path` relativo → dentro de `outputs`; sin `save_result_path` → `outputs/<uuid>/result.<ext>` (`GenerationService.prepare_task_data` y `TorchrunInferenceWorker.process_request`).
- **Riesgo**: `save_result_path` absoluto se usa tal cual (`FileService.get_output_path`) → un cliente puede escribir en cualquier ruta donde el proceso tenga permiso. El adaptador debe enviar siempre rutas relativas (como hace el plugin ComfyUI: `task_id + ".mp4"`).

### 10.6 Cancelación (importante)

- `DELETE /v1/tasks/{id}` llama a `TaskManager.cancel_task`: pone `stop_event` y estado `cancelled`. Una tarea **pendiente** se salta. Una tarea **en proceso** no se interrumpe: `GenerationService.generate_with_stop_event` solo mira `stop_event` antes y después de `submit_task_async`; el bucle de pasos del runner comprueba `self.stop_signal` (`BaseRunner.check_stop`, `lightx2v/models/runners/base_runner.py`, llamado en `DefaultRunner.run_segment`), pero **ningún código del servidor asigna `runner.stop_signal`** (grep). Resultado: la GPU sigue ocupada hasta que la tarea termina; el resultado se descarta (`complete_task` ignora tareas canceladas) y la siguiente espera.
- El plugin de ComfyUI lo documenta en un comentario: "A task's CANCELLED flag alone does NOT mean CUDA work has stopped." (`lightx2v_comfyui/lightx2v_comfy_server/manager.py`, `_cancel`), y tras un periodo de gracia **mata el grupo de procesos**.
- Para Nexus: cancelación "fuerte" = matar el proceso del servidor y relanzarlo (con el coste de recargar el modelo).

### 10.7 Recomendaciones para el adaptador (resumen)

1. Lanzar un proceso por modelo con `--host 127.0.0.1 --port <libre> --metric_port <libre> --max_queue_size 1` (patrón de `lightx2v_comfyui/lightx2v_comfy_server/service.py`, `ServerSettings.command`).
2. Esperar disponibilidad con `GET /v1/service/metadata` (o `/health`, que responde en cuanto uvicorn arranca, que es después de cargar el modelo).
3. Leer `/openapi.json` para validar campos antes de enviar.
4. Enviar `task_id` propio (permite reconsultar sin reenviar si se pierde la respuesta, como hace el plugin) y `save_result_path` relativo.
5. Sondear `GET /v1/tasks/{id}/status`; al `completed`, confirmar `GET /v1/service/status` en `idle` y descargar con `GET /v1/tasks/{id}/result`.
6. Imágenes de entrada en base64 o multipart; nunca URLs externas ni rutas locales arbitrarias.
7. Antes de cada inferencia, liberar la VRAM de ComfyUI (el plugin llama a `comfy.model_management.unload_all_models()` y `soft_empty_cache()`; `nodes.py`, `_unload_comfy`). En Nexus esto equivale a pedir a ComfyUI `POST /free` (API de ComfyUI, fuera de este repo) o no tener ambos motores con modelos cargados a la vez.
8. Cancelar = `DELETE` + si a los N segundos `service_status` sigue `busy`, matar el proceso.

---

## 11. Integración ComfyUI (`lightx2v_comfyui`)

- Nodos (`lightx2v_comfyui/lightx2v_comfy_server/nodes.py`, `NODE_CLASS_MAPPINGS`): `LightX2VServer` ("LightX2V Service": describe el servicio — ruta de LightX2V, modelo, config, tarea, GPU — y lo arranca bajo demanda), `LightX2VGenerateVideo`, `LightX2VGenerateVideoBatch`, `LightX2VSelectVideo`, `LightX2VRegenerateVideo` (solo H3), `LightX2VGenerateImage`, `LightX2VUpscaleVideo`.
- Rutas añadidas a ComfyUI bajo `/lightx2v/*` (`routes.py`, `register_routes`): `/gpus`, `/services`, `/services/release`, `/models`, `/files`, `/directories/resolve`, `/configs/resolve`, `/loras/resolve`, `/configs/content`, `/configs/save`. UI web en `lightx2v_comfyui/web/*.js`.
- Qué reutiliza: **nada del motor de ComfyUI**. No usa cargadores de modelos, samplers ni VAE de ComfyUI; lanza `python -m lightx2v.server` como subproceso (`service.py`, `ServerSettings.command`) y habla HTTP con él (`manager.py`, clase `Client`). Solo usa de ComfyUI `comfy.model_management` (descargar modelos, interrupciones) y `folder_paths` (directorio temporal), y los tipos `IMAGE`/`VIDEO`.
- Ejemplos: `lightx2v_comfyui/examples/qwen_t2i_workflow.json`, `qwen_i2i_workflow.json`, `relay_video_workflow.json` y varios H3. **No hay workflow de Wan** de ejemplo.
- **Solo Linux**: `manager.py` (`_claim_slot`) importa `fcntl`; `supervisor.py` usa `os.killpg`, `/proc` y `prctl`; el README solo documenta "Linux + CUDA" y Docker. En Windows no funcionaría sin portarlo.
- Licencia: no tiene LICENSE propio; queda bajo el Apache-2.0 de la raíz.
- Existe además un wrapper anterior en repositorio aparte, `ModelTC/ComfyUI-Lightx2vWrapper` (`docs/EN/source/deploy_guides/deploy_comfyui.md`), no incluido en este clon (no analizado).
- Lección para Nexus: el diseño del plugin (servicio aislado, una tarea, liberar ComfyUI antes, matar al cancelar, TTL de inactividad) es justo el patrón "motor aliado" que se busca; conviene replicarlo en TypeScript/Electron en lugar de usar el plugin.

---

## 12. Soporte Windows, CUDA/PyTorch y Blackwell

- Scripts: `scripts/win/run_wan_t2v.bat` (Wan2.1 T2V 1.3B, `configs/offload/block/wan_t2v_1_3b.json`) y `scripts/win/run_wan_i2v.bat` (Wan2.1 I2V, `configs/offload/disk/wan_i2v_phase_lazy_load_480p.json`). Usan `python -m lightx2v.infer` (CLI), no el servidor. Fijan `DTYPE=BF16`, `PROFILING_DEBUG_LEVEL=2`. No fijan `PYTORCH_CUDA_ALLOC_CONF` (el `.sh` sí).
- Guías: `docs/EN/source/getting_started/quickstart.md` (sección "Windows Environment Setup": solo Conda, ejemplo Python 3.12 + PyTorch 2.6 + CUDA 12.4, `flash-attn==2.7.2.post1`, wheels de SageAttention de terceros, `triton-windows`, `vllm-windows` de terceros, q8_kernels compilado) y `docs/EN/source/deploy_guides/deploy_local_windows.md` (requisitos orientativos "8GB+ VRAM", "16GB+ RAM"; paquete Gradio heredado descargable de Quark, con un `env/` específico para RTX 50).
- **`pip install -r requirements_win.txt`**: el archivo **no existe** en el repo (búsqueda sin resultados). Instalar con `requirements.txt` en Windows arrastra `sgl-kernel` (sin wheel Windows conocido) y dependencias de nube.
- No se encontraron wheels de LightX2V para Windows ni builds de `lightx2v_kernel/nvidia` para Windows (sus flags CMake `-Xcompiler -fPIC` son de GCC). Solo `lightx2v_kernel/intel_xpu` documenta un `.whl` `win_amd64`.
- Partes solo Linux en código: `cpu_weight_store` (comprobación explícita), NUMA/SysV, plugin ComfyUI. El resto no tiene comprobaciones de plataforma, pero **no hay evidencia de pruebas en Windows del servidor**.
- CUDA/PyTorch mínimos: `torch>=2.1` (pyproject), `torch>=2.7` para compilar `lightx2v_kernel`; los streams con prioridad requieren PyTorch ≥ 2.7 (`manager.py`). Blackwell sm_120 necesita, en general, PyTorch con CUDA ≥ 12.8 (conocimiento externo, no del repo; el repo usa `cu128` y `cu130` en Dockerfiles). La guía Windows de ejemplo (cu124) **no sirve para RTX 50**.
- Blackwell en el código: ruta SageAttention2 sm_120, `int8-convrot` con ruta caliente sm_120, `fp8-f16-accum` sm_120, NVFP4/MXFP sm_120a, Sol-Attn sm_120, configs `*_5090*.json`. Todo probado (si acaso) en RTX 5090 Linux; la 5070 Ti comparte arquitectura pero tiene 16 GB frente a 32 GB.

---

## 13. Tabla de técnicas para Nexus

Leyenda: **C** = reutilizable directamente en ComfyUI hoy (sin LightX2V); **N** = adaptable dentro de Nexus AI Engine (idea o pesos reutilizables, implementación propia o en otro motor); **L** = requiere el motor completo LightX2V; **X** = no aplicable o poco útil con 16 GB.

| Técnica | C | N | L | X | Limitaciones y riesgos |
| --- | --- | --- | --- | --- | --- |
| LoRA de destilación lightx2v (Wan 4 pasos) | Sí (los LoRA son safetensors estándar; ComfyUI los carga con su propio loader — conocimiento externo, no verificado aquí) | Sí | — | — | Parámetros fijos: 4 pasos, `denoising_step_list`, sin CFG. Licencia de los pesos no documentada en el repo. |
| Modelos destilados completos FP8 (`*_scaled_fp8_e4m3_lightx2v_*`) | Parcial: solo si se exportan con `--comfyui_mode` | Sí | Formato nativo por canal → L | — | Escala por canal ≠ `scaled_fp8` de ComfyUI. |
| Conversión FP8/INT8 (`tools/convert/converter.py`) | Sí (salida `--comfyui_mode`) | Sí (como herramienta offline) | — | — | Requiere el entorno de LightX2V (qtorch, comfy-kitchen); conversión de 14B en GPU de 16 GB: usar `--device cpu` (lento) o por bloques. |
| NVFP4 / MXFP4/6/8 | No | No (kernels propios) | Sí | — | Compilar `lightx2v_kernel/nvidia` para 120a con CUTLASS; sin soporte Windows documentado. Pesos `lightx2v/Wan-NVFP4` solo para LightX2V. Alto riesgo en Windows. |
| `int8-convrot` | No | No | Sí | — | Usa `comfy_kitchen.int8_linear`; formato LightX2V. |
| GGUF | Sí (vía ComfyUI-GGUF, externo) | — | Lee GGUF | Parcial | En LightX2V solo offload `model` (todo el DiT en VRAM durante el muestreo) y descuantización a BF16 por capa: poco ventajoso en 16 GB frente a FP8 + offload por bloque. |
| Offload por bloque/fase con doble búfer y streams | No (ComfyUI tiene su propia gestión) | Idea adaptable | Sí | — | Necesita RAM para el DiT entero (sin lazy_load). |
| Lazy load disco → RAM → VRAM | No | Idea | Sí | — | Pesos `--save_by_block`; depende de NVMe; incompatible con LoRA merge y residencia estática. |
| Bloques residentes (`offload_resident_blocks`) | No | Idea | Sí | — | Incompatible con caché, LoRA, lazy_load. |
| `cpu_weight_store`, NUMA, memoria compartida | — | — | — | Sí | Solo Linux / servidores. |
| TeaCache / MagCache / Ada / Taylor / FirstBlock… | Existen nodos equivalentes de terceros (externo, no verificado) | Coeficientes reutilizables | Sí (implementación) | — | Coeficientes ligados a modelo y nº de pasos; casi inútil con 4 pasos. |
| SageAttention 2 | Sí (ComfyUI la soporta con `--use-sage-attention`; externo) | Sí | — | — | Wheel Windows de terceros; versión exacta Python/PyTorch/CUDA. |
| FlashAttention 3, radial, nbhd (MagiAttention) | — | — | — | Sí | Hopper. |
| SageAttention 3 (FP4) | — | Posible | Sí | — | Compilación propia Blackwell; sin wheel Windows en el repo. |
| TAE / LightTAE / LightVAE | TAE: existen nodos de terceros (externo) | Pesos reutilizables si el decodificador es compatible | LightVAE (poda) y `lightvae` pip → L | — | Pérdida de calidad (doc). |
| VAE tiling | Sí (nativo ComfyUI) | Sí | — | — | — |
| T5/CLIP FP8 en CPU | Parcial (ComfyUI tiene sus propios T5 fp8) | Sí | Checkpoints `.pth` propios → L | — | Formato `.pth` LightX2V distinto de los de ComfyUI. |
| Servidor HTTP + cola | — | Sí (adaptador cliente) | Sí | — | Sin auth, cancelación débil, `0.0.0.0` por defecto, rutas absolutas en salida. |
| Plugin `lightx2v_comfyui` | No en Windows | Patrón de diseño | — | — | Solo Linux. |
| Paralelismo (TP/SP/CFG, disagg) | — | — | — | Sí | Una sola GPU. |
| Wan 14B BF16 sin offload | — | — | — | Sí | No cabe en 16 GB. |

---

## 14. Configuración inicial recomendada (16 GB VRAM + 32 GB RAM)

> **No verificada en hardware real.** Es un punto de partida deducido del código y de los ejemplos del repo; hay que medir VRAM/RAM pico antes de subir resolución o frames.

### 14.1 Entorno

- Python 3.12, PyTorch con CUDA 12.8 o superior (necesario para sm_120; fuera del repo), `DTYPE=BF16`, `SENSITIVE_LAYER_DTYPE=None`, `PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True`, `TOKENIZERS_PARALLELISM=false`.
- Instalación aislada (venv propio, **no** el de ComfyUI), instalando dependencias a mano en vez de `requirements.txt` (evitar `sgl-kernel`, `redis`, `alibabacloud…`, `aio-pika`, `asyncpg`, `aioboto3`, `tos`, `swanlab`). Comprobar que `import lightx2v` no exige esas dependencias en tiempo de importación (no verificado).
- Atención: `sage_attn2` si hay wheel Windows exacto; si no, `torch_sdpa`.
- Cuantización: `fp8-triton` (requiere `triton-windows`) como primera opción en Windows; `fp8-vllm`/`fp8-q8f` solo si se consiguen kernels compatibles con sm_120 en Windows.

### 14.2 Wan2.1 I2V 14B 480P destilado 4 pasos (servidor)

Base: `configs/distill/wan_i2v_distill_4step_cfg_4090.json` + `configs/bench/wan_i2v_fp8_offload.json`, cambiando atención y esquema:

```json
{
  "infer_steps": 4,
  "distill_method": "dmd2",
  "denoising_step_list": [1000, 750, 500, 250],
  "sample_shift": 5,
  "enable_cfg": false,
  "self_attn_1_type": "sage_attn2",
  "cross_attn_1_type": "sage_attn2",
  "cross_attn_2_type": "sage_attn2",
  "dit_quantized": true,
  "dit_quant_scheme": "fp8-triton",
  "dit_quantized_ckpt": "<ruta al DiT destilado FP8 (formato LightX2V)>",
  "t5_quantized": true,
  "t5_quant_scheme": "fp8-triton",
  "t5_quantized_ckpt": "<models_t5_umt5-xxl-enc-fp8.pth>",
  "clip_quantized": true,
  "clip_quant_scheme": "fp8-triton",
  "clip_quantized_ckpt": "<models_clip_open-clip-xlm-roberta-large-vit-huge-14-fp8.pth>",
  "cpu_offload": true,
  "offload_granularity": "block",
  "t5_cpu_offload": true,
  "clip_cpu_offload": false,
  "vae_cpu_offload": false,
  "use_tiling_vae": true,
  "request_defaults": {"num_frames": 81, "size": [480, 832]}
}
```

Arranque: `python -m lightx2v.server --model_cls wan2.1 --task i2v --model_path <dir Wan2.1-I2V-14B-480P> --config_json <json> --host 127.0.0.1 --port 8000 --metric_port 8001 --max_queue_size 1`.

Notas:
- `t5_quant_scheme: "fp8-triton"`: no verificado que el T5 de Wan acepte ese esquema (sí consta para CLIP en `xlm_roberta/model.py`); alternativa: `fp8-q8f` como en los ejemplos o T5 BF16 en CPU.
- Con 32 GB de RAM el DiT FP8 (~14 GB, estimación aritmética) + T5 en CPU + sistema operativo + ComfyUI van justos. Si hay presión de memoria: `lazy_load: true` + `offload_granularity: "phase"` + pesos `--save_by_block` (como `configs/offload/disk/wan_i2v_phase_lazy_load_480p.json`), o `unload_modules: true` (recarga por petición, más lenta), o `use_tae: true` con `taew2_1.pth`.
- Si falta VRAM: `offload_granularity: "phase"`, `clean_cuda_cache: true`, `clip_cpu_offload: true`, `vae_cpu_offload: true` (VAE en CPU será lento).
- Referencia del repo (no de este hardware): 12 GB de GPU en RTX 4090 con una config similar de 40 pasos (sección 4.3).

### 14.3 Otros puntos de partida

- Wan2.2 A14B MoE I2V destilado: `configs/distill/wan22/wan_moe_i2v_distill_4090.json` bajando `size` a `[480, 832]` y cambiando `fp8-q8f`→esquema disponible. Dos expertos de 14B: más RAM (estimación: el doble de pesos que Wan2.1) → **con 32 GB probablemente exige `lazy_load`**.
- Wan2.2 TI2V 5B: `configs/wan22/wan_ti2v_4090.json` (multitarea: `task` en cada petición).
- Qwen-Image 2512: `configs/offload/block/qwen_image_t2i_block.json` + Lightning 8 pasos FP8 (`qwen_image_t2i_2512_distill_fp8.json`, que usa `fp8-sgl` → cambiar esquema y `attn_type: "flash_attn3"` → `sage_attn2`/`torch_sdpa`); `qwen25vl_cpu_offload: true` o Qwen2.5-VL int4.
- Z-Image Turbo: `configs/z_image/z_image_turbo_t2i_offload.json` (`offload_granularity: "model"`, Qwen3 int4 GPTQ, DiT `fp8-sgl` → cambiar esquema y atención).

### 14.4 Qué cambia con 64 GB de RAM

- Se puede mantener el DiT FP8 completo en RAM fijada sin `lazy_load` y T5/CLIP en CPU a la vez; Wan2.2 MoE con ambos expertos en RAM pasa a ser plausible.
- Se pueden mantener dos procesos (p. ej. Wan y Qwen-Image) cargados en RAM y alternar la GPU entre ellos (VRAM no cambia: solo uno debe estar inferiendo a la vez).
- `unload_modules` deja de ser necesario. La VRAM sigue mandando sobre resolución y nº de frames.

---

## 15. Licencias

- Repositorio: **Apache-2.0** (`LICENSE` en la raíz; `pyproject.toml`: `license = "Apache-2.0"`; badge del README).
- `lightx2v_kernel/nvidia/LICENSE`: Apache-2.0. `lightx2v/models/networks/minimax_h3/infer/feature_caching/dpcache/LICENSE`: Apache-2.0.
- Cabeceras de terceros dentro del código (muestra, no exhaustivo):
  - Alibaba Wan: `# Copyright 2024-2025 The Alibaba Wan Team Authors. All rights reserved.` en `lightx2v/models/input_encoders/hf/wan/t5/model.py` y `.../wan/xlm_roberta/model.py` (este último "Modified from" openai/CLIP y open_clip). No incluyen texto de licencia en el archivo.
  - SpargeAttn: Apache-2.0 (`lightx2v/common/ops/attn/utils/sparge_util.py`).
  - NVIDIA BigVGAN: MIT (`lightx2v/models/audio_encoders/hf/seedvc/bigvgan/bigvgan.py`).
  - **Tencent Hunyuan**: cabecera "licensed under the TENCENT HUNYUAN NON-COMMERCIAL LICENSE AGREEMENT" en archivos de Hunyuan3D y WorldPlay (`lightx2v/models/networks/hunyuan3d/utils/hy3dshape/utils.py`, `lightx2v/models/input_encoders/hf/hunyuan3d/*.py`, `lightx2v/models/video_encoders/hf/hunyuan3d/autoencoders/*.py`, `lightx2v/models/schedulers/hunyuan3d/flow_match_euler.py`, `lightx2v/models/networks/worldplay/pose_utils.py`). Es decir, **no todo el código del repo es Apache-2.0 en la práctica**; evitar copiar o redistribuir esos módulos.
- `third_party/`: solo el submódulo `verl-omni` (vacío en el clon; licencia no comprobable aquí). Submódulos de `lightx2v_ros` (LIBERO, LIBERO-plus, RoboTwin, RoboLab) fuera de alcance.
- Plugin `lightx2v_comfyui`: sin licencia propia (Apache-2.0 de la raíz).
- Pesos: el repo **no documenta las licencias de los pesos** (Wan, Qwen-Image, Z-Image, HunyuanVideo 1.5, ni de los derivados `lightx2v/*` en Hugging Face). La única mención genérica está en `scripts/realtimewam/README.md`: "Pretrained models and third-party assets are governed by their respective licenses and terms." Hay que comprobar cada modelo en su ficha de Hugging Face (ver skill `modelos-lora`) antes de catalogarlo o distribuirlo.
- Dependencias externas (vLLM, sgl-kernel, q8_kernels, SageAttention, FlashAttention, comfy-kitchen, CUTLASS, triton-windows, wheels de terceros para Windows): sus licencias no están en el repo; revisar por separado.

---

## 16. Riesgos principales

1. Servidor sin autenticación y en `0.0.0.0` por defecto (API y métricas): exposición en LAN si no se fuerza `127.0.0.1`.
2. Escritura en rutas absolutas vía `save_result_path`; lectura de rutas locales arbitrarias como entrada (`image_path`); descarga de URLs con `verify=False` (SSRF hacia la red local).
3. Cancelación que no libera la GPU; la única cancelación real es matar el proceso.
4. Windows: guía desactualizada (requirements inexistente, ejemplo cu124 inválido para RTX 50), kernels sin wheels, plugin ComfyUI no portable.
5. Dos motores compartiendo 16 GB: ComfyUI y LightX2V no se coordinan solos; Nexus debe serializar el uso de GPU.
6. Configs de ejemplo pensadas para H100/4090/5090 (32 GB): casi todas usan `flash_attn3`, `fp8-sgl` o `fp8-q8f`, que habrá que sustituir.
7. Incoherencia documentada entre LoRA merge y DiT cuantizado (sección 8).
8. Código con licencia no comercial de Tencent dentro del árbol.
