# F6.8 — Persistencia de la biblioteca de workflows a prueba de interrupciones

**Fecha:** 2026-12-03 · **Rama local:** `lab/nube-fases-5-17` · Componente aislado, **no integrado** · Pruebas **simuladas** (almacenes en memoria) + una con carpeta real en disco.

## Problema (detectado por Codex)
`importar` hacía `workflows.insert` y después `versiones.insert`: un fallo entre las dos dejaba un workflow visible sin versión. `guardarVersion`/`restaurar` (versión y luego fila) y `eliminar` (versiones y luego fila) tenían huecos equivalentes, y dos guardados simultáneos podían repetir número de versión.

## Solución
Los dos almacenes no comparten transacción, así que cada operación sigue un orden fijo y escribe en la fila del workflow una **intención** de una sola vez (cada escritura de `lib/store` ya es atómica):

| Operación | Orden de escrituras | Si se corta |
|---|---|---|
| importar | archivo (por contenido) → fila `pendiente` + intención → versión 1 → `listo` | `pendiente` nunca se ve; se completa si el archivo existe, si no se descarta |
| guardar / restaurar | archivo → intención en la fila → versión N → aplicar | se completa hacia delante; sin archivo, se descarta la intención |
| eliminar | `eliminando` (oculto) → versiones → fila → archivos sin uso | se termina de eliminar |

`recuperar()` recorre todo al arrancar (también limpia versiones huérfanas o con número repetido y, si `Archivos.listar` existe, archivos sin uso). Además, el primer acceso a un workflow con intención la sanea. Filas antiguas sin versión pasan a `danado`: visibles para el dueño y la administración, no se pueden leer, versionar ni activar, sí eliminar (no se borran datos del usuario automáticamente). Cerrojo por workflow (y global para importar) dentro del proceso.

## Pruebas (`test/lab/workflows-persistencia.test.ts`, 11)
- Para importar, guardarVersion, restaurar y eliminar: se mide cuántas escrituras hace la operación y se corta **antes de cada una**; tras "reiniciar" (biblioteca nueva) y `recuperar()`: invariantes (sin intenciones, versión actual existente y legible, hash coherente, números 1..n, sin huérfanos) y el estado visible es **exactamente** el de antes o el de después. Segunda recuperación sin cambios (idempotente).
- Acceso sin `recuperar()`, importación cortada invisible, datos antiguos dañados, duplicados/huérfanos, 10 guardados simultáneos (números 2..11), 6 importaciones simultáneas (una fila), carpeta real con archivo huérfano.
- **Mutaciones**: quitar la escritura de la intención → 3 pruebas fallan; saltarse la versión al importar → 9 fallan.

## Resultados reales
`node --test --experimental-strip-types test/lab/workflows-persistencia.test.ts`: 11/11 · `test/lab/*.test.ts`: 258/258 · `npx tsc --noEmit`: 0 errores · `npm test`: 388/388.

## Integración y no verificado
- Llamar a `biblioteca.recuperar()` al arrancar el servidor, antes de servir peticiones; registrar el informe.
- Si Codex ya persistió filas con el código anterior, no hace falta migrar: sin `estado` = `listo`.
- **No verificado:** varios procesos escribiendo a la vez (los cerrojos son del proceso; con un único servidor Next no aplica), cortes reales de energía en Windows (depende de que `lib/store` haga rename atómico, que en NTFS sí lo es para el mismo volumen).
