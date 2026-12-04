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
