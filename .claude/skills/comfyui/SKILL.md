---
name: comfyui
description: ComfyUI: API HTTP/WebSocket, nodos, workflows JSON (formato UI y formato API), modelos y LoRA, nodos personalizados y sus dependencias, compatibilidad de versiones, ejecución de grafos y gestión de memoria. Úsala al crear, convertir, validar o depurar grafos, integrar ComfyUI en una app o diagnosticar errores de ejecución.
---
<!-- Última actualización: 2026-12-04 · Sesión: recuperación ZIP 65766f9 (cabecera añadida; contenido original del laboratorio) · Tipo: normativo -->

# ComfyUI

## Fuentes oficiales (consúltalas antes de afirmar algo que dependa de la versión)
- Documentación: https://docs.comfy.org (incluye rutas del servidor y desarrollo de nodos)
- Código y versiones: https://github.com/comfyanonymous/ComfyUI (releases con paquete portable para Windows)
- Registro de nodos: https://registry.comfy.org
- Plantillas oficiales: paquete PyPI `comfyui-workflow-templates` (en Nexusjutsu, `comfyui-workflow-templates-json`).
El código fuente (`server.py`, `nodes.py`, `comfy_extras/`) es la referencia final cuando la documentación no basta.

## API del servidor (lo esencial)
- `POST /prompt` `{prompt: <grafo API>, client_id}` → `{prompt_id, number, node_errors}`. Un 400 trae `error` y `node_errors` por nodo: léelos, son precisos.
- `GET /ws?clientId=…`: mensajes `status`, `execution_start`, `executing` (`node: null` = fin), `progress`, `executed`, `execution_error`, `execution_cached`.
- `GET /history/{prompt_id}` → salidas por nodo; `GET /view?filename&subfolder&type` para descargarlas.
- `POST /upload/image` (multipart, también sirve para vídeo/máscaras en la práctica), `GET /object_info[/{clase}]` (esquema real de nodos instalados), `GET /system_stats`, `GET /queue`, `POST /interrupt`, `POST /free` `{unload_models, free_memory}`, `GET /models/{carpeta}`.

## Formatos de workflow
- **UI** (`nodes[]`, `links[]`, `widgets_values`): lo que guarda el editor. No se puede enviar a `/prompt`.
- **API** (`{"<id>": {"class_type", "inputs"}}`): entradas enlazadas como `["<id_origen>", <índice_salida>]`.
- Conversión UI→API: mapear `widgets_values` al orden de entradas de `/object_info` (cuidado con widgets extra como `control_after_generate` en semillas), descartar nodos de solo interfaz (Note, Reroute, PrimitiveNode resolviendo su valor) y expandir subgrafos/grupos. En Nexusjutsu: `tools/workflows/ui_to_api.py` y sus pruebas.
- **Validar siempre contra un ComfyUI real** (`/object_info` o `POST /prompt`), no solo con esquemas propios. En Nexusjutsu: `tools/workflows/validate_graphs.py` y `.github/workflows/comfy-validate.yml`.

## Modelos, LoRA y nodos personalizados
- Carpetas: `models/checkpoints`, `diffusion_models` (antes `unet`), `text_encoders` (antes `clip`), `vae`, `loras`, `clip_vision`, `upscale_models`, etc. `extra_model_paths.yaml` para rutas externas.
- Una LoRA debe coincidir con la arquitectura base (SD1.5/SDXL/FLUX/Wan…); mezclarla falla en silencio o da basura. Ver skill `modelos-lora`.
- Nodos personalizados: fija el commit, revisa `requirements.txt` antes de instalar (pueden degradar torch), prefiere los del registro. Nunca ejecutes `install.py` de terceros sin leerlo. En Nexusjutsu: `lib/engine/nodes.ts` y `tools/workflows/install_nodes.py`.

## Ejecución y memoria
- La caché reutiliza nodos con entradas idénticas; cambiar la semilla invalida desde el muestreador.
- Flags: `--lowvram`, `--novram`, `--reserve-vram N`, `--cache-none`/`--cache-lru N`, `--disable-smart-memory`, `--fp8_e4m3fn-unet`, `--use-sage-attention` (si está instalado). Detalles en `optimizacion-gpu`.
- Tras trabajos grandes o al cambiar de familia de modelos: `POST /free` con `unload_models: true`.
- Errores típicos: `Prompt outputs failed validation` (entrada/valor inválido o modelo inexistente: mira `node_errors`), `Allocation on device` / `CUDA out of memory`, nodo desconocido (falta el paquete o versión incompatible).

## En Nexusjutsu
Motor gestionado en `lib/engine/` (versión fijada con SHA-256), cliente directo en `lib/tools/client.ts`, enlace plantilla-modelo en `lib/tools/bindings.ts`, grafos en `workflows/tools/`. Ver `docs/arquitectura/MOTOR.md` y `HERRAMIENTAS.md`.
