# Contrato: Secuencia cinematográfica

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: normativo

Encargo del usuario «Cierre definitivo del desarrollo, secuencia cinematográfica…» (2026-12-04), punto 6.

## Ubicación y principios

- Es un **módulo independiente**: ruta propia `/secuencia-cinematografica` y entrada de menú propia **inmediatamente debajo
  de «Crear imagen»**. Orden: Inicio, Creación de prompts, Crear imagen, Secuencia cinematográfica, Crear video, Editar imagen,
  Editar video. No es una pestaña ni un submenú de Crear imagen.
- **Un solo motor de imagen.** Reutiliza `lib/lab/app/ejecutores/imagen.ts`:
  - `construirGrafoImagen`, `validarParamsCrear`, `peticionSeleccion`;
  - la selección `lib/lab/seleccion/`, los perfiles de calidad «Normal / Medio / Ultra» existentes y `imagen-arquitectura.ts`;
  - la cola, el gestor de recursos, el progreso y la ETA.

  Crear imagen sigue intacta: sus pruebas no cambian.
- **Sin degradación silenciosa:** la calidad elegida se respeta. Si no se puede (falta modelo o memoria), la escena queda
  «bloqueada» con su motivo.

## Módulos (código)

| Ruta | Dueño | Qué |
| --- | --- | --- |
| `lib/lab/secuencia/{tipos,guia,planificar,escenas,almacen,mejora}.ts` | Bloque S1 | Modelo de datos, guía visual compartida (bloqueos), plan de escenas y prompts por escena, estado por escena, versiones, mejora a Medio/Ultra |
| `lib/lab/app/ejecutores/secuencia.ts` | S1 | Trabajo `secuencia-imagenes`: genera las escenas **una a una** (nunca todas en GPU), guarda cada imagen al terminarla, reanuda en la siguiente pendiente; trabajo `secuencia-mejora` (escalar/restaurar conservando composición) |
| `lib/lab/app/paginas/secuencia.ts` + `estatico/secuencia.{js,css}` | S1 | Pantalla, editor de escenas y sección «Unir imágenes y crear video» (formulario → trabajo de S2) |
| `lib/lab/secuencia/montaje/{tipos,plan,ffmpeg,ritmo}.ts` | Bloque S2 | Plan de montaje (duraciones, orden, transiciones, Ken Burns/zoom/paneo, parallax simple, color uniforme, audio con recorte/volumen/fundidos, cortes al ritmo, subtítulos y narración opcionales) y render real con ffmpeg |
| `lib/lab/app/ejecutores/secuencia-montaje.ts` | S2 | Trabajo `secuencia-video` (ffmpeg o Remotion según `motor`: `auto` / `ffmpeg` / `remotion`, igual que el enrutador de Motion) |
| `remotion/src/SecuenciaFotos.tsx` | S2 | Composición Remotion equivalente |

## Datos (por usuario, aislados)

`<datos>/secuencias/<ownerId>/<secuenciaId>/`:
- `secuencia.json`: `{ id, ownerId, titulo, guia, escenas[], creada, actualizada, version }`;
- `escenas/<escenaId>/v<n>.png`: versiones; nunca se sobrescribe una versión.

**Escena:** `{ id, orden, prompt, promptEditado?, referencias[], estado: "pendiente"|"generando"|"lista"|"aprobada"|"bloqueada"|"error", versiones: [{ n, archivo, calidad, origen: "generada"|"mejorada"|"subida"|"transformada", semilla, modelo, loras[], sha256, creada }], versionActual, duracionS? }`.

**Guía visual compartida (`guia`):**
- `personajes[]` (ids de la biblioteca), `estilo`, `paleta[]` (#RRGGBB), `iluminacion`, `direccion`;
- `referencias[]`: estilo, ambiente y personaje (subidas propias);
- `bloqueos`: subconjunto de `identidad, rostro, proporciones, vestimenta, accesorios, estilo, paleta, iluminacion, sombras, texturas`;
- `loras[]`, `modeloId?`, `semillaBase`.

Una escena **aprobada** no se regenera ni se modifica al regenerar otras.

## Trabajos de la cola

| Tipo | Parámetros | Motor (gestor) |
| --- | --- | --- |
| `secuencia-imagenes` | `{ secuenciaId, escenas?: string[] (solo esas), calidad: "Normal"|"Medio"|"Ultra" }` | `comfyui` (pesado) |
| `secuencia-mejora` | `{ secuenciaId, escenas: string[] | "todas", calidad: "Medio"|"Ultra" }` | `comfyui` (pesado) |
| `secuencia-video` | `{ secuenciaId, plan: PlanMontaje }` | `ffmpeg` / `remotion` (ligero/CPU) |

**`PlanMontaje`** lo define S2 en `lib/lab/secuencia/montaje/tipos.ts`. Valores mínimos:
- `{ escenas: [{ escenaId, duracionS }], duracionGeneralS, duracionTotalS? }`;
- `audio?: { subidaId, inicioS, finS, volumen, fundidoEntradaS, fundidoSalidaS, cortesAlRitmo }`;
- `transicion: "corte"|"fundido"|"fundido-negro"`, `movimiento: "ninguno"|"zoom"|"paneo-h"|"paneo-v"|"parallax"`;
- `color: "ninguno"|"uniforme"`, `subtitulos?: [{ escenaId, texto }]`;
- `resolucion: "720p"|"1080p"|"4k"`, `aspecto: "16:9"|"9:16"|"1:1"`, `fps: 24|25|30|60`, `motor`.

La página (S1) importa `validarPlanMontaje` de S2 y encola `secuencia-video`. El registro de los tres tipos en
`ejecutores/index.ts`, `servicios.ts` (`motorPorDefecto`) y `nucleo/recursos.ts` lo hace S1.

## Rutas HTTP (sesión; POST con `x-csrf`; lo ajeno → 404, también para administración)

- `GET /secuencia-cinematografica`: lista y nueva.
- `POST /secuencia-cinematografica`: crear.
- `GET /secuencia-cinematografica/:id`: editor.
- `POST …/:id/planificar`: prompts por escena desde el prompt general, con el asistente si está disponible y, si no, con reglas.
- `POST …/:id/generar` (todas o las seleccionadas), `POST …/:id/mejorar` (botón «Mejorar secuencia a Ultra»).
- `POST …/:id/escena/:eid/{aprobar,regenerar,mover,duplicar,reemplazar,prompt,eliminar}`.
- `GET …/:id/escena/:eid/v/:n`: imagen de una versión.
- `POST …/:id/montaje`: botón «Crear video secuencial».
- `POST …/:id/continuar`: nueva secuencia que hereda guía y aprobadas como referencias.
