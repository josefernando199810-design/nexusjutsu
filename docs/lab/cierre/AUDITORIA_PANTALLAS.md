> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: informe

# Auditoría de pantallas, controles y conexiones

Alcance: laboratorio (`lib/lab/app/`) y aplicación original Next.js (`app/`, `components/`).
Etiquetas de estado: **real** (llega a lógica que funciona sin GPU y está probada) · **simulado** (existe pero con datos/ruta de pega) · **bloqueado sin motor** (el control funciona y encola, pero el ejecutor devuelve «pendiente de validación» sin ComfyUI/GPU/modelo) · **decorativo** (sin acción) · **roto** (destino que no responde).
Etiquetas de verificación: verificado realmente (prueba HTTP real local) · verificado mediante simulación · implementado sin validación real · pendiente · bloqueado (falta GPU/Windows/modelo).

## 1. Método y cifras reales

Prueba nueva `test/lab/controles-conectados.test.ts` (verificado realmente, local, sin ffmpeg ni GPU; ~4,4 s):

| Comprobación | Resultado |
| --- | --- |
| Rastreo como administración: pantallas visitadas / controles extraídos / destinos únicos | 34 / 1593 / 97, ningún destino 404/405/500 |
| Rastreo como invitado (sin Modelos ni Usuarios) | 28 / 1276 / 80, ningún destino 404/405/500 |
| Entradas del menú, `<form action>`, `<a href>` internos, `data-turno` | todos atendidos; ningún `<a>` sin `href` |
| JS de `estatico/*.js`: rutas `/api/...` llamadas | todas registradas (ninguna huérfana) |
| Las 180 rutas registradas (GET con id inexistente, POST con CSRF y cuerpo vacío) | ninguna da 405 ni 500 ni 404 del enrutador en `/api/` |
| Botones `<button>` fuera de un `<form>` (volcado manual, no en la prueba) | 0: no hay botones decorativos |
| Tipos de trabajo encolados por páginas vs ejecutores registrados | los 11 tipos encolados tienen ejecutor |

**Hallazgo principal: no hay destinos rotos ni controles decorativos en el laboratorio.** Limitación honesta: la base temporal está casi vacía (solo se siembran personaje, proyecto, colección, chat, flujo de Automatización); las pantallas con estado (detalle de cola, modelos escaneados, workflows importados, edición con imagen cargada, transferencias) solo se comprueban por la tercera prueba (rutas con id inexistente: detecta 405/500, no fallos de lógica con datos reales) y por los tests propios de cada módulo. El CSRF con cuerpo vacío demuestra el enrutado, no que la acción haga lo correcto.

## 2. Laboratorio — por pantalla

El menú (`lib/lab/interfaz/menu.ts`) marca «Pendiente» cuando la capacidad falta; con ComfyUI apagado (este entorno) lo marcan: Creación de prompts (sin modelo de chat local), Crear imagen, Crear video y las dos de Genjutsu Control (sin ComfyUI/GPU).

| Pantalla | Control → destino | Qué hace | Estado | Qué falta (¿en el PC?) |
| --- | --- | --- | --- | --- |
| Inicio `/` | accesos del menú, «Salir» → `POST /salir` | navegación y cierre de sesión | real | nada |
| Creación de prompts `/creacion-prompts` (+`/:id`, `/herramientas`) | nueva/renombrar/borrar/adjuntar/enviar → `POST /creacion-prompts/...`; chat → `POST /api/prompts/:id/turno` (`data-turno`, `prompts.js`); herramientas mejorar/traducir/parámetros/error/informe; borrador revisar/confirmar/descartar | chat con asistente local y borradores que encolan el trabajo de la herramienta destino | real en conversaciones y borradores (según las pruebas existentes `test/lab/app-prompts.test.ts` y `asistente-*.test.ts`, que esta auditoría no re-ejecutó); **bloqueado sin motor** el asistente real (llama.cpp/Ollama/LM Studio) | validar contra un modelo local real (PC) |
| Crear imagen `/crear-imagen` | «Plan» → `POST /crear-imagen/plan`; «Generar» → `POST /crear-imagen/generar` | valida y calcula el plan; encola `crear-imagen` | plan real; generar **bloqueado sin motor** (ComfyUI+checkpoint, `ejecutores/imagen.ts:338,362`) | ComfyUI con GPU y checkpoint (PC) |
| Crear video `/crear-video` | plan/generar → `POST /crear-video/{plan,generar}` | encola `crear-video` | plan real; generar **bloqueado sin motor** (`ejecutores/video.ts:35,100`) | ComfyUI + modelo de vídeo en «Recursos» (PC con GPU) |
| Editar imagen `/editar-imagen` (+`/:id`) | nueva, operar, deshacer, rehacer, eliminar, IA → `POST /editar-imagen/...` | operaciones ffmpeg/recortes y versiones | real (operaciones locales, requiere ffmpeg); «IA» (`/:id/ia`, tipo `editar-imagen-ia`) **bloqueado sin motor** | ffmpeg en el PC; ComfyUI para IA |
| Editar video `/editar-video` | operar, guardar-salida, regiones (quitar/aplicar/ia) → `POST /editar-video/...`; lienzo → `POST /api/editar-video/:id/regiones` (`video.js:86`) | edición ffmpeg y regiones | real sin IA; regiones «con IA» (`editar-video-ia`) **bloqueado sin motor**; máscaras animadas pendiente (`ejecutores/video.ts:565`) | ffmpeg y ComfyUI (PC) |
| Genjutsu Control `/genjutsu-control` + `video-referencia`, `intercambio-movimiento` | nuevo, panel, identidad, quitar-identidad, consentimiento, probar, aprobar, renderizar, confirmar, reasignar, cancelar, eliminar → `POST /genjutsu-control/:id/...` | flujo por etapas con consentimiento y prueba corta | gestión real; prueba/render **bloqueado sin motor** (tipo `genjutsu`, `paginas/genjutsu.ts:224`) | GPU/ComfyUI y workflow Genjutsu (PC; la rama `wip/genjutsu-anatomia` sigue aparte) |
| Motion Graphics `/motion-graphics` (+historias, publicidad, creativa) | plan → `POST .../plan`; renderizar → `POST .../renderizar` (`formaction`, `paginas/motion.ts:63`); cancelar/reintentar trabajo | plan + render con ffmpeg y fuente | real si hay ffmpeg y fuente (`ejecutores/motion.ts:213`); **simulado** la voz: no hay TTS, queda «pendiente-de-tts» (`ejecutores/motion.ts:6,30`) | motor TTS (PC) |
| Motion Automatización `/motion-graphics/automatizacion` (+`/flujo/:id`) | proponer, guardar, nodo/:nid, ejecutar, duplicar, borrar | flujos de nodos guardados y ejecutados en cola | real (ejecutor `motion-flujo`) | nada para flujos de metadatos |
| Mis generaciones `/biblioteca` (+`/:id`, colecciones, archivo) | favorito/renombrar/etiquetas/colección/compartir/transferir/copiar/editar/borrar → `POST /elementos/:id/...`; aceptar/rechazar → `/transferencias/:id/...`; colecciones crear/borrar/quitar | biblioteca con permisos y compartición | real | nada |
| Mis personajes `/personajes`, Mis proyectos `/proyectos` (+`/:id`) | crear, editar y acciones de `/elementos/:id/...` | catálogo por usuario | real | nada |
| Modelos y LoRA `/modelos` (+`/:id`, `/ubicaciones`) (solo administración) | escanear/cancelar, hash-candidatos, verificar, hash, quitar, uso, datos, licencia, conflicto, prueba, esperado; ubicaciones anadir/editar/marcador/quitar/reasociar/migrar/comprobar/comfy escribir | inventario real de disco, hashes, ubicaciones | real en disco; avisa «ComfyUI no disponible» | verificar sobre los discos reales (PC Windows) |
| Workflows `/workflows` (+`/:id`) | validar, importar, recuperar, version, restaurar, clasificar, activar, visibilidad, convertir, eliminar, descargar | biblioteca de workflows ComfyUI | real (conversión y validación sin ejecutar) | ejecutar contra ComfyUI real (PC) |
| Cola `/cola` | cancelar, reintentar, reiniciar, eliminar → `POST /cola/:id/...`; SSE `GET /api/trabajos/eventos` | gestión de trabajos y progreso | real; los trabajos de IA quedan «pendientes de validación» con el motivo visible | nada |
| Recursos `/recursos` | solo lectura | estado de memoria/motor/árbitro | real (lectura de hardware del equipo donde corre) | medir en el PC con GPU |
| Usuarios `/usuarios` (solo administración) | crear, activo, contraseña, eliminar, migrar | cuentas | real | nada |
| Configuración `/configuracion` | guardar, asistente, comprobar, contraseña | ajustes y comprobación del asistente | real; «comprobar» depende del servidor LLM | probar con el asistente real (PC) |
| Entrar / Bienvenida | `POST /entrar`, `POST /bienvenida` | acceso inicial | real | nada |

## 3. Aplicación original Next.js — resumen

Verificación: análisis estático de `app/` y `components/` (verificado realmente por lectura y búsqueda; no se arrancó Next ni se llamó a ComfyUI).

- Páginas (17): `/`, `/crear-imagen`, `/crear-video`, `/control-movimiento`, `/sustituir-personajes`, `/editar-imagen`, `/editar-video`, `/biblioteca`, `/personajes`, `/proyectos`, `/modelos`, `/cola`, `/usuarios`, `/configuracion`, `/entrar`, `/bienvenida`, `/clasico`. Todos los `href` internos de `AppShell.tsx:21-44`, `HeroCarousel.tsx` y componentes apuntan a páginas existentes (incluidos `/editar-video?tool=…`, `/biblioteca?abrir=`, `/modelos?modelo=`, `/sustituir-personajes?character=`).
- API (44 `route.ts`): todas las rutas `/api/...` citadas por `components/` existen con el método usado (auth, catalog, characters, configuraciones, downloads, engine, generations, jobs, models, picture, presets, projects, queue, settings, setup, system, tools, users). Los POST dinámicos (`/api/engine/${action}` en `SettingsView.tsx:290`, `/api/catalog/:id/${action}`, `/api/generations/:id/${action}`, `/api/queue/:id/adelantar`) coinciden con rutas reales.
- Sin botones vacíos ni `onClick` nulos. Único residuo: `components/openjutsu.tsx:759` pinta «Próximamente» para modos con `ready:false`, pero los cuatro modos (`openjutsu.tsx:50-53`) tienen `ready:true`: rama inalcanzable (código muerto, no control roto).
- `GET /api/jobs/[id]/outputs/[outputId]` no se llama desde `components/` por texto literal; puede servir por URL construida (`job.video.url`): no se ha comprobado (pendiente).
- Todo lo que genera (jobs, picture, engine) **requiere ComfyUI/GPU**: bloqueado sin motor aquí; sin validación real en esta sesión.
- Las pantallas del laboratorio (Creación de prompts, Motion Graphics, Workflows, Recursos, Cola con calidad y Genjutsu Control por etapas) **no existen en la app Next**: integrarlas es trabajo de portado (rutas `lib/lab/app/paginas` → `app/` y `app/api/`, según `lib/lab/app/nucleo/http.ts:4`), hay que hacerlo en el PC con Codex.

## 4. Correcciones necesarias (priorizadas)

No hay correcciones urgentes: ninguna conexión rota detectada. Lo pendiente:

1. **Integración real en el PC (bloqueado: GPU/Windows/modelo)** — validar con ComfyUI y modelos los ejecutores `ejecutores/imagen.ts:338`, `ejecutores/video.ts:546-578`, `ejecutores/comfy.ts:6` (formas de `/history`, `/queue`, WebSocket) y `genjutsu-etapas.ts`.
2. **Simulado: voz de Motion** — `ejecutores/motion.ts:6,30` (sin TTS; pistas «pendiente-de-tts»).
3. **Reintentos de calidad sin ejecutar** — `ejecutores/calidad.ts:83` y `ejecutores/video.ts:465,502` («reintento propuesto, pendiente de motor»).
4. **Técnicas de referencia no detectadas** (PuLID, InstantID, Redux, ControlNet) — `ejecutores/tecnicas.ts:5`: aparecen «no disponible» con motivo; no se fingen.
5. **Código muerto** — `components/openjutsu.tsx:759` (rama «Próximamente» inalcanzable); baja prioridad. Menor: `lib/lab/app/paginas/video.ts:280-281` (`const t` + `void t`), cosmético.
6. **Cobertura de la auditoría** — ampliar `test/lab/controles-conectados.test.ts` con datos sembrados más ricos (trabajo en cola, modelo escaneado, workflow importado, imagen subida) para extraer los formularios de esas pantallas; hoy solo se comprueba su enrutado con ids falsos.
7. **Portado a Next** de las pantallas exclusivas del laboratorio (sección 3) — en el PC.
