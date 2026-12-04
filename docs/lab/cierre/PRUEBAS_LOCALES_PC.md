> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: normativo

# Pruebas locales del PC (punto 4)

Sistema de un solo comando para el PC del usuario (Windows 11, RTX 5070 Ti de 16 GB, 32 GB de RAM con ampliación prevista a 64 GB). Produce un informe JSON y Markdown **honesto**: nada se marca «correcto» si no se ejecutó.

**Estado de validación:** verificado en Linux (contenedor, sin GPU) con salidas de ejemplo inyectadas y una ejecución real de las fases `entorno` y `motores`. **No validado en Windows 11 ni con la RTX 5070 Ti ni con motores reales** hasta que el usuario lo ejecute.

## Uso en el PC

Desde la raíz del repositorio, en PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\pruebas-pc\Ejecutar-PruebasPC.ps1
```

Equivalente directo: `node --experimental-strip-types scripts/pruebas-pc/ejecutar.mjs`.

| Opción (Node / PowerShell) | Efecto |
| --- | --- |
| `--fases entorno,unitarias,lab,build,gpu,motores,benchmark` / `-Fases` | Fases a ejecutar (por defecto todas). Las no pedidas constan como `omitido`. |
| `--salida <carpeta>` / `-Salida` | Carpeta de informes. Por defecto `%LOCALAPPDATA%\Nexusjutsu\informes-pc\<fecha>`. Se rechaza dentro del repositorio, con `..`, relativa o dentro de carpetas de modelos (`models`, `lora`, `vae`, `text_encoders`, `checkpoints`…). |
| `--comparar <informe.json>` / `-Comparar` | Compara con una ejecución anterior (p. ej. antes/después de pasar a 64 GB): cambios de hardware, de estado y de medidas, añadidos a `informe.md`. |
| `--calibrar-reposo` / `-CalibrarReposo` | Toma 5 muestras de RAM/VRAM y propone reservas con `calibrarReservas`. **Solo propone, no aplica**; solo es válida con el equipo en reposo. |
| `--ejecutar-benchmark` / `-EjecutarBenchmark` | Ver «Limitaciones»: hoy queda `bloqueado`. |
| `--comfy-url`, `--lightx2v-url`, `--ollama-url` | Otras URL de motores; solo se aceptan `http://127.0.0.1` / `localhost` / `::1`. |

Salida: `informe.json`, `informe.md` y `plan-benchmark.json` (si se pide `benchmark`). Código de salida: **1** si hay algún `fallo`; **2** si los argumentos o la carpeta son inválidos; **0** en otro caso. Un `0` con veredicto `incompleto` **no** significa «todo correcto»: hay comprobaciones pendientes, bloqueadas u omitidas.

Primera ejecución sugerida (rápida, sin compilar): `-Fases entorno,gpu,motores,benchmark`. Con ComfyUI, LightX2V y Ollama ya arrancados por el usuario, `motores` comprueba los nodos que el laboratorio necesita.

## Fases y estados

Estados: `correcto` (se ejecutó y cumplió) · `fallo` (se ejecutó y no cumplió) · `pendiente` (falta algo por hacer o arrancar) · `bloqueado` (falta hardware/software que impide ejecutarla) · `omitido` (no pedida o no aplicable).

| Fase | Qué hace (solo lectura) | Casos honestos |
| --- | --- | --- |
| `entorno` | SO, Node (≥ 22.6), `ffmpeg`/`ffprobe`, `nvidia-smi` (modelo, VRAM, driver, CUDA), RAM total, módulos de RAM (PowerShell, solo Windows), espacio libre, perfil 32/64 GB | Sin `nvidia-smi` → `bloqueado`; `nvidia-smi` que falla o sin `ffmpeg` → `fallo`; RAM distinta de 32/64 → `pendiente` |
| `unitarias` | `npm test` | código ≠ 0 o pruebas fallidas → `fallo` |
| `lab` | `node --test --experimental-strip-types test/lab/*.test.ts` | ídem |
| `build` | `npm run build` | ídem |
| `gpu` | RAM y VRAM antes (al empezar la ejecución) y después (al llegar a la fase) con `nvidia-smi` | sin GPU → VRAM `bloqueado`; sin medición inicial → `pendiente` |
| `motores` | ComfyUI `/system_stats` y `/object_info` de `VAEDecodeTiled`, `RIFE VFI`, `FILM VFI`, `SeedVR2VideoUpscaler`; LightX2V `/health`; Ollama `/api/tags` y modelo del asistente | motor no arrancado → `pendiente: motor no arrancado`; nodo ausente → `bloqueado`; modelo no descargado → `pendiente` (nunca se descarga) |
| `benchmark` | Genera el plan de `lib/lab/benchmark/plan.ts` | ejecución real: `omitido` sin bandera, `bloqueado` con ella (ver abajo) |

Los nombres de nodo RIFE/FILM/SeedVR2 vienen de `NODOS_MOTOR` (`lib/lab/motores/adaptadores/comfyui.ts`) y **no están verificados con una instalación real**: si falta «RIFE VFI» puede que el nodo se llame distinto; el informe lo dice.

## Cifras ESTIMADAS

El perfil orientativo (`equilibrado` para 16 GB + 32 GB; `maxima-calidad-segura` para 16 GB + 64 GB), la reserva de RAM para Windows (6144 MB), el disco mínimo (20480 MB) y el plan de benchmark son **ESTIMADOS** (`lib/lab/recursos/perfiles.ts`, `reservas.ts`, `benchmark/plan.ts`); en el informe esas comprobaciones llevan «(estimado)». Solo las mediciones reales del PC los sustituyen. No se añadió ninguna cifra nueva.

## Limitaciones

- **Sin ejecutor de benchmark real:** el repositorio solo tiene plan, esquema, almacén y comparador. `--ejecutar-benchmark` deja la comprobación `bloqueado` (no se lanza ningún motor ni se inventan mediciones). Cuando exista un ejecutor, producirá `EjecucionBench` con origen `medido`, que `lib/lab/benchmark/comparar.ts` ya sabe comparar. La comparación entre ejecuciones de esta herramienta (`--comparar`) usa los informes propios, no `comparar.ts`, porque este espera ejecuciones de benchmark.
- El plan usa modelos de **ejemplo** (`ejemplo-14b`, `ejemplo-5b`); hay que sustituirlos por los reales cuando se decida el benchmark.
- La fase `gpu` mide «antes/después» del conjunto de fases pedidas; no es un pico de VRAM (para picos hace falta el monitor de `lib/lab/recursos/monitor.ts` durante un trabajo real).
- Las salidas de `nvidia-smi` y PowerShell se probaron con **ejemplos**; el formato real en Windows 11 con la RTX 5070 Ti está por verificar (en WDDM la VRAM por proceso suele ser `[N/A]`).
- `npm test`, `lab` y `build` tardan (hasta 30 minutos cada una antes de dar `fallo` por tiempo agotado); `build` modifica `.next/` del repositorio, como siempre.
- No toca BIOS, voltajes, límites eléctricos ni térmicos; no descarga modelos; no arranca motores; no sale de `127.0.0.1`.

## Archivos

`scripts/pruebas-pc/ejecutar.mjs` (CLI), `scripts/pruebas-pc/Ejecutar-PruebasPC.ps1` (envoltorio), `lib/lab/pruebas-pc/nucleo.ts` (lógica pura), `lib/lab/pruebas-pc/fases.ts` (fases con E/S inyectada), `test/lab/pruebas-pc.test.ts`.
