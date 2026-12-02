# Inventario de licencias de Nexusjutsu

**Fecha de lectura de los textos:** 2026-12-02. **Región principal:** EE. UU. Este documento resume textos oficiales para tomar decisiones de producto; **no es asesoramiento jurídico**. Ante un uso comercial relevante, que lo revise un abogado.

Fuentes: los `LICENSE`/`README.md` de los repositorios **originales** de cada fabricante en Hugging Face (no solo el reempaquetado de Comfy-Org). Lo que solo está en GitHub no se pudo leer (GitHub bloqueado en la sesión) y queda marcado **no verificado**.

## 1. Resumen

| Modelo (ids del catálogo) | Licencia | Tipo | Uso personal | Uso comercial | Regiones excluidas |
|---|---|---|---|---|---|
| SCAIL-2 (`scail-2-*`) | MIT | abierta | Sí | Sí | — |
| Wan-Animate-2 (`wan-animate-2-*`) | Apache-2.0 | abierta | Sí | Sí | — |
| Wan-Dancer (`wan-dancer-14b-fp8`) | Apache-2.0 | abierta | Sí | Sí | — |
| Wan 2.2 TI2V/T2V/I2V (`wan-2.2-*`) | Apache-2.0 | abierta | Sí | Sí | — |
| Wan 2.2 Fun Control (`wan-2.2-fun-control-*`) | Apache-2.0 | abierta | Sí | Sí | — |
| LoRA LightX2V (Wan, Qwen-Image-Edit) | Apache-2.0 | abierta | Sí | Sí | — |
| Z-Image-Turbo (`z-image-turbo-*`) | Apache-2.0 | abierta | Sí | Sí | — |
| FLUX.2 [klein] 4B (`flux-2-klein-4b*`) | Apache-2.0 | abierta | Sí | Sí | — |
| **FLUX 3 Image Klein** (`flux-3-image-klein-*`) | **FLUX Kommunity License v.1.0** | comunitaria | Sí (no comercial) | **Condicional: < 5 M USD** | — |
| Qwen-Image-Edit-2511 (`qwen-image-edit-2511-int8`) | Apache-2.0 | abierta | Sí | Sí | — |
| Qwen3-VL 4B/8B (`qwen3-vl-*`) | Apache-2.0 | abierta | Sí | Sí | — |
| Qwen3.5 9B (`qwen3.5-9b-w4a8`) | Apache-2.0 | abierta | Sí | Sí | — |
| SeedVR2 3B/7B (`seedvr2-*`) | Apache-2.0 | abierta | Sí | Sí | — |
| RelayVSR (`relayvsr-*`) | Apache-2.0 | abierta | Sí | Sí | — |
| BiRefNet (`birefnet`) | MIT | abierta | Sí | Sí | — |
| **RMBG 3.0** (`rmbg-3-int8`) | **CC BY-NC 4.0** | **no comercial** | Sí | **No** | — |
| Real-ESRGAN (`real-esrgan-x4plus`) | BSD-3-Clause (según Comfy-Org) | abierta | Sí | Sí | — |
| RIFE (`rife-4.26`) / FILM (`film-net`) | «mit-and-apache-2.0» (según Comfy-Org) | abierta | Sí | Sí | — |
| **SAM 3.1** (`sam-3.1` y dentro de SCAIL-2 y H3) | **SAM License** (Meta; **no es Apache**) | comunitaria | Sí | Sí, con usos prohibidos | — (controles comerciales de EE. UU.) |
| **HunyuanVideo 1.5** (`hunyuanvideo-1.5-*`) | Tencent Hunyuan Community License | comunitaria | Sí | Condicional: > 100 M MAU necesita licencia | **UE, Reino Unido, Corea del Sur** |
| **MiniMax H3** (`minimax-h3-ref2va-int8-dmad`) | MiniMax H3 Community License Agreement | comunitaria | Solo dentro del territorio | Condicional (> 20 M USD) | **EE. UU., UE, Reino Unido, Corea del Sur** |
| LTX-2.3 (no catalogado) | LTX-2 Community License Agreement | — | **No verificado** | **No verificado** | **No verificado** |

## 2. Detalle por modelo con la cláusula clave

### SCAIL-2 — MIT
- Original: https://huggingface.co/zai-org/SCAIL-2 (metadatos `license: mit`). Reempaquetado: `Comfy-Org/SCAIL-2` (`license: mit`, `base_model: zai-org/SCAIL-2`).
- Cita: «SCAIL-2 is an open-source model for **end-to-end controlled character animation**.» (ficha) y metadatos `license: mit`.
- Nota: la entrada incluye SAM 3.1 (SAM License) y componentes Wan (Apache-2.0).

### Wan-Animate-2, Wan-Dancer, Wan 2.2 y Wan 2.2 Fun — Apache-2.0
- Originales: https://huggingface.co/Wan-AI/Wan2.2-Animate-2-14B, https://huggingface.co/Wan-AI/Wan-Dancer-14B, https://huggingface.co/Wan-AI/Wan2.2-TI2V-5B, https://huggingface.co/Wan-AI/Wan2.2-I2V-A14B, https://huggingface.co/Wan-AI/Wan2.2-T2V-A14B, https://huggingface.co/alibaba-pai/Wan2.2-Fun-5B-Control, https://huggingface.co/alibaba-pai/Wan2.2-Fun-A14B-Control (todos `license: apache-2.0`).
- Cita (Wan2.2-TI2V-5B): «The models in this repository are licensed under the Apache 2.0 License. We claim no rights over the your generated contents».
- LoRA LightX2V: `lightx2v/Wan2.1-I2V-14B-480P-StepDistill-CfgDistill-Lightx2v` y `lightx2v/Wan2.2-Lightning`: «The models in this repository are licensed under the Apache 2.0 License.» Codificador umT5 y CLIP vision: `Comfy-Org/Wan-2.1`, `license: apache-2.0`.

### Z-Image-Turbo — Apache-2.0
- Original: https://huggingface.co/Tongyi-MAI/Z-Image-Turbo (`license: apache-2.0`).

### FLUX.2 [klein] 4B — Apache-2.0
- Original: https://huggingface.co/black-forest-labs/FLUX.2-klein-4B/blob/main/LICENSE.md (texto Apache License 2.0). La variante fp8 (`black-forest-labs/FLUX.2-klein-4b-fp8`) también es `apache-2.0`.

### FLUX 3 Image Klein — FLUX Kommunity License v.1.0
- Original: https://huggingface.co/black-forest-labs/flux-3-image-klein/blob/main/LICENSE.md (idéntico byte a byte al de `flux-3-image-klein-comfy`). Repos con **acceso condicionado** (`gated: auto`).
- **Umbral confirmado: 5 M USD.** Cita: «“Qualifying User” means you, if at any time you together with your affiliates’ gross annualized revenue is less than US$5,000,000.»
- Concesión: «solely for: (i) your Non-Commercial Purposes […]; and (ii) solely if you are a Qualifying User, use Outputs […] for commercial purposes».
- Condiciones para el uso comercial: filtros de contenido **o** revisión de lo generado antes de difundirlo, y aviso de que es contenido generado con IA cuando la ley lo exija (§2.e).
- Prohibiciones relevantes para Nexusjutsu (§ usos prohibidos): «(iv) biometric processing, (v) in any manner that infringes […] any third party’s legal rights, including rights of publicity or “digital replica” rights». **Implicación**: sustituir la cara/persona de alguien real sin su consentimiento puede vulnerar los derechos de imagen; usar FLUX 3 para cambiar personas exige aviso al usuario sobre consentimiento. Que la «sustitución de persona» sea «procesamiento biométrico» no está definido en la licencia: **interpretación pendiente de revisión jurídica**.
- El codificador Qwen3-VL-4B es Apache-2.0 («The Qwen3-VL-4B-Instruct text encoder is under Apache-2.0», ficha de BFL) y el mejorador base `flux-3-image-klein-pup` es `apache-2.0`, pero las cuantizaciones se distribuyen en el repo de BFL bajo la FLUX Kommunity License.

### Qwen-Image-Edit-2511 — Apache-2.0
- Original: https://huggingface.co/Qwen/Qwen-Image-Edit-2511. Cita: «Qwen-Image is licensed under Apache 2.0.» LoRA `lightx2v/Qwen-Image-Edit-2511-Lightning`: `apache-2.0`. Codificador Qwen2.5-VL 7B tomado de `Comfy-Org/Qwen-Image` (`apache-2.0`).

### Qwen3-VL y Qwen3.5 — Apache-2.0
- https://huggingface.co/Qwen/Qwen3-VL-8B-Instruct, https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct (`apache-2.0`); https://huggingface.co/Qwen/Qwen3.5-9B/blob/main/LICENSE (Apache-2.0).

### SeedVR2 — Apache-2.0
- https://huggingface.co/ByteDance-Seed/SeedVR2-3B y `-7B`. Cita: «SeedVR and SeedVR2 are licensed under the Apache 2.0.»

### RelayVSR — Apache-2.0
- https://huggingface.co/kopper/RelayVSR. Cita: «The checkpoints in this repository are distributed under the Apache License 2.0.» (Generador derivado de Wan2.2-TI2V-5B, Apache-2.0.)

### BiRefNet — MIT
- https://huggingface.co/ZhengPeng7/BiRefNet (`license: mit`). Ojo: `Comfy-Org/BiRefNet` incluye también `lucida.safetensors` (de `egeorcun/lucida`), que **no** está en el catálogo.

### RMBG 3.0 — CC BY-NC 4.0 (no comercial)
- https://huggingface.co/briaai/RMBG-3.0/blob/main/LICENSE: «Attribution-NonCommercial 4.0 International». Ficha: «Bria AI Model weights are open source for non commercial use only» y «commercial use of this model requires a separate commercial agreement with BRIA AI». **Confirmado: no comercial.** La interfaz debe avisarlo y ofrecer BiRefNet para uso comercial.

### Real-ESRGAN — BSD-3-Clause (no verificado en origen)
- `Comfy-Org/Real-ESRGAN` declara `license: bsd-3-clause` y remite a GitHub `xinntao/Real-ESRGAN` (no accesible). **Pendiente de confirmar en el LICENSE original.**

### RIFE y FILM — «mit-and-apache-2.0» (no verificado en origen)
- `Comfy-Org/Frame-Interpolation` declara `license_name: mit-and-apache-2.0` y remite a `hzwer/Practical-RIFE` y `google-research/frame-interpolation` (GitHub, no accesibles). La asignación «RIFE = MIT, FILM = Apache-2.0» es la lectura más probable de esa etiqueta, **no verificada**.

### SAM 3.1 — SAM License (no es Apache)
- https://huggingface.co/facebook/sam3.1/blob/main/LICENSE (acceso manual; la copia de `Comfy-Org/sam3.1/LICENSE` es idéntica). «SAM License · Last Updated: November 19, 2025».
- Concesión: «You are granted a non-exclusive, worldwide, non-transferable and royalty-free limited license […] to use, reproduce, distribute, copy, create derivative works of, and make modifications to the SAM Materials.» → **uso comercial permitido**.
- Restricción clave: «You agree not to use, or permit others to use, SAM Materials for any activities subject to the International Traffic in Arms Regulations (ITAR) or end uses prohibited by Trade Controls, including those related to military or warfare purposes, nuclear industries or applications, espionage, or the development or use of guns or illegal weapons.» Además exige cumplir las leyes de privacidad y redistribuir con copia de la licencia.

### HunyuanVideo 1.5 — Tencent Hunyuan Community License Agreement
- https://huggingface.co/tencent/HunyuanVideo-1.5/blob/main/LICENSE. Cita: «THIS LICENSE AGREEMENT DOES NOT APPLY IN THE EUROPEAN UNION, UNITED KINGDOM AND SOUTH KOREA AND IS EXPRESSLY LIMITED TO THE TERRITORY». «“Territory” shall mean the worldwide territory, excluding the territory of the European Union, United Kingdom and South Korea.»
- Comercial: solo hace falta licencia aparte si «the monthly active users of all products or services made available by or for Licensee is greater than 100 million monthly active users». Exige cumplir su Acceptable Use Policy.
- **EE. UU. no está excluido.**

### MiniMax H3 — MiniMax H3 Community License Agreement
- https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE («MiniMax H3 release date/License date: August 2, 2026») y `docs/QA-about-License.md`.
- Sección I.5: «“Excluded Territories” means the European Union, the United Kingdom, the Republic of Korea and the United States of America.» Sección I.3: «“Applicable Territory” means worldwide, excluding the Excluded Territories.»
- Fuera del territorio no se autoriza ni el uso ni los resultados: «You may not use, reproduce, modify, distribute, or display the MiniMax H3 Works or any of their Outputs or results outside the Applicable Territory.»
- Comercial: autorización escrita por encima de «20 million US dollars […] in yearly revenue» y mostrar «MiniMax H3» en la interfaz de productos comerciales.
- Q&A oficial: las organizaciones de las regiones excluidas pueden solicitar una licencia formal (https://platform.minimax.io/h3-license); la API de MiniMax sí está disponible globalmente (servicio de pago, no integrado).
- Derivados usados por el código: `ZhengmingYu/DMAD` («`minimax_h3/`: Model Derivatives of MiniMax H3, under the MiniMax H3 Community License Agreement»), `Merserk/MiniMax-H3-INT4-ConvRot` (declara la licencia de H3) y `Kijai/MiniMax-H3-experimental` (**no declara licencia**; como derivado de H3 queda sujeto a ella).

### LTX-2.3 — no verificado
- `Lightricks/LTX-2.3` declara `license_name: ltx-2-community-license-agreement` con enlace a `github.com/Lightricks/LTX-2/blob/main/LICENSE-2` (bloqueado). La auditoría previa citaba, de prensa, un umbral de 10 M USD: **sin confirmar**. No se incluye en el catálogo hasta leer el texto.

### Otros modelos descartados con licencia relevante
- VOID (`netflix/void-model`): `apache-2.0`, pero basado en `alibaba-pai/CogVideoX-Fun-V1.5-5b-InP` (licencia `other`, no leída).
- Qwen-Image 2.1 (`Comfy-Org/Qwen-Image-2.1`): `qwen-research` (no leída).
- MiniMax H3-Image: `minimax-h3-image-community-license-agreement` (no leída).

## 3. Uso en EE. UU.

| Situación | Modelos |
|---|---|
| **Bloqueado** (no se descarga ni se ejecuta; herramientas `blocked-region`) | MiniMax H3 y todos sus derivados (DMAD, INT4 de Merserk, LoRA de Kijai). Afecta a los modos actuales Simple, Avanzado, Montaje, Objeto y Desde imagen (render con H3). |
| **Permitido sin condiciones especiales** (Apache-2.0, MIT, BSD) | SCAIL-2, Wan-Animate-2, Wan-Dancer, Wan 2.2 y Fun, LightX2V, Z-Image-Turbo, FLUX.2 klein 4B, Qwen-Image-Edit-2511, Qwen3-VL, Qwen3.5, SeedVR2, RelayVSR, BiRefNet, Real-ESRGAN*, RIFE*, FILM* (*licencia de origen no verificada). |
| **Permitido con condiciones** | FLUX 3 Image Klein (comercial solo < 5 M USD, filtros o revisión, aviso de IA, sin procesamiento biométrico ni vulnerar derechos de imagen); SAM 3.1 (sin usos ITAR/militares ni vetados por controles comerciales de EE. UU.); HunyuanVideo 1.5 (EE. UU. dentro del territorio; > 100 M MAU necesita licencia). |
| **Solo uso no comercial** | RMBG 3.0. |
| **Pendiente** | LTX-2.3 (no catalogado). |

Consecuencia práctica: en EE. UU. la sustitución de personajes pasa a **SCAIL-2** y la transferencia de movimiento a **Wan-Animate-2**; ambas con licencias permisivas.

Recomendaciones para la interfaz:
1. Mostrar la licencia y la nota comercial de cada modelo antes de descargarlo; pedir confirmación explícita para FLUX 3 (repos con aceptación de licencia en HF) y para RMBG 3.0 (no comercial).
2. En herramientas que cambian personas (SCAIL-2, Wan-Animate-2, FLUX 3, Qwen-Image-Edit): aviso de consentimiento y derechos de imagen, aunque la licencia sea abierta.
3. Si `region` cambia a `EU`/`UK`/`KR`, HunyuanVideo 1.5 también queda bloqueado.

## 4. Licencias de código

| Componente | Licencia | Fuente / estado |
|---|---|---|
| Nexusjutsu (este repositorio) | MIT | `LICENSE` y `package.json` del repo. |
| ComfyUI | GPL-3.0 | Según la auditoría previa; el `LICENSE` de GitHub no se releyó en esta sesión. Debe distribuirse como programa independiente con su licencia y usarse por HTTP, sin enlazarlo. |
| Nodos personalizados para las plantillas elegidas | **Ninguno** | Todas las plantillas del catálogo usan solo nodos `comfy-core` (`cnr_id`), incluidos `WanSCAILToVideo`, `SCAIL2ColoredMask`, `SAM3_VideoTrack`, `WanAnimate2ToVideo`, `WanDancerVideo`, `SeedVR2*`, `FrameInterpolate` y `TextGenerateV2`. |
| Nodos personalizados del flujo H3 actual (README) | Varias (SolarRenderer, MiniMaxH3-Context-Loop, Fantastic-MiniMaxH3-PromptBuilder, KJNodes, controlnet_aux, VideoHelperSuite, h3-oneclick-swap, H3-FaceRefine, Impact-Pack, image-detail-contrast, Orion4D_FXMax, websocket-reconnect-fix) | En GitHub: **no verificadas** en esta sesión. Solo hacen falta para los flujos H3 (bloqueados en EE. UU.). |
| Electron | MIT | No verificado en esta sesión (dependencia de la fase F; comprobar al añadirla). |
| comfy-api-proxy 0.1.6 | No verificada | Dependencia heredada. |

### Modelos del flujo heredado «Fix faces» (no catalogados)
Según la auditoría previa: `face_yolov8m.pt` y `person_yolov8m-seg.pt` (Ultralytics, **AGPL-3.0**), InsightFace `buffalo_l` (**solo investigación no comercial**), `sam_vit_b_01ec64.pth` (Apache-2.0). No releídos aquí. Por eso «Corregir caras en vídeo» queda como **no disponible** en la nueva arquitectura hasta encontrar una alternativa con licencia clara.

## 5. Lo que queda sin verificar
1. Textos de licencia alojados solo en GitHub: LTX-2 (`LICENSE-2`), Real-ESRGAN, Practical-RIFE, FILM, ComfyUI, nodos personalizados, Electron.
2. Licencia de `Kijai/MiniMax-H3-experimental` (sin declarar) y de las LoRA SolarRenderer.
3. Si la sustitución de personas cuenta como «biometric processing» en la FLUX Kommunity License.
