<!-- Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: informe -->
# Secuencia cinematográfica — correcciones F2 (revisión independiente)

| # | Hallazgo | Corrección | Prueba |
| --- | --- | --- | --- |
| 1 | Reanudar tras un corte entre la base y la mejora (Medio/Ultra) dejaba la escena en Normal con el trabajo «completado». | `secuencia-imagenes` añade a los objetivos las escenas «lista» con versión base de ESTE trabajo sin la calidad pedida (`yaTieneCalidad`) y ejecuta SOLO `mejorarEscena`; no regenera la base ni duplica versiones (también tras cancelar). | `secuencia-ejecutores` (2 casos) |
| 2 | Guardar el grafo o un nodo con la ejecución viva subía la versión e impedía reanudar. | `/grafo` responde 409 (`ejecutando: true`) y `/nodo/:nid` vuelve con aviso cuando `vivas.has(id)`; `nodos.js` muestra el mensaje, conserva el borrador local y no lo trata como conflicto de versión. | `secuencia-nodos` |
| 3 | `secuencia.json` corrupto se trataba como inexistente. | `leer` lanza `ErrorSecuenciaDanada` (ausente = `null`); página 409 «dañada» con botón de borrado; ejecutores/nodos fallan con ese motivo; `listar` omite la dañada; jamás se reescribe. | `secuencia-almacen`, `secuencia-ejecutores`, `secuencia-app` |
| 4 | El mapa `cerrojos` nunca se limpiaba. | Se borra la entrada al terminar si sigue siendo la última. | `secuencia-almacen` |
| 5 | Referencia de personaje borrada con bloqueo de identidad se ignoraba con un aviso. | `reunirReferencias` lanza `ErrorBloqueo` (escena «bloqueada» con motivo, sin generar). Sin bloqueo: aviso en el estado/motivo de la escena (la mejora lo conserva). Nota: la guía por defecto YA bloquea «identidad». | `secuencia-ejecutores` |
| 6 | `chatLocal` duplicado; comentario obsoleto en `flujo.ts`. | `chatLocal` se exporta de `paginas/secuencia.ts` y `motion-automatizacion.ts` lo importa; comentario actualizado. | `tsc` |
