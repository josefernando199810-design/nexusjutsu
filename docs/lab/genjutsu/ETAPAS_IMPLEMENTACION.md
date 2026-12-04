# GENJUTSU Control · implementación de las 16 etapas

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa (Bloque G) · Tipo: vivo

Estado: **las 16 etapas tienen manejador** y ya no queda ningún adaptador suelto. Todo lo que usa ComfyUI está **verificado
contra ComfyUI FALSO** (con los esquemas leídos del código oficial) y **pendiente de GPU/Windows** contra el real. Clasificación de
resultados: `verificado realmente` (ffmpeg, disco, cliente HTTP, validador) · `verificado mediante simulación` (ComfyUI falso) ·
`pendiente de Windows/GPU` · `bloqueado` (con motivo).

## 1. Cómo funciona

- Plan y ejecución: `lib/lab/genjutsu/etapas.ts` (16 etapas, claves, dependencias) → `lib/lab/etapas/ejecutar.ts` (manifiesto con sha256,
  reutiliza/repite, `EtapaBloqueada`). Cableado en la app: `lib/lab/app/ejecutores/video.ts` → `genjutsu-etapas.ts`
  (`ejecutarEtapasGenjutsu`) con `comfy` (cliente de `comfy.ts`, `/object_info`, `/free`) y `motorFragmentos`.
- Cada etapa de GPU: plantilla JSON versionada (`lib/lab/genjutsu/workflows/*.json`, descrita en `manifiesto.json`) → marcadores `{{x}}` →
  **validación contra el `/object_info` real del ComfyUI conectado** (`workflows/index.ts`) → envío por `clienteComfy`
  (a través de `crearEjecutorComfyui` / `crearEjecutorMotorComfy`). Un nodo ausente bloquea la etapa con «falta el nodo «X» del paquete Y
  (repo)»; un modelo ausente con «falta el modelo/valor «Z» … ComfyUI ofrece …». Nunca se envía un grafo no validado ni se simula nada.
  Sin ComfyUI: «No hay motor disponible: ComfyUI no responde … no se simula».
- Esqueleto según anatomía del **destino** (`lib/lab/genjutsu/control-pose.ts`): humano → DWPose; cuadrúpedo → esqueleto AP-10K de
  destino (AnimalPose si el origen es animal, DWPose si es humano con transferencia «adaptada»); ave/serpentiforme con mapeo explícito →
  su esqueleto; ave/serpentiforme/otro sin mapeo → **máscaras + flujo**. Nunca un esqueleto humano para quien no lo es.
- Datos no archivo de ComfyUI (`openpose_json`): `datosUi` de `comfy.ts` (`ui` de `/history`) → `lib/lab/genjutsu/poses.ts` los asigna
  a cada personaje por la caja de su máscara y los dibuja en CPU.

## 2. Tabla: etapa → manejador → plantilla → nodos → modelos → estado real

Rama y archivo = donde se **leyó** el nodo en su código oficial (2026-12-04, raw.githubusercontent.com): `INPUT_TYPES`/`define_schema` y
`NODE_CLASS_MAPPINGS`. Los nombres de archivo de modelo son los habituales y van marcados **«a confirmar en el PC»** (el validador los
compara con `/object_info`).

| # | Etapa | Manejador | Plantilla | Nodos (repo · archivo verificado) | Modelos («a confirmar en el PC») | Estado real |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Análisis de escena | `manejadores-ffmpeg.ts` | — | ffmpeg/ffprobe | — | verificado realmente (ya existía) |
| 2 | Seguimiento | `manejadores-comfy.ts` `seguimiento_personajes` | `seguimiento_sam2` (una ejecución **por personaje**) | `DownloadAndLoadSAM2Model`, `Sam2VideoSegmentationAddPoints`, `Sam2VideoSegmentation` (kijai/ComfyUI-segment-anything-2 · `nodes.py` · main); `VHS_LoadVideo`, `VHS_VideoCombine` (Kosinkadink/ComfyUI-VideoHelperSuite · `videohelpersuite/*.py` · main); `MaskToImage` (comfyanonymous/ComfyUI · `comfy_extras/nodes_mask.py` · master) | `sam2.1_hiera_base_plus.safetensors` (carpeta `models/sam2`; el nodo lo descarga si falta) | CPU (cajas por fotograma + `seguimiento.ts`: pistas, oclusiones, avisos) verificado realmente; SAM 2 mediante simulación; **pendiente de GPU** |
| 3 | Pose | `extraccion_pose` | `pose_dwpose` · `pose_animalpose` · `flujo_unimatch` (según control) | `DWPreprocessor`, `AnimalPosePreprocessor` (`node_wrappers/dwpose.py`), `Unimatch_OptFlowPreprocessor` (`node_wrappers/unimatch.py`) — Fannovel16/comfyui_controlnet_aux · main | `yolox_l.onnx`, `dw-ll_ucoco_384.onnx`, `rtmpose-m_ap10k_256.onnx`, `gmflow-scale2-regrefine6-mixdata.pth` (en `custom_nodes/comfyui_controlnet_aux/ckpts`; descarga automática) | asignación persona→personaje, transferencia y dibujo del esqueleto de destino: verificado realmente (CPU); nodos: simulación; **pendiente de GPU** |
| 4 | Profundidad y cámara | `profundidad_camara` | `profundidad_depthanything` | `DepthAnythingV2Preprocessor` (`node_wrappers/depth_anything_v2.py`, comfyui_controlnet_aux · main) | `depth_anything_v2_vitl.pth` | profundidad: simulación, pendiente de GPU. **Cámara NO estimada** (no hay nodo verificado): `camara.json` lo declara; se conserva por construcción (fondo original) |
| 5 | Máscaras | `mascaras` (CPU) | — | ffmpeg (`dilation`, `blend`) | — | verificado realmente: umbral + dilatación por personaje y unión; parte de las máscaras de SAM 2 |
| 6 | Audio | `manejadores-ffmpeg.ts` | — | ffmpeg | — | verificado realmente (ya existía) |
| 7 | Instrucciones | `manejadores-instrucciones.ts` (CPU) | — | texto determinista; refinado opcional con el asistente | — | **verificado realmente**: funciona sin asistente; el refinado se acepta solo si responde algo válido |
| 8 | Preparación | `preparacion` (CPU) | — | ffmpeg (`xstack`, `pad`) | — | verificado realmente: tamaño de generación (múltiplos de 16, área ≤ 1280×720) y **una** imagen de referencias (VACE solo recibe una) |
| 9 | Movimiento | `movimiento` (CPU) | — | ffmpeg (`maskedmerge`, `gblur`, `blend`) | — | verificado realmente: control = fotogramas originales fuera de la máscara + esqueleto de destino/flujo enmascarado dentro; `mascara_control.mp4` (blanco = generar) |
| 10 | Fragmentos | `manejadores-fragmentos.ts` + motor `motores/adaptadores/fragmento-comfy.ts` (`motorFragmentosDesdeEjecutor`) | `fragmento_vace` (Wan 2.1 VACE) | `UNETLoader`, `CLIPLoader`, `VAELoader`, `ModelSamplingSD3`, `CLIPTextEncode`, `ImageToMask`, `LoadImage`, `WanVaceToVideo`, `KSampler`, `TrimVideoLatent`, `VAEDecode` (comfyanonymous/ComfyUI · `nodes.py`, `comfy_extras/nodes_wan.py`, `nodes_model_advanced.py`, `nodes_mask.py` · master); `VHS_*` | `wan2.1_vace_14B_fp16.safetensors` (alt. `wan2.1_vace_1.3B_fp16.safetensors`), `umt5_xxl_fp8_e4m3fn_scaled.safetensors`, `wan_2.1_vae.safetensors` (sin descarga automática) | continuidad (últimos ≤4 fotogramas como control con máscara 0), recorte, tamaño y validación 4k+1: verificado realmente; VACE: simulación; **pendiente de GPU** |
| 11 | Continuidad | `manejadores-fragmentos.ts` | — | ffmpeg | — | verificado realmente (ya existía) |
| 12 | Sincronía labial | `sincronia_labial` | `sincronia_latentsync` | `LatentSyncNode` (ShmuelRonen/ComfyUI-LatentSyncWrapper · `nodes.py` · main), `LoadAudio` (ComfyUI · `comfy_extras/nodes_audio.py`) | modelos del wrapper (se descargan solos al instalarlo) | une los fragmentos (misma lógica que la 13) y exige ±2 fotogramas; LatentSync: simulación; **pendiente de GPU** |
| 13 | Unión | `manejadores-ffmpeg.ts` | — | ffmpeg | — | verificado realmente; **ahora alcanzable en la app** (la 10 recibe `motorFragmentos`) |
| 14 | Interpolación | `interpolacion` | `interpolacion_rife` | `RIFE VFI` (Fannovel16/ComfyUI-Frame-Interpolation · `vfi_models/rife/__init__.py` · main) vía `crearEjecutorMotorComfy("rife")` | `rife49.pth` (descarga automática) | multiplicador entero (24→60 sale a 72 y se **informa**, no se remuestrea); RIFE: simulación; **pendiente de GPU** |
| 15 | Restauración | `restauracion` | `restauracion_seedvr2` | `SeedVR2LoadDiTModel`, `SeedVR2LoadVAEModel`, `SeedVR2VideoUpscaler` (numz/ComfyUI-SeedVR2_VideoUpscaler · `src/interfaces/*.py` · main) vía `crearEjecutorMotorComfy("seedvr2")` | `seedvr2_ema_3b_fp8_e4m3fn.safetensors`, `ema_vae_fp16.safetensors` (los cargadores descargan: autorizarlo antes) | exige mismo nº de fotogramas (±2); SeedVR2: simulación; **pendiente de GPU** |
| 16 | Exportación | `manejadores-ffmpeg.ts` | — | ffmpeg | — | verificado realmente; alcanzable en la app |

Dónde se decidió «CPU» aunque la hoja de ruta dijera ComfyUI: 2 (cajas/seguimiento), 5, 8, 9. No hay nodo verificado que haga eso mejor
que ffmpeg y es **determinista y reanudable**; lo que sí es GPU (SAM 2, pose, profundidad) está en 2, 3 y 4.

## 3. Decisiones de diseño y límites conocidos (no se esconden)

1. **SAM 2 combina objetos en una máscara**: se ejecuta una vez por personaje con su **punto inicial** (`peticion.puntos`: `{identidad:[{x,y}]}`,
   0..1 del primer fotograma). Con **un** personaje sin punto se usa el centro del encuadre (heurística marcada en `pistas.json`); con
   varios sin puntos la etapa 2 queda **bloqueada** («un punto inicial de cada uno»).
2. **Pose**: el origen humano usa DWPose (`openpose_json` de 18 puntos); el animal, AnimalPose (AP-10K). `topologiaOrigen` (`coco17`,
   `dwpose133`, `ap10k17`) es opcional en la petición. La transferencia **humano → cuadrúpedo es «adaptada»** y **no reorienta los ejes**
   (humano vertical, cuadrúpedo horizontal): se transfieren ritmo y fase. Se avisa en `poses.json`.
3. **Control VACE**: dentro de la máscara va el esqueleto/flujo («reactive» en VACE) y fuera el fotograma original («inactive»): el fondo y
   la cámara no se regeneran. Un esqueleto de destino distinto del cuerpo original añade un halo (`gblur`) a la máscara.
4. **Referencias**: VACE (`WanVaceToVideo.reference_image`) recibe una imagen; varias se montan en cuadrícula con el aspecto exacto de la
   generación (el nodo recorta al centro). Máximo 6.
5. **Profundidad**: se genera (etapa 4) pero la v1 del control VACE no la usa (`movimiento.json → profundidad.usadaEnControl:false`).
6. **Cámara**: no se estima. Pendiente: nodo verificado (DepthCrafter/MegaSaM) si hace falta mover la cámara.
7. **Tamaño**: Wan exige múltiplos de 16 y el área se acota (1280×720); si el origen es mayor se genera menos y se **dice** en
   `condiciones.json`; la etapa 15 puede devolver detalle. El motor de fragmentos reescala (lanczos) si el vídeo devuelto no mide lo pedido.
8. **Un único prompt** para todos los fragmentos (el de la etapa 7); prompts por fragmento: pendiente.
9. **Destinos con métodos mezclados** (uno con esqueleto y otro con flujo) se componen en el mismo vídeo de control; la calidad de esa
   mezcla no está medida.
10. **InfiniteTalk** (alternativa a LatentSync, mencionada en la hoja de ruta) no está implementada: solo LatentSync.
11. Variante de **aislamiento por referencia de SAM 2** (para varias personas casi idénticas) pendiente.

## 4. Pruebas

| Archivo | Qué prueba | Real / simulado |
| --- | --- | --- |
| `test/lab/genjutsu-etapas-gpu.test.ts` | plantillas ↔ esquemas verificados y manifiesto; validador (nodo/modelo ausente); **las 16 etapas en la app** (cola + `video.ts`, 10→11→13→16 con ffmpeg real, composición del control comprobada por PSNR y máscara); sin nodo → bloqueada con «falta el nodo… del paquete…»; sin modelo → «falta el modelo»; sin ComfyUI → «No hay motor disponible»; etapa 7 sin asistente; varios personajes (puntos, pistas); animal → AnimalPose y nunca DWPose; humano→cuadrúpedo → esqueleto AP-10K de destino; ave → solo flujo; sin `openpose_json` → bloqueada; corte en la 10 y reanudación (1–9 reutilizadas) | ffmpeg/disco/cliente HTTP reales; ComfyUI **simulado** (rechaza grafos que el esquema no admite) |
| `test/lab/pc/genjutsu-real.test.ts` | cada plantilla contra el `/object_info` real y las etapas con ComfyUI real | solo con `NX_COMFY_URL`; **la ejecuta Codex** |

## 5. Lista exacta de validación para Codex (Windows + GPU)

Orden recomendado; anotar para cada paso `verificado realmente` / `bloqueado: motivo` / `falla: error`.

1. Instalar en ComfyUI (sin descargar modelos de más: el usuario autoriza): ComfyUI-VideoHelperSuite, comfyui_controlnet_aux,
   ComfyUI-segment-anything-2 (kijai), ComfyUI-Frame-Interpolation, ComfyUI-SeedVR2_VideoUpscaler (numz) y, para la 12,
   ComfyUI-LatentSyncWrapper. ComfyUI del núcleo reciente (con `WanVaceToVideo` y `TrimVideoLatent`).
2. Arrancar ComfyUI en `127.0.0.1:8188` y ejecutar **solo la comprobación de plantillas**:
   `$env:NX_COMFY_URL="http://127.0.0.1:8188"; node --test --experimental-strip-types test/lab/pc/genjutsu-real.test.ts`
   (bash: `NX_COMFY_URL=http://127.0.0.1:8188 node --test …`). Cada plantilla sale OK o **omitida con el motivo exacto** (nodo/modelo que falta o
   entrada que cambió en la versión instalada). Corregir plantillas (`lib/lab/genjutsu/workflows/*.json`) y la tabla de nodos (`nodos.ts`) con lo
   que devuelva el `/object_info` real; **no** tocar las pruebas con ComfyUI falso para que sigan verdes: si un esquema real difiere, actualizar
   `nodos.ts` con el esquema real y volver a ejecutar `node --test --experimental-strip-types test/lab/genjutsu-etapas-gpu.test.ts`.
3. Confirmar los **nombres de modelo** de la tabla (§2) con `GET /object_info` (`UNETLoader`, `CLIPLoader`, `VAELoader`, `DownloadAndLoadSAM2Model`,
   `RIFE VFI`, `SeedVR2LoadDiTModel/VAELoader`). Si difieren, se pueden forzar con `DepsComfy.modelos` (marcador → nombre) o añadirlos a
   `MODELOS_TIPICOS` (`lib/lab/etapas/comfy-ejecucion.ts`).
4. Prueba real con un clip corto (2–4 s, 1 persona) y una imagen de referencia:
   `NX_COMFY_URL=… NX_GENJUTSU_VIDEO=C:\ruta\clip.mp4 NX_GENJUTSU_REF=C:\ruta\ref.png NX_GENJUTSU_PUNTO=0.5,0.6 node --test --experimental-strip-types test/lab/pc/genjutsu-real.test.ts`.
   Imprime el estado de cada etapa y la carpeta de resultados. Revisar **a ojo**: `seguimiento_personajes/mask-*.mp4` (¿la máscara es la persona?),
   `extraccion_pose/poses.mp4`, `movimiento/movimiento.mp4` y `mascara_control.mp4`, `fragmentos/*.mp4`, `exportacion/final.mp4`.
5. Puntos concretos a confirmar (cada uno puede cambiar una línea):
   - `DWPreprocessor`/`AnimalPosePreprocessor` devuelven `ui.openpose_json` (lista de un dict por fotograma; `people` normalizado / `animals` en píxeles).
   - `VHS_LoadVideo` acepta `video` con subcarpeta (`nexus-lab/…`) subida por `/upload/image`; `LoadAudio` igual con el `.wav`.
   - `Sam2VideoSegmentationAddPoints.coordinates_positive` como texto JSON `[{"x":…,"y":…}]` en píxeles; `Sam2VideoSegmentation` devuelve la máscara del vídeo.
   - Wan VACE: control + máscara + una referencia producen `frames` exactos tras `TrimVideoLatent`; muestreo (`uni_pc`/`simple`, 30 pasos, cfg 6, shift 8) a ajustar.
   - LatentSync: fotogramas devueltos = los de la unión (la etapa exige ±2) y su fps (el wrapper trabaja a 25 fps).
   - RIFE: nº de fotogramas `(N-1)×m+1`. SeedVR2: mismo nº de fotogramas y `resolution`/`batch_size` (4n+1) válidos para la VRAM.
   - Tiempos y VRAM por etapa (la plantilla `fragmento_vace` con 14B puede necesitar la variante 1.3B o `fp8`); `POST /free` entre etapas ya está conectado.
6. Anatomías: repetir 4 con `NX_GENJUTSU_ANATOMIA=cuadrupedo` (origen humano → esqueleto AP-10K de destino) y, con un vídeo de un animal,
   `NX_GENJUTSU_TOPOLOGIA=ap10k17 NX_GENJUTSU_ANATOMIA=cuadrupedo` (debe usarse AnimalPose y no DWPose); y `NX_GENJUTSU_ANATOMIA=ave` (solo flujo).
7. Reanudación real: cortar ComfyUI a mitad de la etapa 10 y relanzar el mismo trabajo: las etapas 1–9 deben salir «reutilizada» y el
   fragmento terminado no repetirse.

## 6. Fuera de lo previsto (cambios mínimos en archivos de otros)

Ver el informe del bloque: `lib/lab/genjutsu/etapas.ts` (parámetro `cuadrupedos` de la etapa 3, solo si existe un destino cuadrúpedo, para que cambiar
la anatomía repita la pose), `lib/lab/app/ejecutores/comfy.ts` (`datosUi`) y `motores/adaptadores/comfyui.ts` (nombres de nodo verificados de RIFE/FILM/SeedVR2).

## 7. Pantalla: puntos, topología, interpolación, restauración y estado de etapas (bloque U1, 2026-12-04)
> Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: vivo.

La petición del ejecutor ya aceptaba `topologiaOrigen`, `puntos`, `interpolar`, `fpsInterpolado` y `restaurar`; ahora la pantalla (`lib/lab/app/paginas/genjutsu.ts`, `estatico/genjutsu.{js,css}`) los envía. Tarjeta «Puntos y etapas opcionales» (estados asignar/probar/aprobar; `POST /genjutsu-control/:id/opciones`, guardado en `Flujo.opciones`):

- **Topología de pose del origen** (`coco17`, `dwpose133`, `ap10k17`): servidor valida contra `TOPOLOGIAS` y comprueba con `planearTransferencia` que exista transferencia a la anatomía de cada personaje con referencia (p. ej. origen animal → sustituto humanoide se rechaza con el motivo; se vuelve a comprobar al encolar si luego cambió la anatomía).
- **Punto inicial por personaje (SAM 2):** el fotograma 0 lo extrae el servidor con ffmpeg real (`GET /editar-video/fotograma/:id?t=0`, ya existente, solo del dueño) y se muestra como `<img>`; con JavaScript un clic fija el punto del personaje elegido (marca numerada); **sin JavaScript** hay campos X/Y (%) por personaje. Servidor: X e Y juntos, 0–100 %, solo personajes del flujo; se guardan como 0..1 y viajan como `puntos: {identidad:[{x,y}]}` (solo de identidades con referencia; en «video-referencia» la clave es `video`). Con varios personajes y puntos incompletos la pantalla **avisa** (la etapa 2 quedará bloqueada; no se inventa el punto): no se bloquea el encolado para no cambiar el flujo existente.
- **Interpolar (RIFE)** con fps objetivo (debe superar los fps del vídeo, ≤ 240) y **Restaurar/escalar (SeedVR2)**: casillas → `interpolar`, `fpsInterpolado`, `restaurar`. Entran en el plan de etapas (14 y 15) solo si se piden.
- **Estado de las etapas:** tarjeta «Etapas de GENJUTSU» con la tabla de `estado-etapas.json` del último trabajo del flujo (n.º, título, estado, motivo de bloqueo sin rutas, «reutilizada»), solo para su dueño. Hasta que el trabajo escribe ese archivo, indica el estado del trabajo y su motivo. La etapa 12 (sincronía labial) solo aparece si se conservan los labios, así que lo normal son 15 filas.
- **Verificado:** `test/lab/genjutsu-pantalla-puntos.test.ts` — HTTP real, ffmpeg real (fotograma JPEG real y etapas 1/6/16 reales), Chromium real (clic → X/Y → petición), Chromium sin JavaScript, validaciones y aislamiento (POST ajeno → 303 con aviso, GET ajeno → 404). **No verificado:** la ejecución real de las etapas de GPU con esos parámetros (ComfyUI/GPU/Windows).
