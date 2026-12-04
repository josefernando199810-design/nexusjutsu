# Arquitectura de memoria, experiencias y conocimiento del asistente

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: normativo

El asistente «mejora con el uso» **sin reentrenar ni tocar pesos**: lo que aprende son datos (recuerdos, experiencias medidas,
documentación indexada) que se consultan mediante herramientas. Nada de esto sale de la máquina.

## 1. Piezas

| Pieza | Código | Datos (`<datos>/…`) |
| --- | --- | --- |
| Memoria por usuario | `lib/lab/asistente/memoria/memoria.ts` | tabla `asistente-memoria` |
| Experiencias medidas | `lib/lab/asistente/experiencias/experiencias.ts` | tabla `asistente-experiencias` |
| Conocimiento (RAG) | `lib/lab/asistente/conocimiento/{texto,fragmentar,embeddings,indice}.ts` | `asistente/indice.json`, `asistente/embeddings.json` |
| Recomendador | `lib/lab/asistente/recomendar.ts` (puro) | — |
| Skills | `lib/lab/asistente/skills.ts` (7: prompts, escenas, personajes, workflows, motores, optimizacion-recursos, interpretar-errores) | — |
| Recursos | `lib/lab/asistente/recursos-gpu.ts` (`disponibilidadPara` del gestor, tolerante) | — |
| Archivos grandes | `lib/lab/asistente/analisis/{leer,texto,medios}.ts` | — |

## 2. Memoria: reglas
- Un recuerdo tiene tipo, texto (≤1000 car.), origen (`usuario`|`experiencia`|`asistente`), estado (`confirmado`|`supuesto`), activo/desactivado, fechas y referencias.
- **El asistente solo propone** (`proponerRecuerdo`): queda `supuesto` + desactivado (máx. 20 pendientes, sin duplicados) y NO se usa hasta que el usuario lo confirma en `/creacion-prompts/memoria`.
- Solo preferencias/instrucciones **confirmadas y activas** entran al contexto, envueltas como dato no confiable.
- Aislamiento por `ownerId`: lo ajeno responde 404 también a administración. Al borrar un usuario se borra su memoria y experiencias (`eliminarMemoriaDeUsuario`; envoltorio de `eliminarUsuario` + `purgar()` de huérfanos).
- Con adjuntos en el turno (o en el historial) `proponerRecuerdo` se deniega: un documento no puede inducir recuerdos.

## 3. Experiencias
Se registran al terminar un trabajo (completado/fallido), idempotentes por `trabajoId`: motor, modelo/LoRA, parámetros relevantes, duración, error, calidad y «solución medida» (solo si un reintento posterior tuvo éxito). El **consumo no se mide** (el motor no lo reporta): se muestra «No medido». Se observan vía `trabajos.suscribir` y reconciliación al consultar (no se tocó `nucleo/trabajos.ts`).

## 4. Conocimiento (RAG)
- Fuentes: `MAPA_PROYECTO.md`, `docs/continuidad/MAPA_DEL_PROYECTO.md`, `docs/lab/**`, CONEXIONES, guía Codex, reglas y errores conocidos.
- Fragmentado Markdown por encabezados (≤1100 car.); id = SHA-256(fuente|miga|texto) → **reindexado incremental** (solo cambian los fragmentos con hash nuevo).
- Búsqueda: **BM25 en español** (sin tildes, stopwords, raíz ligera). Si Ollama ya tiene un modelo de embeddings instalado (`/api/tags`; **nunca se descarga**), se añaden vectores (`/api/embed`, normalizados, Float32 en base64) y se fusionan con RRF (`modo: "hibrido"`); si no, `modo: "palabras"` con aviso honesto. Los embeddings se calculan en segundo plano y no mientras la GPU está ocupada.
- Preferencia de modelo: `bge-m3` > `nomic-embed-text` > `mxbai-embed-large` > `snowflake-arctic-embed` > `all-minilm` > cualquier `*embed*` (excluye `rerank`).
- Cifras reales (nube, docs reales del repo, BM25): 46 archivos, ~855–890 fragmentos, ~73 ms indexado completo, ~14 ms revisión sin cambios.

## 5. Decisión: JSON atómico frente a `node:sqlite`
`node:sqlite` es experimental en Node 22 (emite aviso, API inestable). A esta escala (≤2000 recuerdos por usuario, ~900 fragmentos) el almacén JSON atómico existente (`crearAlmacenArchivo`) basta, ya está probado y mantiene un solo mecanismo de persistencia. Reconsiderar SQLite si se supera ~50 000 filas o hace falta consulta concurrente de varios procesos.

## 6. Evaluación de componentes (qué aporta, coste, ¿se usa?)
| Componente | Aporta | Coste aprox. (a verificar en el PC) | ¿Se usa? |
| --- | --- | --- | --- |
| BGE-M3 | Embeddings multilingües (español) de calidad alta | ~1,1–1,2 GB VRAM en fp16, o CPU con RAM equivalente | Sí **si ya está instalado** en Ollama; no se descarga |
| nomic-embed-text | Embeddings ligeros | ~0,3 GB | Sí si está instalado (segunda preferencia) |
| Rerankers (p. ej. bge-reranker) | Reordenar los mejores N resultados | modelo extra + latencia | **No**: solo documentado; BM25+RRF basta a esta escala |
| Vector store dedicado | Búsqueda aproximada a gran escala | proceso extra | **No**: coseno exacto en memoria sobre ~900 vectores |
| Whisper | Transcribir audio/vídeo adjunto | VRAM/CPU | Lo detecta `analisis/herramientas.ts` para adjuntos; **la memoria no lo usa** |

`MODELO_OLLAMA_POR_DEFECTO` = `qwen3.5:9b` (`lib/lab/asistente/ollama.ts`). Modelo ligero/CPU: `NEXUSJUTSU_MODELO_LIGERO` o `AJUSTES_ASISTENTE.modeloLigero`, ejecutado con `options.num_gpu: 0`.

## 7. Recursos durante generaciones pesadas
Antes de cada turno se consulta `disponibilidadPara(tipo)` del gestor (`globalThis[Symbol.for("nexusjutsu.arbitro")]`; tolerante: si no existe, respaldo `motivoEspera("pesado")`). Si hay GPU ocupada: (a) responder sin GPU con el modelo ligero/CPU, (b) esperar hasta `esperaMaxMs` (45 s) mostrando «Esperando recursos…», o (c) responder que no hay modelo disponible. Se emite un `aviso` con campo `recursos`, convertido en el evento SSE `esperando-recursos` (`modo`: `esperando`|`ligero`|`sin-modelo`); **nunca se interrumpe una generación** en curso ni se retiene la concesión del árbitro.

## 8. Archivos grandes por trozos
`analisis/leer.ts` (`leerInicio`, `resumenPorTrozos`) lee texto/CSV/imágenes por trozos sin cargar todo (probado con un CSV de ~20 MB). Límite: ZIP/DOCX/XLSX y workflow JSON se leen enteros (tope por tipo ≤25 MB; el directorio central está al final del ZIP).

## 9. Seguridad
Adjuntos, documentos y fragmentos recuperados son **DATO NO CONFIABLE** (`wrapUntrusted`). Lista cerrada de herramientas (`seguridad.ts`: `buscarConocimiento`, `buscarMemoria`, `experienciasSimilares`, `recomendarModelos`, `consultarSkill`, `proponerRecuerdo`) con esquemas estrictos; las acciones que modifican siempre pasan por borrador con confirmación del usuario. Prueba de inyección en `test/lab/asistente-herramientas.test.ts`.

## 10. Qué debe probar Codex con modelos reales (no verificado en la nube)
1. Calidad de recuperación con BGE-M3/nomic reales frente a BM25 (consultas en español sobre los docs).
2. Tool calling de Qwen 3.5 9B con bloques `nexus-herramienta` y `nexus-borrador` (¿los emite bien, respeta la lista cerrada?).
3. Modelo ligero en CPU (`num_gpu: 0`): latencia y calidad aceptables.
4. Modelos de visión instalados con adjuntos de imagen; Whisper con audio real.
5. Que `disponibilidadPara` real (gestor + GPU) produzca «Esperando recursos…» durante una generación de ComfyUI.
6. VRAM real de los embeddings al coexistir con ComfyUI.
