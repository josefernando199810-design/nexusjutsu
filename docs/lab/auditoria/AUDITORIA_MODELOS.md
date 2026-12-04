> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: guía operativa (Bloque M)

# Auditoría de modelos: biblioteca multidisco, motor de pruebas, clasificación, NO_UTIL y consolidación

Guía exacta para ejecutar en Windows (Codex). El código vive en `lib/lab/auditoria-modelos/` y el ejecutable en `scripts/auditoria/modelos.mjs`.
**Estado:** verificado realmente en Linux con árboles de archivos sintéticos y servidores HTTP falsos (44 pruebas); **pendiente de Windows / GPU / ComfyUI y Ollama reales** (ver «Qué validar en el PC»).

## Reglas que no se rompen
1. **Nunca se borra un modelo.** `no-util` mueve con `rename` dentro de la misma unidad; un cambio de unidad (EXDEV) es un fallo, no una copia.
2. **Nunca se copia entre unidades**, salvo `consolidar` (lo pidió el usuario): copia verificada por SHA-256 y **el original se queda en su sitio** (F1, 2026-12-04); apartarlo exige `--apartar-originales` (segunda confirmación; nunca LoRA ni modelos con referencias activas).
3. **LoRA de imagen y sus bases compatibles se conservan siempre** (incluidos duplicados de LoRA): llevan `protegido` y el plan los bloquea.
4. **No se descarta por tamaño.** Lento pero de mejor calidad → «Calidad superior» (se conserva).
5. **Nunca se degrada la calidad en silencio.** La fase rápida es una prueba de carga (pocos pasos) y se rotula así; la de calidad usa parámetros altos. Cambiar precisión/resolución/pasos lo decide el usuario.
6. **Sin evidencia suficiente → «Pendiente de evaluación».** Nada se inventa: sin workflow comparable el caso es «no aplicable».
7. Todo lo destructivo exige `--aplicar` **y** confirmación (`--confirmo` o escribir `SI`); sin ella no se mueve nada.

## Preparación (una vez)
```powershell
cd <repo>
$A = "node --experimental-strip-types --no-warnings scripts/auditoria/modelos.mjs"
$S = "D:\NexusjutsuData\auditoria"          # salida por defecto en Windows (configurable con --salida)
# Plantillas de las ubicaciones habituales (SIN verificar: confirma cada ruta antes de añadirla):
Invoke-Expression "$A ubicaciones --sugeridas $env:USERNAME"
# Añadir ubicaciones (cada una puede estar en otra unidad; --raiz-unidad solo si la unidad no es la letra de la ruta):
Invoke-Expression "$A ubicaciones --anadir D:\lora --etiqueta 'LoRA (D:)' --prioridad 10 --salida $S"
Invoke-Expression "$A ubicaciones --anadir C:\Forge-Neo\models --etiqueta 'Forge Neo' --prioridad 30 --salida $S"
Invoke-Expression "$A ubicaciones --anadir C:\Users\$env:USERNAME\Downloads\Nexusjutsu --prioridad 20 --salida $S"
Invoke-Expression "$A ubicaciones --anadir C:\Users\$env:USERNAME\Downloads --prioridad 25 --salida $S"
```
`configuracion.json` (en la salida) admite además: `hardware` (`vramGB` 16, `ramGB` 32 por defecto), `motores` (URLs de ComfyUI/Ollama), `referencias`
(`motores`/`presets`/`workflows`: nombres de archivo de modelo en uso activo, que ningún movimiento tocará), `funciones` (asociación explícita
`"patrón*.safetensors": ["texto-imagen"]`), `carpetaComfyUI`, `carpetaForgeNeo`, `destinoConsolidacion`.
`--ubicacion RUTA` (repetible) añade una ubicación solo para esa ejecución.

## Subcomandos
| Comando | Qué hace | Escribe |
| --- | --- | --- |
| `inventario` | Recorre todas las ubicaciones sin copiar; clase/familia/precisión por cabecera; **incompletos** (safetensors con tamaño ≠ cabecera, GGUF truncado, `.part`), **dañados** (cabecera inválida), inseguros (pickle), desconectadas, workflows `.json` que referencian modelos, **cambios de ubicación** (mismo hash en otra ruta → actualiza el registro). | `inventario.json`, `registro-modelos.json`, `cache-hash.json` |
| `duplicados` | Por etapas: tamaño → hash parcial → SHA-256 completo solo si hace falta (caché por ruta+tamaño+mtime). | `duplicados.json` |
| `rutas [--escribir-en <carpeta ComfyUI> --confirmo]` | `extra_model_paths.yaml` con varias raíces por categoría y argumentos de Forge Neo (`--ckpt-dirs`, `--lora-dirs`…). Solo ubicaciones conectadas y archivos completos. Con `--escribir-en` hace copia `.bak` y escritura atómica. | `extra_model_paths.yaml`, `forge-neo-argumentos.txt` |
| `probar [--fase rapida\|calidad\|ambas] [--solo <id\|nombre>] [--reanudar] [--ollama \| --ollama-modelos a,b] [--comfy-url U] [--ollama-url U] [--carpeta-workflows D] [--carpeta-casos D] [--reintentar-fallos] [--sin-sensores] [--pid-motor N] [--listar]` | Motor reanudable (ver abajo). | `probar/resultados.jsonl`, `probar/indice.json`, `probar/evidencia/…`, `evaluaciones.json` |
| `clasificar` | Aplica las reglas de abajo a inventario + resultados + evaluaciones. | `clasificacion.json` |
| `no-util --plan` / `--aplicar [--confirmo]` | Plan y ejecución del apartado seguro. | `no-util-plan.json`, `no-util/<id>.manifiesto.json`, `.restaurar.ps1`, `.restaurar.mjs` |
| `consolidar --destino D:\Modelos (--plan \| --aplicar [--confirmo]) [--reserva-gb N] [--raiz-unidad D:\]` | Consolidación en D: (ver abajo). | `consolidacion-plan.json`, manifiesto, `extra_model_paths.yaml` regenerado |
| `restaurar <manifiesto> [--id X] [--sin-hash]` | Devuelve lo apartado a su ruta original (sin sobrescribir; verifica SHA-256). | actualiza el manifiesto |
| `informe` | Informe Markdown + JSON y hoja de evaluación visual. | `informe.md`, `informe.json`, `evaluaciones.json` |

Código de salida: `0` correcto · `1` hubo fallos o falta de confirmación · `2` argumentos inválidos. `--reanudar` **debe pasarse** para continuar; sin él `probar` rehace todos los casos.

### Secuencia recomendada
```powershell
Invoke-Expression "$A inventario --salida $S"; Invoke-Expression "$A duplicados --salida $S"
Invoke-Expression "$A rutas --salida $S"                                   # revisa extra_model_paths.yaml antes de usarlo
Invoke-Expression "$A probar --fase rapida --reanudar --ollama --salida $S" # ComfyUI y Ollama deben estar en marcha
Invoke-Expression "$A probar --fase calidad --reanudar --salida $S"
#   → una persona/Codex rellena $S\evaluaciones.json (puntuacion 0-10 por modelo y caso)
Invoke-Expression "$A clasificar --salida $S"; Invoke-Expression "$A informe --salida $S"
Invoke-Expression "$A no-util --plan --salida $S"                           # revisar; después --aplicar --confirmo
Invoke-Expression "$A consolidar --plan --destino D:\Modelos --salida $S"
```

## Motor de pruebas (`probar`)
- **Casos** en `lib/lab/auditoria-modelos/casos/*.json` (uno por función: texto→imagen, imagen→imagen, edición, LoRA, texto→vídeo, imagen→vídeo, intercambio de movimiento,
  segmentación, seguimiento, restauración, escalado, interpolación, asistente, visión, embeddings, reranker, voz). Mismo prompt, semilla y parámetros para todos los modelos de la función.
  Referencias sintéticas (imagen, máscara, vídeo, audio) se generan con ffmpeg en `<salida>\referencias` (no se versionan binarios).
- **Incluidos con workflow** (grafos con nodos núcleo de ComfyUI): texto→imagen (checkpoint), imagen→imagen, LoRA sobre base. **Sin plantilla** (`workflow: null`): el resto de funciones de ComfyUI
  → quedan «no aplicable» hasta que se aporte `<carpeta-workflows>\<id-del-caso>.api.json` (formato API con marcadores `{{modelo}}`, `{{prompt}}`, `{{semilla}}`, `{{ref:<id>}}`…). Ollama: asistente, visión, embeddings y reranker (por generación: Ollama no tiene endpoint de rerank).
- **Fases:** `rapida` = carga + 1 inferencia mínima; `calidad` = solo si la rápida pasó **y** hay otro modelo comparable en esa función (o el caso lo exige); 3 repeticiones para medir estabilidad.
- **Estado persistente tras cada caso:** `resultados.jsonl` (solo añade; una línea `inicio` y una `resultado` por caso) + `indice.json` (atómico; si falta se reconstruye del JSONL). Un fallo no detiene el resto. Matar el proceso a mitad: al reanudar el caso interrumpido se rehace y los válidos no se repiten.
- **Huella** = SHA-256 de (SHA-256 del modelo + hash del workflow/petición + versión del motor + parámetros/fase/repeticiones/base/referencias + configuración relevante). Si cambia algo, el resultado se invalida y se repite. Los fallos deterministas (oom, incompatible, no-disponible, otro) no se repiten con la misma huella salvo `--reintentar-fallos`; los transitorios (conexión, timeout, cancelado) sí.
- **Métricas objetivas** (en `resultados.jsonl`, `metricas`): tiempos total/carga/generación/liberación, RAM del proceso y del sistema, VRAM y temperatura máximas (nvidia-smi cada 500 ms; **sin sensor → `null`**), resolución, fps, fotogramas, duración, tokens/s, dimensión de embedding, estabilidad (éxitos/intentos, media, desviación), hashes de salida y si las repeticiones coinciden, archivos de evidencia por caso (`probar\evidencia\<modelo>\<caso>-<fase>\`). El tiempo de carga de ComfyUI no lo da su API: se **estima** como (1.ª repetición − mejor repetición siguiente) y se rotula así; en Ollama lo informa el motor (`load_duration`).
- **Evaluación visual aparte:** `evaluaciones.json` (y la vista en `informe`/`hoja`) con una fila por (modelo, caso); la rellena una persona o Codex (`puntuacion` 0–10, criterios, notas). Se conserva al regenerar.
- **Endpoints usados** (verificados en el código oficial el 2026-12-04): ComfyUI `POST /prompt`, `GET /history/{id}`, `GET /view`, `POST /upload/image`, `POST /free`, `GET /system_stats`, `POST /interrupt` (server.py, execution.py); Ollama `POST /api/generate|chat|embed`, `GET /api/tags|ps` (server/routes.go, api/types.go). La descarga por `keep_alive: 0` sigue la FAQ de Ollama y no se probó contra un Ollama real.

## Clasificación (reglas)
Orden de evaluación por archivo:
1. **Incompleto**: safetensors truncado o con tamaño incoherente con su cabecera, cabecera inválida, GGUF truncado (la categoría agrupa «dañado»). Los `.part` se listan aparte y **no se mueven** (pueden reanudarse).
2. **Duplicado**: SHA-256 igual a otra copia **completa**. Se conserva la usada por motores/workflows, luego la de menor prioridad de ubicación, luego la ruta más corta. LoRA duplicados: «Duplicado» pero protegidos.
3. **LoRA**: «Complementario» si funcionó sobre una base compatible; si no, «Pendiente». Siempre protegidos.
4. **Auxiliares** (VAE, codificadores, ControlNet, CLIP visión, IP-Adapter): «Complementario» si algún modelo o referencia activa los necesita; «Sin utilidad» solo con familia conocida, sin consumidores, sin referencias y **sin ubicaciones desconectadas**; si no, «Pendiente». (Tabla de codificadores por familia: heurística sin verificar con archivos reales.)
5. **Modelos principales** por evidencia:
   - sin pruebas, sin función conocida o sin workflow → **Pendiente de evaluación**;
   - fallo `oom`/`incompatible` → **Incompatible** solo si se probaron **todas** las optimizaciones aplicables (fp8, gguf, offload, tiling-vae, atencion-optimizada) y constan en `resultados`; si faltan, **Pendiente** listando las que faltan (también en el informe). Un fallo de conexión/timeout no es incompatibilidad;
   - único que cumple su función → **Principal**; varios sin evaluación visual → todos **Pendiente**;
   - con puntuaciones: **Principal** = el más rápido entre los de calidad ≤ 0,5 del mejor; **Calidad superior** = mejor puntuación que el Principal (más lento/pesado, **se conserva**); **Complementario** = calidad ≥ Principal−2 y más rápido o con menos VRAM; **Redundante** = peor y ni más rápido ni más ligero (solo si lo es en **todas** sus funciones).
6. Un modelo en uso activo nunca se mueve aunque sea «Redundante» o «Sin utilidad» (aviso en el informe).

## NO_UTIL_NEXUSJUTSU
- Estructura: `<unidad>\NO_UTIL_NEXUSJUTSU\{01_Duplicados,02_Redundantes,03_Incompatibles,04_Sin_utilidad,05_Incompletos}` en la **misma unidad** que el archivo, conservando la ruta relativa. Excluida del escáner (`CARPETAS_EXCLUIDAS_DEL_ESCANEO` en `lib/lab/modelos/inventario.ts` y `IGNORAR_DIRS` en `lib/lab/importador/escanear.ts`).
- Bloquea el movimiento (y lo dice en el plan) si: LoRA o base de un LoRA; ubicación de solo lectura/desconectada; en uso por motor/preset/workflow y no queda otra copia con el mismo nombre; otro modelo que se queda lo necesita (dependencia activa); es un duplicado sin copia completa que se quede.
- **Descargas en curso (F1):** un «Incompleto» modificado hace menos de 30 min (`minutosDescargaReciente`), con extensión `.part/.tmp/.crdownload/.download/.aria2/.nexus-tmp` o con acompañante `.aria2` no se mueve: el plan lo lista como «posible descarga en curso: no se mueve».
- **Sin sobrescribir (F1):** el movimiento usa `link(origen,destino)` (atómico, falla si el destino existe) y `unlink(origen)` solo si ambos nombres son el mismo inode/tamaño. Sin soporte de enlaces (EPERM/ENOTSUP, p. ej. FAT/exFAT) cae a `rename` — **riesgo aceptado**: ventana mínima entre la comprobación y el rename. Nunca copia+borra; EXDEV sigue siendo fallo.
- **Cortes (F1):** el manifiesto marca «moviendo» antes del rename; `restaurar` y los scripts autónomos reconcilian con el disco (existe la nueva y no la original → «movido»; al revés → «pendiente»). Un SHA-256 distinto al restaurar deja el estado propio `restaurado-hash-distinto`.
- Cada ejecución crea `<salida>\no-util\<id>.manifiesto.json` (antes de mover; se actualiza tras cada movimiento) con, por archivo: ruta original, ruta nueva, tamaño, SHA-256, motivo, dependencias, estado y comandos de restauración; más `<id>.restaurar.ps1` y `<id>.restaurar.mjs` autónomos y una copia en `<unidad>\NO_UTIL_NEXUSJUTSU\manifiestos\`.
- **Restaurar:** `node <id>.restaurar.mjs <id>.manifiesto.json [--id X]` · `powershell -File <id>.restaurar.ps1 -Manifiesto <id>.manifiesto.json` · o `… restaurar <manifiesto>`. No sobrescribe: si la ruta original está ocupada marca «conflicto»; verifica el SHA-256 (byte a byte idéntico, probado en Linux con el script Node).

## Consolidación en D:
`consolidar --plan --destino D:\Modelos`: solo lo que está en **otras unidades** (lo que ya está en la unidad destino no se mueve); excluye duplicados, incompletos y prescindibles; ordena protegidos/Principal primero; comprueba espacio libre (reserva por defecto 10 GB, `--reserva-gb`); lo que no cabe **se queda** y el plan lo dice; informa dependencias y workflows afectados.
`--aplicar --confirmo`: por modelo, SHA-256 del original → copia `.nexus-tmp` → SHA-256 de la copia (si difiere se retira solo el temporal y no se toca el original) → renombra a su sitio (sin sobrescribir) → **el original se conserva** y el informe lo lista («original conservado; puede apartarse con `consolidar --aplicar --apartar-originales`») → manifiesto (`copias`). Idempotente: un destino ya existente con el mismo SHA-256 cuenta como ya consolidado; con SHA distinto no se pisa. Con `--apartar-originales` (y segunda confirmación) se aparta el original a `NO_UTIL_NEXUSJUTSU\01_Duplicados` de su unidad **solo** si no es LoRA y no tiene referencias activas (workflows/presets/motores) salvo `--yaml-apunta-al-destino`; el movimiento se registra «moviendo» en el manifiesto antes del rename. Al terminar añade el destino como ubicación, reinventaria (el registro reconoce los cambios por hash, sin re-descargar), regenera `extra_model_paths.yaml` y revalida cada workflow afectado por nombre de archivo. Restaurar devuelve el original apartado (si lo hubo); **la copia de D: no se borra** (se avisa).
Si no hay espacio libre o no se puede medir, no se mueve nada. (`--espacio-libre-bytes N` simula el espacio libre: solo para diagnóstico y pruebas.)

## Qué validar en el PC (no verificable en Linux)
| Qué | Cómo | Estado aquí |
| --- | --- | --- |
| Rutas y unidades de Windows (`raizUnidad` = `D:\`, `rename` en el mismo volumen, rutas con espacios/tildes) | `ubicaciones --anadir …` + `inventario` + `no-util --plan` y comprobar rutas destino | simulado con directorios; pendiente de Windows |
| Restauración con PowerShell | `powershell -File <id>.restaurar.ps1 -Manifiesto <manifiesto>` sobre un archivo de prueba pequeño | script generado, **no ejecutado** (sin PowerShell aquí) |
| nvidia-smi / memoria del proceso en Windows | `probar --pid-motor <PID de ComfyUI>`; ver `metricas.recursos` no nulos | pendiente de GPU |
| ComfyUI real (nombres de modelo con subcarpetas, `/free`, `/system_stats`) | `probar --fase rapida --solo <modelo> --reanudar` con ComfyUI abierto | solo servidor falso |
| Ollama real (`keep_alive: 0`, `/api/ps`) | `probar --ollama --solo <etiqueta>` | solo servidor falso |
| Familias/dependencias de modelos reales (VAE↔base, codificadores) | `inventario` y revisar `dependencias` en `informe.json` | heurística, archivos sintéticos |
| `extra_model_paths.yaml` / Forge Neo con varias raíces | `rutas` y arrancar ComfyUI/Forge | generación verificada; arranque pendiente |
| Rendimiento con 100+ GB (hash completo, `cache-hash.json`) | `duplicados` dos veces: la 2.ª debe usar solo caché | pendiente |
