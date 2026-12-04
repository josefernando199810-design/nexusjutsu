---
name: optimizacion-gpu
description: Optimización de GPU y memoria para inferencia local con CUDA y PyTorch: VRAM, RAM, offloading, caché, procesamiento secuencial, cuantización y recuperación ante falta de memoria (OOM). Úsala al diagnosticar errores de memoria, lentitud, al ajustar perfiles por hardware o al diseñar colas que comparten una GPU.
---
<!-- Última actualización: 2026-12-04 · Sesión: recuperación ZIP 65766f9 (cabecera añadida; contenido original del laboratorio) · Tipo: normativo -->

# Optimización GPU

## Diagnóstico primero
- `nvidia-smi` (driver, versión CUDA máxima, VRAM usada/libre, procesos). En Windows además el "uso compartido de memoria GPU" del Administrador de tareas: si sube, el driver está desbordando a RAM (WDDM sysmem fallback) y todo va 10× más lento.
- PyTorch: `torch.cuda.is_available()`, `torch.version.cuda`, `torch.cuda.get_device_capability()` (Blackwell RTX 50xx = 12.0, necesita PyTorch con CUDA 12.8+), `torch.cuda.max_memory_allocated()`.
- Mide el pico de VRAM por herramienta y resolución; no confíes en cifras de catálogo.

## Palancas (de menor a mayor impacto en calidad/velocidad)
1. **Liberar entre trabajos**: descargar modelos que no se van a reutilizar (`POST /free` en ComfyUI), `torch.cuda.empty_cache()`, `gc.collect()`.
2. **Procesamiento secuencial**: un trabajo de GPU a la vez (cola única; en Nexusjutsu `lib/queue/scheduler.ts`). Encoders de texto y VAE cargados solo cuando hacen falta.
3. **Precisión**: bf16/fp16; pesos fp8 o int8; encoders de texto en fp8 o en CPU.
4. **Offloading**: `--lowvram` (por bloques), `--reserve-vram`, block swap en modelos de vídeo, VAE por teselas (tiled decode).
5. **Menos trabajo**: menor resolución con reescalado posterior, menos fotogramas por tramo y concatenar, menos pasos con modelos destilados/LoRA de pocos pasos.
6. **Atención eficiente**: SDPA (por defecto), SageAttention/FlashAttention si están instalados y son compatibles con la GPU.

## Recuperación ante OOM
- Capturar el error (`torch.OutOfMemoryError`, "Allocation on device", "CUDA out of memory") → liberar memoria → reintentar **una vez** con un perfil inferior (resolución/tramo menor, lowvram). Si vuelve a fallar, marcar el trabajo como fallido con un mensaje claro y la sugerencia concreta.
- Nunca reintentar en bucle; nunca dejar la cola bloqueada.
- RAM del sistema también cuenta: con 32 GB, cargar dos modelos de vídeo de 14B a la vez puede agotar la RAM aunque la VRAM aguante. Comprueba el archivo de paginación de Windows.

## Perfiles por hardware
Define perfiles (p. ej. 8/12/16/24 GB) con parámetros probados, no inventados; marca como "estimado" lo que no se haya medido. Equipo de referencia del dueño de Nexusjutsu: RTX 5070 Ti 16 GB, 32 GB RAM (ver `docs/PLAN_MULTIUSUARIO.md`).
