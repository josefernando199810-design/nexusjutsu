# Fase 5.2 — Mecanismos de memoria de ComfyUI (investigación)

**Fuente:** código oficial de ComfyUI **v0.47.0** (versión fijada por Nexusjutsu), leído el 2026-12-03 desde `raw.githubusercontent.com/comfyanonymous/ComfyUI/v0.47.0/`: `comfy/cli_args.py`, `comfy/model_management.py`, `server.py`.
**No consultado (bloqueado por la red de esta sesión):** docs.comfy.org, registry.comfy.org, Hugging Face, Civitai. **Pinokio:** no verificado; sus lanzadores de ComfyUI usan los mismos argumentos de línea de órdenes, sin mecanismos propios comprobados aquí.

## Hallazgos que cambian decisiones
1. **Dynamic VRAM activo por defecto** (`enables_dynamic_vram()`: activo salvo `--disable-dynamic-vram`, `--highvram`, `--gpu-only`, `--novram`, `--cpu`). Con él, **`--lowvram` no hace nada**. No usar `--lowvram` como palanca de perfil.
2. **Reserva por defecto**: `EXTRA_RESERVED_VRAM` = 400 MB (Linux) / **600 MB en Windows** (por la VRAM compartida), +100 MB en algunos casos; `--reserve-vram GB` la sustituye.
3. **`--vram-headroom GB`**: DynamicVRAM intenta mantener esa VRAM totalmente libre **contando la de otras aplicaciones** (por NVML; `--disable-nvml-pressure` usa CUDA). Es la palanca correcta para convivir con el navegador, juegos o el modelo conversacional (fase 7).
4. **Caché por presión de RAM (`--cache-ram`) es el modo por defecto**: umbral activo por defecto 10 % de la RAM (mín. 2 GB, máx. 10 GB). Alternativas mutuamente excluyentes: `--cache-classic`, `--cache-lru N`, `--cache-none` (menos memoria, reejecuta todo), `--high-ram`.
5. **`POST /free {unload_models, free_memory}`** solo pone indicadores en la cola de prompts; se aplican **entre prompts**, así que **no interrumpe una generación activa**. Es la forma segura de "liberar recursos propios" entre etapas o con la cola vacía (ya usada en `lib/engine/free.ts`).
6. **`GET /system_stats`** da RAM total/libre y, por dispositivo, VRAM total/libre (y la de torch): fuente para medir márgenes reales desde el motor.
7. **Offload**: `--async-offload` (activo por defecto en NVIDIA), `--fast-disk` (carga dinámica desde disco NVMe en vez de RAM sin anclar), `--disable-pinned-memory`, `--disable-smart-memory` (descarga agresiva a RAM: traslada presión de VRAM a RAM; solo si hay RAM disponible medida).
8. **Precisión**: `--fp8_e4m3fn-unet`, `--fp8_e4m3fn-text-enc`, `--fp16-vae`/`--bf16-vae`/`--cpu-vae`, `--supports-fp8-compute`. Preferible elegir archivos ya cuantizados (fp8/int8 del catálogo) en el grafo antes que forzar flags globales.
9. **Atención**: `--use-sage-attention`, `--use-flash-attention` requieren paquetes instalados en el Python embebido; **no se instalan** (regla: no instalar nodos/paquetes desconocidos). PyTorch SDPA es el valor por defecto.
10. **`--force-output-rerun`**: pensado para servidores multiusuario que borran salidas tras cada trabajo. Relevante si Nexusjutsu limpia salidas de ComfyUI tras copiarlas a la biblioteca.

## Qué aplicar (compatible y medible)
| Palanca | Nivel | Perfil | Cómo se mide |
|---|---|---|---|
| `--reserve-vram` | arranque | todos (Windows ≥ 0,6 GB; más si hay otras apps medidas) | VRAM usada por otros procesos (nvidia-smi) |
| `--vram-headroom` | arranque | económico/equilibrado cuando convive con el chat local | pico de VRAM por etapa + otros procesos |
| `--cache-ram a b` | arranque | económico: umbrales bajos; máxima calidad segura: por defecto | RAM disponible real |
| `--cache-none` | arranque | solo económico extremo (equipos ≤ 16 GB de RAM) | tiempo extra medido por reejecución |
| `POST /free` | entre etapas / cola vacía | todos | VRAM libre antes y después |
| VAE por teselas (`VAEDecodeTiled`) | por grafo | vídeo y > 4 MP | pico de VRAM en la decodificación |
| Archivos fp8/int8 | por grafo | según VRAM | catálogo + medición |

Los flags de arranque exigen reiniciar el motor: solo con la cola vacía y sin trabajos activos.

## Pendiente (requiere GPU)
Medir en la RTX 5070 Ti 16 GB / 32 GB RAM: pico de VRAM y RAM por herramienta con y sin `--vram-headroom`, efecto de `--cache-ram` en tiempos de etapas encadenadas, y si `--fast-disk` ayuda con el disco del dueño. Ninguna cifra de esta tabla es una medición.
