# MAPA DEL PROYECTO — Nexusjutsu

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa (cabecera añadida tras recuperar el ZIP 65766f9; sección «Cierre definitivo del desarrollo» añadida tras T51–T60) · Tipo: vivo

Estudio local de imagen y vídeo con IA para Windows. Aplicación de escritorio (Electron) que lanza un servidor Next.js local y gestiona un ComfyUI propio. Código MIT, derivado de Openjutsu (D3voz). Estado y decisiones: [RELEVO.md](RELEVO.md). Contrato de datos y rutas: [docs/arquitectura/CONTRATO.md](docs/arquitectura/CONTRATO.md).

## Estructura

| Ruta | Qué es |
|---|---|
| `electron/` | Proceso principal (`main.ts`), lanzamiento del servidor (`servidor.ts`), carpeta de datos (`datos.ts`), seguridad (`seguridad.ts`), puente seguro (`preload.ts`) y pantalla de arranque (`splash.html`) |
| `build/` | Empaquetado: `prepare-server.mjs` (servidor standalone en `build/server`), `prepare-app.mjs` (paquete mínimo de Electron en `build/app`), `installer.nsh` (páginas y desinstalador NSIS), iconos, `generate-proxy-lock.mjs` y la licencia del instalador |
| `electron-builder.yml` | Instalador NSIS (`Nexusjutsu-Setup.exe`), versión portable, fusibles de Electron, publicación en GitHub |
| `app/` | Páginas (`page.tsx`) y rutas API. Páginas: `/` (inicio), `/bienvenida`, `/crear-imagen`, `/crear-video`, `/control-movimiento`, `/sustituir-personajes`, `/editar-imagen`, `/editar-video`, `/biblioteca` (Mis generaciones), `/personajes`, `/proyectos`, `/modelos`, `/cola`, `/configuracion`, `/clasico` |
| `app/api/` | `system`, `settings`, `tools`, `generations` (más `check`, `detect`, `retry`, `cancel`, `files`), `queue`, `characters`, `projects`, `catalog` y `downloads` (modelos), `engine`; y las heredadas `jobs`, `picture`, `models`, `setup`, `presets` |
| `components/` | `shell` (menú y barra), `workspace` (espacio de trabajo: `tool-specs.ts`, `routes.ts`, selector de personas), `home`, `onboarding` (asistente de seis pasos), `library`, `characters`, `projects`, `models`, `queue`, `settings`, `ui` (kit, etiquetas, puente de escritorio), `styles`, `demo` (imágenes ilustrativas) y la interfaz heredada (`openjutsu.tsx`, `from-picture.tsx`, `object-placement.tsx`, `welcome.tsx`, `legacy/`) |
| `lib/contracts.ts` | Tipos compartidos: herramientas (`TOOL_IDS`), catálogo, ajustes, generaciones, motor |
| `lib/tools.ts` | Definición de las 23 herramientas y su disponibilidad (región + catálogo + modelos instalados + motor) |
| `lib/tools/` | **Herramientas nuevas** (directo a ComfyUI): `bindings.ts` (enlace plantilla-modelo), `graph.ts`, `sizes.ts`, `aux-graphs.ts` (traducción y detección de personas), `client.ts` (cliente HTTP y WebSocket), `runner.ts`, `requests.ts`, `media.ts`, `image-size.ts`. Ver [docs/arquitectura/HERRAMIENTAS.md](docs/arquitectura/HERRAMIENTAS.md) |
| `lib/engine/` | **Motor gestionado**: instalación verificada (`install.ts`, `download.ts`, `versions.ts`), supervisor con reinicios (`supervisor.ts`), estado (`status.ts`), rutas y registro, `free.ts` (liberar memoria), `nodes.ts` (nodos personalizados con commit fijado) y `proxy-lock.ts` (dependencias del proxy con hashes). Ver [docs/arquitectura/MOTOR.md](docs/arquitectura/MOTOR.md) |
| `lib/models/` | **Administrador de modelos**: `catalog.json` (34 modelos verificados), `downloader.ts`, `state.ts`, `compat.ts`, `hashes.ts`, `hf-token.ts`, `service.ts` |
| `lib/descargas/` | **Núcleo único de descargas** (2026-12-04): `nucleo.ts` (cola, límite de concurrencia, reservas por destino/URL/hash, Range, hash, token HF solo a sus hosts, almacén persistente, nunca sobrescribe un final) y `global.ts` (singleton del proceso). `lib/models/downloader.ts` (`DownloadManager`) y `lib/lab/modelos/gestor-descargas.ts` son fachadas del mismo núcleo |
| `lib/store/`, `lib/library/`, `lib/system/` | Datos JSON atómicos; generaciones, proyectos, vigilante de trabajos y servido de archivos; hardware y uso de recursos reales |
| `lib/settings.ts`, `lib/characters.ts`, `lib/licensing.ts` | Ajustes, personajes y bloqueo por región/licencia |
| `lib/http.ts`, `proxy.ts` | Seguridad de la API (token de sesión, contraseña opcional, CSRF) y control de acceso de todas las páginas |
| `lib/comfy.ts`, `lib/simple.ts`, `lib/advanced.ts`, `lib/object.ts`, `lib/montage.ts`, `lib/face.ts`, `lib/color.ts`, `lib/picture.ts`, `lib/model.ts`, `lib/setup.ts` | **Heredados** (Openjutsu): cliente @comfyorg/sdk vía proxy y poda/configuración de cada workflow de H3 |
| `workflows/` | Grafos heredados (`*.api.json`, `picture/`, `build/`) y `workflows/tools/` (15 plantillas oficiales convertidas; `VALIDACION.md`) |
| `tools/` | `diagnostico/` (diagnóstico de PC de solo lectura), `workflows/` (conversor UI→API, validadores, instalación de nodos, pruebas con CPU), `catalog/` (generador del catálogo) |
| `patch_proxy.py`, `start_nexusjutsu.bat` | Parche del proxy `comfy-api-proxy` 0.1.6 y arranque manual heredado (sin Electron) |
| `.github/workflows/` | `ci.yml`, `windows.yml` (instalador, instalación en silencio, prueba de humo, desinstalación) y `comfy-validate.yml` (grafos contra ComfyUI real y generación en CPU) |
| `test/` | Pruebas con `node --test` (más `tsc --noEmit`): `npm test` |
| `docs/` | Manuales, requisitos, limitaciones, inventarios, arquitectura, seguridad, auditoría y capturas |

## Flujos de ejecución

### Arranque (aplicación de escritorio)
```
Nexusjutsu.exe (Electron)
  └─ lanza el servidor Next.js standalone (resources/server) en 127.0.0.1, puerto libre, con token de sesión
       └─ instrumentation.ts → supervisor de ComfyUI (si NEXUSJUTSU_MANAGED_ENGINE=1 y el motor está instalado)
            ├─ ComfyUI portable  (127.0.0.1, puerto elegido en cada arranque)
            └─ comfy-api-proxy   (127.0.0.1, puerto elegido en cada arranque)
  └─ la ventana carga el servidor Next; el puente seguro (window.nexusjutsuDesktop) da selector de carpetas y actualizaciones
```
Los puertos preferidos son 8188 (ComfyUI) y 8189 (proxy); el supervisor exporta las direcciones reales en `COMFYUI_URL` y `COMFY_BASE_URL`, que el código lee en cada llamada. La instalación del motor la lanza el usuario (Configuración → Motor) y se verifica por SHA-256.

### Herramientas nuevas (directo a ComfyUI)
```
Página de creación → POST /api/generations/check (avisos de memoria, traducción)
                  → POST /api/generations (multipart)
  lib/tools/requests.ts: resuelve modelo (perfil o manual), región, instalación
  lib/tools/bindings.ts: plantilla oficial convertida + archivos de modelo + parámetros
  lib/tools/runner.ts → lib/tools/client.ts → ComfyUI (/upload, /prompt, /ws, /history, /view, /free)
  → copia a library/<id>/outputs, borra las subidas temporales y registra la Generation
```
La detección de personas (`POST /api/generations/detect`) usa el mismo camino con un grafo auxiliar de SAM 3.1.

### Herramientas heredadas (vía proxy)
```
/clasico → /api/jobs, /api/picture, /api/setup, /api/models, /api/presets
  → lib/comfy.ts (@comfyorg/sdk) → comfy-api-proxy → ComfyUI
```
(*Desde una imagen* va directo a ComfyUI.) Dependen de MiniMax H3 y de nodos personalizados; bloqueadas por región en EE. UU., UE, Reino Unido y Corea del Sur. `POST /api/jobs` también crea un registro de generación en la biblioteca.

### Datos locales (`NEXUSJUTSU_DATA_DIR`)
Por defecto `%LOCALAPPDATA%\Nexusjutsu\datos` (en desarrollo `./.nexusjutsu-data`):

| Carpeta | Contenido |
|---|---|
| `db/*.json` | settings, generations, characters, projects, downloads (escritura atómica) |
| `library/<generationId>/` | entradas y salidas de cada generación |
| `characters/<characterId>/` | fotos de cada personaje |
| `models/` | modelos (configurable) |
| `engine/` | ComfyUI portable, proxy, `install.json`, `logs/engine.log` |
| `logs/` | registros |

Nada sale de `127.0.0.1` salvo las descargas de motor y modelos y las actualizaciones.

## Compilación y despliegue
`npm run build:next` (Next standalone + `build/server`) → `npm run build:electron` (`dist-electron`) → `npm run dist:win` (instalador y portable en `release/`). En GitHub Actions lo hace `windows.yml` y sube el artefacto `nexusjutsu-windows`.

## Laboratorio de la nube (rama local `lab/nube-fases-5-17`)
Punto de entrada para cualquier IA que continúe el trabajo de la nube. Todo vive en carpetas nuevas: `lib/lab/` (código), `test/lab/` (pruebas: `node --test --experimental-strip-types test/lab/*.test.ts`), `docs/lab/` (documentación).
- Estado y siguiente paso exacto: [docs/lab/RELEVO_NUBE.md](docs/lab/RELEVO_NUBE.md) · Plan: [docs/lab/PLAN_MAESTRO_NUBE.md](docs/lab/PLAN_MAESTRO_NUBE.md) · Mapa de trabajo: [docs/lab/MAPA_TRABAJO_NUBE.md](docs/lab/MAPA_TRABAJO_NUBE.md) · Reglas: [docs/lab/REGLAS_LAB.md](docs/lab/REGLAS_LAB.md)
- Conexiones entre módulos y motores: [docs/lab/arquitectura/CONEXIONES.md](docs/lab/arquitectura/CONEXIONES.md) · Investigación: [docs/lab/investigacion/](docs/lab/investigacion/)
- Integración en la app definitiva (Codex/Windows): `docs/lab/integracion/INTEGRACION_CODEX.md` (pares almacén/sesiones/cola/motores/hardware, `D:\NexusjutsuData`, instalador, Tailscale).
- Motion Graphics, automatización visual: `lib/lab/motion/flujos/` + pantalla `lib/lab/app/paginas/motion-automatizacion.ts`.
- CI ejecuta también `test/lab/` (con ffmpeg) además de `npm test`.
- Edición inteligente de vídeo (silencios, cortes revisables, 9:16, clips, subtítulos, música): `lib/lab/edicion-inteligente/`, operaciones nuevas de «Editar video».
- Cola con árbitro entre motores y recuperación tras OOM: `lib/lab/app/nucleo/trabajos.ts` + `lib/lab/recursos/{arbitro,recuperacion}.ts`; árbitro compartible por `globalThis[Symbol.for("nexusjutsu.arbitro")]`.
- Canalización y etapas reales: `lib/lab/motores/adaptadores/` (ffmpeg real; ComfyUI/LightX2V/RIFE/FILM/SeedVR2 bloquean si falta motor o nodo) y `lib/lab/etapas/ejecutar.ts` (16 etapas GENJUTSU con manifiesto, reanudación tras reinicio vía `prepararCarpetaTrabajo`); estrategia de memoria aplicada al grafo en `lib/lab/app/ejecutores/comfy.ts`.
- Calidad con decisión y reintento selectivo propuesto: `lib/lab/calidad/decision.ts`; tarjetas de calidad, etapas y «Requiere tu decisión» en la cola (solo el dueño).
- Asistente local (Ollama, solo loopback, `keep_alive: 0` antes de pesados): `lib/lab/asistente/`; pantalla `/creacion-prompts/herramientas` y selector de servidor en Configuración.
- Automatización de Motion ejecutable: ejecutor `motion-flujo` + edición de nodos (`lib/lab/motion/flujos/{ejecucion,edicion}.ts`).
- Validaciones pendientes en el PC: `docs/lab/PLAN_MAESTRO_NUBE.md` → «Validaciones en el PC» y tabla «Verificado en la nube frente a lo que requiere el PC».
- Reintentos: «Reintentar» (reanuda desde `manifiesto.json`) y «Reiniciar desde cero» (`trabajos.reiniciar`, `POST /cola/:id/reiniciar`); invalidación selectiva con `origin` en `lib/lab/etapas/reanudar.ts`.
- Almacenamiento multidisco: `lib/lab/modelos/{ubicaciones,volumenes,estado-modelo,descargas,desconexion,compartir-motores,lora-base,servicio}.ts`; pantalla `/modelos/ubicaciones`; `extra_model_paths.yaml` para ComfyUI y argumentos para Forge Neo, sin enlaces simbólicos.
- **Cierre definitivo (2026-12-04): `docs/lab/cierre/`**. Punto de entrada para Codex: `GUIA_DEFINITIVA_CODEX.md`; además instalador, pantallas, cobertura, inventario de integración, selección y pruebas del PC. Pruebas locales del PC: `scripts/pruebas-pc/Ejecutar-PruebasPC.ps1` (lógica en `lib/lab/pruebas-pc/`).
- **Funciones completadas (2026-12-04, T28–T37):** buscador `lib/lab/buscador/` (`/buscar-recursos`) → gestor de descargas `lib/lab/modelos/gestor-descargas.ts` (`/modelos/descargas`); anatomías `lib/lab/genjutsu/anatomia/`; Remotion `lib/lab/motion/remotion/` + `remotion/`; carpetas vigiladas `lib/lab/automatizacion/` (`/carpetas-vigiladas`); editor de nodos `lib/lab/motion/flujos/editor.ts` + `estatico/nodos.js`; unión y regeneración `lib/lab/continuidad/{union-completa,regeneracion}.ts`; desinstalador `build/installer.nsh`.
- **Asistente inteligente, optimización global y revisión visual (2026-12-04, T45–T50):**
  - gestor global de recursos `lib/lab/recursos/motores.ts` (`GestorRecursos extends Arbitro`, `s.gestorRecursos`, inactividad de 3 min, contrato en `docs/lab/recursos/CONTRATO_GESTOR.md`);
  - sensores, perfil y panel `/recursos`, y limpieza segura en `lib/lab/mantenimiento/`;
  - Doodle 2D en Historias animadas;
  - memoria, experiencias y RAG del asistente (`docs/lab/asistente/ARQUITECTURA_MEMORIA.md`);
  - demostración visual en `docs/lab/demo/DEMO.md`;
  - auditoría en `docs/lab/cierre/AUDITORIA_ESTADO_REAL.md`.
- Ayudante de pruebas: `test/lab/ayudantes/esperar.ts` (esperar por condición, nunca por tiempo fijo).
- Biblioteca universal de modelos con varias raíces: `lib/lab/modelos/{raices,universal,firmas,workflows}.ts` + pantalla `lib/lab/app/paginas/modelos.ts`; firmas del usuario en `<datos>/firmas-modelos.json`.
- Aplicación de laboratorio: `lib/lab/app/` (`node --experimental-strip-types lib/lab/app/iniciar.ts`, solo 127.0.0.1).
- Nexus AI Engine: `lib/lab/motores/` · recursos: `lib/lab/recursos/` · modelos: `lib/lab/modelos/`, `lib/lab/importador/`, `lib/lab/biblioteca/` · calidad: `lib/lab/calidad/` · benchmark: `lib/lab/benchmark/` · GENJUTSU: `lib/lab/genjutsu/`, `lib/lab/edicion/`, plan `etapas.json` por anatomía en `lib/lab/app/ejecutores/genjutsu-etapas.ts` · vídeo largo: `lib/lab/video/`, `lib/lab/largos/`, `lib/lab/continuidad/` · etapas/caché: `lib/lab/etapas/` · workflows: `lib/lab/workflows/` · worker: `lib/lab/worker/`.

- **Cierre definitivo del desarrollo (2026-12-04, T51–T60).** Módulos y rutas nuevos (cada ruta comprobada con Glob; ficha de cada tarea en [docs/lab/RELEVO_NUBE.md](docs/lab/RELEVO_NUBE.md)):
  - **Secuencia cinematográfica (T52, T54, T58, T59):**
    - pantalla `/secuencia-cinematografica` (menú entre «Crear imagen» y «Crear video») en `lib/lab/app/paginas/secuencia.ts` + `lib/lab/app/estatico/secuencia.{js,css}`;
    - módulo `lib/lab/secuencia/` (`tipos`, `almacen`, `escenas`, `guia`, `referencias`, `mejora`, `planificar`, `flujo`, `puente-montaje`, `nodos`, `nodos-metricas`) y `lib/lab/secuencia/montaje/` (`tipos`, `plan`, `ritmo`, `movimiento`, `ffmpeg`);
    - ejecutores `lib/lab/app/ejecutores/secuencia.ts` (`secuencia-imagenes`, `secuencia-mejora`) y `lib/lab/app/ejecutores/secuencia-montaje.ts` (`secuencia-video`); composición Remotion `remotion/src/SecuenciaFotos.tsx`;
    - nodos `sq-*` (15) en `lib/lab/motion/flujos/{tipos-secuencia,plantillas-secuencia}.ts` (catálogo del editor: 23 Motion + 15 Secuencia = 38); documentación en `docs/lab/secuencia/`.
  - **Auditoría de modelos multidisco (T53, T60):** `lib/lab/auditoria-modelos/` (inventario, duplicados, motor reanudable, clasificación, `no-util`, `consolidar`, `restaurar`, `casos/*.json`) y CLI `scripts/auditoria/modelos.mjs`; documentación `docs/lab/auditoria/AUDITORIA_MODELOS.md`.
  - **Ejecutor único de auditoría local, 17 fases (T57):** `scripts/auditoria/{Auditar-Nexusjutsu.ps1,auditar.mjs,generar-workflows.mjs}`, `lib/lab/pruebas-pc/{orquestador,fases-auditoria}.ts` (más `fases.ts` y `nucleo.ts` previos) y pruebas del PC `test/lab/pc/**`. Entrada para Codex: `docs/lab/cierre/INICIO_RAPIDO_CODEX.md`.
  - **GENJUTSU con las 16 etapas (T56, T58):** `lib/lab/etapas/{comfy-ejecucion,manejadores-comfy,manejadores-instrucciones}.ts`, `lib/lab/motores/adaptadores/fragmento-comfy.ts`, `lib/lab/genjutsu/{control-pose,poses}.ts` y `lib/lab/genjutsu/workflows/` (9 plantillas + `manifiesto.json`); `lib/lab/workflows/plantillas-video.ts` («Animar escena»).
  - **Modelos de imagen por arquitectura y validación de grafos (T51):** `lib/lab/modelos/firmas-familias.ts`, `lib/lab/workflows/plantillas-imagen.ts`, `lib/lab/seleccion/componentes-imagen.ts`, `lib/lab/motores/validar-workflow.ts` (`validarGrafoAntesDeEnviar` contra `/object_info`); catálogo en `docs/lab/motores/CATALOGO_MOTORES_NODOS.md`.
  - **Asistente conectado (T55):** `lib/lab/prompts/{destinos,secuencia-plan}.ts`, `lib/lab/asistente/{explicar-error,diagnostico,uso-motores}.ts`, `lib/lab/motores/registro-asistente.ts`.
  - Los módulos nuevos de `lib/lab/` y su estado figuran en [docs/lab/cierre/AUDITORIA_ESTADO_REAL.md](docs/lab/cierre/AUDITORIA_ESTADO_REAL.md) y [docs/lab/cierre/INDICE_PROYECTO.md](docs/lab/cierre/INDICE_PROYECTO.md).

## Más información
[README](README.md) · [Escritorio](docs/ESCRITORIO.md) · [Seguridad](docs/SEGURIDAD.md) · [Limitaciones](docs/LIMITACIONES.md) · [Informe de auditoría](docs/auditoria/INFORME_AUDITORIA.md) (antecedentes y propuesta original)

- **2026-12-04 · T62–T64:** `scripts/auditoria/interfaz.ts` + `test/lab/auditoria-interfaz.test.ts` (auditoría de toda la interfaz con Chromium; informe `docs/lab/cierre/AUDITORIA_INTERFAZ.md`); `scripts/demo/{recorrido,documento}.ts` (demo en PC/tablet/teléfono; genera `docs/lab/demo/DEMO.md`). Batería final: `test/lab` 1623/1627, `npm test` 409/409, build 0.
