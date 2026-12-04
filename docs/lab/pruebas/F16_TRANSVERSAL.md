# F16 — Pruebas transversales de seguridad y recuperación (prioridad 11)

**Rama local:** `lab/nube-fases-5-17` · **Alcance:** código nuevo desde `base-relevo-32` y los módulos con rutas o datos no confiables.
No se probaron `lib/lab/edicion/imagen*.ts` ni `lib/lab/compartir/`, que otros agentes están editando en paralelo.
**Todas las pruebas son SIMULADAS:** usan Linux, almacenes en memoria, disco temporal real con enlaces simbólicos reales y HTTP solo en 127.0.0.1. No hay GPU, modelos, ComfyUI ni Windows. Las reglas de win32 se prueban con `path.win32`.

## Estado: los 13 fallos están CORREGIDOS (2026-12-03)
Las 16 pruebas `todo` pasaron a pruebas normales y pasan; se añadieron 2 para `etapas/prompts-aux.ts`, que tenía el mismo riesgo de enlaces que el fallo 5. Suite completa del laboratorio: 447/447, 0 todo.
| Fallo | Corrección (archivo) |
|---|---|
| 1 ALTA | `genjutsu-control.ts`: `confirmDetection` solo en «detectar»; entrar en «asignar» borra prueba/aprobación/plan; `requestTest` borra prueba y aprobación. |
| 2 | `asistente.ts`: la respuesta se corta en `MAX_CONTENT` (aviso + `fin` «incompleto», motivo `limite-longitud`). |
| 3 | `mascaras.ts`: topes de vértices/trazos/puntos/fotogramas clave, presupuesto de coste en trazos y `grow`, `feather` O(1) por píxel; `regiones.ts`: prompts ≤ 4000. |
| 4 | `worker/persistencia.ts`: `realpath` de raíz y raíces permitidas. |
| 5 | `etapas/manifiesto.ts`: `resolveInsideReal` (también usado ahora en `prompts-aux.ts`). |
| 6 | `persistencia.ts`/`simulado.ts`: `flush()` rechaza si falló el disco; el worker responde 503 sin actuar. |
| 7 | `borradores.ts`: referencia no objeto = error; `asistente.ts`: validación protegida. |
| 8 | `genjutsu-control.ts`: `validatePanelShape`; `antiMixLock:false` solo con `allowAntiMixUnlock` del servidor. |
| 9 | `regiones.ts`/`mascaras.ts`: `validateShape` y tipos de campos. |
| 10 | `worker/autenticacion.ts`: nombre solo si es texto. |
| 11 | `largos/reanudar.ts`: estados contra listas cerradas. |
| 12 | `continuidad/plan.ts`: ids, índices y `archivo === nombreFotograma(...)`. |
| 13 | `conversaciones.ts`: `maxAdjuntoBytes` (25 MB por defecto, 413). |

Siguen como observaciones (no corregidas, sin fallo demostrado): saneo previo a permisos en `cargar()`, duplicado si se reimporta antes de `recuperar()`, triples comillas en `wrapUntrusted`, duración sin tope en `planLongVideo`. Límites elegidos sin medir en el PC: ajustables por constantes exportadas.

## Archivos
| Archivo | Qué ataca |
|---|---|
| `test/lab/transversal-rutas.test.ts` | Traversal, rutas absolutas, `\`, `C:`, UNC, NUL, Unicode raro y enlaces simbólicos reales contra: `crearDirectorioArchivos`, `resolveStatePath`/`createFileStateStore`, adjuntos del asistente, `motivoRutaInsegura`/`validarRutaServidor`, `resolveInside`/`writeIntermediate`, `parsearContratos`, `buildUnionArgs` (prefijo `file:`) y rutas del cliente del worker |
| `test/lab/transversal-datos.test.ts` | Delimitadores y bloques `nexus-*` colados en resultados de herramientas, `wrapUntrusted`, `validateToolCall`, borradores hostiles y JSON hostil (`__proto__`, `constructor`, profundidad de 10⁶, 6 MB, valores circulares, BigInt) en workflows, el panel GENJUTSU, regiones, el snapshot del scheduler, el registro de workers, los nonces y el estado de vídeos largos |
| `test/lab/transversal-autorizacion.test.ts` | Para cada operación hecha por un actor ajeno: respuesta «no encontrado» y almacén **idéntico** después, en workflows y chats (incluido el turno del asistente). También: token de confirmación, resultados de otro worker, suplantación de `workerId` y la puerta de aprobación de GENJUTSU |
| `test/lab/transversal-recuperacion.test.ts` | El proceso «muere» en la N-ésima escritura: tres operaciones de workflows a medias y luego `recuperar()`, que también se corta en cada escritura (doble corte). Además: turno del asistente con `recoverInterrupted`, scheduler en disco real con `.tmp` truncados, nonce que no se puede guardar, reinicio de vídeo largo en cada punto y manifiesto de etapas |
| `test/lab/transversal-recursos.test.ts` | Máscaras gigantes, polígonos y trazos con muchísimos vértices, feather/grow a 64 MP, prompts de 10 MB, workflows de 10 MB o con 6000 nodos, adjuntos grandes, estado de más de 32 MB y cuerpos HTTP de 2 MB |

Resultado (2026-12-03): `node --test --experimental-strip-types test/lab/transversal-*.test.ts` → **58 pruebas: 42 pasan, 0 fallan, 16 `todo`** (los fallos reales de abajo). `npx tsc --noEmit` → 0 errores.

## Fallos reales encontrados (ordenados por gravedad)
Cada uno tiene una prueba marcada `todo` que lo demuestra y pasará cuando se corrija.

1. **ALTA — GENJUTSU: se puede renderizar un panel que nunca se probó.** `lib/lab/edicion/genjutsu-control.ts:101-105`. Si se llama a `confirmDetection` fuera de «detectar», hace `move(s, "asignar")`, y esa transición está permitida desde «probar» y «aprobar». El problema es que no borra `testClipId`, `approval` ni `plan`. Secuencia: aprobar el clip‑1 → `confirmDetection` → `updatePanel` con otra referencia (en «asignar» no se invalida nada) → `requestTest` → `approveTest("clip-1")` → `startRender` = ok. Resultado: se renderiza un intercambio de identidad que el usuario nunca vio en un clip de prueba. Prueba: `transversal-autorizacion` «volver a «asignar»…». **Corrección:** que `confirmDetection` solo actúe en «detectar» (en cualquier otro estado, `fail`). Además, toda entrada en «asignar» debe limpiar `testClipId`, `approval` y `plan`, y `requestTest` también debe borrar `testClipId` y `approval`.
2. **MEDIA — Asistente: el mensaje se queda en «generando» si la respuesta supera 200 000 caracteres.** `lib/lab/prompts/asistente.ts:163-166` y `:221`. `guardar()` pasa el texto entero a `updateMessage`, que rechaza todo lo que supere `MAX_CONTENT`. También falla el guardado de «incompleto» (se ignora con `.catch`). La interfaz ve «fin: incompleto», pero el historial muestra «generando» hasta el siguiente reinicio. **Corrección:** cortar el stream (o recortar `visibleTotal`) al llegar a `MAX_CONTENT`, y hacerlo antes de guardar. Si el guardado final falla, reintentar con el contenido recortado.
3. **MEDIA — Máscaras y regiones: sin límite de coste, se pueden colgar.** En `lib/lab/edicion/mascaras.ts:36` (`rasterPolygon`), el coste es alto × vértices. Medido: 100 000 vértices a 1920×1080 tardan unos 7 s. En `:70-78` (`rasterStrokes`) el coste es puntos × área del pincel. En `:91-131` (`grow`/`feather`), el radio (≤256) y la resolución (≤64 MP) se limitan por separado. Medido: feather a 1 MP con r=256 tarda 1,8 s, y a 64 MP se extrapola a unos 130 s. Por su parte, `lib/lab/edicion/regiones.ts:44` no limita la longitud del prompt ni el número de vértices o fotogramas clave. **Corrección:** poner máximos de vértices por forma (p. ej. 2000), de puntos por trazo y de fotogramas clave, y validarlos en `validateRegions`. Para feather, usar una caja deslizante O(1) por píxel. Para grow, poner un presupuesto de área × radio.
4. **MEDIA‑BAJA — Una raíz de estado del worker que es un enlace escribe fuera de `allowedRoots`.** `lib/lab/worker/persistencia.ts:28-30`. La comparación es léxica (`resolve`, sin `realpath`). Se rechaza que el *archivo* sea un enlace, pero no que lo sea la raíz ni un directorio intermedio. **Corrección:** hacer `realpath` de la raíz (después del `mkdir`) y de cada `allowedRoot` antes de comparar, y volver a comprobar tras crear la carpeta.
5. **MEDIA‑BAJA — Etapas: `writeIntermediate`/`hashFile` siguen enlaces de directorio.** `lib/lab/etapas/manifiesto.ts:60-70`. `resolveInside` es léxico: si `etapa1/` es un enlace, se escribe y se lee fuera del trabajo. **Corrección:** hacer `realpath` del directorio padre y comprobar el prefijo, o abrir con `O_NOFOLLOW` y comprobar con `lstat` cada componente.
6. **BAJA — Worker: el nonce no se persiste «antes de actuar» cuando falla el disco.** `lib/lab/worker/persistencia.ts:84`: `createCoalescedSaver` se traga el error y `flush()` resuelve igualmente. `lib/lab/worker/simulado.ts:96` ejecuta la etapa de todos modos. Queda mitigado por `notBefore` (el arranque por defecto), pero el contrato que promete el comentario no se cumple. **Corrección:** que `flush()` rechace si falló la última escritura, y que el worker responda 503 sin actuar.
7. **BAJA — Asistente: un borrador con `"referencias":[null]` rompe el turno.** `lib/lab/prompts/borradores.ts:33` hace `r.numero` sin comprobar el tipo, y `asistente.ts:134` llama a `validateDraft` fuera del `try`. El modelo provoca un «error-interno» y el mensaje queda incompleto. **Corrección:** en `validateDraft`, convertir en error cualquier referencia que no sea un objeto.
8. **BAJA — GENJUTSU: un panel hostil lanza TypeError.** `genjutsu-control.ts:107-114`: `updatePanel` acepta cualquier valor y `panelToRequest` (línea 62) lanza. Falla cerrado, pero con una excepción en lugar de un error en español. **Corrección:** validar la forma del panel en `updatePanel`. Además, `antiMixLock:false` llega desde el cliente y desactiva el anti‑mezcla para todas las referencias: conviene que el servidor lo trate como permiso explícito.
9. **BAJA — Regiones: la forma de los fotogramas clave no se valida.** `regiones.ts:56`: un polígono de 2 puntos con x=5 pasa `validateRegions` y solo falla al rasterizar. Un `prompt` que no es texto lanza TypeError (línea 44). **Corrección:** validar cada forma (tipo, número de puntos, coordenadas entre 0 y 1) y los tipos de los campos.
10. **BAJA — Registro de workers: un nombre `{"toString":1}` (JSON válido) hace fallar `createWorkerRegistry` entero.** `lib/lab/worker/autenticacion.ts:120`, `String(r.name)`. **Corrección:** `typeof r.name === "string" ? … : ""`.
11. **BAJA — `parseState` (vídeos largos) acepta `status` y `checkpoint.state` desconocidos.** `lib/lab/largos/reanudar.ts:44-58`. Un archivo alterado deja el trabajo atascado para siempre. **Corrección:** validarlos contra las listas cerradas.
12. **BAJA — `parsearContratos` (continuidad) no valida `archivo`, `imagenInicial` ni `indiceLocal`.** `lib/lab/continuidad/plan.ts:124-131`. Un plan guardado y manipulado lleva rutas con `../` hasta `rutaImagen`. **Corrección:** comprobar `archivo === nombreFotograma(deFragmentoId, indiceLocal)`, que los ids sigan el formato y que los índices sean enteros ≥ 0.
13. **BAJA — Los adjuntos no tienen tamaño máximo.** `lib/lab/prompts/conversaciones.ts:153`. **Corrección:** un tope configurable en `addAttachment` (además del de la ruta HTTP).

## Defensas verificadas (pasan)
- Los nombres de archivo de workflows solo admiten `<sha256>.json`. Si el nombre es un enlace, `escribir` no sobrescribe su destino y `borrar` elimina solo el enlace.
- `validarRutaServidor` rechaza los enlaces simbólicos reales (de archivo y de carpeta) que salen de las raíces.
- Los adjuntos siempre van a `usuarios/<dueño>/chats/<chat>/<uuid>[.ext]`, sea cual sea el nombre que llegue.
- Las rutas de ffmpeg siempre llevan `file:`.
- El cliente del worker no envía cabeceras firmadas a otro origen.
- Resultados de herramientas con delimitadores y bloques `nexus-*` falsos: el sobre conserva exactamente 2 delimitadores con el nonce, y como `JSON.stringify` escapa los saltos de línea, aunque el modelo repita el dato literalmente no se genera ningún borrador ni llamada.
- JSON hostil en workflows: se rechaza sin escribir nada y sin contaminar `Object.prototype`.
- `parseSchedulerSnapshot` falla cerrado ante más de 20 variantes hostiles.
- En cada operación con un actor ajeno, la biblioteca de workflows y los chats responden exactamente igual que con un id inexistente, y el almacén queda idéntico.
- Recuperación de workflows con doble corte (dentro de `recuperar()`): siempre consistente y con el mismo resultado final que sin cortes.
- Turno del asistente cortado en cada escritura: tras `recoverInterrupted` nunca queda «generando», el texto guardado es un prefijo del real y nunca hay una respuesta sin su pregunta.
- Scheduler en disco: un `.tmp` truncado se ignora y un archivo truncado falla cerrado. Tras reiniciar, `sweep` reencola y el resultado tardío se descarta.
- Vídeo largo reiniciado tras cada transición: no se duplica ni se pierde ningún fragmento, y el resultado tardío se rechaza.

## Observaciones (no son fallos, o no se pudo demostrar que lo sean)
- En la biblioteca, `cargar()` ejecuta `sanear()` antes de comprobar el permiso. Un actor ajeno puede así provocar el saneo perezoso de un workflow ajeno. No le revela nada (responde «no encontrado») y es la misma recuperación que haría `recuperar()`.
- Si una importación se corta tras el paso 2 y se reimporta el mismo contenido *antes* de recuperar, se crea un duplicado (la deduplicación filtra por estado «listo»). Con `recuperar()` al arrancar, como indica la documentación, no ocurre.
- `wrapUntrusted` no neutraliza los bloques ```` ```nexus- ```` con saltos de línea reales en adjuntos de texto. Hoy los resultados van por `JSON.stringify` y no les afecta. Recomendación: escapar también ```` ``` ```` en `escapeDelimiters`.
- `planLongVideo` no tiene un máximo de duración: 10⁶ s generan 328 768 fragmentos en unos 0,4 s, con crecimiento lineal. Con una duración hostil mucho mayor agotaría la memoria. No se ejecutó.
- En Windows, `resolveStatePath` acepta nombres reservados (`con`, `NUL.txt`) y puntos finales. El nombre lo fija el integrador, no el usuario.

## No verificado
Windows real (NTFS, uniones, mayúsculas, nombres reservados en disco), cortes de energía reales (fsync y rename), varios procesos concurrentes, red real y Tailscale, modelos de lenguaje reales ante inyecciones, y el rendimiento de máscaras de 64 MP (extrapolado, no ejecutado).
