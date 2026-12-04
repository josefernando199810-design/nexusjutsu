# Informe de pruebas — Fase 6: Modelos, LoRA y biblioteca de workflows
**Fecha:** 2026-12-03 · **Rama local:** `lab/nube-fases-5-17` · **Base:** `f3896ce` · Componentes aislados, **no integrados**. Comando: `node --test --experimental-strip-types test/lab/<archivo>.test.ts`

| Archivo | Pruebas | Tipo | Resultado |
|---|---|---|---|
| `test/lab/biblioteca.test.ts` | 14 | simuladas | 14/14 |
| `test/lab/workflows.test.ts` | 15 | simuladas (esquema object_info de prueba; 1 grafo real del repo para formato y dependencias) | 15/15 |
| `test/lab/importador.test.ts` | 24 | simuladas (cabeceras safetensors/GGUF sintéticas, rutas Windows con `path.win32` y `realpath` inyectado) | 24/24 |

## No verificado
- Inventario real: **no se inventa desde la nube**. Contrastar con los archivos instalados y `/object_info` del ComfyUI del PC.
- Explorador de recursos (Hugging Face, Civitai, ComfyUI Registry): **bloqueado por la red de esta sesión**; no se descargó nada.
- Validación contra un `/object_info` real completo y con los workflows privados del dueño.
- Interfaz del importador (arrastrar y soltar) y verificación en navegador.
- Clasificación con **modelos reales** (las cabeceras de prueba son sintéticas). Wan 2.1 y 2.2 no se distinguen por claves; Z-Image comparte patrones con Lumina 2 (confianza baja).
- Windows: si `realpath` devuelve el prefijo `\\?\`, `validarRutaServidor` lo rechazaría. Normalizarlo antes de integrar.
