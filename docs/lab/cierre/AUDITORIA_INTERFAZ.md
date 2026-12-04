> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: informe (generado)

# Auditoría automatizada de la interfaz del laboratorio

Generado por `scripts/auditoria/interfaz.ts` (lo invoca `test/lab/auditoria-interfaz.test.ts`; también se puede ejecutar con
`node --experimental-strip-types scripts/auditoria/interfaz.ts`). Aplicación real en 127.0.0.1, datos temporales, ComfyUI y Ollama ausentes,
Chromium real (Playwright), administración e invitado. Las rutas dinámicas se muestran con `:id`.

## Resumen

- Pantallas recorridas: **81** (45 como administración, 36 como invitado).
- Controles inventariados: **4137** enlaces, **527** formularios, **1183** botones, **1160** campos.
- Endpoints `fetch()` de los JS estáticos comprobados: **24** (rutas registradas en el enrutador: 285).
- Anchos revisados: 1440, 820, 390 px (computadora, tablet, teléfono).
- Problemas abiertos en esta ejecución: **0**.

## Qué se comprueba en cada pantalla

1. Enlaces: destino distinto de 404/405/5xx; sin `href` vacío, `#` ni `javascript:`; con nombre accesible.
2. Formularios: la ruta existe en el enrutador con ese método; los POST llevan `_csrf` y, enviados sin token, se rechazan con 403/303 (no 404/405).
3. Botones: o envían un formulario o tienen manejador JS real (detectado envolviendo `addEventListener` antes de cargar el JS; los delegados deben ser identificables por id, `data-*` o clase propia en el JS); los deshabilitados deben dar su motivo.
4. Endpoints llamados por los JS estáticos existen en el enrutador (método incluido cuando se detecta).
5. Sin errores de consola, excepciones ni peticiones fallidas; sin desbordamiento horizontal; todos los campos y botones con nombre accesible.

## Corregido a raíz de esta auditoría

- `/modelos/ubicaciones`: desbordamiento horizontal a 820 y 390 px (vista previa de `extra_model_paths.yaml`: `pre.nx-codigo` no tenía estilos y ensanchaba la página hasta 1126 px). Corregido en `lib/lab/app/estatico/nexus-app.css` (bloque `pre.nx-codigo` con desplazamiento interno y foco visible).
- Formularios `.nx-form` con campos y `<code>` largos podían ensanchar la rejilla en móvil. Corregido en `lib/lab/app/estatico/nexus-app.css` (`grid-template-columns: minmax(0,1fr)`, `min-width:0`, `overflow-wrap:anywhere` en `code`).

## Problemas abiertos

Ninguno.

## Calidad y seguridad básicas (en la misma batería)

- Sin sesión: 281 rutas (GET y POST, páginas y API) comprobadas; todas redirigen a /entrar o responden 401.
- Invitado: 48 rutas de administración (/modelos, /buscar-recursos, /usuarios y /api/modelos) responden 403/404 y no aparecen en su menú.
- Cabeceras: nosniff, referrer-policy same-origin, CSP (default/script/form-action 'self', frame-ancestors/base-uri none, sin unsafe-eval ni scripts inline) y no-store en 5 respuestas; Host ajeno → 421; POST sin token CSRF → 303/403 sin efecto.

## Pantallas

| Rol | Ruta | HTTP | Enlaces | Formularios | Botones | Campos | Problemas |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| admin | `/` | 200 | 68 | 2 | 8 | 3 | 0 |
| admin | `/creacion-prompts` | 200 | 55 | 5 | 11 | 5 | 0 |
| admin | `/crear-imagen` | 200 | 52 | 4 | 10 | 25 | 0 |
| admin | `/secuencia-cinematografica` | 200 | 53 | 3 | 9 | 49 | 0 |
| admin | `/crear-video` | 200 | 52 | 4 | 11 | 26 | 0 |
| admin | `/editar-imagen` | 200 | 54 | 3 | 9 | 5 | 0 |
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
| admin | `/proyectos` | 200 | 54 | 4 | 10 | 12 | 0 |
| admin | `/modelos` | 200 | 57 | 3 | 9 | 9 | 0 |
| admin | `/workflows` | 200 | 56 | 6 | 12 | 19 | 0 |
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
| admin | `/editar-imagen/:id` | 200 | 54 | 14 | 24 | 37 | 0 |
| admin | `/motion-graphics/automatizacion` | 200 | 53 | 9 | 15 | 9 | 0 |
| admin | `/biblioteca/colecciones` | 200 | 54 | 3 | 9 | 4 | 0 |
| admin | `/biblioteca/:id` | 200 | 54 | 10 | 16 | 9 | 0 |
| admin | `/personajes/:id` | 200 | 53 | 11 | 17 | 15 | 0 |
| admin | `/proyectos/:id` | 200 | 53 | 11 | 17 | 15 | 0 |
| admin | `/modelos/descargas` | 200 | 54 | 3 | 9 | 11 | 0 |
| admin | `/modelos/ubicaciones` | 200 | 56 | 7 | 13 | 16 | 0 |
| admin | `/workflows/:id` | 200 | 55 | 7 | 13 | 11 | 0 |
| admin | `/workflows/:id` | 200 | 55 | 7 | 13 | 11 | 0 |
| admin | `/motion-graphics/automatizacion/flujo/:id` | 200 | 54 | 11 | 116 | 13 | 0 |
| admin | `/cola?todos=1` | 200 | 53 | 2 | 8 | 3 | 0 |
| admin | `/recursos/limpieza` | 200 | 54 | 2 | 8 | 3 | 0 |
| admin | `/biblioteca/colecciones/:id` | 200 | 53 | 3 | 9 | 3 | 0 |
| admin | `/biblioteca?etiqueta=crear-imagen&filtro=todo` | 200 | 55 | 3 | 9 | 6 | 0 |
| admin | `/biblioteca/:id` | 200 | 54 | 11 | 17 | 9 | 0 |
| invitado | `/` | 200 | 62 | 2 | 8 | 3 | 0 |
| invitado | `/creacion-prompts` | 200 | 49 | 5 | 11 | 5 | 0 |
| invitado | `/crear-imagen` | 200 | 46 | 4 | 10 | 25 | 0 |
| invitado | `/secuencia-cinematografica` | 200 | 47 | 3 | 9 | 49 | 0 |
| invitado | `/crear-video` | 200 | 46 | 4 | 11 | 26 | 0 |
| invitado | `/editar-imagen` | 200 | 48 | 3 | 9 | 5 | 0 |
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
| invitado | `/proyectos` | 200 | 48 | 4 | 10 | 10 | 0 |
| invitado | `/workflows` | 200 | 49 | 5 | 11 | 18 | 0 |
| invitado | `/cola` | 200 | 46 | 2 | 8 | 3 | 0 |
| invitado | `/recursos` | 200 | 48 | 2 | 8 | 3 | 0 |
| invitado | `/carpetas-vigiladas` | 200 | 46 | 3 | 9 | 31 | 0 |
| invitado | `/configuracion` | 200 | 46 | 3 | 9 | 10 | 0 |
| invitado | `/creacion-prompts/herramientas` | 200 | 46 | 6 | 6 | 8 | 0 |
| invitado | `/creacion-prompts/memoria` | 200 | 47 | 4 | 4 | 7 | 0 |
| invitado | `/creacion-prompts/:id` | 200 | 46 | 5 | 6 | 4 | 0 |
| invitado | `/secuencia-cinematografica/:id` | 200 | 47 | 63 | 70 | 87 | 0 |
| invitado | `/editar-imagen/:id` | 200 | 48 | 14 | 24 | 37 | 0 |
| invitado | `/motion-graphics/automatizacion` | 200 | 47 | 9 | 15 | 9 | 0 |
| invitado | `/biblioteca/colecciones` | 200 | 48 | 3 | 9 | 4 | 0 |
| invitado | `/biblioteca/:id` | 200 | 48 | 10 | 16 | 9 | 0 |
| invitado | `/personajes/:id` | 200 | 47 | 11 | 17 | 15 | 0 |
| invitado | `/proyectos/:id` | 200 | 47 | 11 | 17 | 13 | 0 |
| invitado | `/workflows/:id` | 200 | 49 | 6 | 12 | 11 | 0 |
| invitado | `/motion-graphics/automatizacion/flujo/:id` | 200 | 48 | 11 | 116 | 13 | 0 |
| invitado | `/biblioteca/colecciones/:id` | 200 | 47 | 3 | 9 | 3 | 0 |
| invitado | `/biblioteca?etiqueta=crear-imagen&filtro=todo` | 200 | 48 | 3 | 9 | 6 | 0 |

## Endpoints de los JS estáticos

| Archivo | Método | Ruta | Existe |
| --- | --- | --- | --- |
| chat-flotante.js | GET | `/api/asistente/conversaciones` | sí |
| chat-flotante.js | GET | `/api/asistente/conversaciones/x1` | sí |
| chat-flotante.js | POST | `/api/prompts/x1/turno` | sí |
| chat-flotante.js | POST | `/api/prompts/x1/cancelar` | sí |
| chat-flotante.js | POST | `/api/asistente/adjuntos/x1/retirar` | sí |
| chat-flotante.js | GET | `/api/asistente/estado` | sí |
| chat-flotante.js | ? | `/api/asistente/adjuntos/x1` | sí |
| chat-flotante.js | ? | `/api/asistente/adjuntos` | sí |
| cliente.js | POST | `/api/subidas` | sí |
| cliente.js | ? | `/api/trabajos/eventos` | sí |
| cola.js | ? | `/api/trabajos/eventos` | sí |
| modelos.js | GET | `/api/modelos/estado` | sí |
| modelos.js | GET | `/api/modelos/descargas` | sí |
| nodos.js | POST | `/api/motion/flujos/x1/grafo` | sí |
| nodos.js | POST | `/api/motion/flujos/x1/ejecutar` | sí |
| nodos.js | POST | `/api/motion/flujos/x1/reanudar` | sí |
| nodos.js | POST | `/api/motion/flujos/x1/detener` | sí |
| nodos.js | GET | `/api/motion/flujos/x1/estado` | sí |
| prompts.js | GET | `/api/asistente/adjuntos/x1` | sí |
| prompts.js | POST | `/api/asistente/adjuntos` | sí |
| prompts.js | POST | `/api/asistente/adjuntos/x1/retirar` | sí |
| prompts.js | POST | `/api/prompts/x1/cancelar` | sí |
| secuencia.js | GET | `/secuencia-cinematografica/x1/estado` | sí |
| video.js | POST | `/api/editar-video/x1/regiones` | sí |
