> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: informe (generado)

# Auditoría automatizada de la interfaz del laboratorio

Generado por `scripts/auditoria/interfaz.ts` (lo invoca `test/lab/auditoria-interfaz.test.ts`; también se puede ejecutar con
`node --experimental-strip-types scripts/auditoria/interfaz.ts`). Aplicación real en 127.0.0.1, datos temporales, ComfyUI y Ollama ausentes,
Chromium real (Playwright), administración e invitado. Las rutas dinámicas se muestran con `:id`.

## Resumen

- Pantallas recorridas: **71** (39 como administración, 32 como invitado).
- Controles inventariados: **3608** enlaces, **442** formularios, **1030** botones, **1006** campos.
- Endpoints `fetch()` de los JS estáticos comprobados: **20** (rutas registradas en el enrutador: 285).
- Anchos revisados: 1440, 820, 390 px (computadora, tablet, teléfono).
- Problemas abiertos en esta ejecución: **26**.

## Qué se comprueba en cada pantalla

1. Enlaces: destino distinto de 404/405/5xx; sin `href` vacío, `#` ni `javascript:`; con nombre accesible.
2. Formularios: la ruta existe en el enrutador con ese método; los POST llevan `_csrf` y, enviados sin token, se rechazan con 403/303 (no 404/405).
3. Botones: o envían un formulario o tienen manejador JS real (detectado envolviendo `addEventListener` antes de cargar el JS; los delegados deben ser identificables por id, `data-*` o clase propia en el JS); los deshabilitados deben dar su motivo.
4. Endpoints llamados por los JS estáticos existen en el enrutador (método incluido cuando se detecta).
5. Sin errores de consola, excepciones ni peticiones fallidas; sin desbordamiento horizontal; todos los campos y botones con nombre accesible.

## Corregido a raíz de esta auditoría

- (nada)

## Problemas abiertos

- [admin] /modelos/ubicaciones: desbordamiento horizontal a 820px (1126>820: )
- [admin] /modelos/ubicaciones: desbordamiento horizontal a 390px (1109>390: label., code., input.)
- [admin] /motion-graphics/automatizacion/flujo/f-mx9cdx76-6rw7xs: botón sin manejador JS (button): <g class="nd-cable" data-i="0" tabindex="0" role="button" aria-label="Conexión de tema (texto) a guion (tema).
- [admin] /motion-graphics/automatizacion/flujo/f-mx9cdx76-6rw7xs: botón sin manejador JS (button): <g class="nd-cable" data-i="1" tabindex="0" role="button" aria-label="Conexión de guion (guion) a escenas (gui
- [admin] /motion-graphics/automatizacion/flujo/f-mx9cdx76-6rw7xs: botón sin manejador JS (button): <g class="nd-cable" data-i="2" tabindex="0" role="button" aria-label="Conexión de estilo (estilo) a escenas (e
- [admin] /motion-graphics/automatizacion/flujo/f-mx9cdx76-6rw7xs: botón sin manejador JS (button): <g class="nd-cable" data-i="3" tabindex="0" role="button" aria-label="Conexión de personajes (personajes) a es
- [admin] /motion-graphics/automatizacion/flujo/f-mx9cdx76-6rw7xs: botón sin manejador JS (button): <g class="nd-cable" data-i="4" tabindex="0" role="button" aria-label="Conexión de escenas (escenas) a animacio
- [admin] /motion-graphics/automatizacion/flujo/f-mx9cdx76-6rw7xs: botón sin manejador JS (button): <g class="nd-cable" data-i="5" tabindex="0" role="button" aria-label="Conexión de estilo (estilo) a animacion 
- [admin] /motion-graphics/automatizacion/flujo/f-mx9cdx76-6rw7xs: botón sin manejador JS (button): <g class="nd-cable" data-i="6" tabindex="0" role="button" aria-label="Conexión de animacion (clips) a efectos 
- [admin] /motion-graphics/automatizacion/flujo/f-mx9cdx76-6rw7xs: botón sin manejador JS (button): <g class="nd-cable" data-i="7" tabindex="0" role="button" aria-label="Conexión de efectos (clips) a produccion
- [admin] /motion-graphics/automatizacion/flujo/f-mx9cdx76-6rw7xs: botón sin manejador JS (button): <g class="nd-cable" data-i="8" tabindex="0" role="button" aria-label="Conexión de guion (guion) a subtitulos (
- [admin] /motion-graphics/automatizacion/flujo/f-mx9cdx76-6rw7xs: botón sin manejador JS (button): <g class="nd-cable" data-i="9" tabindex="0" role="button" aria-label="Conexión de subtitulos (subtitulos) a pr
- [admin] /motion-graphics/automatizacion/flujo/f-mx9cdx76-6rw7xs: botón sin manejador JS (button): <g class="nd-cable" data-i="10" tabindex="0" role="button" aria-label="Conexión de produccion (video) a export
- [invitado] /motion-graphics/automatizacion/flujo/f-mx9cdx88-5v6s3k: botón sin manejador JS (button): <g class="nd-cable" data-i="0" tabindex="0" role="button" aria-label="Conexión de tema (texto) a guion (tema).
- [invitado] /motion-graphics/automatizacion/flujo/f-mx9cdx88-5v6s3k: botón sin manejador JS (button): <g class="nd-cable" data-i="1" tabindex="0" role="button" aria-label="Conexión de guion (guion) a escenas (gui
- [invitado] /motion-graphics/automatizacion/flujo/f-mx9cdx88-5v6s3k: botón sin manejador JS (button): <g class="nd-cable" data-i="2" tabindex="0" role="button" aria-label="Conexión de estilo (estilo) a escenas (e
- [invitado] /motion-graphics/automatizacion/flujo/f-mx9cdx88-5v6s3k: botón sin manejador JS (button): <g class="nd-cable" data-i="3" tabindex="0" role="button" aria-label="Conexión de personajes (personajes) a es
- [invitado] /motion-graphics/automatizacion/flujo/f-mx9cdx88-5v6s3k: botón sin manejador JS (button): <g class="nd-cable" data-i="4" tabindex="0" role="button" aria-label="Conexión de escenas (escenas) a animacio
- [invitado] /motion-graphics/automatizacion/flujo/f-mx9cdx88-5v6s3k: botón sin manejador JS (button): <g class="nd-cable" data-i="5" tabindex="0" role="button" aria-label="Conexión de estilo (estilo) a animacion 
- [invitado] /motion-graphics/automatizacion/flujo/f-mx9cdx88-5v6s3k: botón sin manejador JS (button): <g class="nd-cable" data-i="6" tabindex="0" role="button" aria-label="Conexión de animacion (clips) a efectos 
- [invitado] /motion-graphics/automatizacion/flujo/f-mx9cdx88-5v6s3k: botón sin manejador JS (button): <g class="nd-cable" data-i="7" tabindex="0" role="button" aria-label="Conexión de efectos (clips) a produccion
- [invitado] /motion-graphics/automatizacion/flujo/f-mx9cdx88-5v6s3k: botón sin manejador JS (button): <g class="nd-cable" data-i="8" tabindex="0" role="button" aria-label="Conexión de guion (guion) a subtitulos (
- [invitado] /motion-graphics/automatizacion/flujo/f-mx9cdx88-5v6s3k: botón sin manejador JS (button): <g class="nd-cable" data-i="9" tabindex="0" role="button" aria-label="Conexión de subtitulos (subtitulos) a pr
- [invitado] /motion-graphics/automatizacion/flujo/f-mx9cdx88-5v6s3k: botón sin manejador JS (button): <g class="nd-cable" data-i="10" tabindex="0" role="button" aria-label="Conexión de produccion (video) a export
- JS cliente.js: llama a POST /api/subidas${tipos  y no existe en el enrutador
- JS cliente.js: la cadena /api/subidasx1 no corresponde a ninguna ruta del enrutador

## Pantallas

| Rol | Ruta | HTTP | Enlaces | Formularios | Botones | Campos | Problemas |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| admin | `/` | 200 | 67 | 2 | 8 | 3 | 0 |
| admin | `/creacion-prompts` | 200 | 55 | 5 | 11 | 5 | 0 |
| admin | `/crear-imagen` | 200 | 52 | 4 | 10 | 25 | 0 |
| admin | `/secuencia-cinematografica` | 200 | 53 | 3 | 9 | 49 | 0 |
| admin | `/crear-video` | 200 | 52 | 4 | 11 | 25 | 0 |
| admin | `/editar-imagen` | 200 | 52 | 3 | 9 | 5 | 0 |
| admin | `/editar-video` | 200 | 52 | 2 | 8 | 4 | 0 |
| admin | `/genjutsu-control` | 200 | 54 | 2 | 8 | 3 | 0 |
| admin | `/genjutsu-control/video-referencia` | 200 | 52 | 3 | 9 | 6 | 0 |
| admin | `/genjutsu-control/intercambio-movimiento` | 200 | 52 | 3 | 9 | 6 | 0 |
| admin | `/motion-graphics` | 200 | 56 | 2 | 8 | 3 | 0 |
| admin | `/motion-graphics/historias` | 200 | 52 | 6 | 11 | 23 | 0 |
| admin | `/motion-graphics/publicidad` | 200 | 52 | 5 | 10 | 26 | 0 |
| admin | `/motion-graphics/creativa` | 200 | 52 | 5 | 10 | 17 | 0 |
| admin | `/biblioteca` | 200 | 54 | 3 | 9 | 6 | 0 |
| admin | `/personajes` | 200 | 54 | 4 | 10 | 12 | 0 |
| admin | `/proyectos` | 200 | 54 | 4 | 10 | 10 | 0 |
| admin | `/modelos` | 200 | 57 | 3 | 9 | 9 | 0 |
| admin | `/workflows` | 200 | 54 | 6 | 12 | 19 | 0 |
| admin | `/cola` | 200 | 53 | 2 | 8 | 3 | 0 |
| admin | `/recursos` | 200 | 56 | 3 | 9 | 3 | 0 |
| admin | `/buscar-recursos` | 200 | 52 | 6 | 12 | 20 | 0 |
| admin | `/carpetas-vigiladas` | 200 | 52 | 4 | 10 | 32 | 0 |
| admin | `/usuarios` | 200 | 52 | 9 | 15 | 10 | 0 |
| admin | `/configuracion` | 200 | 53 | 7 | 13 | 32 | 0 |
| admin | `/creacion-prompts/herramientas` | 200 | 52 | 6 | 6 | 8 | 0 |
| admin | `/creacion-prompts/memoria` | 200 | 53 | 5 | 5 | 7 | 0 |
| admin | `/creacion-prompts/:id` | 200 | 52 | 5 | 6 | 4 | 0 |
| admin | `/secuencia-cinematografica/:id` | 200 | 53 | 63 | 70 | 87 | 0 |
| admin | `/motion-graphics/automatizacion` | 200 | 53 | 9 | 15 | 9 | 0 |
| admin | `/biblioteca/colecciones` | 200 | 54 | 3 | 9 | 4 | 0 |
| admin | `/personajes/:id` | 200 | 53 | 11 | 17 | 15 | 0 |
| admin | `/proyectos/:id` | 200 | 53 | 11 | 17 | 13 | 0 |
| admin | `/modelos/descargas` | 200 | 54 | 3 | 9 | 11 | 0 |
| admin | `/modelos/ubicaciones` | 200 | 56 | 7 | 13 | 16 | 2 |
| admin | `/motion-graphics/automatizacion/flujo/f-mx9cdx76-6rw7xs` | 200 | 54 | 11 | 116 | 13 | 11 |
| admin | `/cola?todos=1` | 200 | 53 | 2 | 8 | 3 | 0 |
| admin | `/recursos/limpieza` | 200 | 54 | 2 | 8 | 3 | 0 |
| admin | `/biblioteca/colecciones/:id` | 200 | 53 | 3 | 9 | 3 | 0 |
| invitado | `/` | 200 | 61 | 2 | 8 | 3 | 0 |
| invitado | `/creacion-prompts` | 200 | 49 | 5 | 11 | 5 | 0 |
| invitado | `/crear-imagen` | 200 | 46 | 4 | 10 | 25 | 0 |
| invitado | `/secuencia-cinematografica` | 200 | 47 | 3 | 9 | 49 | 0 |
| invitado | `/crear-video` | 200 | 46 | 4 | 11 | 25 | 0 |
| invitado | `/editar-imagen` | 200 | 46 | 3 | 9 | 5 | 0 |
| invitado | `/editar-video` | 200 | 46 | 2 | 8 | 4 | 0 |
| invitado | `/genjutsu-control` | 200 | 48 | 2 | 8 | 3 | 0 |
| invitado | `/genjutsu-control/video-referencia` | 200 | 46 | 3 | 9 | 6 | 0 |
| invitado | `/genjutsu-control/intercambio-movimiento` | 200 | 46 | 3 | 9 | 6 | 0 |
| invitado | `/motion-graphics` | 200 | 50 | 2 | 8 | 3 | 0 |
| invitado | `/motion-graphics/historias` | 200 | 46 | 6 | 11 | 23 | 0 |
| invitado | `/motion-graphics/publicidad` | 200 | 46 | 5 | 10 | 26 | 0 |
| invitado | `/motion-graphics/creativa` | 200 | 46 | 5 | 10 | 17 | 0 |
| invitado | `/biblioteca` | 200 | 48 | 3 | 9 | 6 | 0 |
| invitado | `/personajes` | 200 | 48 | 4 | 10 | 12 | 0 |
| invitado | `/proyectos` | 200 | 48 | 4 | 10 | 9 | 0 |
| invitado | `/workflows` | 200 | 48 | 5 | 11 | 18 | 0 |
| invitado | `/cola` | 200 | 46 | 2 | 8 | 3 | 0 |
| invitado | `/recursos` | 200 | 48 | 2 | 8 | 3 | 0 |
| invitado | `/carpetas-vigiladas` | 200 | 46 | 3 | 9 | 31 | 0 |
| invitado | `/configuracion` | 200 | 46 | 3 | 9 | 10 | 0 |
| invitado | `/creacion-prompts/herramientas` | 200 | 46 | 6 | 6 | 8 | 0 |
| invitado | `/creacion-prompts/memoria` | 200 | 47 | 4 | 4 | 7 | 0 |
| invitado | `/creacion-prompts/:id` | 200 | 46 | 5 | 6 | 4 | 0 |
| invitado | `/secuencia-cinematografica/:id` | 200 | 47 | 63 | 70 | 87 | 0 |
| invitado | `/motion-graphics/automatizacion` | 200 | 47 | 9 | 15 | 9 | 0 |
| invitado | `/biblioteca/colecciones` | 200 | 48 | 3 | 9 | 4 | 0 |
| invitado | `/personajes/:id` | 200 | 47 | 11 | 17 | 15 | 0 |
| invitado | `/proyectos/:id` | 200 | 47 | 11 | 17 | 12 | 0 |
| invitado | `/motion-graphics/automatizacion/flujo/f-mx9cdx88-5v6s3k` | 200 | 48 | 11 | 116 | 13 | 11 |
| invitado | `/biblioteca/colecciones/:id` | 200 | 47 | 3 | 9 | 3 | 0 |

## Endpoints de los JS estáticos

| Archivo | Método | Ruta | Existe |
| --- | --- | --- | --- |
| chat-flotante.js | GET | `/api/asistente/conversaciones` | sí |
| chat-flotante.js | GET | `/api/asistente/conversaciones/x1` | sí |
| chat-flotante.js | POST | `/api/prompts/x1/turno` | sí |
| chat-flotante.js | GET | `/api/prompts/x1/cancelar` | sí |
| chat-flotante.js | GET | `/api/asistente/adjuntos/x1/retirar` | sí |
| chat-flotante.js | GET | `/api/asistente/estado` | sí |
| chat-flotante.js | ? | `/api/asistente/adjuntos/x1` | sí |
| chat-flotante.js | ? | `/api/asistente/adjuntos` | sí |
| cliente.js | POST | `/api/subidas${tipos ` | NO |
| cliente.js | ? | `/api/subidasx1` | NO |
| cliente.js | ? | `/api/trabajos/eventos` | sí |
| cola.js | ? | `/api/trabajos/eventos` | sí |
| modelos.js | GET | `/api/modelos/estado` | sí |
| modelos.js | GET | `/api/modelos/descargas` | sí |
| prompts.js | GET | `/api/asistente/adjuntos/x1` | sí |
| prompts.js | POST | `/api/asistente/adjuntos` | sí |
| prompts.js | POST | `/api/asistente/adjuntos/x1/retirar` | sí |
| prompts.js | POST | `/api/prompts/x1/cancelar` | sí |
| secuencia.js | GET | `/secuencia-cinematografica/x1/estado` | sí |
| video.js | POST | `/api/editar-video/x1/regiones` | sí |
