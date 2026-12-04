# Contrato del asistente: chat completo y chat flotante

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: normativo

Encargo del usuario «Asistente IA completo y flotante» (2026-12-04). **Un solo asistente**: el chat completo
(`/creacion-prompts`, entrada «Creación de prompts» del menú, que se conserva con todas sus funciones) y el chat flotante
(esquina inferior derecha, en todas las pantallas) usan el MISMO motor (`lib/lab/prompts/asistente.ts` + Ollama/servidor
local), el MISMO historial (`c.s.conversaciones`, por usuario) y las MISMAS conversaciones. Nada de un segundo asistente.

## Rutas JSON (todas con sesión; POST con cabecera `x-csrf`; lo ajeno responde 404, también a la administración)

| Método y ruta | Entrada | Salida |
| --- | --- | --- |
| `GET /api/asistente/estado` | — | `{ disponible, motivo?, modelo, vision, transcripcion, documentos: {pdf, docx, xlsx}, limites: {maxAdjuntos, maxBytes, porTipo} }` (capacidades REALES detectadas; nada se da por disponible sin comprobarlo) |
| `GET /api/asistente/conversaciones` | — | `{ conversaciones: [{ id, titulo, actualizada, enCurso }] }` (solo las propias) |
| `POST /api/asistente/conversaciones` | `{ titulo? }` | `{ id, titulo }` |
| `GET /api/asistente/conversaciones/:id` | `?desde=<idMensaje>` opcional | `{ id, titulo, mensajes: [{ id, rol, texto, estado, adjuntos: [{id, nombre, tipo, bytes, url}], borradores: [...] }], enCurso }` |
| `POST /api/asistente/adjuntos` | cuerpo binario; cabeceras `x-nombre` (URI-encoded) y `content-type`; `?conversacion=<id>` | `{ id, nombre, tipo, formato, bytes, estado: "recibido" }` · 413 tamaño · 415 formato no admitido |
| `GET /api/asistente/adjuntos/:id` | — | `{ id, nombre, tipo, formato, bytes, estado: "recibido"|"procesando"|"listo"|"error"|"no-disponible", progreso: 0–1, resumen?, motivo? }` |
| `POST /api/asistente/adjuntos/:id/retirar` | — | `{ ok: true }` (solo si aún no se envió) |
| `POST /api/prompts/:id/turno` (existente, ampliada) | `{ texto, adjuntos?: string[], contexto?: { pantalla, ruta, proyectoId? } }` | SSE existente (`texto`, `herramienta`, `borrador`, `borrador-vista`, `error`, `fin`…) |
| `GET /creacion-prompts/:id/adjunto/:aid` (existente, ampliada a todos los tipos) | — | el archivo, `content-disposition: attachment` salvo imágenes |

`tipo` ∈ `imagen | video | audio | pdf | word | excel | texto | json | workflow | zip | codigo | otro`.

## Reglas

- **Adjuntos**: formato por firma (magic bytes) y extensión coherentes; tamaño máximo por tipo; nunca se ejecutan ni se
  descomprimen en disco (un ZIP solo se lista y se leen en memoria, con límites, los archivos de texto que contiene);
  rutas derivadas del servidor; aislados por usuario y conversación.
- **Análisis** solo con herramientas locales detectadas (modelo de visión de Ollama, ffmpeg/ffprobe, `pdftotext`,
  transcriptor local si existe…). Si falta, `estado: "no-disponible"` con motivo; **nunca** se simula un análisis.
- **Contexto de Nexusjutsu**: el cliente envía pantalla y ruta activas; el servidor solo añade recursos que el usuario puede
  ver. Enviar prompts, imágenes o configuraciones a un módulo pasa por el **borrador con confirmación** existente
  (`borradores.ts` + revisar/confirmar): nada que modifique proyectos, archivos o configuración se ejecuta sin confirmar.
- **Recursos**: antes de cargar un modelo pesado (visión, transcripción) se consulta el árbitro de recursos; si hay una
  generación activa, el análisis espera o se avisa: **nunca** se interrumpe una generación.
- **Privacidad**: procesamiento local; nada sale a internet sin autorización explícita; historial independiente por usuario.

## Ampliaciones implementadas (2026-12-04, aditivas; no rompen lo anterior)

- `GET /api/asistente/estado`: `vision` y `transcripcion` son **booleanos**; `documentos` = `{pdf, docx, xlsx}` booleanos; `limites.porTipo` en bytes (máx. 30 MB por el cuerpo HTTP); nuevo `detalle` con el porqué (`vision: {modelo}|{motivo}`, `transcripcion: {herramienta}|{motivo}`, `pdf`, `ffmpeg`, `ffprobe`). Visión solo si `llmUrl` es Ollama (puerto 11434) y algún modelo instalado tiene capacidad `vision` (`/api/tags` + `/api/show`).
- `GET /api/asistente/adjuntos/:id` añade `mensaje` (p. ej. «En espera: otro trabajo pesado usa la GPU…») y `enviado`. Estados: `recibido`→`procesando`→`listo|no-disponible|error`; `no-disponible` = análisis parcial (el `resumen` trae los datos reales disponibles y `motivo` lo que falta). Nunca hay descripción inventada.
- `GET /api/asistente/conversaciones/:id` añade `borradores` (globales de la conversación; también en el último mensaje del asistente) y `pendientes` (adjuntos subidos sin enviar).
- Errores de adjuntos: 404 chat/adjunto ajeno (también admin), 409 más de 10 sin enviar / aún procesando / ya enviado al retirar, 413 por tipo, 415 firma/extensión incoherente, ejecutable, ZIP con rutas peligrosas («../», absolutas) o bomba de compresión. Turno: `adjuntos` solo ids pendientes de ESA conversación y listos (404/409/400); `contexto` = `{pantalla (^[a-z0-9-]{1,40}$), ruta (empieza por «/»), proyectoId?}` validado (400); un `proyectoId` que no sea un trabajo propio se ignora.
- **Nuevo** `POST /api/prompts/:id/cancelar` → `{ok, cancelado}`. El turno SSE ya NO se cancela al cerrarse la conexión (navegar a otra pantalla): sigue en el servidor y termina «completo»; solo se cancela con esta ruta (el chat completo la usa en «Detener respuesta»; el flotante debe hacer lo mismo).
- Nueva herramienta de solo lectura del asistente `trabajosRecientes` (últimos trabajos del propio usuario con su error) para interpretar errores.

## Memoria, experiencias y conocimiento (2026-12-04; ver `ARQUITECTURA_MEMORIA.md`)

- Pantalla `GET /creacion-prompts/memoria` (sin entrada de menú; enlace «Memoria del asistente» en la lista del chat) + POST `nuevo`, `:mid/{editar,confirmar,activar,desactivar,eliminar}`, `conocimiento/reindexar` (solo administración; 403 si no).
- API JSON: `/api/asistente/memoria` (+ `/:id`, `/:id/{editar,confirmar,activar,desactivar,eliminar}`), `GET /api/asistente/experiencias`, `GET /api/asistente/conocimiento?q=`, `GET /api/asistente/conocimiento/estado`, `POST /api/asistente/conocimiento/reindexar` (admin). Lo ajeno: 404 también para admin.
- Nuevas herramientas de solo lectura: `buscarConocimiento`, `buscarMemoria`, `experienciasSimilares`, `recomendarModelos`, `consultarSkill`; `proponerRecuerdo` (solo propone; denegada con adjuntos).
- Nuevo evento SSE `esperando-recursos` `{ modo: "esperando"|"ligero"|"sin-modelo", motivo }` (en el motor es un `aviso` con campo `recursos`); fin con motivo `recursos-ocupados` si se agota la espera. El chat flotante y el completo muestran «Esperando recursos…».


## Bloque E: asistente conectado, motores en el gestor, reranker y diagnóstico (2026-12-04, aditivo)

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: normativo (esta sección; el resto del documento sigue vigente).

- **Destinos de borrador** (`lib/lab/prompts/destinos.ts`, `INFO_DESTINO`): `crear-imagen` y `crear-video` se **encolan** al confirmar (los parámetros se
  completan con valores por defecto y pasan los validadores reales de sus ejecutores; antes el borrador crudo era rechazado por la cola); `editar-imagen`,
  `editar-video`, `genjutsu-control` (`/genjutsu-control/video-referencia`), `motion-historias` (`/motion-graphics/historias`) y `secuencia-cinematografica`
  (`/secuencia-cinematografica`) se **abren**: confirmar redirige al módulo (los archivos, regiones o guion se completan allí) y NO encola nada. Calidad de vídeo
  (decisión de diseño): Normal 480, Medio 720, Ultra 1080.
- **`planificarSecuencia`** `{prompt, escenas: 1-12 | string[], titulo?, estilo?, paleta?: [#RRGGBB], iluminacion?, direccion?, personajes?, bloqueos?}`: solo
  propone. Devuelve guía visual + un prompt por escena en el formato de `docs/lab/secuencia/CONTRATO_SECUENCIA.md` y un **borrador** `secuencia-cinematografica`
  con `plan` (`{titulo, guia, escenas[{orden, prompt}]}`) que el usuario revisa y confirma. El motor emite el evento `borrador-vista` correspondiente. Lo no
  indicado se lista como `supuestos`. Al confirmar: si el módulo de secuencia ha conectado el gancho `AJUSTES_ASISTENTE.crearSecuencia({s, ownerId}, datos)`, se crea la
  secuencia y se redirige a `/secuencia-cinematografica/<id>`; si no, se redirige a `/secuencia-cinematografica` (la ruta `POST /secuencia-cinematografica` y el gancho
  los conecta el módulo de secuencia: **pendiente**).
- **`explicarError`** `{trabajoId?, consulta?}`: reúne el trabajo del propio usuario (nunca ajeno), experiencias medidas y fragmentos de documentación citados; cada
  punto lleva su certeza (`medido` / `documentado` / `supuesto`) y se listan las `limitaciones`.
- Respuesta de `POST .../borrador/:bid/confirmar` y de `/api/asistente/...` de borradores: `vistaBorrador` incluye `abre` (enlace del destino si es de tipo «abrir», o `null`).
- **Reranker opcional** del RAG: `buscarConocimiento` / `GET /api/asistente/conocimiento` añaden `reranker: {aplicado, metodo: "embeddings-coseno"|"ninguno", modelo?, motivo?}`
  y `similitud` por resultado cuando se aplicó. Es un bi-encoder (coseno de embeddings de Ollama), NO un cross-encoder: Ollama no tiene endpoint de reranking
  (verificado en `ollama/ollama`: `server/routes.go` solo registra `/api/embed` y `/api/embeddings`; `api/types.go` `EmbedRequest`/`EmbedResponse`). Sin modelo de
  embeddings: «Sin reranker» y se conserva BM25+RRF. Nunca descarga modelos; no usa la GPU mientras hay una generación.
- **`GET /api/asistente/estado`** añade `dependencias[]` (`{id: chat|vision|embeddings|reranker|whisper|pdftotext|ffmpeg, nombre, capacidad, estado: disponible|falta|no-comprobado,
  detalle, falta[], instalar[{descripcion, comandos[]}], nota?}`) y `reranker`. Los comandos son **texto para Windows** (`ollama pull qwen3.5:9b`, `winget install Gyan.FFmpeg`,
  `scoop install poppler`, `Start-BitsTransfer … ggml-base.bin`…): Nexusjutsu no ejecuta ninguno ni descarga nada.
- **Botón «Detener»** del chat flotante (`.nxc-parar`, `aria-label` «Detener la respuesta del asistente»): visible mientras hay una respuesta en curso, llama a
  `POST /api/prompts/:id/cancelar`; el servidor emite `fin` incompleto y el mensaje queda «Respuesta interrumpida» con lo escrito.
- **Motores del asistente en el gestor de recursos**: ver `docs/lab/asistente/MOTORES_ASISTENTE.md`.
