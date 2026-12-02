# Herramientas → plantillas oficiales de ComfyUI

**Fuente:** paquete `comfyui-workflow-templates-json` 0.1.149 (leído el 2026-12-02). Modelos e ids: `lib/models/catalog.json` y [`../INVENTARIO_MODELOS.md`](../INVENTARIO_MODELOS.md). Licencias: [`../INVENTARIO_LICENCIAS.md`](../INVENTARIO_LICENCIAS.md).

## Reglas comunes
- **Nodos personalizados: ninguno.** Todas las plantillas de esta tabla usan solo nodos `comfy-core` (`cnr_id: "comfy-core"` en el JSON). Las plantillas son formato «UI» con subgrafos: el motor debe convertirlas a formato API (`workflows/tools/*.api.json`) y fijar en ellas los nombres de archivo del catálogo.
- **ComfyUI ≥ 0.46.0** cubre el `minComfyUIVersion` de todas (máximo: RMBG 3.0 = 0.46.0).
- **Traducción**: si `translatePrompts` está activo y el modelo no está verificado en español, pasar el prompt por `TextGenerateV2` con `qwen3.5-9b-w4a8` (o `qwen3-vl-8b-int8`) antes de codificarlo. Detalles en INVENTARIO_MODELOS §6.
- **Audio original**: las plantillas de SCAIL-2 y Wan-Animate-2 ya conectan el audio del vídeo de entrada a `CreateVideo`; conservarlo.
- **Perfil** (`fast`/`balanced`/`quality`): elige el id de catálogo según la tabla de INVENTARIO_MODELOS §2; los parámetros de abajo indican qué cambia entre perfiles.
- Parámetros comunes que conviene exponer siempre: semilla (y «variantes» = N semillas), proporción/resolución con valores válidos del modelo, duración en segundos (convertida a fotogramas válidos del modelo).

## Imagen

### Texto a imagen (`text-to-image`)
| Perfil | Modelo | Plantilla |
|---|---|---|
| Rápido | `flux-2-klein-4b` | `image_flux2_klein_text_to_image` (usar solo el modelo destilado `flux-2-klein-4b`; la rama «base» de la plantilla se omite) |
| Equilibrado | `z-image-turbo-int8` | `image_z_image_turbo_int8` (8 pasos, `res_multistep`, CFG 1, 1024×1024) |
| Calidad | `flux-3-image-klein-base-int8` | `image_flux3_klein_t2i` (destilado: `image_flux3_klein_distilled_t2i`) |
- **Entradas**: prompt (texto).
- **Exponer**: proporción (1:1, 3:4, 4:3, 9:16, 16:9 → tamaño del latente vacío), número de imágenes, semilla. En FLUX 3, el mejorador de prompt (`TextGenerateV2`) es parte de la plantilla: exponer «Mejorar prompt» (on/off).

### Imagen a imagen / Editar imagen / Cambiar ropa / Quitar objeto (`image-to-image`, `image-edit`, `image-outfit`, `image-object-remove`)
| Perfil | Modelo | Plantilla |
|---|---|---|
| Rápido | `flux-2-klein-4b-fp8` | `image_flux2_klein_image_edit_4b_distilled` (2 imágenes de entrada) |
| Equilibrado | `flux-3-image-klein-int8` | `image_flux3_klein_distilled_image_edit` (16 pasos, CFG 1, `ReferenceMultiLatent`) |
| Calidad | `qwen-image-edit-2511-int8` | `image_qwen_image_edit_2511_int8` (LoRA Lightning: 4 pasos/CFG 1 activada; sin ella 40 pasos/CFG 4) |
- **Entradas**: imagen a editar; opcional, imágenes de referencia (ropa, objeto); instrucción en texto. Para «Quitar objeto», la instrucción («remove the …»); opcionalmente una máscara de `sam-3.1` (`utility_image_segment_sam3`) para limitar la zona.
- **Exponer**: instrucción, referencias (FLUX 3 admite hasta 10 según su ficha), conservar tamaño original o megapíxeles, «modo rápido» (LoRA de 4 pasos en Qwen), semilla.

### Cambiar persona en imagen (`image-person-swap`)
- Modelos: `flux-3-image-klein-int8` (rápido), `qwen-image-edit-2511-int8` (equilibrado: ficha «Improved Multi-Person Consistency»), `flux-3-image-klein-base-int8` (calidad). Flujo «Desde imagen» actual: `flux-3-image-klein-desde-imagen`.
- Plantillas: las de edición anteriores con dos entradas (escena + persona).
- **Entradas**: foto de la escena, foto(s) del personaje (biblioteca `Character`), instrucción opcional.
- **Exponer**: qué persona sustituir (si hay varias: máscara SAM 3.1 por texto), mantener pose/iluminación, semilla. Mostrar el aviso de consentimiento (ver licencias).

### Fondo de imagen (`image-background`)
| Perfil | Modelo | Plantilla |
|---|---|---|
| Rápido | `birefnet` | `utility_birefnet_remove_background` |
| Equilibrado (sustituir fondo) | `qwen-image-edit-2511-int8` | `image_qwen_image_edit_2511_int8` con instrucción «replace the background with …» |
| Calidad (no comercial) | `rmbg-3-int8` | `utility_rmbg3_remove_background` (Qwen3-VL escribe la instrucción de recorte; 4 pasos) |
- **Entradas**: imagen; opcional: imagen o descripción del nuevo fondo; para RMBG, una frase opcional sobre el material.
- **Exponer**: quitar (PNG con transparencia) / sustituir por color, imagen o descripción. Avisar «solo uso no comercial» al elegir RMBG 3.0.

### Ampliar imagen (`image-upscale`)
- Rápido `real-esrgan-x4plus` (plantilla `utility-gan_upscaler`, que es de vídeo: para imagen basta `UpscaleModelLoader` + `ImageUpscaleWithModel`, ambos core); equilibrado `seedvr2-3b-int8` (`utility_seedvr2_3b_int8_upscale_image`); calidad `seedvr2-7b-int8` (`utility_seedvr2_7b_int8_upscale_image`).
- **Entradas**: imagen. **Exponer**: factor (×2/×4) o resolución destino.

### Restaurar caras (`image-face-restore`) — aproximación
- No hay plantilla oficial específica. Opciones: `seedvr2-7b-int8` (restauración general, plantilla de ampliación con factor ×1–×2) o `qwen-image-edit-2511-int8` con instrucción («restore the face, keep identity»).
- **Entradas**: imagen. **Exponer**: intensidad (factor/denoise) y comparación antes/después. Marcar en la interfaz como «experimental».

## Vídeo

### Texto a vídeo (`text-to-video`)
| Perfil | Modelo | Plantilla |
|---|---|---|
| Rápido | `wan-2.2-ti2v-5b` | `video_wan2_2_5B_ti2v` (1280×704, 121 fotogramas, 24 fps, 20 pasos) |
| Equilibrado | `wan-2.2-t2v-14b-fp8` | `video_wan2_2_14B_t2v` (LoRA de 4 pasos) |
| Calidad | `hunyuanvideo-1.5-t2v-720p` | `video_hunyuan_video_1.5_720p_t2v` sin el grupo de superresolución 1080p |
- **Entradas**: prompt. **Exponer**: duración (5 s por defecto; fotogramas = 4n+1 en Wan), proporción (horizontal/vertical/cuadrado), calidad (pasos o LoRA rápida), semilla.

### Imagen a vídeo (`image-to-video`)
| Perfil | Modelo | Plantilla |
|---|---|---|
| Rápido | `wan-2.2-ti2v-5b` | `video_wan2_2_5B_ti2v` (conectar la imagen de inicio) |
| Equilibrado | `hunyuanvideo-1.5-i2v-720p-fp8` | `video_hunyuan_video_1.5_720p_i2v`: cambiar el difusor por `…_i2v_cfg_distilled_fp8_scaled`, CFG 1 y quitar la superresolución |
| Calidad | `wan-2.2-i2v-14b-fp8` | `video_wan2_2_14B_i2v` (con LoRA: 4 pasos, CFG 1; sin ella: 20 pasos, CFG 3,5) |
| Baile desde música | `wan-dancer-14b-fp8` | `video_wan_dancer` |
- **Entradas**: imagen inicial + prompt. Wan-Dancer: foto del personaje + archivo de audio.
- **Exponer**: duración, fps (16 en Wan 14B, 24 en 5B/Hunyuan), proporción, semilla. Wan-Dancer: estilo de baile (lista de la plantilla: latino, clásico chino, K-Pop, street…), amplitud de movimiento (baja–máxima), duración (5–30 s); avisar de que necesita mucha VRAM.

### Vídeo a vídeo (`video-to-video`)
- `wan-2.2-fun-control-5b` (`video_wan2_2_5B_fun_control`, 704×704, 121 fotogramas) y `wan-2.2-fun-control-14b-fp8` (`video_wan2_2_14B_fun_control`).
- **Entradas**: vídeo de control, imagen de referencia opcional, prompt. La plantilla solo trae el preprocesador core `Canny` (bordes); para pose o profundidad harían falta las plantillas oficiales `utility_sdpose_ood_video_to_pose_map` o `utility_depth_anything3_video_depth_estimation`, cuyos modelos **no** están catalogados todavía.
- **Exponer**: tipo de control, fuerza, duración, resolución, semilla.

### Transferir movimiento (`motion-transfer`)
| Perfil | Modelo | Plantilla |
|---|---|---|
| Rápido | `wan-animate-2-distill-int8` | `video_wan_animate2_distilled` (10 pasos, `lcm`, sin CFG) |
| Equilibrado | `wan-animate-2-int8` | `video_wan_animate2` |
| Calidad / mantener el escenario | `scail-2-int8` (modo animación) | `video_wan21_scail2_character_replacement_int8` con `replace_mode = false` |
- **Entradas**: foto del personaje (cuerpo entero si el vídeo es de cuerpo entero), vídeo guía.
- **Wan-Animate-2** necesita dos textos: `text_1` «Character appearance description: … Background description: …» (solo aspecto, sin acciones) y `text_2` con el movimiento («a person dancing»). Generarlos automáticamente con `qwen3-vl-8b-int8` a partir de la foto y del vídeo, y dejar editar el fondo.
- **Exponer**: fondo nuevo (texto) y punto de vista de cámara (Wan-Animate-2), resolución (832×480 por defecto), duración: cada subgrafo genera 81 fotogramas (~3,4 s); para más, el motor debe encadenar subgrafos (`continue_motion` + `video_frame_offset`), porque el bucle nativo aún no está en ComfyUI según la nota de la plantilla. Fuerza de pose.

### Sustituir personaje (`character-swap`)
- Modelo: `scail-2-int8` (rápido: LoRA LightX2V activada, 6 pasos, CFG 1; equilibrado: 6 pasos + LoRA DPO; calidad: `scail-2-fp16` o 40 pasos/CFG 5 sin LoRA de destilado).
- Plantilla: `video_wan21_scail2_character_replacement_int8` (`replace_mode = true`, por defecto).
- **Entradas**: vídeo original, foto del personaje, prompt que describe el vídeo resultante (aspecto final), texto SAM para la persona del vídeo (`sam3_video_object`, por defecto «human») y para la foto (`sam3_image_object`).
- **Exponer**: a quién sustituir (texto SAM o selección sobre la detección), resolución (896×512 por defecto; lados múltiplos de 32; la ficha recomienda 704p para sustitución), duración: tramos de 81 fotogramas con solape de 5 mediante el subgrafo «Extend» (`segment_index` 1, 2, …; desplazamiento 76 × (índice − 1)), modo turbo, fuerza de pose. Conserva fondo, cámara y audio.

### Sustituir varios personajes (`multi-character-swap`) — no verificado en local
- Modelo: `scail-2-int8`. La ficha declara escenas multipersonaje, pero la plantilla toma **una** referencia.
- Propuesta: una pasada por personaje, cada una con su foto y su texto/máscara SAM (o `initial_mask` de `SAM3_VideoTrack` tomada de la detección), usando la salida de la pasada anterior como vídeo de entrada. Exponer la lista «persona del vídeo → personaje».
- Riesgo: degradación acumulada entre pasadas; medir antes de prometer más de 2 personas.

### Objeto en vídeo (`video-object`) — parcial
- `sam-3.1` con `utility_video_segment_sam3` (`SAM3_Detect`) o `SAM3_VideoTrack`: seguimiento y máscara del objeto por texto.
- Quitar o cambiar el objeto de forma generativa **no está disponible** en EE. UU. con 12–16 GB (H3 bloqueado; VOID pide ≥ 40 GB). Con la máscara sí se puede: difuminar, pixelar, recolorear o recortar.
- **Entradas**: vídeo, texto del objeto. **Exponer**: umbral de detección (0,5 por defecto), efecto a aplicar.

### Fondo de vídeo (`video-background`) — parcial
- `sam-3.1` (máscara de la persona por texto) + composición core (`ImageCompositeMasked`) sobre un fondo nuevo (imagen fija, color o vídeo).
- **Entradas**: vídeo, fondo nuevo. **Exponer**: objeto a conservar («person»), suavizado del borde, fondo. Regenerar el fondo con IA no está disponible sin H3.

### Extender vídeo (`video-extend`)
- Rápido: `wan-2.2-ti2v-5b` desde el último fotograma (`video_wan2_2_5B_ti2v`). Equilibrado/calidad: `wan-2.2-i2v-14b-fp8` (`video_wan2_2_14B_i2v`, o `video_wan2_2_14B_flf2v` si el usuario aporta el fotograma final).
- **Entradas**: vídeo (el motor extrae el último fotograma), prompt de continuación, opcional fotograma final.
- **Exponer**: segundos a añadir, prompt, unir con el original (concatenar). Nota: hay un salto visible si el vídeo original no es de Wan; avisar.

### Ampliar vídeo (`video-upscale`)
| Perfil | Modelo | Plantilla |
|---|---|---|
| Rápido | `real-esrgan-x4plus` | `utility-gan_upscaler` |
| Equilibrado | `seedvr2-3b-int8` o `relayvsr-x2-int8` | `utility_seedvr2_3b_int8_upscale_video` (×2, 1 paso, troceado temporal) / `utility_relayvsr_video_x2_upscale` |
| Calidad | `relayvsr-x4-int8` | `utility_relayvsr_video_x4_upscale` |
- **Entradas**: vídeo. **Exponer**: factor (×2/×4), dividir en tramos (memoria), conservar audio y fps.

### Interpolar fotogramas (`video-interpolate`)
- `rife-4.26` (rápido) y `film-net` (calidad), misma plantilla `utility_video_frame_interpolation` (`FrameInterpolate`).
- **Entradas**: vídeo. **Exponer**: multiplicador (×2 por defecto; ×3, ×4), «aplicar el multiplicador a los fps» (sí = más fluido; no = cámara lenta).

### Corregir caras en vídeo (`video-face-fix`) — no disponible
Sin plantilla oficial ni modelo con licencia clara. El flujo heredado (`face.api.json`) usa YOLO (AGPL-3.0), InsightFace (no comercial) y nodos de terceros. Se recomienda `availability: "unavailable"` con el motivo «Sin modelo local con licencia adecuada».

### Audio para vídeo (`video-audio`) — no disponible
Ningún modelo abierto con plantilla oficial añade audio a un vídeo ya existente. H3 genera audio pero está bloqueado en EE. UU.; LTX-2.3 genera audio solo con vídeo nuevo y su licencia no está verificada. Motivo sugerido: «No hay un modelo local permitido para esta función».

## Modelos auxiliares
| Uso | Modelo | Plantilla / nodo |
|---|---|---|
| Traducir prompts | `qwen3.5-9b-w4a8` | `llm_qwen3_5_text_gen` (`TextGenerateV2`) |
| Describir foto o vídeo (prompts automáticos de Wan-Animate-2 y SCAIL-2) | `qwen3-vl-8b-int8` | `llm_qwen3vl_text_gen` (`TextGenerateV2`) |
| Detectar y seguir personas/objetos | `sam-3.1` | `utility_video_segment_sam3`, `utility_image_segment_sam3` |

## Herramientas bloqueadas en EE. UU.
Con `region = "US"` (y también `EU`, `UK`, `KR`) todo lo que depende de `minimax-h3-ref2va-int8-dmad` es `blocked-region`: los modos heredados Simple, Avanzado, Montaje, Objeto y el render de «Desde imagen». La parte FLUX de «Desde imagen» (`flux-3-image-klein-desde-imagen`) sí puede usarse como `image-person-swap`.
