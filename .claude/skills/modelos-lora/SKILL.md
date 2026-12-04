---
name: modelos-lora
description: Investigación y verificación de modelos y LoRA en Hugging Face, Civitai, GitHub y ComfyUI Registry antes de recomendarlos o descargarlos: compatibilidad de arquitectura, licencia (incluidas restricciones regionales), dependencias, tamaño, hash y si ya existen en el equipo. Úsala siempre que vayas a proponer, catalogar o descargar un modelo, LoRA o nodo personalizado.
---
<!-- Última actualización: 2026-12-04 · Sesión: recuperación ZIP 65766f9 (cabecera añadida; contenido original del laboratorio) · Tipo: normativo -->

# Modelos y LoRA

## Lista de verificación (todas las casillas antes de recomendar)
1. **¿Ya existe?** Revisa el catálogo del proyecto (`lib/models/catalog.json`, `docs/INVENTARIO_MODELOS.md`) y los modelos instalados. No dupliques un modelo en otro formato sin motivo.
2. **Procedencia**: repositorio oficial del autor u organización. Desconfía de resubidas. En Civitai, comprueba autor, versión y fecha.
3. **Licencia**: léela en la fuente (no en un resumen). Anota: uso comercial sí/no, restricciones de región (p. ej. MiniMax H3 excluye EE. UU., UE, Reino Unido y Corea del Sur), obligaciones de atribución, modelos "gated" que requieren aceptar términos y token. Registra en `docs/INVENTARIO_LICENCIAS.md`.
4. **Compatibilidad**: arquitectura base exacta (una LoRA de Wan 2.1 no sirve para Wan 2.2 14B sin verificarlo; SDXL ≠ SD1.5 ≠ FLUX), formato (`.safetensors` preferido; **rechaza `.ckpt`/`.pt`/pickle** de fuentes no oficiales), nodo de ComfyUI que lo carga y versión mínima.
5. **Tamaño y recursos**: tamaño real del archivo (cabecera HTTP o API de HF: `https://huggingface.co/api/models/<repo>/tree/main`), VRAM estimada (skill `ia-local`), espacio en disco.
6. **Integridad**: SHA-256 publicado (HF lo muestra por archivo LFS) y verificación tras descargar.
7. **Dependencias**: nodos personalizados, encoders de texto, VAE o `clip_vision` que necesita.

## Descargas
- Las descargas grandes (> 1 GB) requieren autorización del usuario: indica tamaño, licencia y destino.
- Reanudables, verificadas por hash, a la carpeta de modelos configurada; nunca dentro del repositorio.
- Tokens (HF, Civitai) solo al dominio que corresponde, nunca en logs ni en commits.
- No ejecutes scripts que acompañen a un modelo.

## Fuentes
Hugging Face (API `huggingface.co/api/models`), Civitai (API `civitai.com/api/v1/models`), GitHub (releases), ComfyUI Registry (`registry.comfy.org`). Si la red del entorno bloquea un dominio, dilo; no inventes datos de un modelo que no pudiste consultar.
