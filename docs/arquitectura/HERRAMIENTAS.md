# Motor de herramientas nuevas (`lib/tools/`)

Independiente del proxy heredado y de MiniMax H3: habla directamente con ComfyUI (`COMFYUI_URL`, leída en cada ejecución, porque el motor gestionado usa puertos aleatorios).

| Archivo | Qué hace |
|---|---|
| `graph.ts` | Utilidades puras sobre grafos en formato API (copiar, fijar entradas, podar, clonar grupos). |
| `bindings.ts` | Un enlace por modelo del catálogo con plantilla validada: copia la plantilla y fija archivos, textos, tamaño, duración, semilla, lote y guardado (`nexusjutsu/<generationId>/resultado`). Quita previsualizaciones. |
| `sizes.ts` | Formato (16:9, 9:16, 1:1, 4:5, original) × calidad → tamaño múltiplo de 16/32; rejilla 4n+1 de Wan; tramos de SCAIL-2. |
| `aux-graphs.ts` | Grafo de traducción (CLIPLoader + TextGenerate de Qwen, patrón de `workflows/picture`) y grafo de detección de personas (SAM 3.1). |
| `client.ts` | Cliente de ComfyUI: `/upload/image`, `/prompt` con `client_id`, progreso real por `/ws`, `/interrupt` o `/queue {delete}`, `/history`, `/view`, `/free`. Si el WebSocket falla, sondea `/history`. |
| `runner.ts` | Ejecuta una generación: traducción, subida, pasadas, copia a `library/<id>/outputs`, borrado de las subidas de `input/nexusjutsu` (privacidad) y `/free` si no queda trabajo. |
| `requests.ts` | API: crear (multipart), comprobar antes de generar, repetir y detectar personas. Resuelve el modelo (perfil o manual), región (403), modelo sin instalar (409 + `recommendedModelId`) y avisos de memoria (409 + `needsConfirmation` hasta confirmarlos). |
| `media.ts`, `image-size.ts` | Cabecera de MP4/MOV (fotogramas, fps, tamaño), PNG de 8 bits (máscaras) y tamaño de imágenes, sin dependencias. |

Rutas: `POST /api/generations` (multipart), `POST /api/generations/check`, `POST /api/generations/detect`, y `retry`/`cancel` de siempre (despachan según `params.engine === "nexusjutsu-tools"`).

## Herramientas conectadas

| Herramienta | Modelos (plantilla) |
|---|---|
| Texto a imagen | Z-Image-Turbo int8, FLUX.2 klein 4B (destilado: 4 pasos, CFG 1) |
| Imagen a imagen, editar, vestuario | FLUX.2 klein 4B fp8 (referencias extra como `ReferenceLatent`), Qwen-Image-Edit 2511 |
| Cambiar persona en imagen, quitar objetos, fondo, restaurar rostros | Qwen-Image-Edit 2511 (instrucción por herramienta); fondo también BiRefNet (PNG transparente) |
| Ampliar imagen / vídeo | Real-ESRGAN x4plus (imagen con sus mismos nodos core; ×2 = ×4 y reducción), SeedVR2 3B |
| Interpolar | RIFE 4.26, FILM |
| Texto/imagen a vídeo | Wan 2.2 TI2V 5B; Wan 2.2 I2V 14B |
| Transferir movimiento | SCAIL-2 int8 (modo animación) y Wan-Animate-2 int8 |
| Sustituir personaje(s) | SCAIL-2 int8 |
| Baile desde música | Wan-Dancer 14B |

Sin flujo (no disponibles, con motivo): vídeo a vídeo, objeto y fondo de vídeo, alargar vídeo, corregir caras, audio para vídeo. Los modelos del catálogo sin plantilla convertida (FLUX 3, SeedVR2 7B, RelayVSR, HunyuanVideo, Wan T2V 14B, Fun Control, SCAIL-2 fp16, Wan-Animate-2 destilado, RMBG 3, Z-Image bf16) no se usan hasta convertir y validar su plantilla.

## Cómo se elige la persona

### SCAIL-2 (`video_wan21_scail2_character_replacement_int8`)
- La plantilla detecta con SAM 3 por texto: `SAM3_VideoTrack` sobre el vídeo (texto «girl, handkerchief») y sobre la foto («human»), y `SCAIL2ColoredMask` pinta cada identidad de un color (`object_indices` = lista de índices, vacío = todos; `sort_by` = orden de colores).
- **Detección previa** (`aux-graphs.ts`): el vídeo se recorta a la duración elegida y se escala al MISMO tamaño que usará la generación; `SAM3_VideoTrack` («person», hasta 6) y, por persona, `SAM3_TrackToMask(object_indices = i)` → PNG en el primer fotograma de cada tramo (0, 76, 152…), más esos fotogramas. Node mide cada máscara (recuadro y área) y guarda `detection.json`.
- **Al generar**: no se usa `object_indices` (filtraría también la máscara de la foto, que solo tiene un objeto, y los colores dejarían de casar). En su lugar, en cada tramo `SAM3_VideoTrack` del vídeo recibe `initial_mask` = la máscara de la persona elegida en el primer fotograma de ese tramo (`LoadImageMask`), sin texto y con `max_objects = 1`: así solo se sigue a esa persona y es la identidad 0, igual que la de la foto. Si la persona no está al inicio de un tramo, ese tramo vuelve a la detección por texto. Una persona que no aparece en el primer fotograma no se puede elegir (se avisa).
- **Varias personas**: una pasada por persona sustituida; la salida de una es el vídeo de la siguiente. Las no marcadas se conservan.
- **Opciones reales**: conservar el audio (entrada `audio` de `CreateVideo`), conservar fondo y cámara = `replace_mode` (sustitución) frente a animación, LoRA de destilado (borrador/estándar) frente a 40 pasos y CFG 5 (alta).
- **Corrección de la conversión**: en la plantilla convertida, la expresión `(b - c) * (a - 1)` del desplazamiento de cada tramo perdió `b = 81` y `c = 5` (eran entradas del subgrafo sin widget). El enlace añade dos `PrimitiveInt` y los conecta; sin ello, la extensión fallaría al ejecutarse aunque POST /prompt la acepte. Conviene corregirlo también en `tools/workflows/ui_to_api.py`.
- Más de 81 fotogramas: el tramo de extensión de la plantilla se clona (3, 4… tramos), compartiendo los cargadores.

### Wan-Animate-2 (`video_wan_animate2`)
La plantilla **no tiene selección de persona**: todo el vídeo (escalado) es la guía de pose de `WanAnimate2ToVideo`. Por eso elegir persona solo se ofrece con SCAIL-2; con Wan-Animate-2 se usa el vídeo completo (adecuado con una sola persona).

## Pendiente de validar en GPU
Todo lo que usa modelos grandes: calidad y memoria reales de cada herramienta, la selección por `initial_mask` de SCAIL-2, el encadenado de pasadas, los tramos clonados, Wan-Dancer con duraciones largas y la traducción con Qwen. En GitHub Actions se valida que todos los grafos enlazados sean aceptados por POST /prompt (`bind_samples.ts`) y se genera de verdad en CPU con Real-ESRGAN, BiRefNet y RIFE (`real_cpu.ts`, job `generacion-real-cpu`).
