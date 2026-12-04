# Nodos de «Secuencia cinematográfica» en el editor visual

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: normativo (Bloque U2)

Los nodos de la categoría **Secuencia** viven en el editor visual de Motion Graphics (`/motion-graphics/automatizacion/flujo/:id`)
junto a los 23 nodos de Motion. Reutilizan el módulo `lib/lab/secuencia/*` y la cola existente: no hay un segundo motor.

## 1. Nodos (15)

Prefijo de id `sq-`. Puertos tipados: `secuencia` (entrada obligatoria / salida), `texto`/`guion` (prompt), `imagenes`, `audio`,
`video`, `evaluacion`. Una entrada solo admite una conexión; no hay ciclos; el editor y el servidor aplican las mismas reglas.

| Nodo | Qué hace de verdad | Motor |
| --- | --- | --- |
| `sq-crear` | Crea una secuencia propia (prompt, aspecto, estilo) | — |
| `sq-abrir` | Abre una secuencia PROPIA por id (la de otra persona = «Secuencia no encontrada») | — |
| `sq-continuar` | Crea una continuación heredando guía y escenas aprobadas como referencias | — |
| `sq-planificar` | Planifica N escenas (5–12) con el planificador del módulo | — |
| `sq-prompt-escena` | Fija/edita el prompt de una escena | — |
| `sq-guia` | Edita la guía visual y sus bloqueos (paleta, estilo, personaje…) | — |
| `sq-paleta` | Fija la paleta de la guía | — |
| `sq-referencias` | Añade referencias a escenas (solo propias; se aplican por IP-Adapter si el esquema de ComfyUI lo tiene) | — |
| `sq-generar` | Encola `secuencia-imagenes` (Normal/Medio/Ultra), reanudable; las aprobadas no se regeneran | ComfyUI |
| `sq-evaluar` | MIDE cada imagen con ffmpeg: nitidez, exposición, salto de color entre escenas y desvío de la paleta; aprueba o rechaza | ffmpeg |
| `sq-regenerar` | Rehace solo las seleccionadas o las rechazadas por Evaluar | ComfyUI |
| `sq-mejorar` | Encola `secuencia-mejora` (Medio/Ultra); `soloAprobadas` | ComfyUI |
| `sq-ordenar` | Reordena escenas | — |
| `sq-montaje` | Encola `secuencia-video` (transición, movimiento, resolución, fps, audio opcional) y mide el vídeo | ffmpeg |
| `sq-exportar` | Lista imágenes y vídeo (queda en «Mis generaciones») y, opcionalmente, los reúne en un Proyecto propio | — |

Nodos de Motion reutilizados dentro de flujos de secuencia (sin duplicarlos): `idea`, `tema`, `guion`, `musica`,
`entrada-imagen`, `entrada-audio`, `exportacion`.

## 2. Ejecución

Un flujo con nodos `sq-` NO usa el trabajo `motion-flujo`: lo recorre `ejecutarFlujoSecuencia` (`lib/lab/secuencia/nodos.ts`)
dentro de la página, en orden topológico. Cada nodo pesado encola su trabajo real (`secuencia-imagenes`, `secuencia-mejora`,
`secuencia-video`) con el dueño del flujo, de modo que cola, árbitro/gestor de recursos, cancelación y confirmaciones son los
de siempre. Máximo 3 ejecuciones simultáneas por flujo/usuario. Antes de ejecutar, el editor pide confirmación (consume GPU).

- Estado por paso en la fila del flujo (`ejecucion.pasos`): pendiente · en-curso · hecho · omitido · error · pendiente-motor.
- Falta ComfyUI: el nodo queda «pendiente de motor» y la ejecución «pausada» con el motivo; se reanuda cuando vuelve.
- **Reanudar** (`POST api/:id/reanudar`, botón en el editor): continúa en el primer paso no hecho, reutilizando trabajos vivos o
  completados (no crea otra secuencia ni repite imágenes aprobadas). Solo si el flujo no se editó tras esa ejecución.
- Tras reiniciar el servidor, una ejecución «en curso» sin hilo se muestra como **pausada (interrumpida)** y reanudable.
- **Detener** cancela los trabajos encolados de esa ejecución.

## 3. Evaluación (honestidad)

`sq-evaluar` solo mide píxeles reales (ffmpeg decodifica a 256×256; cuentas en TypeScript). NO evalúa rostros, anatomía,
manos, identidad ni coherencia narrativa: el informe lo declara (`NO_EVALUADO`). Los umbrales por defecto (nitidez 5,
exposición 25–230, salto 60 ΔE, desvío de paleta 70 ΔE) son **estimados, no calibrados con imágenes reales de ComfyUI**: ajustables
en el nodo y a validar en el PC.

## 4. Plantillas (con versión)

- `secuencia-completa` v1: idea → crear → planificar (7) → generar (Normal) → evaluar → mejorar (Ultra, solo aprobadas) → montaje
  (+ música) → exportar.
- `continuar-secuencia` v1: abrir → continuar → planificar (+ idea) → generar → evaluar → regenerar (rechazadas) → montaje → exportar.

`POST /motion-graphics/automatizacion/plantilla/:id` crea una copia en «Mis flujos» con `origen = "<id>@<versión>"`. Nacen
incompletas a propósito (el prompt, la secuencia): no se ejecuta nada hasta rellenarlas.

## 5. Guardar, duplicar, exportar, importar, versiones

- Exportar: `GET api/:id/exportar` → `{formato:"nexusjutsu-flujo", version:1, revision:N, flujo}` (sin estado de ejecución ni dueño).
- Importar: `POST /motion-graphics/automatizacion/importar` (campo `contenido`): validación estricta (`cargarFlujo`: lista cerrada
  de campos, `__proto__`, tipos de puerto, ciclos, parámetros, versión de formato). Rechazo = 400 y nada guardado. Origen
  `importado (revisión N del archivo)`.
- Historial de instantáneas en la fila (como mucho una cada 2 minutos, últimas 10) y `POST /flujo/:id/restaurar`.

## 6. Permisos y seguridad

Solo secuencias propias (`leer(datos, ownerId, id)`); las ajenas fallan con «Secuencia no encontrada». Flujos aislados por usuario
(404 para otros), CSRF en todos los POST, parámetros validados por nodo. Sin publicación: ningún nodo sube nada a internet.

## 7. Relación con la biblioteca de Workflows

La biblioteca (`/workflows`) guarda grafos de ComfyUI validados contra su esquema; un flujo de nodos de Motion es de otra naturaleza
(sus nodos son tareas de Nexusjutsu, no nodos de ComfyUI), así que NO se meten en esa biblioteca. El enlace es una tarjeta «Flujos de
nodos» en `/workflows` (`workflows-lab.ts`) con las plantillas (y versión), los flujos propios y el acceso al editor. Los workflows
de ComfyUI que usan por debajo los nodos `sq-generar/mejorar/regenerar` siguen siendo los de la biblioteca/selector existente.

## 8. Pendiente de validar en el PC

ComfyUI/GPU reales (calidad Ultra, IP-Adapter), umbrales de evaluación con imágenes reales, ejecuciones largas y reanudación tras
reinicio real del servidor. En la nube: ComfyUI FALSO, ffmpeg y Chromium REALES (`test/lab/secuencia-nodos.test.ts`).

## 9. Notas técnicas

`chatLocal` está duplicado en `motion-automatizacion.ts` (la página de secuencia no lo exporta). El comentario de `lib/lab/secuencia/flujo.ts`
que dice «no se añaden tipos a tipos.ts» quedó desactualizado (U2 sí añade 15 tipos).
