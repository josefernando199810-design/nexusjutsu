#!/usr/bin/env python3
"""Genera lib/models/catalog.json de forma reproducible.

Uso:
  python3 -I tools/catalog/build_catalog.py --list-repos            # repos de HF que hay que consultar
  bash tools/catalog/fetch_hf_api.sh <cache> $(python3 -I tools/catalog/build_catalog.py --list-repos)
  python3 -I tools/catalog/build_catalog.py <cache> lib/models/catalog.json

<cache> contiene las respuestas de https://huggingface.co/api/models/<repo>?blobs=true guardadas
como JSON (una por repo). El script toma de ahí el nombre canónico del repo, el commit de `main`, si el repo es de acceso condicionado (`gated`),
el tamaño y el sha256 LFS de cada archivo, y fija cada URL al commit. No descarga nada.
Las licencias, cifras de memoria y valoraciones están justificadas en docs/INVENTARIO_*.md.
"""
import glob
import json
import math
import os
import sys

VERIFIED = "2026-12-02"

# ---------------------------------------------------------------- licencias
def lic(name, url, kind, personal, commercial, note, excluded=()):
    return {
        "name": name, "url": url, "kind": kind, "personalUse": personal,
        "commercialUse": commercial, "commercialNote": note,
        "excludedRegions": list(excluded), "verifiedAt": VERIFIED,
    }

APACHE_NOTE = "Apache-2.0: uso comercial permitido; conservar el aviso de licencia y de cambios."
L = {
    "wan22": lic("Apache-2.0", "https://huggingface.co/Wan-AI/Wan2.2-TI2V-5B", "open", True, "yes", APACHE_NOTE),
    "wan22-14b": lic("Apache-2.0", "https://huggingface.co/Wan-AI/Wan2.2-I2V-A14B", "open", True, "yes", APACHE_NOTE),
    "wan22-fun": lic("Apache-2.0", "https://huggingface.co/alibaba-pai/Wan2.2-Fun-5B-Control", "open", True, "yes", APACHE_NOTE),
    "wan-animate-2": lic("Apache-2.0", "https://huggingface.co/Wan-AI/Wan2.2-Animate-2-14B", "open", True, "yes", APACHE_NOTE),
    "wan-dancer": lic("Apache-2.0", "https://huggingface.co/Wan-AI/Wan-Dancer-14B", "open", True, "yes", APACHE_NOTE),
    "scail-2": lic("MIT", "https://huggingface.co/zai-org/SCAIL-2", "open", True, "yes",
                   "MIT (SCAIL-2). Incluye SAM 3.1 (SAM License: uso comercial permitido salvo usos prohibidos por controles comerciales/ITAR) y componentes Wan Apache-2.0."),
    "z-image": lic("Apache-2.0", "https://huggingface.co/Tongyi-MAI/Z-Image-Turbo", "open", True, "yes", APACHE_NOTE),
    "flux2-klein": lic("Apache-2.0", "https://huggingface.co/black-forest-labs/FLUX.2-klein-4B/blob/main/LICENSE.md", "open", True, "yes", APACHE_NOTE),
    "flux3-klein": lic("FLUX Kommunity License v.1.0", "https://huggingface.co/black-forest-labs/flux-3-image-klein/blob/main/LICENSE.md",
                       "community", True, "conditional",
                       "Uso comercial de los resultados solo si tú y tus filiales facturáis menos de 5 M USD anuales (\"Qualifying User\"), con filtros de contenido o revisión y aviso de IA cuando la ley lo exija. Prohíbe, entre otros, el procesamiento biométrico. Repositorio con acceso condicionado: hay que aceptar la licencia en Hugging Face y descargar con token."),
    "qwen-image-edit": lic("Apache-2.0", "https://huggingface.co/Qwen/Qwen-Image-Edit-2511", "open", True, "yes", APACHE_NOTE),
    "qwen3-vl": lic("Apache-2.0", "https://huggingface.co/Qwen/Qwen3-VL-8B-Instruct", "open", True, "yes", APACHE_NOTE),
    "qwen3-vl-4b": lic("Apache-2.0", "https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct", "open", True, "yes", APACHE_NOTE),
    "qwen3.5": lic("Apache-2.0", "https://huggingface.co/Qwen/Qwen3.5-9B/blob/main/LICENSE", "open", True, "yes", APACHE_NOTE),
    "seedvr2": lic("Apache-2.0", "https://huggingface.co/ByteDance-Seed/SeedVR2-3B", "open", True, "yes", APACHE_NOTE),
    "seedvr2-7b": lic("Apache-2.0", "https://huggingface.co/ByteDance-Seed/SeedVR2-7B", "open", True, "yes", APACHE_NOTE),
    "birefnet": lic("MIT", "https://huggingface.co/ZhengPeng7/BiRefNet", "open", True, "yes", "MIT: uso comercial permitido conservando el aviso de copyright."),
    "rmbg3": lic("CC BY-NC 4.0 (Bria)", "https://huggingface.co/briaai/RMBG-3.0/blob/main/LICENSE", "non-commercial", True, "no",
                 "Solo uso no comercial; el uso comercial exige un acuerdo aparte con BRIA AI."),
    "realesrgan": lic("BSD-3-Clause", "https://huggingface.co/Comfy-Org/Real-ESRGAN", "open", True, "yes",
                      "BSD-3-Clause según el repositorio de Comfy-Org; el LICENSE original (GitHub xinntao/Real-ESRGAN) no se pudo leer en esta sesión."),
    "rife": lic("MIT (según Comfy-Org)", "https://huggingface.co/Comfy-Org/Frame-Interpolation", "open", True, "yes",
                "Comfy-Org declara \"mit-and-apache-2.0\" para RIFE y FILM; que RIFE sea MIT no se pudo confirmar en su repositorio original (GitHub bloqueado)."),
    "film": lic("Apache-2.0 (según Comfy-Org)", "https://huggingface.co/Comfy-Org/Frame-Interpolation", "open", True, "yes",
                "Comfy-Org declara \"mit-and-apache-2.0\" para RIFE y FILM; que FILM sea Apache-2.0 no se pudo confirmar en su repositorio original (GitHub bloqueado)."),
    "relayvsr": lic("Apache-2.0", "https://huggingface.co/kopper/RelayVSR/blob/main/LICENSE", "open", True, "yes", APACHE_NOTE),
    "sam31": lic("SAM License", "https://huggingface.co/facebook/sam3.1/blob/main/LICENSE", "community", True, "yes",
                 "Licencia propia de Meta (no es Apache): uso comercial permitido; prohíbe usos sujetos a ITAR o vetados por controles comerciales (militar, nuclear, espionaje, armas) y exige cumplir las leyes de privacidad."),
    "hunyuan15": lic("Tencent Hunyuan Community License Agreement", "https://huggingface.co/tencent/HunyuanVideo-1.5/blob/main/LICENSE",
                     "community", True, "conditional",
                     "Uso comercial permitido salvo si tus productos superaban 100 M de usuarios activos mensuales en la fecha de publicación (entonces hace falta licencia de Tencent). No aplica en la UE, el Reino Unido ni Corea del Sur.",
                     ["EU", "UK", "KR"]),
    "h3": lic("MiniMax H3 Community License Agreement", "https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE",
              "community", True, "conditional",
              "Solo dentro del \"Applicable Territory\" (todo el mundo salvo UE, Reino Unido, Corea del Sur y EE. UU.). Fuera de él no se autoriza ni el uso ni los resultados. Por encima de 20 M USD de ingresos anuales hace falta autorización escrita, y los productos comerciales deben mostrar \"MiniMax H3\". Incluye Qwen3-VL 8B (Apache-2.0) y SAM 3.1 (SAM License).",
              ["US", "EU", "UK", "KR"]),
}

# ---------------------------------------------------------------- archivos compartidos
def F(repo, path, folder, filename=None):
    return (repo, path, folder, filename or os.path.basename(path))

UMT5_FP8 = F("Comfy-Org/Wan-2.1", "split_files/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors", "text_encoders")
UMT5_FP16 = F("Comfy-Org/Wan-2.1", "split_files/text_encoders/umt5_xxl_fp16.safetensors", "text_encoders")
CLIP_H = F("Comfy-Org/Wan-2.1", "split_files/clip_vision/clip_vision_h.safetensors", "clip_vision")
WAN21_VAE = F("Comfy-Org/Wan-2.2", "split_files/vae/wan_2.1_vae.safetensors", "vae")
WAN21_VAE_BF16 = F("Comfy-Org/Wan-Animate-2", "vae/Wan2_1_VAE_bf16.safetensors", "vae")  # mismo sha que Kijai/WanVideo_comfy
WAN22_VAE = F("Comfy-Org/Wan-2.2", "split_files/vae/wan2.2_vae.safetensors", "vae")
LIGHTX2V_I2V = F("Comfy-Org/Wan-Animate-2", "loras/lightx2v_I2V_14B_480p_cfg_step_distill_rank64_bf16.safetensors", "loras")  # mismo sha que Kijai
SAM31 = F("Comfy-Org/sam3.1", "checkpoints/sam3.1_multiplex_fp16.safetensors", "checkpoints")
QWEN3_4B = F("Comfy-Org/Z-Image-Turbo", "split_files/text_encoders/qwen_3_4b.safetensors", "text_encoders")
FLUX2_VAE = F("Comfy-Org/Flux-2-Klein-4B", "split_files/vae/flux2-vae.safetensors", "vae")
QWEN3VL_8B_INT8 = F("Comfy-Org/Qwen3-VL", "text_encoders/qwen3vl_8b_int8_convrot.safetensors", "text_encoders")
QWEN3VL_4B_FP8 = F("Comfy-Org/Qwen3-VL", "text_encoders/qwen3vl_4b_fp8_scaled.safetensors", "text_encoders")
BFL3 = "black-forest-labs/flux-3-image-klein-comfy"
FLUX3_TE = F(BFL3, "text_encoders/qwen3vl_4b_int8_convrot.safetensors", "text_encoders")
FLUX3_PUP_W4A8 = F(BFL3, "text_encoders/qwen3.5_9b_flux3_prompt_upsampler_w4a8.safetensors", "text_encoders")
FLUX3_PUP_INT8 = F(BFL3, "text_encoders/qwen3.5_9b_flux3_prompt_upsampler_int8_convrot.safetensors", "text_encoders")
FLUX3_VAE = F(BFL3, "vae/flux2-vae.safetensors", "vae")
QWEN25VL_FP8 = F("Comfy-Org/Qwen-Image", "split_files/text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors", "text_encoders")
SEEDVR2_VAE = F("Comfy-Org/SeedVR2", "vae/seedvr2_ema_vae_fp16.safetensors", "vae")
H3 = "Comfy-Org/MiniMax-H3"

# ---------------------------------------------------------------- entradas
# vram/ram en MB. "est" explica de dónde salen las cifras (ver INVENTARIO_MODELOS.md).
APPROX = "aproximación: "
E = []
def entry(**kw):
    E.append(kw)

# --- Imagen
entry(id="z-image-turbo-int8", name="Z-Image-Turbo (int8)", vendor="Tongyi-MAI (Alibaba)", family="Z-Image",
      description="Texto a imagen fotorrealista en 8 pasos; variante int8 para GPU de 8–12 GB.",
      tasks=["text-to-image"], template="image_z_image_turbo_int8",
      files=[F("Comfy-Org/Z-Image-Turbo", "split_files/diffusion_models/z_image_turbo_int8_convrot.safetensors", "diffusion_models"),
             F("Comfy-Org/Z-Image-Turbo", "split_files/text_encoders/qwen_3_4b_fp8_mixed.safetensors", "text_encoders"),
             F("Comfy-Org/Z-Image-Turbo", "split_files/vae/ae.safetensors", "vae")],
      vram=(8192, 12288), est=APPROX + "pesos 6,2 GB + codificador 5,6 GB (tamaños de la API de HF); la ficha oficial solo dice que cabe en dispositivos de consumo de 16 GB; sin medición en Windows.",
      q=4, s=5, lic="z-image")
entry(id="z-image-turbo-bf16", name="Z-Image-Turbo (bf16)", vendor="Tongyi-MAI (Alibaba)", family="Z-Image",
      description="Texto a imagen en 8 pasos con los pesos completos bf16 (máxima fidelidad del modelo).",
      tasks=["text-to-image"], template="image_z_image_turbo",
      files=[F("Comfy-Org/Z-Image-Turbo", "split_files/diffusion_models/z_image_turbo_bf16.safetensors", "diffusion_models"),
             QWEN3_4B, F("Comfy-Org/Z-Image-Turbo", "split_files/vae/ae.safetensors", "vae")],
      vram=(12288, 16384), est=APPROX + "pesos 12,3 GB + codificador 8 GB; la ficha oficial indica que cabe en GPU de consumo de 16 GB.",
      q=4, s=4, lic="z-image")
entry(id="flux-2-klein-4b", name="FLUX.2 [klein] 4B", vendor="Black Forest Labs", family="FLUX.2",
      description="Texto a imagen destilado de 4B parámetros, muy rápido y con licencia Apache-2.0.",
      tasks=["text-to-image"], template="image_flux2_klein_text_to_image",
      files=[F("Comfy-Org/Flux-2-Klein-4B", "split_files/diffusion_models/flux-2-klein-4b.safetensors", "diffusion_models"),
             QWEN3_4B, FLUX2_VAE],
      vram=(8192, 12288), est=APPROX + "pesos 7,8 GB + codificador Qwen3 4B 8 GB; sin medición oficial.",
      q=3, s=5, lic="flux2-klein")
entry(id="flux-2-klein-4b-fp8", name="FLUX.2 [klein] 4B fp8", vendor="Black Forest Labs", family="FLUX.2",
      description="Edición de imagen con instrucciones (y referencias) con la variante fp8 destilada de FLUX.2 klein 4B.",
      tasks=["image-to-image", "image-edit", "image-outfit"], template="image_flux2_klein_image_edit_4b_distilled",
      files=[F("black-forest-labs/FLUX.2-klein-4b-fp8", "flux-2-klein-4b-fp8.safetensors", "diffusion_models"), QWEN3_4B, FLUX2_VAE],
      vram=(6144, 12288), est=APPROX + "pesos fp8 4,1 GB + codificador 8 GB; sin medición oficial.",
      q=3, s=5, lic="flux2-klein")
entry(id="flux-3-image-klein-int8", name="FLUX 3 Image Klein (destilado, int8)", vendor="Black Forest Labs", family="FLUX 3",
      description="Texto a imagen y edición con hasta 10 referencias; versión destilada int8 con mejorador de prompt Qwen3.5 9B.",
      tasks=["text-to-image", "image-to-image", "image-edit", "image-person-swap", "image-outfit", "image-object-remove"],
      template="image_flux3_klein_distilled_image_edit",
      files=[F(BFL3, "diffusion_models/flux3-image-klein-int8-convrot.safetensors", "diffusion_models"), FLUX3_TE, FLUX3_PUP_W4A8, FLUX3_VAE],
      vram=(10240, 16384), est=APPROX + "transformer 5,8 GB + Qwen3-VL 4B int8 4,9 GB + mejorador w4a8 6,7 GB (se cargan por turnos); sin medición oficial.",
      q=5, s=4, lic="flux3-klein")
entry(id="flux-3-image-klein-base-int8", name="FLUX 3 Image Klein Base (int8)", vendor="Black Forest Labs", family="FLUX 3",
      description="Versión base (no destilada) de FLUX 3 Image Klein: más pasos y más control para máxima calidad.",
      tasks=["text-to-image", "image-to-image", "image-edit", "image-person-swap", "image-outfit", "image-object-remove"],
      template="image_flux3_klein_image_edit",
      files=[F(BFL3, "diffusion_models/flux3-image-klein-base-int8-convrot.safetensors", "diffusion_models"), FLUX3_TE, FLUX3_PUP_W4A8, FLUX3_VAE],
      vram=(10240, 16384), est=APPROX + "mismos componentes que la versión destilada; más pasos de muestreo (más lento), misma memoria.",
      q=5, s=2, lic="flux3-klein")
entry(id="qwen-image-edit-2511-int8", name="Qwen-Image-Edit-2511 (int8)", vendor="Qwen (Alibaba)", family="Qwen-Image",
      description="Edición de imagen con instrucciones y varias referencias (personas, ropa, objetos, fondo) con LoRA Lightning de 4 pasos.",
      tasks=["image-to-image", "image-edit", "image-person-swap", "image-outfit", "image-object-remove", "image-background", "image-face-restore"],
      template="image_qwen_image_edit_2511_int8",
      files=[F("Comfy-Org/Qwen-Image-Edit", "split_files/diffusion_models/qwen_image_edit_2511_int8_convrot.safetensors", "diffusion_models"),
             QWEN25VL_FP8, F("Comfy-Org/Qwen-Image", "split_files/vae/qwen_image_vae.safetensors", "vae"),
             F("lightx2v/Qwen-Image-Edit-2511-Lightning", "Qwen-Image-Edit-2511-Lightning-4steps-V1.0-bf16.safetensors", "loras")],
      vram=(12288, 24576), est=APPROX + "transformer int8 20,5 GB (mayor que la VRAM de 16 GB: ComfyUI descarga capas a RAM) + Qwen2.5-VL 7B fp8 9,4 GB; sin medición oficial.",
      q=5, s=3, lic="qwen-image-edit")
entry(id="birefnet", name="BiRefNet", vendor="ZhengPeng7", family="BiRefNet",
      description="Quita el fondo de una imagen y devuelve la máscara del sujeto.",
      tasks=["image-background"], template="utility_birefnet_remove_background",
      files=[F("Comfy-Org/BiRefNet", "background_removal/birefnet.safetensors", "background_removal")],
      vram=(2048, 4096), est=APPROX + "pesos de 0,44 GB; modelo de segmentación ligero.",
      q=3, s=5, lic="birefnet")
entry(id="rmbg-3-int8", name="RMBG 3.0 (int8)", vendor="BRIA AI", family="RMBG",
      description="Recorte de fondo con matte suave (pelo, cristal, velos); licencia solo no comercial.",
      tasks=["image-background"], template="utility_rmbg3_remove_background",
      files=[F("briaai/RMBG-3.0-Comfy", "diffusion_models/rmbg3_int8_convrot.safetensors", "diffusion_models"),
             F("briaai/RMBG-3.0-Comfy", "text_encoders/qwen3vl_4b_int8_convrot.safetensors", "text_encoders"),
             F("briaai/RMBG-3.0-Comfy", "vae/flux2-vae.safetensors", "vae")],
      vram=(10240, 16384), est=APPROX + "difusor int8 8,4 GB + Qwen3-VL 4B int8 4,9 GB; sin medición oficial.",
      q=5, s=3, lic="rmbg3")
entry(id="real-esrgan-x4plus", name="Real-ESRGAN x4plus", vendor="Xintao Wang (xinntao)", family="Real-ESRGAN",
      description="Ampliación rápida x4 con una red GAN; sirve para imagen y, fotograma a fotograma, para vídeo.",
      tasks=["image-upscale", "video-upscale"], template="utility-gan_upscaler",
      files=[F("Comfy-Org/Real-ESRGAN", "RealESRGAN_x4plus.safetensors", "upscale_models")],
      vram=(1024, 4096), est=APPROX + "pesos de 67 MB; la memoria depende del tamaño de la imagen.",
      q=2, s=5, lic="realesrgan")
entry(id="seedvr2-3b-int8", name="SeedVR2 3B (int8)", vendor="ByteDance Seed", family="SeedVR2",
      description="Restauración y ampliación en un paso para imagen y vídeo con coherencia temporal.",
      tasks=["image-upscale", "video-upscale"], template="utility_seedvr2_3b_int8_upscale_video",
      files=[F("Comfy-Org/SeedVR2", "diffusion_models/seedvr2_3b_int8_convrot.safetensors", "diffusion_models"), SEEDVR2_VAE],
      vram=(8192, 12288), est=APPROX + "pesos 3,5 GB + VAE 0,5 GB; la resolución de salida y el troceado temporal marcan el pico.",
      q=4, s=4, lic="seedvr2")
entry(id="seedvr2-7b-int8", name="SeedVR2 7B (int8)", vendor="ByteDance Seed", family="SeedVR2",
      description="Restauración y ampliación de imagen de mayor calidad (7B); también recupera detalle en caras degradadas.",
      tasks=["image-upscale", "image-face-restore"], template="utility_seedvr2_7b_int8_upscale_image",
      files=[F("Comfy-Org/SeedVR2", "diffusion_models/seedvr2_7b_int8_convrot.safetensors", "diffusion_models"), SEEDVR2_VAE],
      vram=(12288, 16384), est=APPROX + "pesos 8,3 GB + VAE 0,5 GB.",
      q=5, s=3, lic="seedvr2-7b")
entry(id="relayvsr-x2-int8", name="RelayVSR x2 (int8)", vendor="kopper / LightX2V", family="RelayVSR",
      description="Superresolución de vídeo x2 en streaming basada en Wan 2.2 5B, en un solo paso.",
      tasks=["video-upscale"], template="utility_relayvsr_video_x2_upscale",
      files=[F("Comfy-Org/RelayVSR", "diffusion_models/relayvsr_x2_lightx2v_int8_convrot.safetensors", "diffusion_models"),
             F("Comfy-Org/RelayVSR", "vae/relayvsr_flash_vae_x2_fp32.safetensors", "vae")],
      vram=(8192, 12288), est=APPROX + "generador 5,2 GB + decodificador Flash 0,13 GB.",
      q=4, s=4, lic="relayvsr")
entry(id="relayvsr-x4-int8", name="RelayVSR x4 (int8)", vendor="kopper", family="RelayVSR",
      description="Superresolución de vídeo x4 en streaming basada en Wan 2.2 5B.",
      tasks=["video-upscale"], template="utility_relayvsr_video_x4_upscale",
      files=[F("Comfy-Org/RelayVSR", "diffusion_models/relayvsr_x4_int8_convrot.safetensors", "diffusion_models"),
             F("Comfy-Org/RelayVSR", "vae/relayvsr_flash_vae_x4_fp32.safetensors", "vae")],
      vram=(10240, 16384), est=APPROX + "generador 5,2 GB; la salida x4 multiplica la memoria de decodificación.",
      q=4, s=3, lic="relayvsr")
entry(id="rife-4.26", name="RIFE v4.26", vendor="hzwer (Practical-RIFE)", family="RIFE",
      description="Interpolación de fotogramas muy rápida para subir los fps de un vídeo.",
      tasks=["video-interpolate"], template="utility_video_frame_interpolation",
      files=[F("Comfy-Org/Frame-Interpolation", "frame_interpolation/rife_v4.26.safetensors", "frame_interpolation")],
      vram=(1024, 4096), est=APPROX + "pesos de 23 MB; la memoria depende de la resolución.",
      q=3, s=5, lic="rife")
entry(id="film-net", name="FILM", vendor="Google Research", family="FILM",
      description="Interpolación de fotogramas más robusta ante movimientos grandes (opción por defecto de la plantilla).",
      tasks=["video-interpolate"], template="utility_video_frame_interpolation",
      files=[F("Comfy-Org/Frame-Interpolation", "frame_interpolation/film_net_fp16.safetensors", "frame_interpolation")],
      vram=(2048, 6144), est=APPROX + "pesos de 69 MB; la memoria depende de la resolución.",
      q=4, s=3, lic="film")
entry(id="sam-3.1", name="SAM 3.1 Multiplex", vendor="Meta", family="SAM 3",
      description="Segmenta y sigue personas u objetos por texto en imagen y vídeo; base para cambiar el fondo o aislar objetos.",
      tasks=["video-background", "video-object"], template="utility_video_segment_sam3",
      files=[SAM31],
      vram=(4096, 8192), est=APPROX + "pesos 1,7 GB; el número de fotogramas en memoria marca el pico.",
      q=4, s=4, lic="sam31")
entry(id="qwen3-vl-8b-int8", name="Qwen3-VL 8B Instruct (int8)", vendor="Qwen (Alibaba)", family="Qwen3-VL",
      description="Modelo de visión y lenguaje local: describe imágenes y vídeos y traduce instrucciones al inglés.",
      tasks=[], template="llm_qwen3vl_text_gen",
      files=[QWEN3VL_8B_INT8],
      vram=(10240, 12288), est=APPROX + "pesos int8 9,35 GB.",
      q=4, s=3, lic="qwen3-vl")
entry(id="qwen3-vl-4b-fp8", name="Qwen3-VL 4B Instruct (fp8)", vendor="Qwen (Alibaba)", family="Qwen3-VL",
      description="Versión ligera del describidor visual (la usa «Desde imagen»).",
      tasks=[], template="llm_qwen3vl_text_gen",
      files=[QWEN3VL_4B_FP8],
      vram=(6144, 8192), est=APPROX + "pesos fp8 5,2 GB.",
      q=3, s=4, lic="qwen3-vl-4b")
entry(id="qwen3.5-9b-w4a8", name="Qwen3.5 9B (w4a8)", vendor="Qwen (Alibaba)", family="Qwen3.5",
      description="LLM multilingüe local para traducir y reescribir instrucciones antes de generar.",
      tasks=[], template="llm_qwen3_5_text_gen",
      files=[F("Comfy-Org/Qwen3.5", "text_encoders/qwen3.5_9b_w4a8_gptq.safetensors", "text_encoders")],
      vram=(8192, 10240), est=APPROX + "pesos w4a8 7,3 GB.",
      q=4, s=3, lic="qwen3.5")

# --- Vídeo: generación
entry(id="wan-2.2-ti2v-5b", name="Wan 2.2 TI2V 5B", vendor="Wan-AI (Alibaba)", family="Wan 2.2",
      description="Texto o imagen a vídeo 720p a 24 fps con el modelo ligero de 5B.",
      tasks=["text-to-video", "image-to-video", "video-extend"], template="video_wan2_2_5B_ti2v",
      files=[F("Comfy-Org/Wan-2.2", "split_files/diffusion_models/wan2.2_ti2v_5B_fp16.safetensors", "diffusion_models"), UMT5_FP8, WAN22_VAE],
      vram=(10240, 16384), est=APPROX + "pesos fp16 10 GB + umT5 fp8 6,7 GB; la ficha oficial indica 24 GB con offload en su script (no en ComfyUI).",
      q=3, s=4, lic="wan22")
entry(id="wan-2.2-t2v-14b-fp8", name="Wan 2.2 T2V A14B (fp8)", vendor="Wan-AI (Alibaba)", family="Wan 2.2",
      description="Texto a vídeo de alta calidad (MoE de dos expertos) con LoRA LightX2V de 4 pasos.",
      tasks=["text-to-video"], template="video_wan2_2_14B_t2v",
      files=[F("Comfy-Org/Wan-2.2", "split_files/diffusion_models/wan2.2_t2v_high_noise_14B_fp8_scaled.safetensors", "diffusion_models"),
             F("Comfy-Org/Wan-2.2", "split_files/diffusion_models/wan2.2_t2v_low_noise_14B_fp8_scaled.safetensors", "diffusion_models"),
             F("Comfy-Org/Wan-2.2", "split_files/loras/wan2.2_t2v_lightx2v_4steps_lora_v1.1_high_noise.safetensors", "loras"),
             F("Comfy-Org/Wan-2.2", "split_files/loras/wan2.2_t2v_lightx2v_4steps_lora_v1.1_low_noise.safetensors", "loras"),
             UMT5_FP8, WAN21_VAE],
      vram=(12288, 24576), est=APPROX + "cada experto fp8 pesa 14,3 GB y se carga por turnos; sin medición oficial en ComfyUI.",
      q=4, s=3, lic="wan22-14b")
entry(id="wan-2.2-i2v-14b-fp8", name="Wan 2.2 I2V A14B (fp8)", vendor="Wan-AI (Alibaba)", family="Wan 2.2",
      description="Imagen a vídeo y primer/último fotograma a vídeo (sirve para extender un clip) con LoRA de 4 pasos.",
      tasks=["image-to-video", "video-extend"], template="video_wan2_2_14B_i2v",
      files=[F("Comfy-Org/Wan-2.2", "split_files/diffusion_models/wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors", "diffusion_models"),
             F("Comfy-Org/Wan-2.2", "split_files/diffusion_models/wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors", "diffusion_models"),
             F("Comfy-Org/Wan-2.2", "split_files/loras/wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors", "loras"),
             F("Comfy-Org/Wan-2.2", "split_files/loras/wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors", "loras"),
             UMT5_FP8, WAN21_VAE],
      vram=(12288, 24576), est=APPROX + "cada experto fp8 pesa 14,3 GB y se carga por turnos; sin medición oficial en ComfyUI.",
      q=4, s=3, lic="wan22-14b")
entry(id="wan-2.2-fun-control-5b", name="Wan 2.2 Fun Control 5B", vendor="Alibaba PAI", family="Wan 2.2 Fun",
      description="Vídeo a vídeo guiado por pose, profundidad o bordes con el modelo ligero de 5B.",
      tasks=["video-to-video"], template="video_wan2_2_5B_fun_control",
      files=[F("Comfy-Org/Wan-2.2", "split_files/diffusion_models/wan2.2_fun_control_5B_bf16.safetensors", "diffusion_models"), UMT5_FP8, WAN22_VAE],
      vram=(10240, 16384), est=APPROX + "pesos bf16 10 GB + umT5 fp8 6,7 GB.",
      q=3, s=4, lic="wan22-fun")
entry(id="wan-2.2-fun-control-14b-fp8", name="Wan 2.2 Fun Control A14B (fp8)", vendor="Alibaba PAI", family="Wan 2.2 Fun",
      description="Vídeo a vídeo guiado por pose, profundidad o bordes con el modelo de 14B y LoRA de 4 pasos.",
      tasks=["video-to-video"], template="video_wan2_2_14B_fun_control",
      files=[F("Comfy-Org/Wan-2.2", "split_files/diffusion_models/wan2.2_fun_control_high_noise_14B_fp8_scaled.safetensors", "diffusion_models"),
             F("Comfy-Org/Wan-2.2", "split_files/diffusion_models/wan2.2_fun_control_low_noise_14B_fp8_scaled.safetensors", "diffusion_models"),
             F("Comfy-Org/Wan-2.2", "split_files/loras/wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors", "loras"),
             F("Comfy-Org/Wan-2.2", "split_files/loras/wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors", "loras"),
             UMT5_FP8, WAN21_VAE],
      vram=(12288, 24576), est=APPROX + "cada experto fp8 pesa 14,3 GB y se carga por turnos.",
      q=4, s=3, lic="wan22-fun")
entry(id="hunyuanvideo-1.5-t2v-720p", name="HunyuanVideo 1.5 T2V 720p", vendor="Tencent Hunyuan", family="HunyuanVideo 1.5",
      description="Texto a vídeo 720p de 8,3B parámetros con buen control de cámara; licencia excluida en UE, Reino Unido y Corea del Sur.",
      tasks=["text-to-video"], template="video_hunyuan_video_1.5_720p_t2v",
      files=[F("Comfy-Org/Hunyuan-Video-1.5", "split_files/diffusion_models/hunyuanvideo1.5_720p_t2v_fp16.safetensors", "diffusion_models"),
             F("Comfy-Org/Hunyuan-Video-1.5", "split_files/text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors", "text_encoders"),
             F("Comfy-Org/Hunyuan-Video-1.5", "split_files/text_encoders/byt5_small_glyphxl_fp16.safetensors", "text_encoders"),
             F("Comfy-Org/Hunyuan-Video-1.5", "split_files/vae/hunyuanvideo15_vae_fp16.safetensors", "vae")],
      vram=(14336, 24576), est=APPROX + "transformer fp16 16,7 GB (no hay fp8 de T2V en Comfy-Org) + Qwen2.5-VL 7B fp8 9,4 GB; sin la etapa de superresolución 1080p de la plantilla.",
      q=4, s=2, lic="hunyuan15")
entry(id="hunyuanvideo-1.5-i2v-720p-fp8", name="HunyuanVideo 1.5 I2V 720p (fp8, CFG destilado)", vendor="Tencent Hunyuan", family="HunyuanVideo 1.5",
      description="Imagen a vídeo 720p con la variante fp8 de CFG destilado (más rápida y ligera).",
      tasks=["image-to-video"], template="video_hunyuan_video_1.5_720p_i2v",
      files=[F("Comfy-Org/Hunyuan-Video-1.5", "split_files/diffusion_models/hunyuanvideo1.5_720p_i2v_cfg_distilled_fp8_scaled.safetensors", "diffusion_models"),
             F("Comfy-Org/Hunyuan-Video-1.5", "split_files/text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors", "text_encoders"),
             F("Comfy-Org/Hunyuan-Video-1.5", "split_files/text_encoders/byt5_small_glyphxl_fp16.safetensors", "text_encoders"),
             F("Comfy-Org/Hunyuan-Video-1.5", "split_files/vae/hunyuanvideo15_vae_fp16.safetensors", "vae"),
             F("Comfy-Org/sigclip_vision_384", "sigclip_vision_patch14_384.safetensors", "clip_vision")],
      vram=(10240, 16384), est=APPROX + "transformer fp8 8,3 GB + Qwen2.5-VL fp8 9,4 GB; la plantilla usa fp16 sin destilar: hay que cambiar el archivo y poner CFG 1.",
      q=4, s=3, lic="hunyuan15")

# --- Vídeo: personajes y movimiento (prioridad)
entry(id="scail-2-int8", name="SCAIL-2 (int8)", vendor="Zhipu AI (zai-org) / Tsinghua", family="SCAIL",
      description="Sustituye a la persona del vídeo por tu personaje (o lo anima) conservando fondo, cámara y audio original; escenas con varios personajes.",
      tasks=["character-swap", "multi-character-swap", "motion-transfer"], template="video_wan21_scail2_character_replacement_int8",
      files=[F("Comfy-Org/SCAIL-2", "diffusion_models/wan2.1_14B_SCAIL_2_int8_convrot.safetensors", "diffusion_models"),
             F("Comfy-Org/SCAIL-2", "loras/wan2.1_SCAIL_2_DPO_lora_bf16.safetensors", "loras"),
             LIGHTX2V_I2V, UMT5_FP8, CLIP_H, WAN21_VAE_BF16, SAM31],
      vram=(12288, 24576), est=APPROX + "difusor int8 16,7 GB (mayor que 16 GB: ComfyUI descarga capas a RAM) + umT5 fp8 6,7 GB + SAM 3.1 1,7 GB; sin medición oficial.",
      q=5, s=3, lic="scail-2")
entry(id="scail-2-fp16", name="SCAIL-2 (fp16)", vendor="Zhipu AI (zai-org) / Tsinghua", family="SCAIL",
      description="SCAIL-2 con pesos fp16 completos para GPU de 32 GB o más.",
      tasks=["character-swap", "multi-character-swap", "motion-transfer"], template="video_wan21_scail2_character_replacement",
      files=[F("Comfy-Org/SCAIL-2", "diffusion_models/wan2.1_14B_SCAIL_2_fp16.safetensors", "diffusion_models"),
             F("Comfy-Org/SCAIL-2", "loras/wan2.1_SCAIL_2_DPO_lora_bf16.safetensors", "loras"),
             LIGHTX2V_I2V, UMT5_FP8, CLIP_H, WAN21_VAE_BF16, SAM31],
      vram=(24576, 40960), est=APPROX + "difusor fp16 32,8 GB; pensado para GPU de 32–48 GB.",
      q=5, s=2, lic="scail-2")
entry(id="wan-animate-2-int8", name="Wan-Animate-2 14B (int8)", vendor="Wan-AI (Alibaba)", family="Wan Animate",
      description="Anima tu personaje con el movimiento de un vídeo sin extraer poses; fondo y cámara nuevos descritos con texto.",
      tasks=["motion-transfer"], template="video_wan_animate2",
      files=[F("Comfy-Org/Wan-Animate-2", "diffusion_models/wan_animate_2_int8_convrot.safetensors", "diffusion_models"),
             LIGHTX2V_I2V, UMT5_FP8,
             CLIP_H, WAN21_VAE_BF16],
      vram=(12288, 24576), est=APPROX + "difusor int8 16,7 GB + umT5 fp8 6,7 GB; la ficha oficial usa 2×A800 para 480p con su script (no ComfyUI).",
      q=5, s=3, lic="wan-animate-2")
entry(id="wan-animate-2-distill-int8", name="Wan-Animate-2 14B Distillation (int8)", vendor="Wan-AI (Alibaba)", family="Wan Animate",
      description="Versión destilada de Wan-Animate-2 (10 pasos, sin CFG): bastante más rápida con calidad cercana.",
      tasks=["motion-transfer"], template="video_wan_animate2_distilled",
      files=[F("Comfy-Org/Wan-Animate-2", "diffusion_models/wan_animate_2_distill_int8_convrot.safetensors", "diffusion_models"),
             UMT5_FP8,
             CLIP_H, WAN21_VAE_BF16],
      vram=(12288, 24576), est=APPROX + "mismos pesos que la versión base; menos pasos (10 según la ficha oficial).",
      q=4, s=4, lic="wan-animate-2")
entry(id="wan-dancer-14b-fp8", name="Wan-Dancer 14B (fp8)", vendor="Wan-AI (Alibaba)", family="Wan Dancer",
      description="Genera un vídeo de baile de tu personaje a partir de una foto y una canción (sin vídeo de referencia).",
      tasks=["music-to-dance"], template="video_wan_dancer",
      files=[F("Comfy-Org/Wan-Dancer", "diffusion_models/wan2.2_dancer_14b_global_fp8_scaled.safetensors", "diffusion_models"),
             F("Comfy-Org/Wan-Dancer", "diffusion_models/wan2.2_dancer_14b_local_fp8_scaled.safetensors", "diffusion_models"),
             LIGHTX2V_I2V, UMT5_FP16, CLIP_H, WAN21_VAE_BF16],
      vram=(24576, 49152), est=APPROX + "dos difusores fp8 de 18,3 GB y la nota de la plantilla oficial: «muestrea 149 fotogramas a la vez, necesita mucha VRAM».",
      q=4, s=1, lic="wan-dancer")

# --- MiniMax H3 (código actual de Openjutsu/Nexusjutsu). Bloqueado en US/EU/UK/KR.
entry(id="minimax-h3-ref2va-int8-dmad", name="MiniMax H3 Ref2VA (pruned int8 + DMAD)", vendor="MiniMax", family="MiniMax H3",
      description="Motor actual de sustitución de 1–4 personajes, objetos y fondo con audio; la licencia no permite usarlo en EE. UU., UE, Reino Unido ni Corea del Sur.",
      tasks=["character-swap", "multi-character-swap", "motion-transfer", "video-to-video", "video-object", "video-background"],
      template="video_minimax_h3_multiframe_reference",
      files=[F(H3, "diffusion_models/minimax_h3_ref2va_pruned_int8_convrot.safetensors", "diffusion_models"),
             F("Merserk/MiniMax-H3-INT4-ConvRot", "qwen3vl_32b_minimax_h3_int4_convrot.safetensors", "text_encoders"),
             F(H3, "vae/minimax_h3_video_vae_int8_convrot.safetensors", "vae"),
             F(H3, "vae/minimax_h3_audio_vae_fp32.safetensors", "vae"),
             F("Kijai/MiniMax-H3-experimental", "loras/minimax_h3_DMAD_4step_full_lora_avg_rank_39_bf16.safetensors", "loras"),
             QWEN3VL_8B_INT8, SAM31],
      vram=(16384, 24576), est="medición publicada en la ficha de ZhengmingYu/DMAD para H3 + DMAD int8 (15 s, 1344×768): pico de 14,7 GiB con la GPU limitada a 14 GiB y unos 46 GiB de RAM (64 GB recomendados); para el flujo ref2va de Nexusjutsu es una extrapolación.",
      ram=65536, q=5, s=2, lic="h3")
entry(id="flux-3-image-klein-desde-imagen", name="FLUX 3 Image Klein para «Desde imagen»", vendor="Black Forest Labs", family="FLUX 3",
      description="Prepara el personaje en la pose del fotograma (flujo «Desde imagen» actual); el archivo del código «flux3_image_klein_sd_int8_convrot» se sustituye por el oficial equivalente.",
      tasks=["image-person-swap"], template="image_flux3_klein_distilled_image_edit",
      files=[F(BFL3, "diffusion_models/flux3-image-klein-int8-convrot.safetensors", "diffusion_models"),
             QWEN3VL_4B_FP8, FLUX3_PUP_INT8, FLUX3_VAE],
      vram=(10240, 16384), est=APPROX + "transformer 5,8 GB + Qwen3-VL 4B fp8 5,2 GB + mejorador int8 9,7 GB (se cargan por turnos).",
      q=5, s=4, lic="flux3-klein")


# ---------------------------------------------------------------- construcción
def repos():
    out = []
    for e in E:
        for f in e["files"]:
            if f[0] not in out:
                out.append(f[0])
    return out


def load_cache(d):
    idx = {}
    for p in glob.glob(os.path.join(d, "*.json")):
        try:
            j = json.load(open(p))
        except Exception:
            continue
        if isinstance(j, dict) and "id" in j and "siblings" in j:
            idx[j["id"]] = j
    return idx


def ram_rule(total_bytes):
    # RAM mínima: 1,25 × tamaño total de los archivos + 4 GB para el sistema, redondeado a múltiplos de 8 GB.
    gb = total_bytes / 1e9 * 1.25 + 4
    return int(math.ceil(gb / 8) * 8 * 1024)


def build(cache):
    idx = load_cache(cache)
    out, missing = [], []
    for e in E:
        files = []
        gated = False
        for repo, path, folder, filename in e["files"]:
            j = idx.get(repo)
            if j is None:
                missing.append(f"{repo} (sin respuesta de la API en la caché)")
                continue
            # "gated" de la API: False (libre) o "auto"/"manual" (hay que aceptar la licencia con una cuenta y usar un token).
            gated = gated or j.get("gated", False) is not False
            sib = next((s for s in j["siblings"] if s["rfilename"] == path), None)
            if sib is None or not (sib.get("lfs") or {}).get("sha256"):
                missing.append(f"{repo}/{path}")
                continue
            files.append({
                "url": f"https://huggingface.co/{j['id']}/resolve/{j['sha']}/{path}",
                "folder": folder, "filename": filename,
                "sizeBytes": sib["lfs"].get("size") or sib.get("size"),
                "sha256": sib["lfs"]["sha256"].lower(),
            })
        total = sum(f["sizeBytes"] for f in files)
        out.append({
            "id": e["id"], "name": e["name"], "vendor": e["vendor"], "family": e["family"],
            "description": e["description"], "tasks": e["tasks"], "files": files,
            "vramMinMB": e["vram"][0], "vramRecMB": e["vram"][1],
            "ramMinMB": e.get("ram") or ram_rule(total),
            "estimatesSource": e["est"] + ("" if e.get("ram") else " RAM mínima por regla: 1,25 × tamaño total de archivos + 4 GB."),
            "quality": e["q"], "speed": e["s"], "license": L[e["lic"]],
            "preview": None, "previewCredit": None, "comfyTemplate": e["template"],
            "gated": gated,
        })
    return out, missing


def main(argv):
    if argv[1:] == ["--list-repos"]:
        print("\n".join(repos()))
        return 0
    if len(argv) != 3:
        print(__doc__)
        return 2
    out, missing = build(argv[1])
    if missing:
        print("Faltan archivos en la caché de la API:\n  " + "\n  ".join(missing), file=sys.stderr)
        return 1
    with open(argv[2], "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    print(f"{len(out)} entradas, {sum(len(e['files']) for e in out)} archivos -> {argv[2]}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
