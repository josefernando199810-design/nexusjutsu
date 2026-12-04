# Secuencia cinematográfica — arquitectura de imágenes, guía y editor (bloque S1)

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: informativo
> Complementa `CONTRATO_SECUENCIA.md` (normativo) y `MONTAJE.md` (bloque S2, vídeo). Si hay choque, gana el documento más reciente.

## Qué es
Módulo propio del menú (`/secuencia-cinematografica`, justo debajo de «Crear imagen»). Crea varias imágenes relacionadas con una
**guía visual compartida**, las deja editar una a una y las une en vídeo (S2). No toca `imagen.ts`, `imagen-arquitectura.ts` ni
`seleccion/**`: reutiliza `construirGrafoImagen`, `leerRecursos`, `peticionSeleccion`, `dimensiones`, `mapearReferencias` y el cliente ComfyUI.

## Módulos (`lib/lab/secuencia/`)
| Archivo | Función |
| --- | --- |
| `tipos.ts` | Tipos, constantes y validación estricta (guía, escena, versión, parámetros de trabajos). Calidad exactamente Normal/Medio/Ultra. |
| `almacen.ts` | `<datos>/secuencias/<dueño>/<id>/secuencia.json` + `escenas/<eid>/v<n>.<ext>`. Escritura atómica y cerrojo por secuencia; las versiones **nunca se sobrescriben** (flag `wx`). Lo ajeno no existe (404, también para administración). |
| `escenas.ts` | Operaciones puras: orden, insertar, eliminar (solo de la secuencia; los archivos se conservan), aprobar, prompt, referencias, `objetivosGenerar` (nunca devuelve aprobadas), `aplicarPlan` (conserva aprobadas). |
| `guia.ts` | Prompt fijo de guía, bloqueos como texto, semilla por escena derivada de la base (`sha256(base:escena:intentos)`; opción «misma semilla»). |
| `referencias.ts` | Modelo y LoRA de la guía (obligatorios: si falta uno, la escena se **bloquea con motivo**), reunión de referencias (escena → personajes → aprobadas vecinas → estilo → ambiente, máx. 4), condicionamiento real y grafo de escena (texto o img2img). |
| `mejora.ts` | «Mejorar a Medio/Ultra»: escalado + refinado con denoise bajo; la mejora parte del original más reciente y es una versión nueva. |
| `planificar.ts` | Prompt general → prompts por escena: asistente local si responde; si no, reglas (arco narrativo de 12 pasos). Siempre declara la fuente; nunca inventa datos. |
| `flujo.ts` | Las 11 etapas del flujo para mostrarlas en la página. |
| `puente-montaje.ts` | Import dinámico tolerante de S2 (`validarPlanMontaje`, `ejecutoresSecuenciaMontaje`); si falta, el formulario de vídeo se muestra con el motivo. |

Ejecutores: `lib/lab/app/ejecutores/secuencia.ts` (`secuencia-imagenes`, `secuencia-mejora`, `secuencia-video` ← S2). Página:
`lib/lab/app/paginas/secuencia.ts` (+ `estatico/secuencia.{js,css}`).

## Decisiones
1. **Generación secuencial.** Un trabajo = una cola de escenas; una escena a la vez en ComfyUI; cada imagen se guarda en cuanto termina.
   El árbitro de recursos concede un solo «pesado» al trabajo entero (`nucleo/recursos.ts`: imágenes y mejora pesados, vídeo ligero).
2. **Reanudación tras corte.** Cada escena y versión llevan `trabajoId`; al reanudar el mismo trabajo, lo que ese trabajo ya guardó no se repite.
   Una escena «generando» sin trabajo vivo vuelve a pendiente (`reconciliar`). Pausar = cancelar el trabajo; «Reanudar» encola otro con lo pendiente.
3. **Aprobadas intactas.** Ni regenerar el resto, ni replanificar, ni mejorar la secuencia las tocan. Regenerar una aprobada exige autorización explícita
   (quita la aprobación); la versión anterior queda en el historial. «Mejorar» solo incluye aprobadas con la casilla «Incluir aprobadas».
4. **Guía → condicionamiento real.** IP-Adapter solo si los nodos **y** los modelos existen en el `/object_info` real (catálogo de `tecnicas.ts`); si no, la
   referencia no entra en el grafo y se **declara** en las notas de la versión y en `avisos-secuencia.txt`. Redux/PuLID/InstantID/ControlNet no se detectan hoy.
   LoRA de la guía, modelo fijado tras la primera elección automática (consistencia) y semilla base derivada.
5. **12 bloqueos** (los 10 del contrato más «dirección» y «continuidad», pedidos por el usuario).
6. **Mejora a Ultra.** Escalado con modelo (`UpscaleModelLoader` + `ImageUpscaleWithModel`, núcleo de ComfyUI) solo si está instalado y listado; si no, `ImageScale` lanczos
   declarado. Refinado: Medio 1 pasada (denoise 0.25), Ultra 2 pasadas (0.30 y 0.20). **Valores ESTIMADOS, no medidos con GPU.** Tope de 16 Mpx de salida (se reduce la escala y se declara).
7. **Personajes de «Mis personajes»:** el almacén compartido solo guarda descripción, rasgos e imágenes; sin «ficha de identidad» más rica, las imágenes entran como referencia de personaje.
8. **Animar escena (imagen→vídeo): oculto con motivo.** «Crear video» actual solo encadena fragmentos propios; `video.ts` no admite una imagen inicial subida. No se simula.
9. **Plantilla de flujo en Motion:** no se añadió a `motion/flujos` (el editor de nodos modela herramientas de Motion; añadirle nodos de secuencia exigía tocar tipos/ejecución con riesgo para las 23 plantillas). La página muestra el flujo de 11 etapas.
10. **Errores en POST:** como en toda la aplicación, un POST fallido responde 303 con el motivo en el aviso; los GET ajenos responden 404.

## Nodos verificados (código oficial de ComfyUI, 2026-12-04)
`CheckpointLoaderSimple`, `LoraLoader`, `CLIPTextEncode`, `EmptyLatentImage`, `KSampler`, `VAEDecode`, `VAEEncode(pixels, vae)`, `LoadImage`, `ImageScale(image, upscale_method, width, height, crop)`,
`UpscaleModelLoader(model_name)`, `ImageUpscaleWithModel(upscale_model, image)`, `SaveImage` (`nodes.py`, `comfy_extras/nodes_upscale_model.py`). IP-Adapter: ComfyUI_IPAdapter_plus (ya integrado en `tecnicas.ts`).

## Pruebas
`test/lab/secuencia-almacen.test.ts` (almacén, aislamiento, escenas, planificación de 7), `secuencia-ejecutores.test.ts` (ComfyUI FALSO: nodos/LoRA/referencias/calidad, secuencial, reanudación, aprobadas sha256, mejora conserva original),
`secuencia-app.test.ts` (HTTP real con CSRF, ajeno→404, menú, Chromium 1440/1024/390). Ayudante: `test/lab/ayudantes/secuencia-fake.ts`.

## Sin validar
Ejecución con ComfyUI/GPU y modelos reales (IP-Adapter, escaladores), asistente local real, y Windows. Hasta entonces, sin motor el trabajo queda **pendiente de validación**.
