# Motion Graphics — flujos de nodos y editor visual (decisión)

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: decisión técnica (Prioridad 9)

## Qué existe (implementado, sin editor visual)
- Modelo puro en `lib/lab/motion/flujos/`: `tipos.ts` (20 tipos de nodo, puertos tipados, parámetros validados, «ejecutable hoy» o «motor local no disponible»), `grafo.ts` (conexiones validadas, ciclos, orden topológico, plan con bloqueos), `persistencia.ts` (JSON versionado, carga estricta, duplicar/plantillas, biblioteca de marcas/proyectos/estilos/referencias con almacén inyectado), `metadatos.ts` (títulos/descripción/hashtags deterministas), `modo-sencillo.ts` (descripción → flujo), `carpetas.ts` (contrato de carpetas vigiladas, sin vigilar).
- Pantalla `/motion-graphics/automatizacion` (`lib/lab/app/paginas/motion-automatizacion.ts`): modo sencillo, lista de nodos con estado, guardar, ver, duplicar y borrar (tabla `flujos-motion`, por usuario).
- Pruebas: `test/lab/motion-flujos.test.ts` (modelo) y `test/lab/motion-flujos-pantalla.test.ts` (pantalla).

## Decisión sobre el editor visual con arrastrar nodos
| Opción | Dónde | Licencia | Peso | Veredicto |
|---|---|---|---|---|
| `@xyflow/react` (React Flow) | App definitiva Next.js | MIT | v13.0.3 consultada en npm: 1,3 MB desempaquetado; depende de zustand, classcat, @xyflow/system, react-compiler-runtime; requiere React | **Recomendado para la app definitiva** |
| Lista editable (HTML en servidor) | Laboratorio | — (propio) | 0 | **Adoptado hoy en el laboratorio** |

Motivos: el laboratorio es HTML renderizado en servidor, sin React ni empaquetador, y la regla es no añadir dependencias. En la app Next.js, React Flow encaja (nodos y aristas propios, puertos como «handles», `onConnect` para validar). Los datos de cifras (versión, licencia, tamaño) se consultaron con `npm view` el 2026-12-04; el comportamiento en la app real **no está probado**.

## Cómo conectar cualquiera de los dos
- Nodo del modelo `{id, tipo, x, y, parametros}` ↔ nodo de React Flow `{id, type, position:{x,y}, data:{parametros}}`; conexión `{desde, puertoSalida, hasta, puertoEntrada}` ↔ arista `{source, sourceHandle, target, targetHandle}`. Las posiciones `x,y` ya están en el modelo.
- Validar siempre con `agregarConexion` (tipos de puerto y ciclos) en `onConnect` y al guardar con `cargarFlujo`; el editor nunca es fuente de verdad.
- Los bloqueos honestos salen de `planificar(flujo)`: el editor solo los pinta.

## Enganche con el asistente local (pendiente)
`proponerFlujo` y `generarMetadatos` son deterministas. Un asistente (`lib/lab/prompts/`) devolvería JSON de flujo o de metadatos; el flujo debe pasar por `cargarFlujo`, los metadatos por `normalizarMetadatos`, y si el asistente no está se usa el resultado determinista. Ver `ProponerConAsistente` y `MejoraConAsistente`.

## Garantías y límites
- Ningún tipo de nodo publica o envía contenido fuera (`PUBLICA_EN_REDES = false`; prueba que recorre los tipos).
- Carpetas vigiladas: **implementado sin validación real** (solo contrato y validación de rutas/permisos; no hay watcher).
- Los flujos todavía **no se ejecutan** desde la pantalla; los renders siguen en las tres herramientas existentes.
