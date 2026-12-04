# Registro de archivos

> Última actualización: 2026-12-04 · Sesión: registro.mjs · Tipo: vivo

Una fila por archivo versionado y su función. Lo exige `scripts/continuidad/verificar.mjs` (regla R5).
Origen inicial: `INDICE.txt` del ZIP del laboratorio (65766f9). Añadir filas con
`node scripts/continuidad/registro.mjs --actualizar` y sustituir cualquier «PENDIENTE: describir».
Las rutas se agrupan por carpeta en el mapa: `MAPA_PROYECTO.md` y `docs/lab/MAPA_TRABAJO_NUBE.md`.

| Archivo | Función |
| --- | --- |
| `.claude/agents/arquitecto.md` | Documento: name: arquitecto |
| `.claude/agents/Desarrollador.md` | Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: normativo |
| `.claude/agents/documentador.md` | Documento: name: documentador |
| `.claude/agents/Explore.md` | Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: normativo |
| `.claude/agents/implementador.md` | Documento: name: implementador |
| `.claude/agents/probador.md` | Documento: name: probador |
| `.claude/agents/revisor.md` | Documento: name: revisor |
| `.claude/settings.json` | Datos/configuración JSON |
| `.claude/skills/arquitectura-software/SKILL.md` | Documento: name: arquitectura-software |
| `.claude/skills/auditoria-seguridad/SKILL.md` | Documento: name: auditoria-seguridad |
| `.claude/skills/comfyui/SKILL.md` | Documento: name: comfyui |
| `.claude/skills/diseno-ui-ux/SKILL.md` | Documento: name: diseno-ui-ux |
| `.claude/skills/documentacion-relevo/SKILL.md` | Documento: name: documentacion-relevo |
| `.claude/skills/git-recuperacion/SKILL.md` | Documento: name: git-recuperacion |
| `.claude/skills/ia-local/SKILL.md` | Documento: name: ia-local |
| `.claude/skills/modelos-lora/SKILL.md` | Documento: name: modelos-lora |
| `.claude/skills/motion-graphics/SKILL.md` | Documento: name: motion-graphics |
| `.claude/skills/optimizacion-gpu/SKILL.md` | Documento: name: optimizacion-gpu |
| `.claude/skills/orquestar/SKILL.md` | Documento: name: orquestar |
| `.claude/skills/pruebas-automatizadas/SKILL.md` | Documento: name: pruebas-automatizadas |
| `.claude/skills/README.md` | Documento: Skills y agentes del proyecto |
| `.claude/skills/relevo/SKILL.md` | Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: normativo |
| `.claude/skills/windows-electron/SKILL.md` | Documento: name: windows-electron |
| `.env.example` | Local ComfyUI behind comfy-api-proxy (no key needed). |
| `.gitattributes` | text=auto eol=lf .bat text eol=crlf |
| `.github/workflows/ci.yml` | Configuración YAML |
| `.github/workflows/comfy-validate.yml` | Configuración YAML |
| `.github/workflows/windows.yml` | Configuración YAML |
| `.gitignore` | Archivo de texto |
| `AGENTS.md` | AGENTS.md — Nexusjutsu |
| `app/api/auth/login/route.ts` | Archivo de ts |
| `app/api/auth/logout/route.ts` | Archivo de ts |
| `app/api/auth/me/route.ts` | Archivo de ts |
| `app/api/auth/password/route.ts` | Archivo de ts |
| `app/api/auth/setup/route.ts` | Archivo de ts |
| `app/api/catalog/[id]/cancel/route.ts` | Archivo de ts |
| `app/api/catalog/[id]/download/route.ts` | Archivo de ts |
| `app/api/catalog/[id]/pause/route.ts` | Archivo de ts |
| `app/api/catalog/[id]/resume/route.ts` | Archivo de ts |
| `app/api/catalog/[id]/route.ts` | Archivo de ts |
| `app/api/catalog/[id]/verify/route.ts` | Archivo de ts |
| `app/api/catalog/route.ts` | Archivo de ts |
| `app/api/characters/[id]/photos/[file]/route.ts` | Archivo de ts |
| `app/api/characters/[id]/photos/route.ts` | Archivo de ts |
| `app/api/characters/[id]/route.ts` | Archivo de ts |
| `app/api/characters/route.ts` | Archivo de ts |
| `app/api/configuraciones/[id]/enviar/route.ts` | Archivo de ts |
| `app/api/configuraciones/[id]/recomendar/route.ts` | Archivo de ts |
| `app/api/configuraciones/[id]/route.ts` | Archivo de ts |
| `app/api/configuraciones/route.ts` | Archivo de ts |
| `app/api/downloads/route.ts` | Archivo de ts |
| `app/api/engine/install/route.ts` | Archivo de ts |
| `app/api/engine/restart/route.ts` | Archivo de ts |
| `app/api/engine/route.ts` | Archivo de ts |
| `app/api/engine/start/route.ts` | Archivo de ts |
| `app/api/engine/stop/route.ts` | Archivo de ts |
| `app/api/generations/[id]/cancel/route.ts` | Archivo de ts |
| `app/api/generations/[id]/files/[name]/route.ts` | Archivo de ts |
| `app/api/generations/[id]/retry/route.ts` | Archivo de ts |
| `app/api/generations/[id]/route.ts` | Archivo de ts |
| `app/api/generations/check/route.ts` | Archivo de ts |
| `app/api/generations/detect/route.ts` | Archivo de ts |
| `app/api/generations/route.ts` | Archivo de ts |
| `app/api/jobs/[id]/events/route.ts` | Archivo de ts |
| `app/api/jobs/[id]/outputs/[outputId]/route.ts` | Archivo de ts |
| `app/api/jobs/[id]/route.ts` | Archivo de ts |
| `app/api/jobs/route.ts` | Archivo de ts |
| `app/api/models/route.ts` | Archivo de ts |
| `app/api/picture/route.ts` | Archivo de ts |
| `app/api/presets/route.ts` | Archivo de ts |
| `app/api/projects/[id]/route.ts` | Archivo de ts |
| `app/api/projects/route.ts` | Archivo de ts |
| `app/api/queue/[id]/adelantar/route.ts` | Archivo de ts |
| `app/api/queue/route.ts` | Archivo de ts |
| `app/api/settings/hf-token/route.ts` | Archivo de ts |
| `app/api/settings/route.ts` | Archivo de ts |
| `app/api/setup/route.ts` | Archivo de ts |
| `app/api/system/route.ts` | Archivo de ts |
| `app/api/tools/route.ts` | Archivo de ts |
| `app/api/users/[id]/route.ts` | Archivo de ts |
| `app/api/users/route.ts` | Archivo de ts |
| `app/biblioteca/page.tsx` | Componente React (TSX) |
| `app/bienvenida/page.tsx` | Componente React (TSX) |
| `app/clasico/page.tsx` | Componente React (TSX) |
| `app/cola/page.tsx` | Componente React (TSX) |
| `app/configuracion/page.tsx` | Componente React (TSX) |
| `app/control-movimiento/page.tsx` | Componente React (TSX) |
| `app/crear-imagen/page.tsx` | Componente React (TSX) |
| `app/crear-video/page.tsx` | Componente React (TSX) |
| `app/editar-imagen/page.tsx` | Componente React (TSX) |
| `app/editar-video/page.tsx` | Componente React (TSX) |
| `app/entrar/page.tsx` | Componente React (TSX) |
| `app/globals.css` | ========================================================================== |
| `app/layout.tsx` | next/font descarga las fuentes al compilar y las sirve desde la propia app: funcionan sin conexión. |
| `app/modelos/page.tsx` | Componente React (TSX) |
| `app/page.tsx` | Componente React (TSX) |
| `app/personajes/page.tsx` | Componente React (TSX) |
| `app/proyectos/page.tsx` | Componente React (TSX) |
| `app/sustituir-personajes/page.tsx` | Componente React (TSX) |
| `app/usuarios/page.tsx` | Componente React (TSX) |
| `build/app-package-lock.json` | Configuración/datos JSON |
| `build/copy-electron-assets.mjs` | Copia a dist-electron lo que tsc no emite: package.json CommonJS, pantalla de arranque y logotipo. |
| `build/generate-proxy-lock.mjs` | Regenera lib/engine/proxy-lock.ts: comfy-api-proxy==PROXY_VERSION y TODAS sus dependencias, fijadas y con sus hashes SHA-256, para el python embebido del ComfyUI portable de Windows (3.12 y 3.13; si difieren, falla y hay |
| `build/icon.ico` | Imagen / recurso gráfico |
| `build/icon.png` | Imagen / recurso gráfico |
| `build/installer.nsh` | Archivo de nsh |
| `build/LICENCIA.txt` | Archivo de txt |
| `build/make-icons.mjs` | Genera build/icon.ico (PNG 16-256) y build/icon.png (512) desde public/brand/nexusjutsu-mark.svg con Playwright. Uso: node build/make-icons.mjs (necesita `playwright` y su Chromium; ver .github/workflows/windows.yml) |
| `build/prepare-app.mjs` | Prepara build/app: el paquete mínimo de Electron (dist-electron + electron-updater). Así el asar no arrastra next, react ni el resto de dependencias de la web, que ya van en resources/server. Reproducible: electron-updat |
| `build/prepare-server.mjs` | Prepara build/server: servidor standalone de Next + .next/static + public + workflows. Es lo que electron-builder empaqueta en resources/server y lo que lanza la app de escritorio. |
| `CHANGELOG.md` | Documento: Cambios |
| `CLAUDE.md` | Nexusjutsu — instrucciones permanentes para Claude |
| `components/auth/SignIn.tsx` | Entrar: inicio de sesión con usuario y contraseña para quien usa Nexusjutsu desde otro dispositivo. |
| `components/characters/Characters.tsx` | Mis personajes: crear, editar y eliminar personajes con sus fotos, y usarlos en una generación. |
| `components/demo/images.ts` | Imágenes ilustrativas de la interfaz. Son fotografías de Unsplash (Licencia de Unsplash: uso gratuito, también comercial, sin atribución obligatoria). NO las ha generado Nexusjutsu. Registro: public/demo/CREDITOS.md. |
| `components/from-picture.tsx` | Componente React (TSX) |
| `components/home/HeroCarousel.tsx` | Carrusel principal de la portada: fotografías ilustrativas a sangre, transición suave, reproducción automática que se puede pausar y controles accesibles. |
| `components/home/Home.tsx` | Portada: héroe cinematográfico, herramientas populares, modelos destacados y generaciones recientes (datos reales). |
| `components/legacy/clasico.css` | Estilos heredados de Nexusjutsu, aislados bajo .legacy para la ruta /clasico. |
| `components/library/Library.tsx` | Mis generaciones: galería tipo mosaico con filtros, búsqueda, densidad de columnas y visor a pantalla completa. |
| `components/library/media.tsx` | Miniaturas y visores de los archivos reales de una generación. |
| `components/library/Viewer.tsx` | Visor a pantalla completa de una generación con todas sus acciones. |
| `components/models/ModelArt.tsx` | Cabecera visual de un modelo: su demostrativo con licencia (model.preview) o, si no tiene, una composición tipográfica con el nombre de la familia. Nunca una imagen inventada. |
| `components/models/Models.tsx` | Modelos de IA: catálogo real con compatibilidad, licencia, estado de instalación y descargas en vivo. |
| `components/object-placement.tsx` | Componente React (TSX) |
| `components/onboarding/Onboarding.tsx` | Asistente inicial en seis pasos. Muestra solo datos reales de la API; si algo no responde, lo dice y deja continuar. |
| `components/openjutsu.tsx` | Componente React (TSX) |
| `components/presets/PresetPicker.tsx` | Selector compacto de configuraciones con nombre (fase 5). Cada herramienta lo monta con sus parámetros actuales y una función que los aplica; el servidor decide qué ve y qué puede tocar cada cuenta (lib/user-presets.ts). |
| `components/projects/Projects.tsx` | Mis proyectos: carpetas para agrupar generaciones (crear, renombrar, eliminar) y su contenido. |
| `components/queue/Queue.tsx` | Cola de generación: en curso, en espera por turnos (fase 6) y terminados recientemente (GET /api/queue cada 2 s). La administración ve los trabajos de todos, con su dueño, y puede adelantarlos o cancelarlos. |
| `components/settings/SettingsView.tsx` | Configuración: General, Almacenamiento, Cuentas, Mis dispositivos, Límites para invitados, Recursos, Motor, Actualizaciones y Acerca de. |
| `components/shell/AccountMenu.tsx` | Menú de cuenta de la barra lateral: quién está usando Nexusjutsu, cambiar la contraseña y cerrar sesión. |
| `components/shell/AppShell.tsx` | Estructura de la aplicación: barra lateral contraíble, indicador de recursos y área de trabajo. |
| `components/shell/ResourceMeter.tsx` | Indicador compacto de recursos con datos reales de GET /api/system (cada 3 s). Nunca muestra valores inventados. |
| `components/styles/home.css` | Portada: héroe, herramientas populares, modelos destacados y generaciones recientes. |
| `components/styles/library.css` | Miniaturas, galería tipo mosaico y visor. |
| `components/styles/onboarding.css` | Asistente inicial a pantalla completa. |
| `components/styles/pages.css` | Personajes, proyectos, modelos, cola y configuración. |
| `components/styles/workspace.css` | Espacio de trabajo de las páginas de creación. |
| `components/ui/api.ts` | Acceso a la API interna de Nexusjutsu desde la interfaz. Todas las funciones devuelven datos reales o lanzan ApiFailure con un mensaje en español apto para mostrar. |
| `components/ui/desktop.ts` | Puente opcional con la aplicación de escritorio (Electron). En el navegador no existe: compruébalo siempre con desktop() antes de usarlo. |
| `components/ui/icons.tsx` | Iconos SVG propios en línea: trazo de 1,75 px sobre una cuadrícula de 24 px. |
| `components/ui/kit.tsx` | Piezas de interfaz reutilizables: controles segmentados, avisos, estados vacíos, diálogos y créditos. |
| `components/ui/labels.ts` | Textos en español y formatos compartidos por toda la interfaz. |
| `components/users/Users.tsx` | Usuarios (solo administración): asistente para crear la cuenta de administración principal y gestión de cuentas. |
| `components/welcome.tsx` | Componente React (TSX) |
| `components/workspace/Dropzone.tsx` | Zona para soltar o elegir archivos de referencia, con miniaturas y botón para quitar. |
| `components/workspace/PeoplePicker.tsx` | Detectar personas en el vídeo (SAM 3.1, en el motor local) y elegir a quién sustituir. Muestra el primer fotograma con cada persona numerada y su máscara, para revisarla antes de generar. |
| `components/workspace/ResultStage.tsx` | Columna derecha del espacio de trabajo: vista previa, progreso real por etapas, resultado y comparación. |
| `components/workspace/routes.ts` | Páginas de creación y las herramientas (ToolId) que agrupa cada una. |
| `components/workspace/tool-specs.ts` | Qué pide cada herramienta en el espacio de trabajo: archivos de referencia, instrucciones y controles. |
| `components/workspace/Workspace.tsx` | Plantilla reutilizable de las páginas de creación: a la izquierda los pasos (herramienta, modelo, archivos, instrucciones y ajustes) con el botón Generar siempre visible; a la derecha la vista previa y el resultado. Todo |
| `CUSTOM_NODES_REPORT.md` | Documento: Openjutsu: ComfyUI custom-node installation notes |
| `docs/ACCESO_REMOTO.md` | Documento: Usar Nexusjutsu desde tu celular o con tus amigos |
| `docs/arquitectura/CONTRATO.md` | Documento: Contrato de arquitectura de Nexusjutsu |
| `docs/arquitectura/HERRAMIENTAS.md` | Documento: Motor de herramientas nuevas (`lib/tools/`) |
| `docs/arquitectura/MOTOR.md` | Documento: Motor gestionado (ComfyUI) |
| `docs/arquitectura/TOOL_WORKFLOWS.md` | Documento: Herramientas → plantillas oficiales de ComfyUI |
| `docs/auditoria/capturas/01_inicio_actual.png` | Captura de pantalla real (imagen) |
| `docs/auditoria/capturas/02_set_up_later.png` | Captura de pantalla real (imagen) |
| `docs/auditoria/capturas/03_advanced_motion_transfer.png` | Captura de pantalla real (imagen) |
| `docs/auditoria/capturas/04_object_swap.png` | Captura de pantalla real (imagen) |
| `docs/auditoria/capturas/05_post_processing.png` | Captura de pantalla real (imagen) |
| `docs/auditoria/capturas/06_movil_actual.png` | Captura de pantalla real (imagen) |
| `docs/auditoria/capturas/10_propuesta_inicio.png` | Captura de pantalla real (imagen) |
| `docs/auditoria/capturas/11_propuesta_crear.png` | Captura de pantalla real (imagen) |
| `docs/auditoria/capturas/12_propuesta_galeria.png` | Captura de pantalla real (imagen) |
| `docs/auditoria/capturas/13_propuesta_modelos.png` | Captura de pantalla real (imagen) |
| `docs/auditoria/capturas/14_propuesta_movil.png` | Captura de pantalla real (imagen) |
| `docs/auditoria/INFORME_AUDITORIA.md` | Documento: Informe de auditoría — Openjutsu (repositorio `nexusjutsu`) |
| `docs/auditoria/propuesta_diseno/index.html` | Archivo de html |
| `docs/capturas/biblioteca_1920.png` | Captura de pantalla real (imagen) |
| `docs/capturas/bienvenida_1920.png` | Captura de pantalla real (imagen) |
| `docs/capturas/bienvenida_paso5_1366.png` | Captura de pantalla real (imagen) |
| `docs/capturas/clasico_1920.png` | Captura de pantalla real (imagen) |
| `docs/capturas/cola_1920.png` | Captura de pantalla real (imagen) |
| `docs/capturas/configuracion_1920.png` | Captura de pantalla real (imagen) |
| `docs/capturas/control-movimiento_1920.png` | Captura de pantalla real (imagen) |
| `docs/capturas/crear-imagen_1920.png` | Captura de pantalla real (imagen) |
| `docs/capturas/crear-video_1920.png` | Captura de pantalla real (imagen) |
| `docs/capturas/editar-imagen_1920.png` | Captura de pantalla real (imagen) |
| `docs/capturas/editar-video_1920.png` | Captura de pantalla real (imagen) |
| `docs/capturas/inicio_1366.png` | Captura de pantalla real (imagen) |
| `docs/capturas/inicio_1920.png` | Captura de pantalla real (imagen) |
| `docs/capturas/inicio_2560.png` | Captura de pantalla real (imagen) |
| `docs/capturas/modelos_1920.png` | Captura de pantalla real (imagen) |
| `docs/capturas/personajes_1920.png` | Captura de pantalla real (imagen) |
| `docs/capturas/proyectos_1920.png` | Captura de pantalla real (imagen) |
| `docs/capturas/sustituir-personajes_1920.png` | Captura de pantalla real (imagen) |
| `docs/continuidad/MAPA_DEL_PROYECTO.md` | Mapa del proyecto Nexusjutsu |
| `docs/continuidad/PROTOCOLO_RECUPERACION_ZIP.md` | Protocolo de recuperación del ZIP de la sesión anterior |
| `docs/continuidad/provisionales/PLAN_MAESTRO.md` | PLAN_MAESTRO.md — PROVISIONAL (versión de la nube) |
| `docs/continuidad/provisionales/REGLAS_AGENTES.md` | docs/REGLAS_AGENTES.md — PROVISIONAL (versión de la nube) |
| `docs/continuidad/README.md` | Sistema de continuidad y recuperación — índice |
| `docs/continuidad/REGISTRO_ARCHIVOS.md` | Registro de archivos |
| `docs/continuidad/REGLAS_DE_DOCUMENTACION.md` | Reglas de documentación |
| `docs/continuidad/RELEVO.md` | Relevo permanente |
| `docs/DISENO_MULTIUSUARIO.md` | Documento: Diseño técnico: multiusuario y acceso remoto |
| `docs/diseno/REFERENCIA_HIGGSFIELD.md` | Documento: Referencia de experiencia: Higgsfield → Nexusjutsu |
| `docs/ESCRITORIO.md` | Documento: Nexusjutsu de escritorio (Windows) |
| `docs/INFORME_PRUEBAS.md` | Documento: Informe de pruebas — Nexusjutsu 0.2.0 |
| `docs/INVENTARIO_LICENCIAS.md` | Documento: Inventario de licencias de Nexusjutsu |
| `docs/INVENTARIO_MODELOS.md` | Documento: Inventario de modelos de IA de Nexusjutsu |
| `docs/lab/app/capturas/chat-flotante-pc.jpg` | Captura real (Chromium, 1440×900) del chat flotante del asistente (T44). |
| `docs/lab/app/capturas/chat-flotante-telefono.jpg` | Captura real (Chromium, 390×844) del chat flotante a pantalla completa en teléfono (T44). |
| `docs/lab/app/capturas/cola-1440.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/cola-390.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/cola-820.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/configuracion-1440.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/configuracion-390.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/configuracion-820.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/creacion-prompts-1440.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/creacion-prompts-390.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/creacion-prompts-820.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/crear-imagen-1440.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/crear-imagen-390.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/crear-imagen-820.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/crear-video-1440.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/crear-video-390.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/crear-video-820.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/editar-imagen-1440.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/editar-imagen-390.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/editar-imagen-820.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/editar-video-1440.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/editar-video-390.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/editar-video-820.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/editor-nodos-pc.jpg` | Recurso binario (jpg) |
| `docs/lab/app/capturas/editor-nodos-tablet.jpg` | Recurso binario (jpg) |
| `docs/lab/app/capturas/editor-nodos-telefono.jpg` | Recurso binario (jpg) |
| `docs/lab/app/capturas/editor-nodos.jpg` | Captura real (Chromium) del editor visual de nodos tras ejecutar un flujo (T33). |
| `docs/lab/app/capturas/entrar-1440.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/genjutsu-control-1440.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/genjutsu-control-390.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/genjutsu-control-820.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/inicio-1440.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/inicio-390.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/inicio-820.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/inicio-invitada-390.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/menu-movil-390.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/menu-movil-820.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/mis-generaciones-1440.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/mis-generaciones-390.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/mis-generaciones-820.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/mis-personajes-1440.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/mis-personajes-390.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/mis-personajes-820.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/mis-proyectos-1440.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/mis-proyectos-390.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/mis-proyectos-820.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/modelos-lora-1440.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/modelos-lora-390.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/modelos-lora-820.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/motion-automatizacion-1440.jpg` | Recurso binario (jpg) |
| `docs/lab/app/capturas/motion-automatizacion-390.jpg` | Recurso binario (jpg) |
| `docs/lab/app/capturas/motion-automatizacion-820.jpg` | Recurso binario (jpg) |
| `docs/lab/app/capturas/motion-creativa-1440.jpg` | Recurso binario (jpg) |
| `docs/lab/app/capturas/motion-creativa-390.jpg` | Recurso binario (jpg) |
| `docs/lab/app/capturas/motion-creativa-820.jpg` | Recurso binario (jpg) |
| `docs/lab/app/capturas/motion-doodle-pc.jpg` | Captura de Historias animadas con el estilo Doodle 2D a 1280 px (T48) |
| `docs/lab/app/capturas/motion-doodle-telefono.jpg` | Captura de Historias animadas con el estilo Doodle 2D a 390 px (T48) |
| `docs/lab/app/capturas/motion-flujo-1440.jpg` | Recurso binario (jpg) |
| `docs/lab/app/capturas/motion-flujo-390.jpg` | Recurso binario (jpg) |
| `docs/lab/app/capturas/motion-flujo-820.jpg` | Recurso binario (jpg) |
| `docs/lab/app/capturas/motion-graphics-1440.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/motion-graphics-390.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/motion-graphics-820.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/motion-historias-1440.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/motion-historias-390.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/motion-historias-820.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/motion-publicidad-1440.jpg` | Recurso binario (jpg) |
| `docs/lab/app/capturas/motion-publicidad-390.jpg` | Recurso binario (jpg) |
| `docs/lab/app/capturas/motion-publicidad-820.jpg` | Recurso binario (jpg) |
| `docs/lab/app/capturas/recursos-1440.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/recursos-390.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/recursos-820.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/secuencia-editor-1024.jpg` | Captura de Secuencia cinematográfica: editor a 1024 px (T54) |
| `docs/lab/app/capturas/secuencia-editor-1440.jpg` | Captura de Secuencia cinematográfica: editor a 1440 px (T54) |
| `docs/lab/app/capturas/secuencia-editor-390.jpg` | Captura de Secuencia cinematográfica: editor a 390 px (T54) |
| `docs/lab/app/capturas/secuencia-lista-1440.jpg` | Captura de Secuencia cinematográfica: lista a 1440 px (T54) |
| `docs/lab/app/capturas/usuarios-1440.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/usuarios-390.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/usuarios-820.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/workflows-1440.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/workflows-390.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/app/capturas/workflows-820.jpg` | Captura de pantalla real (imagen) |
| `docs/lab/arquitectura/CONEXIONES.md` | Documento: Conexiones del Nexus AI Engine (laboratorio) — dónde está cada pieza y cómo se enchufa |
| `docs/lab/asistente/ARQUITECTURA_MEMORIA.md` | Arquitectura de memoria, experiencias y conocimiento del asistente |
| `docs/lab/asistente/CONTRATO_CHAT.md` | Contrato del asistente: chat completo y chat flotante |
| `docs/lab/asistente/MOTORES_ASISTENTE.md` | Motores del asistente en el gestor de recursos |
| `docs/lab/auditoria/AUDITORIA_MODELOS.md` | Auditoría de modelos: biblioteca multidisco, motor de pruebas, clasificación, NO_UTIL y consolidación |
| `docs/lab/cierre/AUDITORIA_ESTADO_REAL.md` | Auditoría del estado real de Nexusjutsu (laboratorio) |
| `docs/lab/cierre/AUDITORIA_INTERFAZ.md` | Auditoría automatizada de la interfaz del laboratorio |
| `docs/lab/cierre/AUDITORIA_PANTALLAS.md` | Auditoría de pantallas, controles y conexiones |
| `docs/lab/cierre/BUSCADOR_CONTRATOS_API.md` | Buscador: contratos de las API de Hugging Face, Civitai y Registro de ComfyUI |
| `docs/lab/cierre/COBERTURA_PLAN.md` | Cobertura del plan maestro — prioridades 0 a 10 |
| `docs/lab/cierre/GUIA_DEFINITIVA_CODEX.md` | Guía definitiva para Codex: integración de Nexusjutsu en el PC |
| `docs/lab/cierre/INDICE_PROYECTO.md` | Índice del proyecto: función → archivos → prueba → documento |
| `docs/lab/cierre/INICIO_RAPIDO_CODEX.md` | Inicio rápido para Codex: auditar Nexusjutsu en el PC con un solo comando |
| `docs/lab/cierre/INSTALADOR_Y_RECUPERACION.md` | Instalador, actualización, reparación y recuperación: contraste con el código |
| `docs/lab/cierre/INVENTARIO_INTEGRACION.md` | Inventario mecánico de integración laboratorio ↔ programa original |
| `docs/lab/cierre/MULTIDISCO_VERIFICACION.md` | Almacenamiento multidisco: verificación de que está implementado y probado (no solo documentado) |
| `docs/lab/cierre/PRUEBAS_LOCALES_PC.md` | Pruebas locales del PC (punto 4) |
| `docs/lab/cierre/SELECCION_AUTOMATICA.md` | Selección automática sin degradar (punto 5) |
| `docs/lab/demo/capturas/biblioteca-pc.jpg` | Captura de la demo: biblioteca (pc) |
| `docs/lab/demo/capturas/biblioteca-tablet.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/buscar-recursos-pc.jpg` | Captura de la demo: buscar-recursos (pc) |
| `docs/lab/demo/capturas/carpetas-vigiladas-pc.jpg` | Captura de la demo: carpetas-vigiladas (pc) |
| `docs/lab/demo/capturas/chat-flotante-abierto-pc.jpg` | Captura de la demo: chat-flotante-abierto (pc) |
| `docs/lab/demo/capturas/chat-flotante-abierto-tablet.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/chat-flotante-abierto-telefono.jpg` | Captura de la demo: chat-flotante-abierto (telefono) |
| `docs/lab/demo/capturas/chat-flotante-minimizado-pc.jpg` | Captura de la demo: chat-flotante-minimizado (pc) |
| `docs/lab/demo/capturas/chat-flotante-minimizado-tablet.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/chat-flotante-minimizado-telefono.jpg` | Captura de la demo: chat-flotante-minimizado (telefono) |
| `docs/lab/demo/capturas/cola-pc.jpg` | Captura de la demo: cola (pc) |
| `docs/lab/demo/capturas/cola-tablet.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/cola-telefono.jpg` | Captura de la demo: cola (telefono) |
| `docs/lab/demo/capturas/configuracion-pc.jpg` | Captura de la demo: configuracion (pc) |
| `docs/lab/demo/capturas/creacion-prompts-memoria-pc.jpg` | Captura de la demo: creacion-prompts-memoria (pc) |
| `docs/lab/demo/capturas/creacion-prompts-pc.jpg` | Captura de la demo: creacion-prompts (pc) |
| `docs/lab/demo/capturas/creacion-prompts-tablet.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/creacion-prompts-telefono.jpg` | Captura de la demo: creacion-prompts (telefono) |
| `docs/lab/demo/capturas/crear-imagen-pc.jpg` | Captura de la demo: crear-imagen (pc) |
| `docs/lab/demo/capturas/crear-imagen-tablet.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/crear-video-pc.jpg` | Captura de la demo: crear-video (pc) |
| `docs/lab/demo/capturas/editar-imagen-pc.jpg` | Captura de la demo: editar-imagen (pc) |
| `docs/lab/demo/capturas/editar-video-pc.jpg` | Captura de la demo: editar-video (pc) |
| `docs/lab/demo/capturas/editor-nodos-secuencia-pc.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/editor-nodos-secuencia-tablet.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/editor-nodos-secuencia-telefono.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/genjutsu-control-pc.jpg` | Captura de la demo: genjutsu-control (pc) |
| `docs/lab/demo/capturas/genjutsu-control-tablet.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/genjutsu-control-telefono.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/genjutsu-etapas-pc.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/genjutsu-etapas-tablet.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/genjutsu-etapas-telefono.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/genjutsu-intercambio-movimiento-pc.jpg` | Captura de la demo: genjutsu-intercambio-movimiento (pc) |
| `docs/lab/demo/capturas/genjutsu-puntos-etapas-pc.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/genjutsu-puntos-etapas-tablet.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/genjutsu-puntos-etapas-telefono.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/genjutsu-video-referencia-pc.jpg` | Captura de la demo: genjutsu-video-referencia (pc) |
| `docs/lab/demo/capturas/inicio-pc.jpg` | Captura de la demo: inicio (pc) |
| `docs/lab/demo/capturas/inicio-tablet.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/inicio-telefono.jpg` | Captura de la demo: inicio (telefono) |
| `docs/lab/demo/capturas/modelos-descargas-pc.jpg` | Captura de la demo: modelos-descargas (pc) |
| `docs/lab/demo/capturas/modelos-pc.jpg` | Captura de la demo: modelos (pc) |
| `docs/lab/demo/capturas/modelos-ubicaciones-pc.jpg` | Captura de la demo: modelos-ubicaciones (pc) |
| `docs/lab/demo/capturas/modelos-ubicaciones-tablet.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/modelos-ubicaciones-telefono.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/motion-automatizacion-pc.jpg` | Captura de la demo: motion-automatizacion (pc) |
| `docs/lab/demo/capturas/motion-automatizacion-tablet.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/motion-creativa-pc.jpg` | Captura de la demo: motion-creativa (pc) |
| `docs/lab/demo/capturas/motion-editor-nodos-pc.jpg` | Captura de la demo: motion-editor-nodos (pc) |
| `docs/lab/demo/capturas/motion-graphics-pc.jpg` | Captura de la demo: motion-graphics (pc) |
| `docs/lab/demo/capturas/motion-historias-doodle-pc.jpg` | Captura de la demo: motion-historias-doodle (pc) |
| `docs/lab/demo/capturas/motion-historias-doodle-tablet.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/motion-historias-doodle-telefono.jpg` | Captura de la demo: motion-historias-doodle (telefono) |
| `docs/lab/demo/capturas/motion-plantillas-secuencia-pc.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/motion-plantillas-secuencia-tablet.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/motion-publicidad-pc.jpg` | Captura de la demo: motion-publicidad (pc) |
| `docs/lab/demo/capturas/personajes-pc.jpg` | Captura de la demo: personajes (pc) |
| `docs/lab/demo/capturas/proyectos-pc.jpg` | Captura de la demo: proyectos (pc) |
| `docs/lab/demo/capturas/recursos-asistente-abierto-pc.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/recursos-asistente-abierto-tablet.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/recursos-asistente-abierto-telefono.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/recursos-limpieza-pc.jpg` | Captura de la demo: recursos-limpieza (pc) |
| `docs/lab/demo/capturas/recursos-pc.jpg` | Captura de la demo: recursos (pc) |
| `docs/lab/demo/capturas/recursos-tablet.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/recursos-telefono.jpg` | Captura de la demo: recursos (telefono) |
| `docs/lab/demo/capturas/secuencia-editor-escena-pc.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/secuencia-editor-escena-tablet.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/secuencia-escenas-pc.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/secuencia-escenas-tablet.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/secuencia-escenas-telefono.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/secuencia-guia-pc.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/secuencia-guia-tablet.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/secuencia-guia-telefono.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/secuencia-lista-pc.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/secuencia-lista-tablet.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/secuencia-lista-telefono.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/secuencia-mejorar-animar-pc.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/secuencia-mejorar-animar-tablet.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/secuencia-mejorar-animar-telefono.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/secuencia-unir-imagenes-pc.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/secuencia-unir-imagenes-tablet.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/secuencia-video-fotograma-pc.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/secuencia-video-trabajo-pc.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/secuencia-video-trabajo-tablet.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/secuencia-video-trabajo-telefono.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/usuarios-pc.jpg` | Captura de la demo: usuarios (pc) |
| `docs/lab/demo/capturas/workflows-flujos-nodos-pc.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/workflows-flujos-nodos-tablet.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/workflows-flujos-nodos-telefono.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/capturas/workflows-pc.jpg` | Captura de la demo: workflows (pc) |
| `docs/lab/demo/capturas/workflows-tablet.jpg` | Captura de la demostración visual (generada por `scripts/demo/recorrido.ts`) |
| `docs/lab/demo/DEMO.md` | Demostración visual de la app de laboratorio |
| `docs/lab/demo/indice.json` | Datos/configuración JSON |
| `docs/lab/demo/recorrido.mp4` | Vídeo del recorrido de la demostración visual (Chromium real, ~65 s) |
| `docs/lab/diseno/captura-1440.png` | Imagen / recurso gráfico |
| `docs/lab/diseno/captura-390.png` | Imagen / recurso gráfico |
| `docs/lab/diseno/demo.html` | Archivo de html |
| `docs/lab/diseno/generar-demo.ts` | Regenera docs/lab/diseno/demo.html desde los componentes del laboratorio. Uso: node --experimental-strip-types docs/lab/diseno/generar-demo.ts |
| `docs/lab/genjutsu/ETAPAS_IMPLEMENTACION.md` | GENJUTSU Control · implementación de las 16 etapas |
| `docs/lab/INSTRUCCIONES_CLAUDE_CODEX.md` | Documento: Instrucciones para Claude, Codex u otra IA — recuperar, reconstruir y continuar Nexusjutsu |
| `docs/lab/integracion/INTEGRACION_CODEX.md` | Integración del laboratorio en la aplicación definitiva — instrucciones exactas para Codex (PC Windows) |
| `docs/lab/investigacion/ASISTENTE_LOCAL.md` | Documento: Asistente local (español + imágenes + planes JSON) — comparación |
| `docs/lab/investigacion/evidencia-comfyui-v0.47.0.txt` | Archivo de txt |
| `docs/lab/investigacion/F13_MOTION.md` | Documento: F13: motion graphics y animación programada |
| `docs/lab/investigacion/F17_NEXUS_WORKER.md` | Documento: F17 - Nexus Worker (piloto aislado) |
| `docs/lab/investigacion/F5_MEMORIA_COMFYUI.md` | Documento: Fase 5.2 — Mecanismos de memoria de ComfyUI (investigación) |
| `docs/lab/investigacion/F7_MODELOS_LOCALES.md` | Documento: F7 - Modelos locales de lenguaje y visión para "Creación de prompts" (A VERIFICAR) |
| `docs/lab/investigacion/LIGHTX2V.md` | Documento: LightX2V: análisis del código fuente para Nexus AI Engine |
| `docs/lab/investigacion/MOTION_NODOS.md` | Motion Graphics — flujos de nodos y editor visual (decisión) |
| `docs/lab/investigacion/PLAN_DESCARGAS.md` | Documento: Plan de descargas de modelos — Nexusjutsu (imagen y vídeo locales) |
| `docs/lab/MAPA_TRABAJO_NUBE.md` | Documento: Mapa de trabajo de la nube — sesión 2 (continuación de las fases 5 a 17) |
| `docs/lab/motion/doodle-muestra.png` | Fotograma de muestra real del estilo Doodle 2D (T48) |
| `docs/lab/motores/CATALOGO_MOTORES_NODOS.md` | Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: referencia técnica (Bloque I) |
| `docs/lab/paquete/crear-paquete-acumulativo.sh` | Crea el paquete ACUMULATIVO: todos los avances del laboratorio desde su comienzo (commit f3896ce del repositorio, el último que comparten la nube y Codex) hasta HEAD. Salida: .export/nexusjutsu-lab-acumulado.tgz (excluid |
| `docs/lab/paquete/crear-paquete-incremental.sh` | Crea el paquete incremental de recuperación: SOLO los commits posteriores a la etiqueta local `base-relevo-32` (los 32 commits que Codex ya recibió). Salida: .export/nexusjutsu-lab-incremental.tgz (excluida de git). |
| `docs/lab/paquete/crear-respaldo-completo.sh` | Respaldo COMPLETO y recuperable de Nexusjutsu (no incremental): código de la rama, historial Git entero en un bundle verificable (todas las ramas y etiquetas), parches acumulados desde f3896ce, la rama WIP, documentación |
| `docs/lab/paquete/LEEME_ACUMULADO.md` | Documento: Paquete acumulativo del laboratorio en la nube (todas las sesiones) |
| `docs/lab/paquete/LEEME_INCREMENTAL.md` | Documento: Paquete incremental del laboratorio en la nube (sesión 2) |
| `docs/lab/paquete/RESTAURAR.md` | Documento: Restaurar Nexusjutsu desde `Nexusjutsu-Respaldo-Completo.tar.gz` |
| `docs/lab/paquete/verificar-base.sh` | Ejecutar desde la raíz del repositorio de Codex (Git Bash en Windows): bash <carpeta-del-paquete>/verificar-base.sh Compara los archivos de lib/lab, test/lab y docs/lab con la huella de la base de la nube. Solo lee; no c |
| `docs/lab/PLAN_MAESTRO_NUBE.md` | Documento: PLAN MAESTRO DE LA NUBE — Nexusjutsu (laboratorio) |
| `docs/lab/pruebas/F16_TRANSVERSAL.md` | Documento: F16 — Pruebas transversales de seguridad y recuperación (prioridad 11) |
| `docs/lab/pruebas/F6_PERSISTENCIA_WORKFLOWS.md` | Documento: F6.8 — Persistencia de la biblioteca de workflows a prueba de interrupciones |
| `docs/lab/pruebas/F8_DISENO.md` | Documento: F8 — Nuevo diseño visual: componentes aislados y demo verificada en navegador |
| `docs/lab/pruebas/FASE_10.md` | Documento: Informe de pruebas — Fase 10: Crear y editar videos |
| `docs/lab/pruebas/FASE_11.md` | Documento: Informe de pruebas — Fase 11: GENJUTSU CONTROL |
| `docs/lab/pruebas/FASE_12.md` | Documento: Informe de pruebas — Fase 12: Videos largos |
| `docs/lab/pruebas/FASE_13.md` | Documento: Informe de pruebas — Fase 13: Motion Graphics |
| `docs/lab/pruebas/FASE_14.md` | Documento: Informe de pruebas — Fase 14: Bibliotecas personales y compartidas |
| `docs/lab/pruebas/FASE_15.md` | Documento: Informe de pruebas — Fase 15: Windows, instalador y acceso remoto |
| `docs/lab/pruebas/FASE_16.md` | Documento: Fase 16 — Auditoría integral del laboratorio en la nube |
| `docs/lab/pruebas/FASE_17.md` | Documento: Informe de pruebas — Fase 17: Nexus Worker (piloto) |
| `docs/lab/pruebas/FASE_5.md` | Documento: Informe de pruebas — Fase 5 (laboratorio en la nube, no integrado) |
| `docs/lab/pruebas/FASE_6.md` | Documento: Informe de pruebas — Fase 6: Modelos, LoRA y biblioteca de workflows |
| `docs/lab/pruebas/FASE_7.md` | Documento: Informe de pruebas — Fase 7: Creación de prompts (asistente local) |
| `docs/lab/pruebas/FASE_8.md` | Documento: Informe de pruebas — Fase 8: Interfaz definitiva |
| `docs/lab/pruebas/FASE_9.md` | Documento: Informe de pruebas — Fase 9: Crear y editar imágenes |
| `docs/lab/recursos/CONTRATO_GESTOR.md` | Contrato del gestor de recursos de motores |
| `docs/lab/REGLAS_LAB.md` | Documento: Reglas del laboratorio en la nube (rama local `lab/nube-fases-5-17`) |
| `docs/lab/RELEVO_NUBE.md` | Documento: RELEVO DE LA NUBE — fases 5 a 17 (modo aislado) |
| `docs/lab/secuencia/ARQUITECTURA_SECUENCIA.md` | Secuencia cinematográfica — arquitectura de imágenes, guía y editor (bloque S1) |
| `docs/lab/secuencia/CONTRATO_SECUENCIA.md` | Contrato: Secuencia cinematográfica |
| `docs/lab/secuencia/CORRECCIONES_F2.md` | Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: informe |
| `docs/lab/secuencia/MONTAJE.md` | Montaje «Unir imágenes y crear video» (bloque S2) |
| `docs/lab/secuencia/NODOS_SECUENCIA.md` | Nodos de «Secuencia cinematográfica» en el editor visual |
| `docs/LIMITACIONES.md` | Documento: Limitaciones y pendientes |
| `docs/MANUAL_INSTALACION.md` | Documento: Manual de instalación de Nexusjutsu |
| `docs/MANUAL_USUARIO.md` | Documento: Manual de usuario de Nexusjutsu |
| `docs/media/advanced_swap.jpg` | Imagen / recurso gráfico |
| `docs/media/fix_faces.jpg` | Imagen / recurso gráfico |
| `docs/media/from_picture.jpg` | Imagen / recurso gráfico |
| `docs/media/object_swap.jpg` | Imagen / recurso gráfico |
| `docs/media/openjutsu_demo.mp4` | Recurso binario (mp4) |
| `docs/media/relight.jpg` | Imagen / recurso gráfico |
| `docs/media/simple_swap.jpg` | Imagen / recurso gráfico |
| `docs/PLAN_MULTIUSUARIO.md` | Documento: Plan: acceso remoto y multiusuario |
| `docs/PRUEBAS_PC_MULTIUSUARIO.md` | Documento: Pruebas en el PC: usuarios, acceso remoto, cola y límites |
| `docs/pruebas/generacion-real-cpu/birefnet-resultado.png` | Imagen / recurso gráfico |
| `docs/pruebas/generacion-real-cpu/real-esrgan-x4plus-resultado.png` | Imagen / recurso gráfico |
| `docs/pruebas/generacion-real-cpu/resultados.json` | Configuración/datos JSON |
| `docs/pruebas/generacion-real-cpu/resumen.md` | Documento: / Prueba / Resultado / Detalle / Segundos / |
| `docs/pruebas/generacion-real-cpu/rife-4.26-resultado.mp4` | Recurso binario (mp4) |
| `docs/recuperacion/zip-65766f9/INDICE.txt` | Índice original del ZIP 65766f9: estructura y función de cada archivo (histórico) |
| `docs/recuperacion/zip-65766f9/LEEME_WIP.txt` | LEEME original de la rama incompleta wip/genjutsu-anatomia del ZIP (histórico) |
| `docs/recuperacion/zip-65766f9/LEEME.txt` | LEEME original del ZIP 65766f9: contenido y uso (histórico) |
| `docs/recuperacion/zip-65766f9/MANIFIESTO.sha256` | Manifiesto SHA-256 original de los 789 archivos del ZIP (histórico) |
| `docs/recuperacion/zip-65766f9/PENDIENTES.txt` | Pendientes según la sesión anterior al cerrar el ZIP (histórico; punto de partida) |
| `docs/recuperacion/zip-65766f9/README.md` | Procedencia: ZIP recuperado del laboratorio (65766f9) |
| `docs/REQUISITOS.md` | Documento: Requisitos de Nexusjutsu |
| `docs/SEGURIDAD.md` | Documento: Seguridad de Nexusjutsu (aplicación de escritorio) |
| `electron-builder.yml` | Empaquetado de Nexusjutsu para Windows (electron-builder). Antes de empaquetar: npm run build:next, npm run build:electron y node build/make-icons.mjs (npm run dist:win prepara además build/app). |
| `electron/acceso.ts` | Acceso remoto (fase 2) SIN dependencias de Electron ni imports relativos (se prueba con node --test). |
| `electron/datos.ts` | Carpeta de datos y configuración de la app de escritorio (userData/config.json). |
| `electron/main.ts` | Proceso principal de Nexusjutsu (escritorio): ventana, servidor Next local y actualizaciones. |
| `electron/package.json` | Configuración/datos JSON |
| `electron/preload.ts` | Preload con sandbox: solo expone una API mínima y fija; nada de ipcRenderer directo en la página. |
| `electron/seguridad.ts` | Utilidades de seguridad del proceso principal SIN dependencias de Electron (se prueban con node --test). |
| `electron/servidor.ts` | Gestiona el servidor standalone de Next (se ejecuta con el Node de Electron) en 127.0.0.1. |
| `electron/splash.html` | Archivo de html |
| `electron/tsconfig.json` | Configuración/datos JSON |
| `instrumentation.ts` | Next is already listening when register() runs, so check the real bound addresses rather than request headers. |
| `lib/advanced.ts` | Advanced motion transfer: 1-4 characters, SAM tracks labelled by role, only the labelled people regenerated. workflows/advanced.api.json (one pass) and advanced_maxq.api.json (one pass per person, 2 characters) are expor |
| `lib/api.ts` | Errores de la API interna: siempre { error } en español, con el estado de HttpError o 500. |
| `lib/auth/access.ts` | Archivo de ts |
| `lib/auth/next.ts` | Destino tras iniciar sesión (?next=): solo rutas relativas de esta app, nunca otra web ni la propia /entrar. Sin dependencias de Node: lo usan proxy.ts y la página /entrar. |
| `lib/auth/ownership.ts` | Propiedad de los datos (fase 4). Ver docs/DISENO_MULTIUSUARIO.md, «Propiedad de los datos». |
| `lib/auth/passwords.ts` | Contraseñas de las cuentas: scrypt de node:crypto (sin dependencias nativas) con sal aleatoria de 16 bytes. Formato guardado: "scrypt$N$r$p$salt_b64$hash_b64". |
| `lib/auth/principal.ts` | Quién hace la petición. Ver docs/DISENO_MULTIUSUARIO.md, «Identidad: Principal». |
| `lib/auth/sessions.ts` | Sesiones de usuario (db/sessions.json). La cookie lleva 32 bytes aleatorios en base64url; en disco solo se guarda su sha256, así que una copia del archivo no sirve para entrar. |
| `lib/auth/users.ts` | Cuentas de usuario (db/users.json). El id es el propio nombre de usuario y no cambia nunca. |
| `lib/characters.ts` | Archivo de ts |
| `lib/clips.ts` | Estimates the clip plan of the H3OneClickSwapPlan node (clip_plan() in comfyui-h3-oneclick-swap), so the page can show about how many clips a run takes and where they start. It is exact for a video without hard cuts. The |
| `lib/color.ts` | Fix colours: post-processing for a finished video. Image Detail Contrast (comfyui-image-detail-contrast) softens H3's crunchy fine detail, then Orion4D's DCTL Tone Mapper grades the frames: by default H3 soft, a lighter |
| `lib/comfy.ts` | Archivo de ts |
| `lib/contracts.ts` | Contrato compartido entre la interfaz, la API interna, el motor y la app de escritorio de Nexusjutsu. Cambiar un tipo de aquí es un cambio de contrato: avisa al coordinador (ver docs/arquitectura/CONTRATO.md). |
| `lib/descargas/global.ts` | Núcleo de descargas COMPARTIDO del proceso (singleton en globalThis[Symbol.for("nexusjutsu.descargas")], como el árbitro de recursos). |
| `lib/descargas/nucleo.ts` | NÚCLEO ÚNICO DE DESCARGAS de Nexusjutsu (decisión del usuario, 2026-12-04: un solo gestor de descargas para toda la aplicación). |
| `lib/engine/actions.ts` | Archivo de ts |
| `lib/engine/download.ts` | Archivo de ts |
| `lib/engine/free.ts` | Libera la memoria de vídeo: descarga los modelos y vacía la caché de ComfyUI. La biblioteca la llama al terminar cada trabajo para que la siguiente herramienta (con otro modelo) tenga la VRAM libre. Nunca lanza: es una o |
| `lib/engine/install.ts` | ---------- Estado de la instalación (compartido entre bundles de Next mediante globalThis) ---------- |
| `lib/engine/log.ts` | Archivo de ts |
| `lib/engine/nodes.ts` | Nodos personalizados de ComfyUI que Nexusjutsu instala. Solo se instala lo que tiene un commit COMPLETO fijado (SHA de 40 caracteres): el ZIP se pide a codeload.github.com/<repo>/zip/<sha>, y un SHA identifica el conteni |
| `lib/engine/paths.ts` | Carpeta de datos de Nexusjutsu: la fija la app de escritorio; en desarrollo es ./.nexusjutsu-data. |
| `lib/engine/proxy-lock.ts` | GENERADO por build/generate-proxy-lock.mjs: no lo edites a mano. comfy-api-proxy==0.1.6 y sus dependencias para Windows (Python 3.12 y 3.13), fijadas con hashes SHA-256. lib/engine/install.ts lo instala con --require-has |
| `lib/engine/status.ts` | Archivo de ts |
| `lib/engine/supervisor.ts` | Archivo de ts |
| `lib/engine/versions.ts` | Versiones FIJADAS del motor. Cambiarlas exige repetir la validación de workflows (.github/workflows/comfy-validate.yml). |
| `lib/face.ts` | Fix faces: post-processing for a finished video. The face of the person in the picture is regenerated by H3 in independent overlapping chunks, crossfaded and pasted back; faces that already fill the frame are left alone. |
| `lib/http.ts` | Archivo de ts |
| `lib/jobs.ts` | Archivo de ts |
| `lib/lab/acceso/licencias.ts` | Fase 15 — Configuración de licencias por país de ejecución (laboratorio, no integrado). Amplía el esquema existente (`Region` en lib/contracts.ts y `allowedInRegion` en lib/licensing.ts): el país lo indica el usuario a m |
| `lib/lab/acceso/tailscale.ts` | Fase 15 — Estado del acceso privado por Tailscale Serve (laboratorio, no integrado). Interpreta la salida JSON de `tailscale status --json` y `tailscale serve status --json` (solo lectura; este módulo nunca cambia la con |
| `lib/lab/app/ejecutores/calidad.ts` | Aplicación de laboratorio — informe automático de calidad de cada vídeo generado con IA (conecta lib/lab/calidad). Qué hace: tras crear-video y las plantillas de vídeo (editar-video-ia, GENJUTSU), mide la salida con ffmp |
| `lib/lab/app/ejecutores/comfy.ts` | Aplicación de laboratorio — adaptador de Nexus AI Engine hacia ComfyUI (cliente HTTP/WebSocket de un grafo en formato API). Flujo: valida el grafo → sube entradas (POST /upload/image, subcarpeta «nexus-lab») y sustituye |
| `lib/lab/app/ejecutores/genjutsu-etapas.ts` | Aplicación de laboratorio — plan de etapas de GENJUTSU (etapas.json). |
| `lib/lab/app/ejecutores/imagen.ts` | Aplicación de laboratorio — ejecutores de la cola para imagen. "editar-imagen": operaciones REALES con ffmpeg (recortar, redimensionar, girar, voltear, ajustar color, ampliar lienzo con color o espejo, difuminar, pixelar |
| `lib/lab/app/ejecutores/index.ts` | Registro de ejecutores de la cola (tipo de trabajo → ejecutor). Cada archivo de ejecutores/ es de un solo dueño. Un ejecutor que necesita GPU/ComfyUI/modelos debe devolver un motivo en `disponible()` cuando falten: la co |
| `lib/lab/app/ejecutores/motion-flujo.ts` | Aplicación de laboratorio — ejecutor REAL «motion-flujo» (cola): ejecuta los nodos «listo» de un flujo guardado de Automatización. |
| `lib/lab/app/ejecutores/motion-limpieza.ts` | Aplicación de laboratorio — limpieza de Motion Graphics al ELIMINAR un usuario. |
| `lib/lab/app/ejecutores/motion.ts` | Aplicación de laboratorio — ejecutores REALES de Motion Graphics (cola: "motion-historias", "motion-publicidad", "motion-creativa"). Qué hace: valida y normaliza los parámetros (lista cerrada de campos, tamaños acotados) |
| `lib/lab/app/ejecutores/plantillas.ts` | Aplicación de laboratorio — ejecutar un workflow de la Biblioteca como PLANTILLA. Para los flujos sin grafo propio («editar-video-ia», GENJUTSU), la persona importa en «Biblioteca de workflows» un workflow en formato API |
| `lib/lab/app/ejecutores/secuencia-montaje.ts` | Aplicación de laboratorio — ejecutor REAL «secuencia-video» (Secuencia cinematográfica · Unir imágenes y crear video, bloque S2). |
| `lib/lab/app/ejecutores/secuencia.ts` | Aplicación de laboratorio — ejecutores de la cola para «Secuencia cinematográfica» (bloque S1). |
| `lib/lab/app/ejecutores/tecnicas.ts` | Aplicación de laboratorio — técnicas de referencia (@n) REALMENTE instaladas en ComfyUI, leídas de su /object_info. Qué hace: construye el CatalogoTecnicas que pide lib/lab/edicion/imagen-crear.ts (mapearReferencias) a p |
| `lib/lab/app/ejecutores/video.ts` | Aplicación de laboratorio — ejecutores de vídeo de la cola: "editar-video" (ffmpeg REAL: cortar, unir con fundido, velocidad, color, igualar color, extraer/quitar audio, redimensionar y efectos por región SIN IA), y los |
| `lib/lab/app/estatico/biblioteca.css` | Bibliotecas (generaciones, personajes, proyectos, colecciones): sin desbordamiento horizontal de 390 a 1440 px. |
| `lib/lab/app/estatico/biblioteca.js` | Bibliotecas: al subir una imagen de referencia, avisa con un texto accesible (cliente.js hace la subida real). |
| `lib/lab/app/estatico/buscador.css` | Buscar recursos |
| `lib/lab/app/estatico/buscador.js` | Buscar recursos: la casilla de licencia habilita el botón de confirmar (el servidor la exige igualmente). |
| `lib/lab/app/estatico/carpetas.css` | Carpetas vigiladas — complementos de la pantalla (el resto viene de nexus-app.css). |
| `lib/lab/app/estatico/carpetas.js` | Carpetas vigiladas — mejora progresiva: muestra solo los campos del destino elegido (flujo o tipo de trabajo). Sin JS, todo se ve. |
| `lib/lab/app/estatico/chat-flotante.css` | Nexusjutsu · chat flotante del asistente. Usa las variables de nexus-lab.css (oscuro, azul y violeta). |
| `lib/lab/app/estatico/chat-flotante.js` | Nexusjutsu · chat flotante del asistente (esquina inferior derecha, todas las pantallas con sesión). |
| `lib/lab/app/estatico/cliente.js` | Nexusjutsu · laboratorio — JavaScript común (mejora progresiva: sin JS todo funciona con formularios). Expone window.Nx: csrf, api() (fetch JSON con token CSRF), subirArchivo(), escuchar() (SSE) y vivo() (progreso de tra |
| `lib/lab/app/estatico/cola.css` | Cola de generación: tarjetas de trabajo con barra de progreso adaptable (sin desbordamiento horizontal). |
| `lib/lab/app/estatico/cola.js` | Cola: mantiene accesible (aria-valuenow) la barra que cliente.js mueve con los eventos en vivo. |
| `lib/lab/app/estatico/genjutsu.css` | GENJUTSU CONTROL: pasos del flujo, identidades y consentimiento. Sin desbordamiento horizontal. |
| `lib/lab/app/estatico/genjutsu.js` | Nexusjutsu · laboratorio — GENJUTSU CONTROL: subida de vídeo y recuadro de identidad sobre un fotograma. Sin JavaScript en línea (CSP). Sin JS el recuadro se escribe a mano en los campos numéricos (%). |
| `lib/lab/app/estatico/imagen.css` | Crear / Editar imagen: sin desbordamiento horizontal a 390–1440 px. |
| `lib/lab/app/estatico/imagen.js` | Editar imagen: lienzo para pintar una máscara (blanco = zona afectada), la sube como PNG y rellena los campos mascaraId. |
| `lib/lab/app/estatico/modelos.css` | Modelos y LoRA |
| `lib/lab/app/estatico/modelos.js` | Modelos: progreso del hash en segundo plano (consulta /api/modelos/estado; sin JS la página sigue funcionando). |
| `lib/lab/app/estatico/motion.css` | Motion Graphics — estilos propios (se suman a nexus-app.css). Sin desbordamiento horizontal a 390 px. |
| `lib/lab/app/estatico/motion.js` | Motion Graphics — mejora progresiva: resalta la paleta de la plantilla elegida y desactiva «formato» con las tres variantes. |
| `lib/lab/app/estatico/nexus-app.css` | Nexusjutsu · aplicación de laboratorio. Oscuro, azul eléctrico y violeta. Usa los tokens de nexus-lab.css (.nx-raiz). |
| `lib/lab/app/estatico/nodos.css` | Nexusjutsu · laboratorio — editor visual de nodos (se suma a nexus-app.css). Sin desbordamiento horizontal a 390 px. |
| `lib/lab/app/estatico/nodos.js` | Nexusjutsu · laboratorio — editor visual de nodos (lienzo) de «Automatización» de Motion Graphics. |
| `lib/lab/app/estatico/prompts.css` | Creación de prompts: conversación, adjuntos y borradores. Sin desbordamiento horizontal. |
| `lib/lab/app/estatico/prompts.js` | Creación de prompts: envío por SSE (fetch con streaming) con pintado en vivo y cancelación. Sin JS, el formulario hace POST normal. |
| `lib/lab/app/estatico/recursos.css` | Panel de recursos: sin desbordamiento horizontal en PC ni en teléfono (390 px). |
| `lib/lab/app/estatico/recursos.js` | Panel de recursos: refresca el bloque «#rec-vivo» cada pocos segundos. Sin JavaScript la página ya muestra el estado. |
| `lib/lab/app/estatico/secuencia.css` | Secuencia cinematográfica: sin desbordamiento horizontal de 390 a 1440 px. |
| `lib/lab/app/estatico/secuencia.js` | Secuencia cinematográfica: seguimiento en vivo de la secuencia (sondeo de /estado), subida múltiple de referencias/imágenes base. |
| `lib/lab/app/estatico/video.css` | «Crear video» y «Editar video»: lienzo del editor de regiones, listas y trabajos. Sin desbordamiento horizontal. |
| `lib/lab/app/estatico/video.js` | Nexusjutsu · laboratorio — «Crear video» y «Editar video»: subida de referencias/vídeos y editor de regiones con lienzo. Sin JavaScript en línea (CSP script-src 'self'). Depende de window.Nx (cliente.js). |
| `lib/lab/app/estatico/workflows.css` | Biblioteca de workflows |
| `lib/lab/app/estatico/workflows.js` | Workflows: leer un archivo JSON local al área de texto (el servidor solo recibe texto; sin JS se pega a mano). |
| `lib/lab/app/iniciar.ts` | Arranque de la aplicación de laboratorio (separada de la app original de Nexusjutsu; no toca sus archivos ni datos). Uso: node --experimental-strip-types lib/lab/app/iniciar.ts [--datos <carpeta>] [--puerto 4600] Datos p |
| `lib/lab/app/nucleo/almacen.ts` | Aplicación de laboratorio — persistencia REAL en disco (sustituye a los dobles en memoria del laboratorio). Qué hace: una colección JSON por archivo (`<datos>/<nombre>.json`) con la forma de lib/store (list/get/insert/up |
| `lib/lab/app/nucleo/archivo.ts` | Aplicación de laboratorio — servir archivos del disco con tipo, descarga opcional y Range (saltar en <video>/<audio>). Origen: paginas/cola.ts (se movió a la base para que lo usen subidas, vídeo y motion). Se envía en fl |
| `lib/lab/app/nucleo/http.ts` | Aplicación de laboratorio — HTTP mínimo sin dependencias: enrutador, lectura de cuerpos con límite, cookies y respuestas. Todas las páginas y la API se registran aquí. Seguridad: el servidor solo escucha en 127.0.0.1; co |
| `lib/lab/app/nucleo/motor.ts` | Aplicación de laboratorio — adaptador de Nexus AI Engine: detecta qué hay REALMENTE disponible en este equipo. Comprueba (con caché de 15 s): ComfyUI (GET /system_stats y /object_info en la URL configurada, solo 127.0.0. |
| `lib/lab/app/nucleo/plantilla.ts` | Aplicación de laboratorio — plantilla común de todas las pantallas: menú lateral (contrato de lib/lab/interfaz/menu.ts), cabecera con usuario y salir, avisos (flash) y utilidades de formulario con token CSRF. El menú no |
| `lib/lab/app/nucleo/recursos.ts` | Aplicación de laboratorio — guardián de recursos de la cola (conecta lib/lab/recursos con la cola real). Qué hace: antes de que un trabajo empiece, mide el equipo (recursos/hardware.ts: nvidia-smi con argumentos en array |
| `lib/lab/app/nucleo/sesion.ts` | Aplicación de laboratorio — usuarios, contraseñas y sesiones persistentes (sobreviven a reinicios). Contraseñas con scrypt (node:crypto) y sal por usuario; sesiones con id aleatorio de 32 bytes guardado como hash sha256 |
| `lib/lab/app/nucleo/subidas.ts` | Aplicación de laboratorio — archivos subidos por cada usuario (imágenes, vídeos, audio, referencias, logotipos). El tipo se decide por los PRIMEROS BYTES (no por la extensión ni por lo que diga el navegador); el nombre e |
| `lib/lab/app/nucleo/trabajos.ts` | Aplicación de laboratorio — cola de generación REAL y persistente. Qué hace: guarda cada trabajo en disco, ejecuta uno a la vez (la GPU es compartida) con el ejecutor registrado para su tipo, publica el progreso y, tras |
| `lib/lab/app/paginas/acceso.ts` | Pantallas de acceso: primer arranque (crear administración), entrar y salir. |
| `lib/lab/app/paginas/asistente-api.ts` | API JSON del asistente ampliado (contrato: docs/lab/asistente/CONTRATO_CHAT.md), compartida por el chat completo y el flotante: |
| `lib/lab/app/paginas/asistente-comun.ts` | Piezas compartidas del asistente ampliado (chat completo /creacion-prompts y chat flotante): servicio de adjuntos con análisis local |
| `lib/lab/app/paginas/asistente-memoria.ts` | Pantalla «Memoria del asistente» (/creacion-prompts/memoria): consultar, buscar, añadir, editar, confirmar, desactivar y eliminar los |
| `lib/lab/app/paginas/biblioteca.ts` | Aplicación de laboratorio — «Mis generaciones», «Mis personajes», «Mis proyectos» y colecciones (bibliotecas personales y compartidas). Qué hace: usa c.s.compartir (lib/lab/compartir/biblioteca.ts) para listar, buscar, v |
| `lib/lab/app/paginas/buscador.ts` | Pantalla en construcción (2026-12-04): la desarrolla un agente en este bloque. Dueño único de este archivo. |
| `lib/lab/app/paginas/carpetas-vigiladas.ts` | Pantalla en construcción (2026-12-04): la desarrolla un agente en este bloque. Dueño único de este archivo. |
| `lib/lab/app/paginas/cola.ts` | Aplicación de laboratorio — «Cola de generación» y rutas compartidas de la cola (API de trabajos, eventos en vivo y salidas). Qué hace: lista los trabajos REALES de la cola persistente (estado, progreso en vivo, motivo d |
| `lib/lab/app/paginas/genjutsu.ts` | Pantallas GENJUTSU CONTROL: /genjutsu-control (explicación y flujos), /genjutsu-control/video-referencia y /genjutsu-control/intercambio-movimiento (mismo flujo con su modo). Flujo de lib/lab/edicion/genjutsu-control.ts: |
| `lib/lab/app/paginas/imagen.ts` | Aplicación de laboratorio — pantallas «Crear imagen» (/crear-imagen) y «Editar imagen» (/editar-imagen). Crear: formulario real; «Ver plan» (POST) calcula la selección de modelo/LoRA con la tabla «recursos» (la escribe M |
| `lib/lab/app/paginas/index.ts` | Registro de todas las pantallas. Cada módulo de paginas/ es de un solo dueño; aquí solo se enumeran. |
| `lib/lab/app/paginas/inicio.ts` | Aplicación de laboratorio — pantalla Inicio (/): estado real del motor, accesos a herramientas con su estado, últimos trabajos y generaciones del usuario y transferencias pendientes (aceptar/rechazar de verdad). Depende |
| `lib/lab/app/paginas/modelos.ts` | Pantalla «Modelos y LoRA» (/modelos, solo administración) y registro de la biblioteca de workflows (workflows-lab.ts). Catálogo REAL en la tabla «recursos» (<datos>/tablas/recursos.json; este módulo es su único escritor) |
| `lib/lab/app/paginas/motion-automatizacion.ts` | Aplicación de laboratorio — Motion Graphics · «Automatización» (Prioridad 9): modo sencillo + guardar/duplicar flujos. |
| `lib/lab/app/paginas/motion.ts` | Aplicación de laboratorio — Motion Graphics: índice y las tres herramientas (Historias, Publicidad, Animación creativa). Cada herramienta tiene formulario completo, «Vista previa del plan» (POST, sin ffmpeg: escenas, dur |
| `lib/lab/app/paginas/prompts.ts` | Pantalla «Creación de prompts» (/creacion-prompts): asistente conversacional LOCAL real conectado al laboratorio. Qué hace: lista/crea/renombra/borra conversaciones del usuario, muestra mensajes (generando/completo/incom |
| `lib/lab/app/paginas/recursos-panel.ts` | Aplicación de laboratorio — panel de recursos (partes de /recursos y /configuracion que usa paginas/sistema.ts). |
| `lib/lab/app/paginas/secuencia.ts` | Aplicación de laboratorio — pantalla «Secuencia cinematográfica» (/secuencia-cinematografica), módulo propio del menú (bloque S1). |
| `lib/lab/app/paginas/sistema.ts` | Aplicación de laboratorio — pantallas de sistema: Configuración, Usuarios y Recursos de procesamiento. Configuración: ajustes del motor (solo administración; invitados en lectura), «Comprobar ahora» y cambio de la propia |
| `lib/lab/app/paginas/subidas.ts` | API de archivos subidos: POST /api/subidas (cuerpo binario; cabecera x-nombre) y GET /subidas/:id (descarga propia). Lo usan todas las pantallas que reciben imágenes, vídeos, audio o referencias (cliente.js: subirArchivo |
| `lib/lab/app/paginas/video.ts` | Pantallas «Crear video» (/crear-video) y «Editar video» (/editar-video). Crear: prompt, estilo, calidad, duración, escenas y referencias → «Ver plan» (fragmentos, continuidad, memoria, selección de modelo) → «Generar» en |
| `lib/lab/app/paginas/workflows-lab.ts` | Pantalla «Biblioteca de workflows» (/workflows): importar (archivo o texto pegado), validar, buscar, versiones, restaurar, clasificar, activar, visibilidad (solo administración), eliminar y descargar. Usa c.s.workflows ( |
| `lib/lab/app/servicios.ts` | Aplicación de laboratorio — composición de servicios con persistencia REAL en `<datos>/`. Une los módulos del laboratorio (workflows, bibliotecas compartidas, conversaciones, cola, motor) sobre almacenes en disco, y hace |
| `lib/lab/app/servidor.ts` | Aplicación de laboratorio — servidor HTTP (solo 127.0.0.1). Une enrutador, sesión, CSRF, archivos estáticos y páginas. Reglas comunes: sin usuarios → /bienvenida; sin sesión → /entrar (API → 401); todo POST exige token C |
| `lib/lab/asistente/adjuntos.ts` | Servicio de adjuntos del asistente (chat completo y flotante, mismo almacén): subir → detectar formato por firma → guardar en |
| `lib/lab/asistente/analisis/arbitro.ts` | Turno de recursos para el análisis pesado (modelo de visión, transcripción) mediante el árbitro compartido (lib/lab/recursos/arbitro.ts). |
| `lib/lab/asistente/analisis/documentos.ts` | Análisis local de documentos: PDF (pdftotext), Word .docx y Excel .xlsx (ZIP leído EN MEMORIA con zlib y límites). .doc/.xls antiguos |
| `lib/lab/asistente/analisis/herramientas.ts` | Detección REAL de herramientas locales del análisis de adjuntos (ffmpeg, ffprobe, pdftotext, transcriptor) y ejecución segura. |
| `lib/lab/asistente/analisis/index.ts` | Analizador local de adjuntos del asistente: despacha por tipo a un procesador (imagen/vídeo/audio → medios.ts; pdf/word/excel → |
| `lib/lab/asistente/analisis/leer.ts` | Lectura ACOTADA de archivos para el análisis de adjuntos: nunca se carga un archivo entero si solo hace falta el principio. |
| `lib/lab/asistente/analisis/medios.ts` | Análisis local de imagen, vídeo y audio. Datos técnicos SIEMPRE reales (cabeceras propias / ffprobe); el contenido semántico solo |
| `lib/lab/asistente/analisis/texto.ts` | Análisis local de texto, código, JSON, workflows de ComfyUI y ZIP (listado EN MEMORIA). Texto con límite de lectura. Workflows: |
| `lib/lab/asistente/analisis/tipos.ts` | Tipos comunes del análisis local de adjuntos del asistente. |
| `lib/lab/asistente/analisis/vision.ts` | Visión local con Ollama para el análisis de imágenes y fotogramas (solo 127.0.0.1; nada sale del equipo). |
| `lib/lab/asistente/analisis/zip.ts` | Lector de ZIP EN MEMORIA para los adjuntos del asistente (nunca escribe ni extrae nada a disco). |
| `lib/lab/asistente/conocimiento/embeddings.ts` | Embeddings LOCALES vía Ollama (/api/embed) para la búsqueda semántica del asistente. |
| `lib/lab/asistente/conocimiento/fragmentar.ts` | Fragmentado de documentos Markdown para la biblioteca de conocimiento del asistente. |
| `lib/lab/asistente/conocimiento/indice.ts` | Biblioteca de conocimiento de Nexusjutsu para el asistente (RAG local, solo lectura, global: no contiene datos de usuarios). |
| `lib/lab/asistente/conocimiento/reranker.ts` | Reranker OPCIONAL del RAG del asistente (Bloque E): reordena los mejores candidatos de BM25 (+RRF) por similitud COSENO entre el embedding de la |
| `lib/lab/asistente/conocimiento/texto.ts` | Texto en español para la búsqueda léxica del asistente: normalización, tokenizado, raíces ligeras y BM25 (sin dependencias). |
| `lib/lab/asistente/diagnostico.ts` | Diagnóstico de dependencias del asistente (Bloque E): para CADA capacidad dice si está disponible y, si no, EXACTAMENTE qué falta y con qué comando |
| `lib/lab/asistente/experiencias/experiencias.ts` | Experiencias del asistente: lo que REALMENTE pasó en los trabajos terminados de cada usuario (medido, no inferido). |
| `lib/lab/asistente/explicar-error.ts` | Interpretación de errores de trabajos para la herramienta `explicarError` del asistente (solo lectura). |
| `lib/lab/asistente/formatos.ts` | Formatos de adjuntos del asistente (chat completo y flotante): detección por FIRMA (bytes mágicos), coherencia con la extensión |
| `lib/lab/asistente/funciones.ts` | Funciones del asistente local (Prioridad 7): mejorar/traducir un prompt, proponer parámetros y explicar un error o un |
| `lib/lab/asistente/memoria/memoria.ts` | Memoria persistente del asistente, POR USUARIO (recuerdos que mejoran las respuestas SIN reentrenar ni tocar pesos). |
| `lib/lab/asistente/ollama.ts` | Cliente de Ollama (API NATIVA /api/chat) para el asistente local en español (Prioridad 7). |
| `lib/lab/asistente/recomendar.ts` | Recomendación de modelos y LoRA para una tarea, con datos REALES (solo lectura): catálogo/recursos instalados, compatibilidad de |
| `lib/lab/asistente/recursos-gpu.ts` | ¿Hay una generación pesada usando (o a punto de usar) la GPU? Consulta tolerante al gestor/árbitro de recursos del proceso. |
| `lib/lab/asistente/skills.ts` | «Skills» del asistente: plantillas de instrucciones por tarea que el modelo pide con la herramienta `consultarSkill`. |
| `lib/lab/asistente/uso-motores.ts` | Uso TOLERANTE del gestor de recursos desde el asistente (análisis de adjuntos, embeddings, reranker). |
| `lib/lab/auditoria-modelos/cache-hash.ts` | Caché de hashes por (ruta, tamaño, mtime): si cualquiera cambia, el hash anterior deja de valer. Persistente (JSON atómico). |
| `lib/lab/auditoria-modelos/casos.ts` | Definiciones de CASOS comparables por función (JSON en ./casos/*.json) y su carga/validación. Un caso fija prompts, referencias |
| `lib/lab/auditoria-modelos/casos/asistente-conversacion.json` | Datos/configuración JSON |
| `lib/lab/auditoria-modelos/casos/edicion-imagen.json` | Datos/configuración JSON |
| `lib/lab/auditoria-modelos/casos/edicion-qwen-image-edit.json` | Datos/configuración JSON |
| `lib/lab/auditoria-modelos/casos/embeddings-texto.json` | Datos/configuración JSON |
| `lib/lab/auditoria-modelos/casos/escalado-video-seedvr2.json` | Datos/configuración JSON |
| `lib/lab/auditoria-modelos/casos/escalado.json` | Datos/configuración JSON |
| `lib/lab/auditoria-modelos/casos/imagen-imagen-checkpoint.json` | Datos/configuración JSON |
| `lib/lab/auditoria-modelos/casos/imagen-video.json` | Datos/configuración JSON |
| `lib/lab/auditoria-modelos/casos/intercambio-movimiento.json` | Datos/configuración JSON |
| `lib/lab/auditoria-modelos/casos/interpolacion.json` | Datos/configuración JSON |
| `lib/lab/auditoria-modelos/casos/lora-sobre-base.json` | Datos/configuración JSON |
| `lib/lab/auditoria-modelos/casos/reranker-puntuacion.json` | Datos/configuración JSON |
| `lib/lab/auditoria-modelos/casos/restauracion.json` | Datos/configuración JSON |
| `lib/lab/auditoria-modelos/casos/segmentacion.json` | Datos/configuración JSON |
| `lib/lab/auditoria-modelos/casos/seguimiento.json` | Datos/configuración JSON |
| `lib/lab/auditoria-modelos/casos/texto-imagen-checkpoint.json` | Datos/configuración JSON |
| `lib/lab/auditoria-modelos/casos/texto-imagen-difusion.json` | Datos/configuración JSON |
| `lib/lab/auditoria-modelos/casos/texto-imagen-flux1.json` | Datos/configuración JSON |
| `lib/lab/auditoria-modelos/casos/texto-imagen-flux2.json` | Datos/configuración JSON |
| `lib/lab/auditoria-modelos/casos/texto-imagen-qwen-image.json` | Datos/configuración JSON |
| `lib/lab/auditoria-modelos/casos/texto-imagen-sd15.json` | Datos/configuración JSON |
| `lib/lab/auditoria-modelos/casos/texto-imagen-sdxl.json` | Datos/configuración JSON |
| `lib/lab/auditoria-modelos/casos/texto-imagen-zimage.json` | Datos/configuración JSON |
| `lib/lab/auditoria-modelos/casos/texto-video.json` | Datos/configuración JSON |
| `lib/lab/auditoria-modelos/casos/vision-descripcion.json` | Datos/configuración JSON |
| `lib/lab/auditoria-modelos/casos/voz.json` | Datos/configuración JSON |
| `lib/lab/auditoria-modelos/clasificacion.ts` | CLASIFICACIÓN de modelos con reglas EXPLÍCITAS (documentadas en docs/lab/auditoria/AUDITORIA_MODELOS.md): |
| `lib/lab/auditoria-modelos/cli.ts` | CLI de la auditoría de modelos (lógica; el ejecutable es scripts/auditoria/modelos.mjs). Subcomandos: |
| `lib/lab/auditoria-modelos/configuracion.ts` | Configuración del auditor: ubicaciones AÑADIBLES (ninguna ruta es obligatoria), hardware, motores, referencias activas y carpeta de |
| `lib/lab/auditoria-modelos/consolidar.ts` | CONSOLIDACIÓN en D: (u otra unidad destino configurable). Plan y ejecución local con confirmación: |
| `lib/lab/auditoria-modelos/dependencias.ts` | Dependencias entre modelos: LoRA → base (por familia, con la tolerancia de lib/lab/modelos/lora-base.ts) y base → VAE/codificadores |
| `lib/lab/auditoria-modelos/duplicados.ts` | Detección de duplicados por ETAPAS (barata → cara): 1) tamaño idéntico; 2) hash parcial (tamaño + extremos) entre los del mismo |
| `lib/lab/auditoria-modelos/ejecutor-comfy.ts` | Ejecutor de casos para ComfyUI. Endpoints verificados en el código oficial (comfyanonymous/ComfyUI, server.py y execution.py, |
| `lib/lab/auditoria-modelos/ejecutor-ollama.ts` | Ejecutor de casos para Ollama. Endpoints y campos verificados en el código oficial (ollama/ollama, server/routes.go y api/types.go, |
| `lib/lab/auditoria-modelos/ejecutores.ts` | Contrato ENCHUFABLE de los ejecutores de caso del motor de auditoría, y tipos de solicitud/resultado. Los ejecutores reales |
| `lib/lab/auditoria-modelos/evaluacion.ts` | Hoja de EVALUACIÓN VISUAL (la hace una persona o Codex mirando la evidencia): plantilla Markdown + JSON editable. Es independiente de |
| `lib/lab/auditoria-modelos/evidencia.ts` | Análisis OBJETIVO de los archivos de evidencia de un caso: dimensiones (PNG por su cabecera IHDR, sin dependencias), y fps/duración/ |
| `lib/lab/auditoria-modelos/fsutil.ts` | Utilidades de archivo del módulo: JSON atómico (temporal exclusivo + rename), JSONL de solo añadir y lectura tolerante. |
| `lib/lab/auditoria-modelos/generar-casos.ts` | GENERADORES de workflows `<id>.api.json` para la auditoría de modelos (docs/lab/auditoria/AUDITORIA_MODELOS.md): hasta ahora solo había |
| `lib/lab/auditoria-modelos/huella.ts` | Huella de un caso: sha256( modelo + workflow + versión del motor + configuración relevante ). Si cambia cualquiera, el resultado |
| `lib/lab/auditoria-modelos/informe.ts` | Informe de la auditoría en Markdown + JSON. Separa lo medido (métricas objetivas) de lo evaluado visualmente, e indica qué NO está |
| `lib/lab/auditoria-modelos/integridad.ts` | Integridad ESTRUCTURAL de un archivo de modelo (no es verificación de contenido): detecta TRUNCADOS e incoherencias que la |
| `lib/lab/auditoria-modelos/inventario.ts` | Inventario multiubicación SIN COPIAR: recorre todas las ubicaciones configuradas (cada una puede estar en otra unidad), lee la |
| `lib/lab/auditoria-modelos/manifiesto.ts` | Manifiesto de movimientos (NO_UTIL y consolidación) y E/S de movimiento inyectable. El manifiesto se escribe ANTES de mover (estado |
| `lib/lab/auditoria-modelos/metricas.ts` | Muestreo de recursos durante un caso, cada 500 ms: VRAM y temperatura de GPU (nvidia-smi, con argumentos FIJOS y sin shell) y memoria |
| `lib/lab/auditoria-modelos/modelos-auditables.ts` | Convierte el inventario en MODELOS AUDITABLES: qué funciones puede cumplir cada archivo (por clase/familia y por nombre, o por |
| `lib/lab/auditoria-modelos/motor.ts` | MOTOR de auditoría REANUDABLE: cola de casos por modelo (fase «rápida» = carga + 1 inferencia mínima; fase «calidad» solo si la rápida |
| `lib/lab/auditoria-modelos/no-util.ts` | NO_UTIL_NEXUSJUTSU: apartado SEGURO de lo prescindible. Crea `<unidad>\NO_UTIL_NEXUSJUTSU\{01_Duplicados,02_Redundantes,03_Incompatibles, |
| `lib/lab/auditoria-modelos/referencias.ts` | Referencias SINTÉTICAS (imagen, máscara, vídeo, audio) generadas con ffmpeg (fuentes lavfi): no se versionan binarios y todos los |
| `lib/lab/auditoria-modelos/registro.ts` | REGISTRO persistente de modelos conocidos y detección de CAMBIOS DE UBICACIÓN: si un modelo registrado ya no está en su ruta (con la |
| `lib/lab/auditoria-modelos/restaurar.ts` | RESTAURACIÓN desde un manifiesto: devuelve cada archivo a su ruta original con rename (misma unidad), sin sobrescribir nada (si la |
| `lib/lab/auditoria-modelos/rutas-motores.ts` | Rutas para los MOTORES sin copiar modelos: genera `extra_model_paths.yaml` de ComfyUI con VARIAS raíces por categoría (una sección por |
| `lib/lab/auditoria-modelos/servicio.ts` | Orquestación común (CLI y pruebas): prepara el contexto de auditoría = configuración + inventario + duplicados por etapas + |
| `lib/lab/auditoria-modelos/tipos.ts` | Tipos y constantes compartidos del módulo de auditoría de modelos (Bloque M). Sin E/S. |
| `lib/lab/automatizacion/entradas.ts` | Carpetas vigiladas — la ENTRADA que el vigilante entrega a un trabajo: validación, tipo de medio y resolución SEGURA a un archivo real. |
| `lib/lab/automatizacion/ficheros.ts` | Carpetas vigiladas — operaciones de disco seguras: qué ignorar, copiar con sha256 y mover SIN sobrescribir ni borrar. |
| `lib/lab/automatizacion/permisos.ts` | Carpetas vigiladas — qué carpetas puede vigilar cada usuario. |
| `lib/lab/automatizacion/reglas.ts` | Carpetas vigiladas — tipos y validación PURA de las reglas (sin tocar el disco). |
| `lib/lab/automatizacion/servicio.ts` | Carpetas vigiladas — servicio: reglas persistidas (almacén común), permisos por dueño, entrada de cada archivo y vigilante. |
| `lib/lab/automatizacion/vigilante.ts` | Carpetas vigiladas — el vigilante. Una sola instancia por servicios; todo inyectado (almacenes, permisos, importar, encolar). |
| `lib/lab/benchmark/almacen.ts` | Persistencia JSON atómica del laboratorio de benchmarking: escritura a archivo temporal en el mismo directorio + rename, bajo una raíz validada (absoluta, sin ".."; opcionalmente dentro de directorios permitidos inyectad |
| `lib/lab/benchmark/comparar.ts` | Comparación de ejecuciones de benchmark: agrupa las comparables (mismo entorno, misma tarea y mismo origen), calcula medianas por configuración y recomienda "la mejor calidad que cabe en los recursos con estabilidad". Or |
| `lib/lab/benchmark/esquema.ts` | Esquema del laboratorio de benchmarking: tipos de una Ejecución (configuración comparada, entorno y mediciones) y validación. Campo OBLIGATORIO `origen`: "medido" / "simulado". Una comparación no puede mezclar ejecucione |
| `lib/lab/benchmark/plan.ts` | Plan de pruebas de benchmark para el PC (por defecto 16 GB VRAM / 32 GB RAM): genera la matriz de combinaciones relevantes, poda las imposibles (con el motivo) y las ordena de la más segura a la más arriesgada. Exportabl |
| `lib/lab/biblioteca/compatibilidad.ts` | Verificación de compatibilidad de un recurso con un objetivo y reglas de licencia por región (Fase 6.3). Integración: la región la fija manualmente el usuario en Ajustes (sin geolocalización); los nodos instalados y la m |
| `lib/lab/biblioteca/estados.ts` | Estados de uso de un recurso, máquina de transiciones y motivo/remedio de cada incompatibilidad (Fase 6.4). Integración: la UI de biblioteca mostrará motivo y remedio; los conversores conocidos se inyectan (no se asume n |
| `lib/lab/biblioteca/recurso.ts` | Modelo de datos de la biblioteca central de recursos (Fase 6.2): tipos, metadatos, rutas físicas e inventario. Integración: sustituiría/ampliaría el catálogo y el almacén de modelos existentes (lib/contracts.ts: ModelEnt |
| `lib/lab/biblioteca/seleccion.ts` | Selección automática de LoRA por objetivo, estilo y etapa, con registro explicativo en español (Fase 6.5). Integración: el planificador de workflows pasaría aquí los candidatos de la biblioteca y aplicaría los pesos devu |
| `lib/lab/biblioteca/versiones.ts` | Actualizaciones de recursos: registro de versiones, plan de actualización, promoción y vuelta atrás (Fase 6.7). Integración: el historial se guardaría con lib/store; la evaluación aislada la ejecutaría la cola (no se hac |
| `lib/lab/buscador/analizadores.ts` | Analizadores aislados por proveedor (JSON ya decodificado → resultados crudos). Defensivos: todo campo puede faltar o venir con |
| `lib/lab/buscador/base.ts` | Base compatible de un resultado: interpreta el texto del proveedor («SDXL 1.0», «Flux.1 D», «Wan Video 2.2 I2V-A14B»…) y lo |
| `lib/lab/buscador/cliente.ts` | Cliente HTTP del buscador: `fetch` inyectado con tiempo máximo, tope de tamaño de respuesta (se corta la lectura al pasarse), |
| `lib/lab/buscador/contratos.ts` | Contratos de las respuestas de los proveedores: lista de campos que el analizador espera, con su nivel de certeza y su fuente. |
| `lib/lab/buscador/index.ts` | Buscador de recursos y modelos en internet (Hugging Face, Civitai, Registro de ComfyUI; extensible con `Proveedor`). |
| `lib/lab/buscador/licencia.ts` | Clasificación de licencias de los resultados del buscador. Reconoce identificadores SPDX/Hugging Face habituales y nombres |
| `lib/lab/buscador/servicio.ts` | Servicio del buscador de recursos y modelos en internet. Factoría `crearBuscador(deps)`; todo lo externo se inyecta (fetch, |
| `lib/lab/buscador/tipos.ts` | Buscador de recursos y modelos en internet — tipos comunes. Sin E/S. El buscador NUNCA descarga: solo prepara un pedido que, |
| `lib/lab/calidad/decision.ts` | Decisión de calidad y plan de reintento selectivo. PURO y determinista (sin E/S, sin reloj, sin azar). |
| `lib/lab/calidad/evaluar.ts` | Evaluación automática de calidad de un fragmento de vídeo: combina las métricas de ffmpeg (metricas-ffmpeg.ts) en un InformeCalidad con defectos tipados, severidad, intervalo temporal y una puntuación comparable (0-100) |
| `lib/lab/calidad/metricas-ffmpeg.ts` | Métricas de calidad de vídeo con ffmpeg/ffprobe: constructores de argumentos (siempre arrays) y parsers PUROS de la salida de los filtros (blackdetect, freezedetect, select scene + showinfo, signalstats, idet, ssim/psnr) |
| `lib/lab/calidad/reintentos.ts` | Política de reintentos de calidad. PURA y determinista (sin E/S, sin azar, sin reloj): - corrige SOLO los intervalos afectados del mejor intento (no regenera todo el fragmento salvo que el defecto no sea localizable); - |
| `lib/lab/compartir/almacen.ts` | Almacén en memoria para la biblioteca compartida (Fase 14, laboratorio, no integrado). Qué hace: doble SIMULADO con la misma forma que lib/store (list/get/insert/update/remove). Al integrarse se sustituye por lib/store d |
| `lib/lab/compartir/biblioteca.ts` | Fase 14b — Servicio de bibliotecas personales y compartidas (laboratorio, no integrado). Qué hace: elementos (generación, personaje, proyecto, preset) con dueño, visibilidad y autorizados; compartir, dejar de compartir, |
| `lib/lab/compartir/permisos.ts` | Fase 14 — Permisos de bibliotecas personales y compartidas (laboratorio, no integrado). Evalúa en el servidor quién puede ver, usar, editar o borrar generaciones, personajes, proyectos, conversaciones y adjuntos, con tre |
| `lib/lab/continuidad/color.ts` | Igualación de color/brillo entre fragmentos consecutivos de la misma escena (continuidad, prioridad 8). Qué hace: mide con ffmpeg real (signalstats) media de Y, U y V y la dispersión de luminancia (YHIGH-YLOW, percentile |
| `lib/lab/continuidad/costura.ts` | Métrica de costura entre fragmentos de vídeo (continuidad, prioridad 8). Qué hace: mide con ffmpeg real (filtros ssim, psnr y signalstats) cuánto "salta" la imagen en la unión de dos fragmentos. Devuelve números: SSIM, P |
| `lib/lab/continuidad/plan.ts` | Plan de continuidad para el generador de vídeo (prioridad 8): contrato puro y serializable. Qué hace: dado el plan de fragmentos (LongFragment de lib/lab/largos/escenas.ts), decide para cada fragmento QUÉ hay que pasarle |
| `lib/lab/continuidad/regeneracion.ts` | Regeneración selectiva de fragmentos de vídeo conservando las partes aprobadas. |
| `lib/lab/continuidad/union-completa.ts` | Etapa 13 «unión» COMPLETA (ffmpeg real): une fragmentos con continuidad, audio, fps, resolución y transiciones y mide el resultado. |
| `lib/lab/continuidad/union.ts` | Unión de fragmentos con solapamiento: fundido cruzado o corte seco (continuidad, prioridad 8). Qué hace: construye los argumentos de ffmpeg (siempre array, nunca shell) que unen fragmentos con recorte EXACTO de fotograma |
| `lib/lab/diseno/componentes.ts` | Nuevo diseño visual de Nexusjutsu: componentes AISLADOS (prioridad 4, fase 8). No están conectados a ninguna página. Qué hace: componentes React sin estado propio (todo por props) escritos con createElement, sin JSX, par |
| `lib/lab/diseno/demo.ts` | Demostración del nuevo diseño (prioridad 4): genera UNA página HTML estática con todos los componentes en sus estados, alimentados por los contratos REALES del laboratorio (menú, plan de selección, eventos del asistente, |
| `lib/lab/diseno/estado.ts` | Estado de interacción del nuevo diseño (prioridad 4): reductores PUROS que convierten contratos del laboratorio en lo que pintan los componentes de ./componentes.ts. Sin React: se prueban con node:test y la interfaz los |
| `lib/lab/diseno/nexus-lab.css` | Nuevo diseño de Nexusjutsu (laboratorio, aislado). Prefijo nx- para no chocar con app/globals.css. |
| `lib/lab/edicion-inteligente/clips.ts` | Edición inteligente: clips cortos desde un vídeo largo (propuesta revisable + extracción con ffmpeg REAL). |
| `lib/lab/edicion-inteligente/cortes.ts` | Edición inteligente: propuesta de cortes REVISABLES (eliminar pausas) y aplicación de cortes aprobados. |
| `lib/lab/edicion-inteligente/index.ts` | Edición inteligente de vídeo (Prioridad 8): punto de entrada del módulo. |
| `lib/lab/edicion-inteligente/musica.ts` | Edición inteligente: mezcla de música/efectos APORTADOS por el usuario con el audio original (ffmpeg REAL). |
| `lib/lab/edicion-inteligente/reencuadre.ts` | Edición inteligente: reencuadre vertical 9:16 (ffmpeg REAL). |
| `lib/lab/edicion-inteligente/silencios.ts` | Edición inteligente: detección de silencios con el filtro `silencedetect` de ffmpeg (REAL). |
| `lib/lab/edicion-inteligente/subtitulos-auto.ts` | Edición inteligente: subtítulos automáticos. |
| `lib/lab/edicion-inteligente/texto.ts` | Edición inteligente: lectura de tramos y puntos escritos como texto (formularios de la app), con errores en español. |
| `lib/lab/edicion-inteligente/validacion.ts` | Edición inteligente de vídeo: validaciones compartidas (rutas dentro de raíz permitida, tiempos, tramos). |
| `lib/lab/edicion/genjutsu-control.ts` | Fase 11 (prioridad 7) — GENJUTSU CONTROL: contrato del panel de control, máquina de estados del flujo (detectar → asignar → probar → aprobar → renderizar) y validación de consentimiento sobre la identidad. Depende al int |
| `lib/lab/edicion/genjutsu.ts` | Fase 11 — Genjutsu: exactamente dos herramientas (video-referencia, intercambio-movimiento). Contratos, validación anti-mezcla de identidades y planificador PURO (sin modelos). Depende al integrarse de: lib/lab/video/fra |
| `lib/lab/edicion/imagen-arquitectura.ts` | Fase 9 (prioridad 5) — Perfiles por arquitectura: resolución válida desde la relación de aspecto, semillas reproducibles de variantes, prompt negativo y estimación de memoria por etapa. Módulo PURO (sin modelos ni GPU). |
| `lib/lab/edicion/imagen-crear.ts` | Fase 9 (prioridad 5) — «Crear imagen»: plan PURO que une variantes por lote con semillas registradas, resolución válida por arquitectura, prompt negativo según arquitectura, referencias @n con papel → técnica (consultand |
| `lib/lab/edicion/imagen-editar.ts` | Fase 9 (prioridad 5) — «Editar imagen»: inpainting por máscara con recorte de contexto, pegado con feather y outpainting. Todo son funciones PURAS (geometría, píxeles RGB en memoria y argumentos de ffmpeg); no ejecutan n |
| `lib/lab/edicion/imagen-historial.ts` | Fase 9 (prioridad 5) — Historial de ediciones NO destructivo: cada edición es una versión con el hash (sha256) de su intermedio; deshacer/rehacer solo mueven un puntero; el original (versión 0) y las versiones descartada |
| `lib/lab/edicion/imagen.ts` | Fase 9 — Contrato y planificador PURO de creación/edición de imagen (sin modelos). Depende al integrarse de: lib/lab/etapas/manifiesto.ts (guardar el intermedio de cada etapa con hash), el motor ComfyUI (lib/engine/) par |
| `lib/lab/edicion/mascaras.ts` | Fase 10 (prioridad 6) — Selección de regiones: rasterizado de rectángulo, polígono, lazo y trazos de pincel a máscara en resolución del vídeo (TS puro), con dilatación/erosión/feather, escritura PGM/PNG (node:zlib) y más |
| `lib/lab/edicion/regiones.ts` | Fase 10 (prioridad 6) — Regiones independientes: cada región numerada lleva su propio prompt, prompt negativo, fuerza, referencias con papel (identidad/estilo/objeto), ventana temporal y máscara por fotogramas clave. Val |
| `lib/lab/edicion/video.ts` | Fase 10 — Edición de vídeo por regiones numeradas: contratos, validación y planificador PURO. Depende al integrarse de: lib/lab/video/fragmentos.ts (ejecución por segmentos), lib/lab/etapas/manifiesto.ts (intermedios), m |
| `lib/lab/etapas/cola.ts` | Orden de la cola tras un reinicio: función pura. Ordena los encolados por queuedAt y luego id, y separa los que estaban en ejecución para reconciliarlos con el motor (ver planResume). Ignora los terminados. Al integrarse |
| `lib/lab/etapas/comfy-ejecucion.ts` | Núcleo común de los manejadores de ComfyUI de GENJUTSU (etapas 2, 3, 4, 12, 14, 15 y el motor de fragmentos de la 10). |
| `lib/lab/etapas/ejecutar.ts` | Ejecutor de etapas con manifiesto (Prioridad 4): recorre un plan de etapas (p. ej. las 16 de GENJUTSU) de verdad. |
| `lib/lab/etapas/fragmentos-contrato.ts` | Contratos tipados y validados de las etapas 10 «fragmentos» y 11 «continuidad» de GENJUTSU. |
| `lib/lab/etapas/manejadores-comfy.ts` | Manejadores de las etapas de GENJUTSU que usan ComfyUI y/o preparan sus entradas con ffmpeg real: |
| `lib/lab/etapas/manejadores-ffmpeg.ts` | Manejadores REALES (ffmpeg/ffprobe) de las etapas de GENJUTSU que no necesitan GPU: 1 análisis de escena, 6 audio y 16 exportación. |
| `lib/lab/etapas/manejadores-fragmentos.ts` | Manejadores REALES de las etapas 10 «fragmentos» y 11 «continuidad» de GENJUTSU (lo que no necesita GPU es ffmpeg real). |
| `lib/lab/etapas/manejadores-instrucciones.ts` | Manejador REAL de la etapa 7 «instrucciones» de GENJUTSU (CPU, sin GPU ni asistente: texto determinista). |
| `lib/lab/etapas/manifiesto.ts` | Manifiesto de intermedios de un trabajo por etapas (Fase 5.4). Qué hace: describe cada intermedio (etapa, parámetros canónicos, dependencias, archivos con sha256, estado), escribe el manifiesto y los archivos de forma at |
| `lib/lab/etapas/prompts-aux.ts` | Recuperación de prompts auxiliares (traducción/expansión de prompt, descripción de imagen) como intermedios de texto. Clave = sha256(tipo + modelo + sha256(prompt de entrada)). Si el archivo existe y su hash coincide se |
| `lib/lab/etapas/reanudar.ts` | Reanudación de trabajos por etapas (Fase 5.4). Qué hace: dado el plan común y el manifiesto, decide por etapa reusar / repetir / esperar / recoger salidas. Solo propaga la invalidación hacia las dependientes; nunca repit |
| `lib/lab/genjutsu/anatomia/avisos.ts` | Genjutsu Control · anatomía: aviso claro al usuario cuando el sustituto se mueve con máscaras + flujo («modo flujo»). |
| `lib/lab/genjutsu/anatomia/formulario.ts` | Genjutsu Control · anatomía: editor de correspondencias (tabla hueso de origen -> hueso de destino) de la pantalla. |
| `lib/lab/genjutsu/anatomia/plan-etapas.ts` | Genjutsu Control · anatomía: qué cambia en el plan de 16 etapas según la anatomía del sustituto. |
| `lib/lab/genjutsu/anatomia/topologias.ts` | Genjutsu Control · anatomía: topologías de AVE, SERPENTIFORME y OTRO como datos. |
| `lib/lab/genjutsu/anatomia/transferencia.ts` | Genjutsu Control · anatomía: reglas de transferencia entre estructuras corporales. |
| `lib/lab/genjutsu/control-pose.ts` | Genjutsu Control · qué control de movimiento se usa por personaje (puro). |
| `lib/lab/genjutsu/esqueletos.ts` | Genjutsu Control: topologías de esqueleto y transferencia de movimiento (exacta vs adaptada). Qué hace: describe tres topologías (humano COCO-17, humano DWPose-133 de cuerpo completo y cuadrúpedo genérico de 17 puntos ti |
| `lib/lab/genjutsu/etapas.ts` | Genjutsu Control: grafo de 16 etapas de producción, claves de idempotencia e invalidación selectiva. Qué hace: define las 16 etapas (1 análisis de escena ... 16 exportación) para las dos herramientas ("video_con_referenc |
| `lib/lab/genjutsu/personajes.ts` | Genjutsu Control: modelo de datos multipersonaje (origen -> destino). Qué hace: define los personajes del vídeo de origen (pista, intervalos visibles, ocluido, cajas/máscaras por fotograma como REFERENCIAS a archivos, nu |
| `lib/lab/genjutsu/plan-largo.ts` | Genjutsu Control: plan para vídeos largos (hasta 5 minutos). Qué hace: construye sobre lib/lab/largos/escenas.ts (planLongVideo: fragmentación adaptativa a cortes de escena, regla 4k+1 y solapamiento solo dentro de una m |
| `lib/lab/genjutsu/poses.ts` | Genjutsu Control · CPU de la pose: lectura del JSON de DWPose/AnimalPose, asignación persona -> personaje, transferencia y dibujo. |
| `lib/lab/genjutsu/seguimiento.ts` | Genjutsu Control: seguimiento de personajes (asociación de pistas entre fotogramas). Qué hace: a partir de detecciones por fotograma (caja + embedding de apariencia opcional + confianza) mantiene pistas con identidad est |
| `lib/lab/genjutsu/workflows/flujo_unimatch.json` | Datos/configuración JSON |
| `lib/lab/genjutsu/workflows/fragmento_vace.json` | Datos/configuración JSON |
| `lib/lab/genjutsu/workflows/index.ts` | Genjutsu Control · plantillas de workflows (formato API de ComfyUI) y su validación contra /object_info. |
| `lib/lab/genjutsu/workflows/interpolacion_rife.json` | Datos/configuración JSON |
| `lib/lab/genjutsu/workflows/manifiesto.json` | Datos/configuración JSON |
| `lib/lab/genjutsu/workflows/nodos.ts` | Genjutsu Control · nodos de ComfyUI VERIFICADOS en su código fuente oficial (2026-12-04). |
| `lib/lab/genjutsu/workflows/pose_animalpose.json` | Datos/configuración JSON |
| `lib/lab/genjutsu/workflows/pose_dwpose.json` | Datos/configuración JSON |
| `lib/lab/genjutsu/workflows/profundidad_depthanything.json` | Datos/configuración JSON |
| `lib/lab/genjutsu/workflows/restauracion_seedvr2.json` | Datos/configuración JSON |
| `lib/lab/genjutsu/workflows/seguimiento_sam2.json` | Datos/configuración JSON |
| `lib/lab/genjutsu/workflows/sincronia_latentsync.json` | Datos/configuración JSON |
| `lib/lab/importador/clasificar.ts` | Importador de modelos (Fase 6.1-6.2): clasificación por metadatos y patrones de claves de tensores. No se basa solo en el nombre del archivo. Cada resultado lleva nivel de confianza y los motivos que lo justifican; ante |
| `lib/lab/importador/errores.ts` | Importador de modelos (Fase 6.1-6.3): error común. Integración: ninguna dependencia; puede sustituirse por el sistema de errores de Codex. Sin verificar: uso desde la API/UI real (los mensajes están pensados para mostrar |
| `lib/lab/importador/escanear.ts` | Importador de modelos (Fase 6.3): escaneo de carpetas, detección de bibliotecas ComfyUI/Pinokio, hash SHA-256 en streaming, deduplicación, plan de importación y aplicación segura del plan. - El escaneo no sale de las raí |
| `lib/lab/importador/gguf.ts` | Importador de modelos (Fase 6.1): lectura SOLO de la cabecera GGUF (versiones 2 y 3). Lee magic, versión, nº de tensores y metadatos clave-valor, y las descripciones de tensores (no los datos). Límites estrictos (cadenas |
| `lib/lab/importador/rutas.ts` | Importador de modelos (Fase 6.3): validación de rutas recibidas por el servidor. - Raíces permitidas configurables; `realpath` (resuelve enlaces simbólicos) + comprobación de prefijo. - Con plataforma "win32" usa `path.w |
| `lib/lab/importador/safetensors.ts` | Importador de modelos (Fase 6.1): lectura SOLO de la cabecera de un .safetensors. Formato: 8 bytes little-endian (u64) con la longitud N de la cabecera + N bytes de JSON. Solo se leen 8 + N bytes mediante lectura parcial |
| `lib/lab/interfaz/menu.ts` | Fase 8 — Contrato de navegación de la interfaz definitiva (laboratorio, no integrado). Define el menú exacto del plan (secciones Creación, Biblioteca y Sistema) como datos, y decide qué entradas se muestran como disponib |
| `lib/lab/largos/calidades.ts` | Fase 12: escalera de calidades, FPS y trabajo de ampliación posterior. Qué hace: define 360p..2160p (ancho par conservando aspecto), opciones de FPS (original/30/60, marcando como interpolación lo que no existe en el ori |
| `lib/lab/largos/escenas.ts` | Fase 12: detección de cortes de escena y planificación adaptativa de vídeos largos. Qué hace: (1) detecta cortes de escena con ffmpeg real (filtro select='gt(scene,U)' + showinfo) y parsea los tiempos; (2) planLongVideo |
| `lib/lab/largos/reanudar.ts` | Fase 12: estado persistible de un vídeo largo, reanudación, reintento selectivo, pausa y cancelación. Qué hace: guarda fragmentos con estado/hash; tras un reinicio, los "en_curso" vuelven a pendiente, los completados cuy |
| `lib/lab/mantenimiento/limpieza.ts` | Limpieza de temporales, cachés y residuos (panel /recursos y /configuracion). |
| `lib/lab/modelos/cabeceras.ts` | Adaptador de lectura de CABECERA de archivos de modelo: detecta el formato por FIRMA (no por extensión) y delega la lectura de safetensors y GGUF en el importador existente (../importador/safetensors.ts y gguf.ts), que y |
| `lib/lab/modelos/carpetas-conocidas.ts` | Carpetas típicas donde el usuario guarda modelos en Windows, como PLANTILLAS configurables, y mapeo de subcarpetas de ComfyUI/Forge-Neo a tipo esperado (solo una PISTA: la cabecera del archivo manda, ver clasificar.ts). |
| `lib/lab/modelos/clasificar.ts` | Clasificación de modelos por NOMBRES/FORMAS de tensores y METADATOS de la cabecera (nunca por nombre de archivo). Cada conclusión lleva confianza ("alta"/"media"/"baja") y la evidencia que la justifica; sin evidencia suf |
| `lib/lab/modelos/compartir-motores.ts` | BIBLIOTECA COMPARTIDA con ComfyUI y Forge Neo SIN enlaces simbólicos: genera la configuración para que ambos motores lean las |
| `lib/lab/modelos/descargas.ts` | PROTECCIÓN CONTRA DESCARGAS DUPLICADAS entre todas las ubicaciones (también las desconectadas, con aviso) y BLOQUEO de |
| `lib/lab/modelos/desconexion.ts` | DESCONEXIÓN DE DISCO durante o antes de un trabajo: clasificación de errores y guardia de modelos para los ejecutores. |
| `lib/lab/modelos/estado-modelo.ts` | ESTADO DE UN MODELO respecto a su ubicación y su integridad, y RESOLUCIÓN de un modelo a un archivo concreto: |
| `lib/lab/modelos/firmas-familias.ts` | Bloque I (prioridad 3) — Reconocimiento de FAMILIAS de modelos de imagen por claves y formas de tensores REALES de las |
| `lib/lab/modelos/firmas.ts` | Firmas de familias de modelos: tabla INTEGRADA + firmas del USUARIO (archivo JSON en la carpeta de datos, validado de |
| `lib/lab/modelos/gestor-descargas.ts` | GESTOR DE DESCARGA DE MODELOS del laboratorio (descargas con red, multidisco, con consentimiento explícito). |
| `lib/lab/modelos/hash.ts` | Huellas de archivos de modelo: SHA-256 completo en streaming (con progreso y cancelación), hash rápido PARCIAL (solo pista de duplicado, nunca identidad) y AutoV2 de Civitai (10 primeros caracteres del SHA-256, sin red). |
| `lib/lab/modelos/inventario.ts` | Inventario de modelos: escanea raíces permitidas (lista inyectada), lee la CABECERA de cada archivo de modelo, lo clasifica (clasificar.ts), agrupa duplicados y devuelve un PLAN de biblioteca "registrar en sitio". Solo l |
| `lib/lab/modelos/lora-base.ts` | Vista «LoRA ↔ base compatible» (por la FAMILIA detectada en T8): para cada LoRA de la biblioteca, qué modelos base de la misma |
| `lib/lab/modelos/raices.ts` | Raíces de modelos autorizadas por la administración (varias carpetas, no una): validación estricta y mezcla con la clave |
| `lib/lab/modelos/servicio.ts` | SERVICIO DE MODELOS MULTIDISCO: une el gestor de ubicaciones (ubicaciones.ts), el catálogo («recursos» de la pantalla Modelos) y |
| `lib/lab/modelos/ubicaciones.ts` | UBICACIONES de modelos (multidisco): amplían las «raíces» de T8 (raices.ts) con id estable, tipo (interna / externa / en |
| `lib/lab/modelos/universal.ts` | Clasificación UNIVERSAL de un archivo de modelo: añade a clasificar.ts (tensores/metadatos) la CLASE de biblioteca |
| `lib/lab/modelos/volumenes.ts` | Identificador de VOLUMEN (disco/partición) para reconocer una unidad aunque Windows le cambie la letra. |
| `lib/lab/modelos/workflows.ts` | Detección del formato de un workflow de ComfyUI (JSON) SIN ejecutar nada: solo JSON.parse de un archivo regular acotado. |
| `lib/lab/motion/escenas.ts` | Fase 13: contrato de proyecto de motion graphics (Historias animadas, Publicidad animada, Animación creativa). Qué hace: tipos del guion por escenas (duración, texto en pantalla, diálogos con personaje/texto/voz, música, |
| `lib/lab/motion/flujos/carpetas.ts` | Flujos de nodos de Motion Graphics — carpetas vigiladas: SOLO diseño, contrato y validación. |
| `lib/lab/motion/flujos/edicion.ts` | Flujos de nodos de Motion Graphics — edición de los parámetros de texto de un nodo (pantalla Automatización, T14). |
| `lib/lab/motion/flujos/editor.ts` | Flujos de nodos de Motion Graphics — soporte del EDITOR VISUAL (lienzo): catálogo para el cliente, validación en el SERVIDOR |
| `lib/lab/motion/flujos/ejecucion.ts` | Flujos de nodos de Motion Graphics — traducción de un flujo guardado a lo que SÍ se puede ejecutar hoy. |
| `lib/lab/motion/flujos/grafo.ts` | Flujos de nodos de Motion Graphics — grafo: nodos, conexiones, validación de tipos, ciclos, orden topológico y plan. |
| `lib/lab/motion/flujos/index.ts` | Flujos de nodos de Motion Graphics (Prioridad 9): punto de entrada. Ver cabeceras de cada módulo y docs/lab/investigacion/MOTION_NODOS.md. |
| `lib/lab/motion/flujos/metadatos.ts` | Flujos de nodos de Motion Graphics — metadatos para redes (títulos, descripción, hashtags) sin LLM. |
| `lib/lab/motion/flujos/modo-sencillo.ts` | Flujos de nodos de Motion Graphics — modo sencillo: descripción en español + herramienta → flujo inicial revisable. |
| `lib/lab/motion/flujos/persistencia.ts` | Flujos de nodos de Motion Graphics — guardar, cargar (validación estricta), duplicar y biblioteca por usuario. |
| `lib/lab/motion/flujos/plantillas-secuencia.ts` | Flujos de nodos — plantillas listas de la categoría «Secuencia». |
| `lib/lab/motion/flujos/tipos-secuencia.ts` | Flujos de nodos — catálogo de la categoría «Secuencia» (Secuencia cinematográfica en el editor visual). |
| `lib/lab/motion/flujos/tipos.ts` | Flujos de nodos de Motion Graphics — catálogo de tipos de nodo, puertos tipados y parámetros con validación. |
| `lib/lab/motion/herramientas/capas.ts` | Fase 13 (herramientas): modelo de "capas" y renderizador ffmpeg propio para las tres herramientas de motion graphics (Historias, Publicidad, Animación creativa), como capa SOBRE el motor de ../render.ts. Qué hace: una es |
| `lib/lab/motion/herramientas/creativa.ts` | Fase 13 (herramientas): «Animación creativa» (capacidad `animacion-creativa`). Qué hace: contrato de entrada validado (palabras o frase, paleta, estilo, BPM opcional), presets (pulso, neón-loop, minimal) y constructor qu |
| `lib/lab/motion/herramientas/doodle-dibujo.ts` | «Doodle 2D» (dentro de Historias animadas): dibujo vectorial puro. SIN importaciones: lo usan tanto Node (render con |
| `lib/lab/motion/herramientas/doodle.ts` | «Doodle 2D» (estilo dentro de Historias animadas): entrada, plantillas, guion de texto, compilación y render con ffmpeg. |
| `lib/lab/motion/herramientas/historias.ts` | Fase 13 (herramientas): «Historias animadas» (capacidad `historias-animadas`). Qué hace: contrato de entrada validado (personajes, narrador, escenas con líneas de diálogo), plantillas (cuento, noche, aventura) y construc |
| `lib/lab/motion/herramientas/index.ts` | Fase 13 (herramientas): punto de entrada de las tres herramientas de motion graphics y registro por capacidad del menú (lib/lab/interfaz/menu.ts): historias-animadas, publicidad-animada, animacion-creativa. Integración: |
| `lib/lab/motion/herramientas/paletas.ts` | Fase 13 (herramientas): paletas de color compartidas por Historias animadas, Publicidad animada y Animación creativa, con utilidades de contraste (WCAG) para elegir un color de texto legible. Integración: módulo puro; la |
| `lib/lab/motion/herramientas/publicidad.ts` | Fase 13 (herramientas): «Publicidad animada» (capacidad `publicidad-animada`). Qué hace: contrato de entrada validado (producto, oferta, precio, llamada a la acción, logotipo opcional, tarjeta final), plantillas (impacto |
| `lib/lab/motion/herramientas/texto.ts` | Fase 13 (herramientas): estimación del ancho de texto y ajuste (salto de línea + tamaño) para que ningún texto se salga de la zona segura. Qué hace: `anchoTexto` suma anchos por carácter (tabla en em de DejaVu Sans Bold, |
| `lib/lab/motion/remotion/adaptador.ts` | Adaptador Remotion: detecta la instalación aislada (`remotion/node_modules`), localiza el Chromium local y renderiza una |
| `lib/lab/motion/remotion/enrutador.ts` | Enrutador de operaciones ffmpeg ↔ Remotion (decisión del usuario: «Utiliza Remotion y FFmpeg de manera complementaria, |
| `lib/lab/motion/remotion/index.ts` | Remotion + ffmpeg de forma complementaria: enrutador de operaciones, props validadas y adaptador de render por subproceso. |
| `lib/lab/motion/remotion/props.ts` | Props de las composiciones Remotion: contrato, validación estricta y construcción desde los proyectos de Motion. |
| `lib/lab/motion/render.ts` | Fase 13: animación programada con ffmpeg (SIN difusión, sin GPU). Qué hace: por escena, fondo de color o degradado vertical (geq), título con `drawtext` animado (aparición + desplazamiento con expresiones de `t`) y subtí |
| `lib/lab/motion/subtitulos.ts` | Fase 13: subtítulos SRT y ASS sincronizados con los tiempos de diálogo. Qué hace: formatea tiempos (SRT HH:MM:SS,mmm; ASS H:MM:SS.cc), escapa el texto y genera archivos SRT y ASS. El ASS admite dos estilos animados simpl |
| `lib/lab/motores/adaptadores/comfyui.ts` | Adaptador de ComfyUI (y de RIFE / FILM / SeedVR2 como pasos de ComfyUI) para la canalización. |
| `lib/lab/motores/adaptadores/comun.ts` | Utilidades comunes de los adaptadores de motores (lib/lab/motores/adaptadores/). |
| `lib/lab/motores/adaptadores/ffmpeg.ts` | Adaptador REAL de ffmpeg para la canalización (lib/lab/motores/canalizacion.ts). |
| `lib/lab/motores/adaptadores/fragmento-comfy.ts` | Motor de la etapa 10 «fragmentos» de GENJUTSU con ComfyUI: plantilla `fragmento` (Wan 2.1 VACE con nodos del núcleo) + ffmpeg real. |
| `lib/lab/motores/adaptadores/fragmentos.ts` | Adaptador «motor de fragmentos»: conecta cualquier EjecutorMotor de la canalización (ComfyUI, LightX2V…) con la etapa 10 de GENJUTSU. |
| `lib/lab/motores/adaptadores/index.ts` | Punto de ensamblaje de los adaptadores de motores (lib/lab/motores/adaptadores/). |
| `lib/lab/motores/adaptadores/lightx2v.ts` | Adaptador de LightX2V para la canalización (usa el cliente ya endurecido: lib/lab/motores/lightx2v-cliente.ts, sin tocarlo). |
| `lib/lab/motores/canalizacion.ts` | Canalizaciones secuenciales multimotor. Qué hace: planificarCanalizacion() asigna motor a cada paso con elegirMotor(), ordena por artefactos (sin ciclos), inserta carga/descarga entre motores pesados distintos (nunca dos |
| `lib/lab/motores/catalogo.ts` | Catálogo de serie de motores de Nexus AI Engine. Qué hace: declara comfyui, lightx2v, ffmpeg, rife, film y seedvr2. ComfyUI y LightX2V son ALIADOS (no se sustituyen). Todos los requisitos de VRAM/RAM son ESTIMACIONES (es |
| `lib/lab/motores/declaracion.ts` | Declaración de motores de "Nexus AI Engine" (multimotor). Qué hace: define el tipo DeclaracionMotor (qué sabe hacer un motor, con qué pesos, qué necesita y cuánta validación real tiene) y validarDeclaracion(). ComfyUI y |
| `lib/lab/motores/historial.ts` | Historial de resultados por motor + modelo + operación. Qué hace: registro puro e inmutable (éxitos, fallos, OOM, duración, picos de VRAM/RAM medidos) con serialización JSON segura. Alimenta al selector (estabilidad y re |
| `lib/lab/motores/lightx2v-cliente.ts` | Cliente HTTP mínimo para el servidor local de LightX2V. Qué hace: comprobar disponibilidad, enviar tarea, consultar estado, cancelar y listar resultados, con `fetch` inyectado, tiempo máximo y SOLO hosts loopback (127.0. |
| `lib/lab/motores/registro-asistente.ts` | Registro en el gestor de recursos de los motores del ASISTENTE: visión, embeddings, Whisper y Remotion (Bloque E). |
| `lib/lab/motores/registro-gestor.ts` | Registro de los motores de la canalización en el gestor de recursos (Fase 5, recursos). |
| `lib/lab/motores/selector.ts` | Selector de motor (función pura y determinista). Qué hace: dada una tarea, los motores declarados y el contexto medido (VRAM/RAM libres, SO, GPU, disponibilidad real), filtra por operación, modelo, LoRA, formato, recurso |
| `lib/lab/motores/validar-workflow.ts` | Bloque I (prioridad 3) — Validación de un grafo de ComfyUI (formato API) contra el /object_info REAL antes de enviarlo. |
| `lib/lab/progreso/eta.ts` | Progreso real (Fase 5.7): estimador de ETA por etapa y fragmento basado en mediciones. Qué hace: registra muestras (pasos completados / tiempo activo), mantiene un historial de duraciones por (herramienta, modelo, resolu |
| `lib/lab/prompts/adaptador.ts` | Adaptador de modelo de lenguaje LOCAL para "Creación de prompts" (Fase 7). Qué hace: habla con servidores locales con API compatible OpenAI (llama.cpp server, Ollama /v1, LM Studio): streaming SSE, cancelación con AbortS |
| `lib/lab/prompts/asistente.ts` | Turno completo del asistente local de "Creación de prompts" (Fase 7, prioridad 3). Qué hace: une las piezas ya existentes en un solo flujo por turno: mensaje del usuario → mensaje del asistente en "generando" (persistido |
| `lib/lab/prompts/borradores.ts` | Borradores/planes de generación del asistente de prompts (Fase 7). Qué hace: modela el borrador (destino, prompt, referencias numeradas con papel, estilo, calidad), valida que el destino esté realmente disponible y gesti |
| `lib/lab/prompts/contexto.ts` | Límite de contexto para "Creación de prompts" (Fase 7). Qué hace: estima tokens de forma conservadora (por defecto 3,5 caracteres/token, pensado para español) y recorta el historial conservando el mensaje de sistema y lo |
| `lib/lab/prompts/conversaciones.ts` | Historial de conversaciones del asistente de prompts, por usuario (Fase 7). Qué hace: crear, renombrar, buscar (título y contenido), leer y eliminar conversaciones con un almacén inyectado (misma forma que lib/store/inde |
| `lib/lab/prompts/destinos.ts` | Destinos de los borradores del asistente (Bloque E): qué pantalla/capacidad/trabajo corresponde a cada uno y cómo se traduce un borrador |
| `lib/lab/prompts/memoria.ts` | Coordinación de memoria con la cola de generación (Fase 7). Qué hace: antes de una generación pesada, `beforeHeavyGeneration(model)` pide al servidor LOCAL descargar de VRAM el modelo conversacional, pero solo si lo gest |
| `lib/lab/prompts/secuencia-plan.ts` | Planificación REGLAS (sin modelo) de una secuencia cinematográfica para la herramienta `planificarSecuencia` del asistente. |
| `lib/lab/prompts/seguridad.ts` | Seguridad del asistente de prompts (Fase 7). Qué hace: (1) envuelve textos de archivos, metadatos de modelos, resultados y adjuntos como DATOS no confiables con delimitadores únicos (nonce) y escapa delimitadores falsos; |
| `lib/lab/pruebas-pc/fases-auditoria.ts` | Las 17 FASES de la auditoría local (orquestador.ts las ejecuta; scripts/auditoria/auditar.mjs cablea la E/S real). Cada fase es una lista de |
| `lib/lab/pruebas-pc/fases.ts` | Fases de las pruebas locales del PC (punto 4), con TODA la E/S inyectada (ejecutar comandos, fetch, SO, escritura): |
| `lib/lab/pruebas-pc/nucleo.ts` | Núcleo PURO del sistema de pruebas locales del PC (punto 4): tipos del informe, clasificación honesta, código de |
| `lib/lab/pruebas-pc/orquestador.ts` | ORQUESTADOR de la auditoría local de Nexusjutsu para Codex (Windows): 17 fases seleccionables, estado persistente por fase y caso, |
| `lib/lab/recursos/admision.ts` | Control de admisión de trabajos (Fase 5, recursos). Qué hace: admitir(trabajo, estado, reservas) decide "admitir" / "esperar" / "rechazar" con motivo y remedio en español. Reglas: nunca saturar RAM y VRAM a la vez; nunca |
| `lib/lab/recursos/arbitro.ts` | Árbitro compartido entre motores (Fase 5, recursos). Qué hace: cola común para ComfyUI, LightX2V, ffmpeg… mediante concesiones (leases) de clase "pesado" o "ligero". Máximo 1 pesado a la vez y un tope de ligeros. Orden: |
| `lib/lab/recursos/hardware.ts` | Detección de hardware inyectable (Fase 5, recursos). Qué hace: parsers PUROS de la salida de nvidia-smi (GPU y procesos externos en la GPU), lectura de CPU/RAM desde un objeto compatible con node:os, espacio libre en dis |
| `lib/lab/recursos/historial-rendimiento.ts` | Historial de rendimiento ACOTADO (panel /recursos). |
| `lib/lab/recursos/inactividad.ts` | Configuración del gestor de motores: inactividad (global y por motor), máximo de pesados y márgenes (Fase 5, recursos). |
| `lib/lab/recursos/monitor.ts` | Monitor de recursos (Fase 5, recursos). Qué hace: muestreo periódico con reloj y lector INYECTADOS, ventana deslizante de muestras y detección de tendencias: VRAM subiendo hacia el límite, RAM casi llena, temperatura sos |
| `lib/lab/recursos/motores.ts` | Gestor de recursos de motores (Fase 5, recursos) — AMPLÍA el árbitro existente (arbitro.ts); no es otro sistema. |
| `lib/lab/recursos/oom.ts` | Clasificación de fallos de memoria y plan de reintentos (Fase 5.5). Qué hace: reconoce OOM de CUDA/PyTorch/ComfyUI frente a otros errores y decide el siguiente reintento: máx. 2, cada uno con una estrategia más conservad |
| `lib/lab/recursos/perfiles.ts` | Perfiles de memoria y estrategia (Fase 5.3). Qué hace: dada una instantánea medida y la estimación de memoria de una etapa, elige una estrategia de memoria. NUNCA cambia resolución, duración, pasos ni modelo: solo palanc |
| `lib/lab/recursos/recuperacion.ts` | Recuperación tras fallo de memoria (Fase 5, recursos). Qué hace: tras un OOM combina classifyFailure/planRetry (oom.ts) con el árbitro: guarda el punto de progreso (callback inyectado, para reanudar sin repetir lo hecho) |
| `lib/lab/recursos/reservas.ts` | Reservas configurables de recursos (Fase 5, recursos). Qué hace: define cuánta RAM se deja a Windows, cuánta VRAM al escritorio, cuánto disco temporal debe quedar libre y a qué temperatura de GPU se ESPERA (nunca se camb |
| `lib/lab/recursos/sensores.ts` | Supervisión de sensores y recursos (panel /recursos). |
| `lib/lab/recursos/snapshot.ts` | Instantánea de memoria del equipo (Fase 5.1). Qué hace: separa SIN mezclar RAM del sistema y VRAM de la GPU (sufijos RamMB / VramMB), redondea la RAM utilizable que informa el SO a la clase instalada (31,1 GB -> 32), int |
| `lib/lab/recursos/vigilancia.ts` | Vigilancia periódica del gestor de motores (Fase 5, recursos). |
| `lib/lab/secuencia/almacen.ts` | Secuencia cinematográfica — almacén en disco, aislado por usuario: <datos>/secuencias/<ownerId>/<secuenciaId>/ |
| `lib/lab/secuencia/escenas.ts` | Secuencia cinematográfica — operaciones PURAS sobre las escenas de una secuencia (orden, aprobar, prompt, insertar, eliminar…). |
| `lib/lab/secuencia/flujo.ts` | Secuencia cinematográfica — plantilla de FLUJO de la secuencia (etapas, no nodos del editor de Motion). Módulo PURO. |
| `lib/lab/secuencia/guia.ts` | Secuencia cinematográfica — guía visual compartida → texto y semillas. Módulo PURO. |
| `lib/lab/secuencia/mejora.ts` | Secuencia cinematográfica — «mejorar a Medio / Ultra» conservando la composición. Módulo casi PURO (sin E/S). |
| `lib/lab/secuencia/montaje/ffmpeg.ts` | Render REAL del montaje con ffmpeg: imágenes → clips con zoompan (Ken Burns, paneo, «parallax» como zoom diferencial), |
| `lib/lab/secuencia/montaje/movimiento.ts` | Movimiento de cámara de cada escena (Ken Burns), común a ffmpeg (zoompan) y Remotion (CSS transform). SIN dependencias de Node |
| `lib/lab/secuencia/montaje/plan.ts` | Resolución del plan de montaje (común a ffmpeg y Remotion): dimensiones, duraciones en FOTOGRAMAS enteros (reparto |
| `lib/lab/secuencia/montaje/ritmo.ts` | Detección de pulsos (onsets) y de tempo en un audio, y alineación de los cortes del montaje a esos pulsos. |
| `lib/lab/secuencia/montaje/tipos.ts` | Secuencia cinematográfica · «Unir imágenes y crear video» (bloque S2). Contrato del plan de montaje y su validación. |
| `lib/lab/secuencia/nodos-metricas.ts` | Secuencia cinematográfica — métricas REALES de imagen para el nodo «Evaluar escenas» del editor visual. |
| `lib/lab/secuencia/nodos.ts` | Secuencia cinematográfica — ejecución REAL de los nodos de la categoría «Secuencia» del editor visual (adaptadores). |
| `lib/lab/secuencia/planificar.ts` | Secuencia cinematográfica — del prompt general a los prompts individuales de cada escena. |
| `lib/lab/secuencia/puente-montaje.ts` | Secuencia cinematográfica — puente TOLERANTE hacia el montaje de vídeo (bloque S2). S1 y S2 se desarrollan en paralelo: aquí se |
| `lib/lab/secuencia/referencias.ts` | Secuencia cinematográfica — condicionamiento REAL de cada escena a partir de la guía: modelo y LoRA, referencias (personaje, estilo, |
| `lib/lab/secuencia/tipos.ts` | Secuencia cinematográfica (bloque S1) — modelo de datos, constantes y validación estricta. Módulo PURO (sin E/S). |
| `lib/lab/seleccion/componentes-imagen.ts` | Bloque I (prioridad 3) — Componentes de un modelo de imagen con cargadores separados y compatibilidad LoRA↔base. |
| `lib/lab/seleccion/planificador.ts` | Selección automática conjunta de modelo base, LoRA y workflow para una tarea (prioridad 2, fases 5/6). Qué hace: una función PURA y determinista que, con la biblioteca de recursos, los workflows con su historial y la mem |
| `lib/lab/video/ffmpeg.ts` | Constructores de argumentos de ffmpeg/ffprobe (siempre arrays, nunca cadenas de shell) y verificación de uniones. Ejecutor inyectable. Integración: reutilizar el ejecutor/binarios que ya resuelva Nexusjutsu (ruta de ffmp |
| `lib/lab/video/fragmentos.ts` | Fragmentación de vídeo (Fase 5.6, base de la fase 12). Qué hace: planifica segmentos de vídeo con solapamiento para modelos que exigen nº de fotogramas 4k+1 (Wan: 81, 49...), define la referencia de continuidad de cada s |
| `lib/lab/worker/archivos.ts` | Archivos de entrada para Nexus Worker (Fase 17). Qué hace: planTransfer() calcula el envío mínimo (solo las entradas que la etapa necesita, solo a workers autorizados para ese usuario/trabajo, con sha256) y createWorkerT |
| `lib/lab/worker/asignacion.ts` | Asignación de etapas a workers de Nexus Worker (Fase 17). Qué hace: assign() elige worker (función pura) y createScheduler() mantiene el estado por clave trabajo+etapa: idempotencia, límites por worker, cancelación, recu |
| `lib/lab/worker/autenticacion.ts` | Autenticación de Nexus Worker (Fase 17). Qué hace: emparejamiento con código de un solo uso que caduca -> secreto compartido por worker; el principal solo guarda un verificador derivado (sha256 con dominio), no el secret |
| `lib/lab/worker/limites.ts` | Límites de petición de Nexus Worker (Fase 17): tamaño de cuerpo, tiempo máximo y cabeceras ambiguas. Qué hace: constantes por defecto, comprobación de cabeceras crudas (duplicadas o contradictorias, contra "request smugg |
| `lib/lab/worker/persistencia.ts` | Persistencia atómica del estado de Nexus Worker (Fase 17). Qué hace: almacén de texto inyectable (StateStore) con implementación en archivo bajo una raíz validada: escribe a un temporal (modo 0600, fsync) y lo renombra s |
| `lib/lab/worker/protocolo.ts` | Protocolo de Nexus Worker (Fase 17), versión 1: mensajes entre el equipo principal y los workers. Qué hace: tipos versionados (registro, latido, capacidades, asignación, progreso, resultado, cancelación, error), capacida |
| `lib/lab/worker/respuestas.ts` | Firma de respuestas del worker (Fase 17). Qué hace: el worker firma cada respuesta con HMAC-SHA256 (clave de firma del secreto que autenticó la petición) sobre versión + dirección "worker->principal" + workerId + método |
| `lib/lab/worker/simulado.ts` | Worker LOCAL de prueba de Nexus Worker (Fase 17) y cliente del principal. SIMULACIÓN: este worker NO ejecuta modelos ni usa GPU; "ejecuta" etapas devolviendo una salida ficticia tras un retardo configurable y lo declara |
| `lib/lab/workflows/aprendizaje.ts` | Registro de ejecuciones y elección de estrategia de workflow (Fase 6.9). IMPORTANTE: esto NO es entrenamiento de modelos ni modifica código. Solo guarda métricas reales de ejecuciones (lo que no se midió queda sin valor, |
| `lib/lab/workflows/biblioteca.ts` | Biblioteca de workflows (Fase 6.8): almacenamiento versionado, deduplicación por hash canónico, búsqueda, clasificación y permisos. Qué hace: importa workflows (esta capa NUNCA los ejecuta ni instala nodos; la aplicación |
| `lib/lab/workflows/convertir.ts` | Conversión de workflows de ComfyUI del formato VISUAL (el que guarda la interfaz: nodes[]/links[]) al formato API ({id: {class_type, inputs}}), que es el que acepta POST /prompt. Qué hace (como graphToPrompt de la interf |
| `lib/lab/workflows/formato.ts` | Detección de formato y lectura segura de workflows JSON de ComfyUI (Fase 6.8). Qué hace: distingue "visual" (nodes[]/links[]), "api" ({id:{class_type,inputs}}) o "desconocido", y parsea JSON no fiable con límites (bytes, |
| `lib/lab/workflows/plantillas-imagen.ts` | Bloque I (prioridad 3) — Plantillas de grafo ComfyUI (formato API) por ARQUITECTURA de imagen con cargadores separados. |
| `lib/lab/workflows/plantillas-video.ts` | Plantilla imagen→vídeo de ComfyUI (formato API) para «Animar escena» y cualquier «Crear video» con imagen inicial. |
| `lib/lab/workflows/validar.ts` | Validación estructural de workflows contra un esquema con la forma de GET /object_info de ComfyUI (Fase 6.8). Qué hace: nodos desconocidos (dependencia faltante; NO se instala nada), entradas requeridas, enlaces rotos o |
| `lib/library/generations.ts` | Archivo de ts |
| `lib/library/projects.ts` | Archivo de ts |
| `lib/library/record.ts` | Archivo de ts |
| `lib/library/serve.ts` | SVG se deja fuera a propósito: puede llevar scripts. |
| `lib/library/stages.ts` | Etapa de la biblioteca según el nodo que ComfyUI está ejecutando (títulos y clases de los workflows heredados). |
| `lib/library/user-data.ts` | Qué pasa con los datos de una cuenta eliminada (DELETE /api/users/[id]?archivos=borrar/conservar). Ver docs/DISENO_MULTIUSUARIO.md, «Notas de implementación (fase 4)». |
| `lib/library/watcher.ts` | Un vigilante por generación en curso, en el servidor (no depende de que la página esté abierta). |
| `lib/licensing.ts` | Archivo de ts |
| `lib/model.ts` | Base model, LoRAs and steps, shared by every swap and edit workflow. Each export has one "H3 Diffusion Model" UNETLoader feeding one "DMAD LoRA" LoraLoaderModelOnly; the LoRA list replaces that node with a chain (or remo |
| `lib/models/catalog.json` | Configuración/datos JSON |
| `lib/models/compat.ts` | Compatibilidad de un modelo con el equipo, selección automática y avisos de memoria. |
| `lib/models/context.ts` | Contexto compartido del administrador de modelos (singleton en globalThis, sobrevive a la recarga en caliente). |
| `lib/models/downloader.ts` | Gestor de descargas de modelos (proceso del servidor, singleton en globalThis; ver context.ts). Una descarga activa a la vez (cola FIFO). Cada archivo se baja a <ruta>.part con reanudación por Range, SHA-256 incremental |
| `lib/models/env.ts` | Entorno del administrador de modelos: rutas, ajustes, hardware, catálogo y utilidades de archivos. Todo lo que toca el sistema (carpetas, región, hardware, statfs, política de hosts) se puede sustituir en las pruebas. |
| `lib/models/hashes.ts` | Caché de sumas SHA-256 en <dataDir>/db/hashes.json, indexada por ruta + tamaño + fecha de modificación. |
| `lib/models/hf-token.ts` | Token de acceso de Hugging Face: se guarda solo en local (<dataDir>/db/secrets.json, permisos 0600) y no se devuelve nunca por la API. |
| `lib/models/service.ts` | Capa de servicio de las rutas /api/catalog y /api/downloads. |
| `lib/models/state.ts` | Estado de instalación de cada modelo, verificación, reparación y desinstalación. |
| `lib/montage.ts` | Montage: for edited clips where people take turns within one shot. workflows/montage.api.json tracks every person over the whole video, labels each appearance with a photo and makes the video as one chain, with one H3 pa |
| `lib/object.ts` | Object swap: change, remove or re-set the things SAM tracks, keeping the rest of the shot. workflows/object.api.json is exported (workflows/build/oneclick_object_build.js) in change mode with a picture; each request prun |
| `lib/picture.ts` | Archivo de ts |
| `lib/progress.ts` | Archivo de ts |
| `lib/queue/limits.ts` | Límites para invitados (fase 7), en settings.guestLimits. La administración no tiene límites. Se comprueban al crear, repetir y detectar personas (solo el número de trabajos en la cola en este último caso). Además (revis |
| `lib/queue/order.ts` | Orden de turnos de la cola (fase 6) y estimación de la espera. Funciones puras: el planificador (lib/queue/scheduler.ts) y GET /api/queue usan exactamente el mismo orden. |
| `lib/queue/scheduler.ts` | Cola por turnos de las herramientas nuevas (fase 6). Ver docs/DISENO_MULTIUSUARIO.md, «Cola por turnos y límites». - Un único trabajo activo a la vez contra ComfyUI: un solo bucle (`drain`) por proceso, guardado en globa |
| `lib/settings.ts` | Solo lo que el usuario cambia se guarda; dataDir, externalApis y las carpetas por defecto se derivan al leer. |
| `lib/setup.ts` | Archivo de ts |
| `lib/simple.ts` | Simple motion transfer: one character replaces the main person in the video. workflows/simple.api.json (the swap) and workflows/mask.api.json (the mask check) are exported with the hat fix (and the swap with No lip-sync) |
| `lib/store/index.ts` | Almacén JSON local: un archivo por colección en <dataDir>/db/<nombre>.json, escrito de forma atómica (archivo temporal más rename) y serializado con una cola por colección. Solo módulos nativos de Node. |
| `lib/system/commands.ts` | Ejecuta un programa con tiempo límite; null si no existe, falla o no responde. |
| `lib/system/hardware.ts` | Archivo de ts |
| `lib/system/usage.ts` | Archivo de ts |
| `lib/tools.ts` | Archivo de ts |
| `lib/tools/aux-graphs.ts` | Grafos auxiliares pequeños: traducir la instrucción al inglés (Qwen local) y detectar personas en un vídeo (SAM 3.1). Se construyen con nodos core ya usados en las plantillas oficiales y en workflows/picture. |
| `lib/tools/bindings.ts` | Enlace de cada herramienta con su plantilla oficial (workflows/tools/*.api.json): funciones puras que copian el grafo y fijan archivos, textos, tamaño, duración, semilla, lote y guardado. Solo hay enlace para las plantil |
| `lib/tools/client.ts` | Cliente directo de ComfyUI (sin el proxy heredado): subida de archivos, cola, progreso real por WebSocket, cancelación, historial y descarga de resultados. |
| `lib/tools/graph.ts` | Utilidades puras para manipular grafos de ComfyUI en formato API (los de workflows/tools/*.api.json). Nada de aquí habla con ComfyUI: solo copia y modifica objetos. |
| `lib/tools/image-size.ts` | Ancho y alto de una imagen PNG, JPEG o WebP leyendo solo su cabecera. |
| `lib/tools/media.ts` | Lectura mínima de medios sin dependencias: cabecera de MP4/MOV (fotogramas, fps, tamaño) y decodificación de PNG de 8 bits (para medir las máscaras que guarda ComfyUI). Si un archivo no se entiende, se devuelve null. |
| `lib/tools/requests.ts` | Peticiones de la interfaz para las herramientas nuevas: comprobar antes de generar, crear (multipart), repetir y detectar personas. Resuelve el modelo (perfil o elección manual), la región, la memoria y la traducción. |
| `lib/tools/runner.ts` | Ejecuta las generaciones de las herramientas nuevas contra ComfyUI y guarda el resultado en la biblioteca. Etapas y progreso salen de los mensajes reales de ComfyUI; nada se simula. |
| `lib/tools/samples.ts` | Entradas de ejemplo para cada pareja herramienta–modelo enlazada. Las usan las pruebas y tools/workflows/bind_samples.ts (que genera los grafos enlazados que GitHub Actions envía a un ComfyUI real). |
| `lib/tools/sizes.ts` | Tamaños y duraciones válidos para cada modelo. Funciones puras. |
| `lib/user-presets.ts` | Configuraciones con nombre por usuario (fase 5, docs/DISENO_MULTIUSUARIO.md). Guardan parámetros técnicos y el modelo elegido; nunca archivos de entrada. El prompt solo si quien guarda lo incluye en `params`. |
| `LICENSE` | Archivo de texto |
| `MAPA_PROYECTO.md` | Documento: MAPA DEL PROYECTO — Nexusjutsu |
| `next-env.d.ts` | <reference types="next" /> <reference types="next/image-types/global" /> |
| `next.config.ts` | Next reads this config before it starts telemetry, so this turns telemetry off for every npm script on any OS (a `NEXT_TELEMETRY_DISABLED=1 next ...` script prefix would fail in Windows cmd). |
| `package-lock.json` | Configuración/datos JSON |
| `package.json` | Configuración/datos JSON |
| `patch_proxy.py` | Script Python |
| `patches/solarrenderer-long-clips.patch` | - a/comfyui/nodes.py |
| `proxy.ts` | Next 16 ejecuta Proxy en el runtime de Node.js (no edge), así que aquí se valida la sesión de verdad con el mismo almacén JSON (node:fs) que las rutas: no basta con ver que hay una cookie. Las colas del almacén y los fal |
| `public/brand/nexusjutsu-mark.svg` | Imagen / recurso gráfico |
| `public/demo/bienvenida-montanas.webp` | Imagen / recurso gráfico |
| `public/demo/cine-proyector.webp` | Imagen / recurso gráfico |
| `public/demo/CREDITOS.md` | Documento: Créditos de las imágenes ilustrativas |
| `public/demo/editar-claqueta.webp` | Imagen / recurso gráfico |
| `public/demo/editar-moda.webp` | Imagen / recurso gráfico |
| `public/demo/escenario-nubes.webp` | Imagen / recurso gráfico |
| `public/demo/imagen-via-lactea.webp` | Imagen / recurso gráfico |
| `public/demo/movimiento-bailarina.webp` | Imagen / recurso gráfico |
| `public/demo/movimiento-breakdance.webp` | Imagen / recurso gráfico |
| `public/demo/personaje-retrato.webp` | Imagen / recurso gráfico |
| `public/demo/sustitucion-retrato.webp` | Imagen / recurso gráfico |
| `public/demo/transformacion-neon.webp` | Imagen / recurso gráfico |
| `public/demo/video-calle-neon.webp` | Imagen / recurso gráfico |
| `public/demo/video-cine-neon.webp` | Imagen / recurso gráfico |
| `public/relight/blinds.webp` | Imagen / recurso gráfico |
| `public/relight/blue_night.webp` | Imagen / recurso gráfico |
| `public/relight/camera_flash.webp` | Imagen / recurso gráfico |
| `public/relight/cold_beam.webp` | Imagen / recurso gráfico |
| `public/relight/cyan_orb.webp` | Imagen / recurso gráfico |
| `public/relight/evening_lamp.webp` | Imagen / recurso gráfico |
| `public/relight/firelight.webp` | Imagen / recurso gráfico |
| `public/relight/golden_halo.webp` | Imagen / recurso gráfico |
| `public/relight/lime_purple.webp` | Imagen / recurso gráfico |
| `public/relight/magenta_club.webp` | Imagen / recurso gráfico |
| `public/relight/phone_glow.webp` | Imagen / recurso gráfico |
| `public/relight/red_blue_gels.webp` | Imagen / recurso gráfico |
| `public/relight/red_room.webp` | Imagen / recurso gráfico |
| `public/relight/rim_backlight.webp` | Imagen / recurso gráfico |
| `public/relight/sunset_window.webp` | Imagen / recurso gráfico |
| `public/relight/teal_lasers.webp` | Imagen / recurso gráfico |
| `public/relight/toxic_green.webp` | Imagen / recurso gráfico |
| `README.md` | Documento: Nexusjutsu |
| `RELEVO.md` | Documento: RELEVO — estado para la próxima sesión |
| `remotion/package-lock.json` | Datos/configuración JSON |
| `remotion/package.json` | Datos/configuración JSON |
| `remotion/README.md` | Remotion en Nexusjutsu (proyecto aislado) |
| `remotion/src/Fondo.tsx` | Fondo animado común de las composiciones de Remotion |
| `remotion/src/HistoriaDoodle.tsx` | «Doodle 2D»: dibuja con Remotion exactamente el mismo SVG que usa el render con ffmpeg (un solo dibujo, dos motores). |
| `remotion/src/index.ts` | Punto de entrada de Remotion: registra la raíz de composiciones |
| `remotion/src/Raiz.tsx` | Dimensiones, fps y duración salen de las props (calculateMetadata): el adaptador las fija según el formato pedido. |
| `remotion/src/SecuenciaFotos.tsx` | Secuencia de fotos con Ken Burns, fundidos y subtítulos. Mismo reparto de tiempos que el render ffmpeg: la escena i empieza en |
| `remotion/src/TarjetaPublicitaria.tsx` | Tarjeta publicitaria por capas: marca, producto, oferta, precio (con el anterior tachado) y llamada a la acción. |
| `remotion/src/tipos.ts` | Props de las composiciones. El adaptador de Nexusjutsu (lib/lab/motion/remotion/props.ts) valida el MISMO contrato |
| `remotion/src/TituloTipografico.tsx` | Tipografía cinética: cada palabra entra con un resorte, se mantiene y sale con fundido; al compás de `bpm`. |
| `remotion/tsconfig.json` | Datos/configuración JSON |
| `scripts/auditoria/Auditar-Nexusjutsu.ps1` | Envoltorio FINO (solo traduce parámetros) del ejecutor único de auditoría local de Nexusjutsu. Windows 11 / PowerShell: |
| `scripts/auditoria/auditar.mjs` | EJECUTOR ÚNICO de la auditoría local de Nexusjutsu (Windows). Núcleo Node del comando `scripts\auditoria\Auditar-Nexusjutsu.ps1`. |
| `scripts/auditoria/generar-workflows.mjs` | Genera los workflows `<id>.api.json` de la auditoría de modelos (imagen por arquitectura + plantillas GENJUTSU) en una carpeta. |
| `scripts/auditoria/interfaz.ts` | Auditoría automatizada de TODA la interfaz del laboratorio (Nexusjutsu · punto 15 del encargo del usuario). |
| `scripts/auditoria/modelos.mjs` | Auditoría de modelos de Nexusjutsu (Bloque M): multidisco sin copiar, motor reanudable de pruebas, clasificación, NO_UTIL_NEXUSJUTSU y |
| `scripts/continuidad/comparar-zip.mjs` | Inventario de diferencias entre este repositorio y un proyecto extraído de un ZIP. |
| `scripts/continuidad/inicio.mjs` | Resumen de arranque de sesión (lo invoca el hook SessionStart de .claude/settings.json). |
| `scripts/continuidad/registro.mjs` | Registro de archivos de Nexusjutsu: docs/continuidad/REGISTRO_ARCHIVOS.md (una fila por archivo versionado, |
| `scripts/continuidad/respaldo.mjs` | Punto de recuperación descargable y verificado de Nexusjutsu (regla R9). |
| `scripts/continuidad/verificar.mjs` | Verificación del sistema de continuidad de Nexusjutsu. |
| `scripts/demo/documento.ts` | Generador de docs/lab/demo/DEMO.md a partir de lo que MIDIÓ scripts/demo/recorrido.ts (indice.json). Texto explicativo fijo (motores, |
| `scripts/demo/recorrido.ts` | Demostración visual de la app de laboratorio (Nexusjutsu): recorre las pantallas en Chromium real (Playwright), captura JPEG |
| `scripts/pruebas-pc/Ejecutar-PruebasPC.ps1` | Envoltorio PowerShell de las pruebas locales del PC (Windows 11). Ejecutar desde cualquier carpeta: |
| `scripts/pruebas-pc/ejecutar.mjs` | Pruebas locales del PC (punto 4): un comando, informe JSON + Markdown honesto. |
| `start_nexusjutsu.bat` | Script de Windows |
| `test/advanced.test.ts` | Archivo de ts |
| `test/auth-routes.test.ts` | Archivo de ts |
| `test/auth-sessions.test.ts` | Archivo de ts |
| `test/auth-users.test.ts` | Archivo de ts |
| `test/catalog.test.ts` | Archivo de ts |
| `test/characters.test.ts` | Archivo de ts |
| `test/color.test.ts` | Archivo de ts |
| `test/descargas-unificado.test.ts` | Pruebas del NÚCLEO ÚNICO de descargas (lib/descargas/nucleo.ts) con sus dos fachadas: el DownloadManager del catálogo de modelos y el |
| `test/electron-desinstalacion.test.ts` | Análisis ESTÁTICO de build/installer.nsh (instalador y desinstalador NSIS). NSIS y Windows no se pueden ejecutar aquí: estas |
| `test/electron-seguridad.test.ts` | electron/ es CommonJS (electron/package.json), así que Node no puede importar el .ts con sintaxis ESM directamente: se quitan los tipos y se carga como módulo ESM desde una URL data: (solo importa módulos node:*). |
| `test/engine-fake.mjs` | Proceso falso que imita a ComfyUI (GET /system_stats) o al proxy (GET /api/v2/health) para probar el supervisor. Uso: node engine-fake.mjs --port N --role comfy/proxy [--mode ok/crash-once/crash-always/never-ready/hang] |
| `test/engine-install.test.ts` | Archivo de ts |
| `test/engine-status.test.ts` | Archivo de ts |
| `test/engine-supervisor.test.ts` | Archivo de ts |
| `test/face.test.ts` | Archivo de ts |
| `test/fake-comfy.ts` | ComfyUI simulado para las pruebas: HTTP (upload, prompt, history, queue, interrupt, view, free) y un WebSocket mínimo escrito con node:http y node:crypto (el módulo ws no está disponible). Solo para pruebas. |
| `test/fixtures/catalog.fixture.json` | Configuración/datos JSON |
| `test/generations.test.ts` | Archivo de ts |
| `test/guest-limits.test.ts` | Fase 7: límites para invitados (trabajos en la cola, duración, lado largo y pasos). La administración no tiene límites. |
| `test/http.test.ts` | Archivo de ts |
| `test/jobs.test.ts` | next/server has no exports map, so Node's ESM resolver needs the file name. |
| `test/lab/acceso.test.ts` | Archivo de ts |
| `test/lab/anatomia-avisos.test.ts` | Pruebas HTTP REALES (servidor, disco, ffmpeg) del AVISO de anatomía: cuando no hay mapeo anatómico compatible se conserva el modo de |
| `test/lab/anatomia-etapas-cableado.test.ts` | Cableado T29: la anatomía (ave/serpentiforme/otro, mapeo explícito) llega a extraccion_pose y a la petición del trabajo. |
| `test/lab/anatomia-pantalla.test.ts` | Pruebas HTTP REALES (servidor, disco, ffmpeg) del selector de anatomía y del editor de correspondencias de GENJUTSU. |
| `test/lab/anatomia-topologias.test.ts` | Pruebas de lib/lab/genjutsu/anatomia/topologias.ts y plan-etapas.ts. SIMULADO/puro: no hay detectores ni GPU. |
| `test/lab/anatomia-transferencia.test.ts` | Pruebas de lib/lab/genjutsu/anatomia/transferencia.ts: compatibilidad, rechazo de mapeos implícitos y mapeo explícito. |
| `test/lab/app-archivo.test.ts` | servirArchivo (lib/lab/app/nucleo/archivo.ts): Range y envío en flujo. REAL: disco y HTTP real en 127.0.0.1. |
| `test/lab/app-biblioteca.test.ts` | Pruebas de «Mis generaciones/personajes/proyectos» y «Cola» sobre servicios REALES en disco y servidor HTTP REAL en 127.0.0.1. El ejecutor "prueba" es un doble (SIMULADO) que escribe un PNG REAL; no usa GPU ni ComfyUI. |
| `test/lab/app-calidad.test.ts` | [real: ffmpeg] Informe automático de calidad de la aplicación sobre vídeos reales generados con lavfi. |
| `test/lab/app-comfy.test.ts` | Pruebas SIMULADAS del adaptador ComfyUI: un servidor ComfyUI FALSO en 127.0.0.1 (node:http). No prueban contra un ComfyUI real. |
| `test/lab/app-genjutsu-etapas.test.ts` | Pruebas de etapas.json de GENJUTSU (plan, no ejecución). REAL: escritura en disco; SIMULADO: no hay GPU ni modelos. |
| `test/lab/app-genjutsu.test.ts` | Pruebas de GENJUTSU CONTROL (aplicación de laboratorio). REAL = servidor HTTP, disco, persistencia y ffmpeg reales; SIMULADO = el resultado de la IA (clip de prueba/render) se marca como completado a mano: ComfyUI y mode |
| `test/lab/app-imagen-ejecutores.test.ts` | Ejecutores de imagen de la aplicación de laboratorio. REAL = ffmpeg/ffprobe y disco reales; SIMULADO = cliente ComfyUI falso (no hay GPU ni modelos aquí): solo comprueban el grafo enviado y el manejo de las salidas. |
| `test/lab/app-imagen-referencias.test.ts` | Referencias @n en «Crear imagen»: catálogo de técnicas leído del /object_info y nodos IP-Adapter en el grafo. SIMULADO: el esquema imita el de ComfyUI con ComfyUI_IPAdapter_plus instalado y el cliente ComfyUI es falso (n |
| `test/lab/app-imagen.test.ts` | Pantallas Crear/Editar imagen sobre servidor HTTP REAL en 127.0.0.1 y servicios reales en carpeta temporal. REAL = ffmpeg y disco reales (la cola ejecuta "editar-imagen" de verdad); sin ComfyUI aquí, lo de IA se comprueb |
| `test/lab/app-modelos.test.ts` | Pruebas de /modelos (REAL en disco): archivos .safetensors/.gguf/.ckpt creados en una carpeta temporal, escaneo real, hash real en segundo plano, duplicados, rechazo de pickle, activar, reinicio y permisos (invitado → 40 |
| `test/lab/app-motion.test.ts` | Motion Graphics de la aplicación de laboratorio. REAL = ffmpeg/ffprobe y disco reales (sin GPU); SIMULADO = dobles. Servidor HTTP real en 127.0.0.1:0, cola persistente real, ejecutores reales de lib/lab/app/ejecutores/mo |
| `test/lab/app-navegador.test.ts` | Verificación VISUAL REAL de la aplicación de laboratorio en Chromium (Playwright preinstalado en el entorno de la nube; si no está, la prueba se OMITE y lo dice). Recorre todas las pantallas como administración y como in |
| `test/lab/app-nucleo.test.ts` | Pruebas de la base de la aplicación de laboratorio: almacén en disco (REAL), sesiones (REAL, scrypt), cola persistente con reinicio (REAL en disco; ejecutor de prueba que escribe un archivo) y reglas HTTP comunes (servid |
| `test/lab/app-plantillas.test.ts` | Workflows de la Biblioteca como plantilla para «editar-video-ia» y GENJUTSU (lib/lab/app/ejecutores/plantillas.ts). REAL: relleno de marcadores, ffmpeg (tramo de vídeo y máscara), disco, biblioteca de workflows y búsqued |
| `test/lab/app-prompts.test.ts` | Pruebas de la pantalla «Creación de prompts». HTTP REAL (servidor del laboratorio en 127.0.0.1 con servicios sobre carpeta temporal y disco real); el modelo de lenguaje y ComfyUI son SIMULADOS por un servidor falso OpenA |
| `test/lab/app-recursos.test.ts` | [simulado] Guardián de recursos conectado a la cola: nvidia-smi, statfs y reloj falsos (sin GPU real). |
| `test/lab/app-sistema.test.ts` | Pruebas de las pantallas Inicio, Configuración, Usuarios y Recursos (servicios reales sobre carpeta temporal y servidor HTTP real en 127.0.0.1; el motor usa dobles que fallan -> SIMULADO: no hay ComfyUI/GPU/ffmpeg). |
| `test/lab/app-video.test.ts` | Pruebas de «Crear video» y «Editar video» de la aplicación de laboratorio. REAL = ffmpeg/ffprobe, disco y servidor HTTP reales en 127.0.0.1; ComfyUI NO existe aquí (las rutas de IA se prueban solo en su camino «pendiente |
| `test/lab/app-workflows.test.ts` | Pruebas de /workflows. REAL: servicios y servidor sobre disco temporal, HTTP real, reinicio. SIMULADO: el /object_info de ComfyUI es un servidor local falso (no hay ComfyUI, GPU ni modelos). |
| `test/lab/asistente-adjuntos.test.ts` | Pruebas de formatos y análisis local de adjuntos del asistente. REAL: ffmpeg/ffprobe/pdftotext del sistema, archivos generados |
| `test/lab/asistente-api.test.ts` | Pruebas de la API JSON del asistente ampliado con HTTP REAL (servidor del laboratorio en 127.0.0.1, servicios sobre carpeta temporal y |
| `test/lab/asistente-ayudas-memoria.ts` | Ayudas de las pruebas de memoria, conocimiento, experiencias y herramientas del asistente (no es una prueba). |
| `test/lab/asistente-ayudas.ts` | Ayudas de las pruebas del asistente ampliado (no es una prueba): constructores de archivos mínimos REALES (PNG, PDF, DOCX, XLSX, |
| `test/lab/asistente-conocimiento.test.ts` | Biblioteca de conocimiento (RAG local) del asistente: fragmentado, BM25 en español, embeddings locales de Ollama (detección por /api/tags, |
| `test/lab/asistente-diagnostico.test.ts` | Bloque E · diagnóstico de dependencias (GET /api/asistente/estado → dependencias) y herramienta explicarError. REAL: funciones puras, HTTP del |
| `test/lab/asistente-espera-navegador.test.ts` | «Esperando recursos…» en Chromium REAL (Playwright; si no está, la prueba se OMITE y lo dice): con una generación activa el chat flotante |
| `test/lab/asistente-experiencias.test.ts` | Experiencias del asistente con trabajos REALES de la cola (ejecutor simulado), HTTP real y almacén en disco: se registra lo MEDIDO |
| `test/lab/asistente-funciones.test.ts` | Pruebas de las funciones del asistente. SIMULADAS: el «modelo» es un guion; los validadores son los REALES de la app. |
| `test/lab/asistente-herramientas.test.ts` | Herramientas y «skills» del asistente (buscarConocimiento, buscarMemoria, experienciasSimilares, recomendarModelos, consultarSkill, |
| `test/lab/asistente-memoria.test.ts` | Memoria persistente del asistente por usuario, con HTTP REAL (servidor del laboratorio en 127.0.0.1), almacén REAL en disco y un |
| `test/lab/asistente-ollama.test.ts` | Pruebas del cliente Ollama y su gancho de liberación. SIMULADAS: el «Ollama» es un servidor node:http falso en 127.0.0.1; |
| `test/lab/asistente-reranker.test.ts` | Bloque E · reranker opcional del RAG. REAL: crearReranker, crearProveedorEmbeddings, crearConocimiento (BM25+RRF) con índice en disco temporal. |
| `test/lab/asistente-secuencia.test.ts` | Bloque E · planificarSecuencia + destinos de los borradores. REAL: validación, reglas de planificación, motor del asistente, HTTP del laboratorio, |
| `test/lab/auditoria-ejecutor.test.ts` | Ejecutor de la auditoría local (scripts/auditoria/auditar.mjs + lib/lab/pruebas-pc/orquestador.ts) en Linux. |
| `test/lab/auditoria-interfaz.test.ts` | Auditoría automatizada de TODA la interfaz del laboratorio (punto 15 del encargo del usuario: «cada pantalla, botón y conexión»). |
| `test/lab/auditoria-modelos-ayuda.ts` | Ayudas de las pruebas de la auditoría de modelos: árboles de archivos SINTÉTICOS reales (safetensors con cabecera válida, GGUF mínimo, |
| `test/lab/auditoria-modelos-motor.test.ts` | Auditoría de modelos (Bloque M) — motor reanudable, huella, ejecutores de ComfyUI y Ollama contra servidores FALSOS, métricas y |
| `test/lab/auditoria-modelos-no-util.test.ts` | Auditoría de modelos (Bloque M) — clasificación con reglas explícitas, NO_UTIL_NEXUSJUTSU (plan/aplicar/restaurar, byte a byte), |
| `test/lab/auditoria-modelos-seguridad.test.ts` | Bloque F1 — hallazgos de la revisión independiente: la consolidación nunca aparta originales por defecto, cortes entre rename y |
| `test/lab/auditoria-modelos.test.ts` | Auditoría de modelos (Bloque M) — inventario multiubicación, integridad, duplicados por etapas, registro, dependencias y rutas de motores. |
| `test/lab/ayudantes/esperar.ts` | Ayudante de pruebas `esperarCondicion`: espera por condición (no por tiempo fijo) para evitar carreras bajo carga; el límite solo es red de seguridad. |
| `test/lab/ayudantes/secuencia-fake.ts` | Ayudante de las pruebas de «Secuencia cinematográfica»: ComfyUI FALSO (registra cada grafo, mide la concurrencia y devuelve PNG distintos) |
| `test/lab/benchmark-esquema-comparar.test.ts` | Pruebas SIMULADAS: los datos de ejecución son inventados para la prueba (no son mediciones reales). |
| `test/lab/benchmark-plan-almacen.test.ts` | Pruebas SIMULADAS del plan (estimaciones heurísticas) y del almacén (E/S real en un directorio temporal). |
| `test/lab/biblioteca.test.ts` | Pruebas simuladas (datos en memoria, sin GPU ni disco real) de la biblioteca central de recursos. |
| `test/lab/buscador-analizadores.test.ts` | Analizadores del buscador, clasificación de licencias y base compatible. Las respuestas de ejemplo son «FORMATO SUPUESTO» |
| `test/lab/buscador-contratos.test.ts` | Pruebas de contrato del buscador: fixtures «según documentación» (estructura de fuentes oficiales; valores inventados, NO capturados) |
| `test/lab/buscador-http.test.ts` | Pantalla /buscar-recursos por HTTP real en 127.0.0.1 con `fetch` simulado hacia los proveedores (ninguna llamada a internet). |
| `test/lab/buscador-servicio.test.ts` | Servicio del buscador con `fetch` simulado (ninguna llamada real a internet): privacidad, proveedores apagados, límites, |
| `test/lab/buscador-vivo.test.ts` | Comprobación EN VIVO opcional (desactivada por defecto). Solo peticiones GET anónimas, sin token ni datos del usuario, con una consulta |
| `test/lab/cableado-estrategia.test.ts` | Cableado final de la estrategia de memoria (Prioridad 4): ejecutores de vídeo e imagen -> clienteComfy -> estrategia-memoria.json. |
| `test/lab/cableado-etapas.test.ts` | Cableado final de las etapas de GENJUTSU y de la carpeta del trabajo (Prioridad 4): ejecutores/video.ts -> ejecutarEtapasGenjutsu, |
| `test/lab/calidad-evaluar.test.ts` | Pruebas SIMULADAS: métricas construidas a mano; umbrales iniciales sin calibrar. |
| `test/lab/calidad-ffmpeg-real.test.ts` | Prueba de integración REAL con ffmpeg (se salta si no está instalado). Cubre negro y congelado. |
| `test/lab/calidad-metricas.test.ts` | Pruebas SIMULADAS: textos de ejemplo de la salida de ffmpeg; no ejecutan ffmpeg (salvo calidad-ffmpeg-real). |
| `test/lab/calidad-reintentos-decision.test.ts` | [real: ffmpeg] Informe de calidad con decisión, criterios, intentos y reintento selectivo (Prioridad 6). |
| `test/lab/calidad-reintentos-pantalla.test.ts` | [real: ffmpeg + servidor HTTP en 127.0.0.1] La tarjeta de la cola muestra decisión, criterios no evaluados y mejor intento, |
| `test/lab/calidad-reintentos.test.ts` | Pruebas SIMULADAS de la política de reintentos (pura). |
| `test/lab/canalizacion-real.test.ts` | Canalización con adaptadores reales. Etiquetas: REAL = ffmpeg/ffprobe de verdad sobre un clip sintético; SIMULADO = servidor HTTP FALSO |
| `test/lab/carpetas-conocidas-descargas.test.ts` | Pruebas de la carpeta D:\descargas_nexusjutsu entre las carpetas conocidas de modelos (decisión del usuario, 2026-12-04). |
| `test/lab/carpetas-entrada-nodos.test.ts` | Carpetas vigiladas → ENTRADA REAL de flujos y trabajos de edición. Disco real, cola real, ffmpeg/ffprobe reales (sin GPU ni IA). |
| `test/lab/carpetas-vigiladas-pantalla.test.ts` | Pantalla «Carpetas vigiladas»: servidor HTTP real en 127.0.0.1:0, almacén JSON y carpetas reales en disco temporal. |
| `test/lab/carpetas-vigiladas.test.ts` | Carpetas vigiladas — pruebas con DISCO REAL (carpetas temporales), almacén JSON real y la cola real con un ejecutor de prueba. |
| `test/lab/chat-flotante-detener.test.ts` | Botón «Detener» del chat flotante en Chromium REAL (Playwright; si no está, la prueba se OMITE y lo dice). Servidor del laboratorio REAL con servicios |
| `test/lab/chat-flotante-navegador.test.ts` | Chat flotante del asistente en Chromium REAL (Playwright preinstalado; si no está, la prueba se OMITE y lo dice). |
| `test/lab/cola-arbitro.test.ts` | [SIMULADO] Cola de la app + árbitro entre motores + recuperación tras falta de memoria. |
| `test/lab/cola-motor-liberacion.test.ts` | [SIMULADO] M1 de la revisión independiente: la liberación «antes de pesado» entre motores SÍ se dispara desde la cola real. |
| `test/lab/comfy-estrategia.test.ts` | Estrategia de memoria aplicada al grafo de ComfyUI. SIMULADO: servidor HTTP FALSO en 127.0.0.1 (no hay ComfyUI real aquí). |
| `test/lab/compartir-biblioteca.test.ts` | Pruebas SIMULADAS (almacenes en memoria) del servicio de biblioteca compartida (Fase 14b): flujos, fugas y cortes de persistencia. |
| `test/lab/compartir-permisos.test.ts` | Archivo de ts |
| `test/lab/continuidad.test.ts` | Pruebas de continuidad entre fragmentos: unitarias puras (simuladas) y REALES con ffmpeg en CPU sobre vídeos sintéticos (testsrc2 + salto de brillo artificial). NO prueban calidad con modelos reales. |
| `test/lab/controles-conectados.test.ts` | Auditoría automática de controles: cada <form action>, <a href> interno y data-turno de TODAS las pantallas del menú |
| `test/lab/crear-video-escenas.test.ts` | «Crear video»: 5 escenas por defecto, ampliable hasta 12, con validación en el servidor (13 se rechaza). |
| `test/lab/descargas-gestor.test.ts` | Pruebas REALES del gestor de descargas (lib/lab/modelos/gestor-descargas.ts) contra un servidor HTTP local en 127.0.0.1 |
| `test/lab/descargas-pantalla.test.ts` | Pruebas de la pantalla «Modelos y LoRA → Descargas» (/modelos/descargas) con servicios reales y un servidor HTTP local (127.0.0.1): |
| `test/lab/diseno-navegador.test.ts` | Verificación REAL en navegador (Chromium con Playwright) de la demo del nuevo diseño. Si Playwright o Chromium no están disponibles (p. ej. en el PC), la prueba se OMITE y lo dice; no se da por buena. |
| `test/lab/diseno.test.ts` | Pruebas del nuevo diseño: renderizado en servidor (react-dom/server) y reductores puros. Datos de ejemplo. |
| `test/lab/edicion-genjutsu-control.test.ts` | Archivo de ts |
| `test/lab/edicion-genjutsu.test.ts` | Archivo de ts |
| `test/lab/edicion-imagen-crear.test.ts` | Archivo de ts |
| `test/lab/edicion-imagen-editar.test.ts` | Archivo de ts |
| `test/lab/edicion-imagen-ffmpeg.test.ts` | REAL con ffmpeg/ffprobe en CPU. Sin modelos ni GPU: la «edición» es un filtro de color, no un modelo de difusión. |
| `test/lab/edicion-imagen.test.ts` | Archivo de ts |
| `test/lab/edicion-inteligente-app.test.ts` | Integración en la app (ejecutor «editar-video» + pantalla). REAL = servidor HTTP en 127.0.0.1, cola, disco y ffmpeg/ffprobe. |
| `test/lab/edicion-inteligente-modulo.test.ts` | Edición inteligente (Prioridad 8). REAL = ffmpeg/ffprobe instalados (vídeos lavfi generados al vuelo, medidos con ffprobe). |
| `test/lab/edicion-mascaras.test.ts` | Archivo de ts |
| `test/lab/edicion-regiones.test.ts` | Archivo de ts |
| `test/lab/edicion-video.test.ts` | Archivo de ts |
| `test/lab/editor-nodos-gestos.test.ts` | Editor visual de nodos — gestos, selección múltiple, rehacer, autoguardado y vistas PC/tablet/teléfono en CHROMIUM REAL. |
| `test/lab/editor-nodos-http.test.ts` | Editor visual de nodos — API HTTP REAL (servidor en 127.0.0.1:0, almacén JSON en disco temporal; sin ffmpeg: no se ejecuta nada). |
| `test/lab/editor-nodos-navegador.test.ts` | Editor visual de nodos — NAVEGADOR REAL (Chromium con Playwright preinstalado; si no está, la prueba se OMITE y lo dice). |
| `test/lab/editor-nodos-validador.test.ts` | Editor visual de nodos — validador del SERVIDOR (lib/lab/motion/flujos/editor.ts). PURO: sin red, sin disco, sin ffmpeg. |
| `test/lab/eliminar-usuario-motion.test.ts` | Baja de usuario y Motion Graphics: no quedan flujos ni biblioteca de motion del usuario eliminado; los de otros siguen. |
| `test/lab/eliminar-usuario-secuencias.test.ts` | Baja de usuario y Secuencia cinematográfica: «borrar» elimina sus secuencias; «reasignar» las pasa a la administración |
| `test/lab/etapas-10-11.test.ts` | Etapas 10 «fragmentos» y 11 «continuidad» de GENJUTSU. REAL: ffmpeg/ffprobe, manifiesto, sha256, reanudación y las etapas 13 y 16. |
| `test/lab/etapas-ejecutar.test.ts` | Ejecutor de etapas con manifiesto. REAL = ffmpeg/ffprobe de verdad (etapas 1, 6 y 16 de GENJUTSU); SIMULADO = manejadores falsos |
| `test/lab/etapas-invalidacion.test.ts` | Invalidación selectiva de etapas al reanudar (lib/lab/etapas/reanudar.ts + ejecutar.ts). |
| `test/lab/etapas.test.ts` | Pruebas simuladas (directorio temporal, motor doble) de la recuperación de etapas. No usan GPU ni ComfyUI. |
| `test/lab/firmas-familias.test.ts` | Bloque I — reconocimiento de familias de imagen por claves reales de tensores (ComfyUI d57b9d0, model_detection.py / sd.py). |
| `test/lab/fixtures/buscador/civitai-modelos.segun-documentacion.json` | Datos/configuración JSON |
| `test/lab/fixtures/buscador/comfy-nodos.segun-documentacion.json` | Datos/configuración JSON |
| `test/lab/fixtures/buscador/hf-detalle-blobs.segun-documentacion.json` | Datos/configuración JSON |
| `test/lab/fixtures/buscador/hf-lista.segun-documentacion.json` | Datos/configuración JSON |
| `test/lab/fixtures/buscador/LEEME.md` | Fixtures del buscador (contratos de API) |
| `test/lab/fixtures/object-info/comfyui-d57b9d0-imagen.json` | Datos/configuración JSON |
| `test/lab/genjutsu-esqueletos.test.ts` | Pruebas SIMULADAS de lib/lab/genjutsu/esqueletos.ts (puro; sin modelos de pose). |
| `test/lab/genjutsu-etapas-gpu.test.ts` | Etapas de GENJUTSU con ComfyUI (Bloque G): las 16 etapas de punta a punta contra un ComfyUI FALSO con ffmpeg REAL. |
| `test/lab/genjutsu-etapas.test.ts` | Pruebas SIMULADAS de lib/lab/genjutsu/etapas.ts (grafo de 16 etapas, claves e invalidación). No se ejecuta ningún motor. |
| `test/lab/genjutsu-pantalla-puntos.test.ts` | GENJUTSU CONTROL (bloque U1): puntos iniciales por personaje (clic sobre el primer fotograma), topología de pose del origen, |
| `test/lab/genjutsu-personajes.test.ts` | Pruebas SIMULADAS de lib/lab/genjutsu/personajes.ts (sin vídeo ni modelos). |
| `test/lab/genjutsu-plan-largo.test.ts` | Pruebas SIMULADAS de lib/lab/genjutsu/plan-largo.ts: aritmética de planificación y estado; no se genera vídeo. |
| `test/lab/genjutsu-seguimiento.test.ts` | Pruebas SIMULADAS de lib/lab/genjutsu/seguimiento.ts: detecciones sintéticas (no hay detector ni SAM 2 aquí). |
| `test/lab/gestor-recursos-app.test.ts` | [SIMULADO + servidor REAL en 127.0.0.1] Gestor de recursos integrado en los servicios y la cola de la aplicación de laboratorio. |
| `test/lab/gestor-recursos.test.ts` | [SIMULADO] Gestor de recursos de motores (lib/lab/recursos/motores.ts): motores falsos que registran cargas, liberaciones y |
| `test/lab/imagen-arquitecturas.test.ts` | Bloque I — modelos de imagen por arquitectura (Z-Image, FLUX.1/2, Qwen-Image/Edit, SDXL, SD1.5): perfiles, grafos por arquitectura, |
| `test/lab/importador.test.ts` | Pruebas del importador (Fase 6.1-6.3). Archivos SINTÉTICOS en directorios temporales: las cabeceras imitan claves representativas, no son modelos reales (resultados simulados). |
| `test/lab/integracion-funciones.test.ts` | Integración de funciones conectadas en servicios.ts: buscador de recursos → gestor de descargas, menú (Buscar recursos / Carpetas |
| `test/lab/interfaz-menu.test.ts` | Archivo de ts |
| `test/lab/largos.test.ts` | Fase 12. Pruebas puras/simuladas de planificación, calidades y reanudación + una prueba REAL con ffmpeg en CPU (12 s sintéticos). Los 5 minutos NO están verificados. |
| `test/lab/lightx2v-api.test.ts` | Bloque I — LightX2V: rutas y argumentos de arranque contrastados con ModelTC/LightX2V commit 0e5e721 (código leído, no ejecutado). |
| `test/lab/limpieza.test.ts` | Pruebas de mantenimiento/limpieza.ts sobre un ÁRBOL REAL en disco con todo lo protegido: solo cae lo permitido, nada fuera de las |
| `test/lab/modelos-ayuda.ts` | Ayudas SINTÉTICAS para las pruebas de lib/lab/modelos: crean archivos pequeños (o dispersos) en un directorio temporal. |
| `test/lab/modelos-cabeceras.test.ts` | Pruebas SINTÉTICAS de cabeceras.ts (archivos pequeños generados en un directorio temporal). |
| `test/lab/modelos-clasificar.test.ts` | Pruebas de clasificar.ts con cabeceras SINTÉTICAS (formas/nombres inventados según las firmas heurísticas documentadas). No prueban nada sobre archivos reales: las firmas deben verificarse con modelos del PC del usuario. |
| `test/lab/modelos-defectos-d1-d2.test.ts` | Defectos D1 (verificar con tamaño cambiado conservaba un SHA-256 antiguo) y D2 (carpetas conocidas existentes sin registrar). |
| `test/lab/modelos-hash.test.ts` | Pruebas de hash.ts con archivos sintéticos pequeños. |
| `test/lab/modelos-inventario.test.ts` | Pruebas de inventario.ts y carpetas-conocidas.ts con árboles SINTÉTICOS en un directorio temporal. |
| `test/lab/modelos-multicarpeta.test.ts` | Pruebas de la biblioteca universal de modelos (varias carpetas, clases, firmas, workflows, escaneo con límites) con |
| `test/lab/motion-doodle.test.ts` | «Doodle 2D» de Historias animadas. REAL: ffmpeg/librsvg, Remotion (si está instalado) y servidor HTTP con cola real. Puro: SVG, validación, guion. |
| `test/lab/motion-flujo-edicion.test.ts` | Edición de parámetros de nodo en Automatización (T14). PURO (lib/lab/motion/flujos/edicion.ts) + servidor HTTP REAL del laboratorio |
| `test/lab/motion-flujo-ejecutor.test.ts` | Ejecutor «motion-flujo». PURO (traducción) + REAL (servidor HTTP en 127.0.0.1:0, cola persistente en disco, ffmpeg/ffprobe reales, sin GPU). |
| `test/lab/motion-flujos-pantalla.test.ts` | Pantalla «Automatización» de Motion Graphics. REAL: servidor HTTP en 127.0.0.1:0 y almacén JSON en disco temporal. Sin ffmpeg (no se renderiza). |
| `test/lab/motion-flujos.test.ts` | Flujos de nodos de Motion Graphics (modelo puro). SIMULADO: no se ejecuta ningún nodo ni ffmpeg; solo planificación y datos. |
| `test/lab/motion-herramientas-render.test.ts` | Fase 13 (herramientas). Renders REALES con ffmpeg/ffprobe en CPU (vista previa, 3-4 s) de las tres herramientas. Se omiten con aviso si no hay ffmpeg o ninguna fuente. |
| `test/lab/motion-herramientas.test.ts` | Fase 13 (herramientas). Pruebas PURAS de contratos, presets, maquetación y argumentos ffmpeg (sin render). |
| `test/lab/motion.test.ts` | Fase 13. Pruebas puras (contrato, SRT/ASS) y una prueba REAL con ffmpeg en CPU (2 escenas x 2 s en 9:16). |
| `test/lab/motor-llm-colgado.test.ts` | Comprobación del motor con un servidor de chat local que acepta la conexión y nunca responde: `estado()` no debe colgarse |
| `test/lab/motores-canalizacion.test.ts` | Pruebas SIMULADAS de canalizaciones multimotor: ejecutores falsos, sin procesos ni GPU. |
| `test/lab/motores-cliente-rutas.test.ts` | [simulado] Endurecimiento del cliente LightX2V: campos de ruta (save_result_path/image_path) y arranque solo en loopback. |
| `test/lab/motores-cliente.test.ts` | Pruebas SIMULADAS del cliente LightX2V: fetch falso, no hay servidor real. |
| `test/lab/motores-declaracion.test.ts` | Pruebas SIMULADAS (sin hardware real) de declaración y catálogo de motores. |
| `test/lab/motores-historial.test.ts` | Pruebas SIMULADAS del historial de motores (datos sintéticos, sin ejecuciones reales). |
| `test/lab/motores-selector.test.ts` | Pruebas SIMULADAS del selector de motores (motores y contextos sintéticos, sin hardware real). |
| `test/lab/multidisco-app.test.ts` | Pruebas de la aplicación con varios discos (pantalla «Modelos y LoRA» → Ubicaciones, escaneo, desconexión, cola y ComfyUI). |
| `test/lab/multidisco-e2e.test.ts` | Prueba EXTREMO A EXTREMO del almacenamiento multidisco, por HTTP contra la aplicación real (crearServicios + crearAplicacion) y con |
| `test/lab/multidisco.test.ts` | Pruebas del almacenamiento MULTIDISCO (lib/lab/modelos/{ubicaciones,volumenes,estado-modelo,descargas,desconexion,compartir-motores,lora-base}.ts). |
| `test/lab/panel-recursos-navegador.test.ts` | Panel /recursos en Chromium REAL (Playwright preinstalado; si no está, se OMITE y lo dice): PC (1440) y teléfono (390×844) sin |
| `test/lab/panel-recursos.test.ts` | Panel /recursos y sección de recursos de /configuracion por HTTP REAL (servicios reales sobre carpeta temporal, servidor en |
| `test/lab/pc/asistente-real.test.ts` | Fase 7 de la auditoría local: el asistente contra un Ollama REAL (NX_OLLAMA_URL, por defecto 127.0.0.1:11434). Sin Ollama o sin el modelo |
| `test/lab/pc/ayudantes-pc.ts` | Ayudantes de las pruebas REALES del PC (test/lab/pc/*.test.ts). Las ejecuta la auditoría local (scripts/auditoria/auditar.mjs, fases 7-15) con |
| `test/lab/pc/genjutsu-real.test.ts` | Prueba REAL de las etapas de GENJUTSU con ComfyUI (PC con GPU, Windows; la ejecuta Codex). SOLO corre si NX_COMFY_URL está definida |
| `test/lab/pc/genjutsu-workflows.test.ts` | Fase 11 de la auditoría local: las plantillas de lib/lab/genjutsu/workflows frente al /object_info REAL de ComfyUI (nodos y paquetes instalados). |
| `test/lab/pc/imagen-arquitecturas.test.ts` | Fase 8 de la auditoría local: imagen por ARQUITECTURA contra el ComfyUI REAL (NX_COMFY_URL). Para cada arquitectura con plantilla |
| `test/lab/pc/interfaz-real.test.ts` | Fase 14: pantallas clave en PC, tablet y teléfono con Chromium real (Playwright) sobre la app real en 127.0.0.1: sin desborde horizontal ni errores de consola. |
| `test/lab/pc/motion-real.test.ts` | Fase 12: Motion graphics / Doodle 2D por la app real en 127.0.0.1 (plan, fotograma y render con ffmpeg/librsvg; no necesita ComfyUI). |
| `test/lab/pc/recuperacion-real.test.ts` | Fase 15: recuperación. (1) la app se reinicia a mitad de un trabajo y la cola lo reanuda (disco REAL, app real en 127.0.0.1); |
| `test/lab/pc/recursos-real.test.ts` | Fase 13: liberación REAL de VRAM medida con nvidia-smi y gestor de recursos con inactividad corta (app real en 127.0.0.1 + ComfyUI real). |
| `test/lab/pc/secuencia-real.test.ts` | Fase 9: secuencia cinematográfica REAL (7 imágenes → mejora a Ultra → secuencia-video) por la app de laboratorio en 127.0.0.1 con ComfyUI real. |
| `test/lab/pc/servicios-falsos.ts` | Servicios FALSOS en 127.0.0.1 para probar el ejecutor de la auditoría en Linux (ComfyUI, Ollama y LightX2V mínimos + nvidia-smi falso). |
| `test/lab/pc/video-real.test.ts` | Fase 10: vídeo por la app real en 127.0.0.1 con ComfyUI REAL (datos de prueba con ffmpeg). Elige los modelos de vídeo realmente instalados |
| `test/lab/perfiles-hardware.test.ts` | Pruebas del perfil del hardware real (perfiles.ts: perfilHardware / resolverConPerfilHardware / proyeccionAmpliacion) con |
| `test/lab/progreso-eta.test.ts` | Pruebas del estimador de ETA y formato de progreso (puras, con tiempos simulados). |
| `test/lab/prompts-asistente-pantalla.test.ts` | Pantalla «Herramientas del asistente» (/creacion-prompts/herramientas). SIMULADO: el «Ollama» es un servidor HTTP FALSO en 127.0.0.1 |
| `test/lab/prompts-asistente.test.ts` | Pruebas del turno completo del asistente de prompts. SIMULADAS: el "modelo" es un guion o un servidor HTTP local de prueba que habla el protocolo SSE de OpenAI (node:http en 127.0.0.1). No hay ningún modelo de lenguaje r |
| `test/lab/prompts.test.ts` | Pruebas SIMULADAS (dobles explícitos: fetch falso, almacén en memoria). No tocan modelos reales. |
| `test/lab/pruebas-pc.test.ts` | Pruebas del sistema de pruebas locales del PC. Salidas de nvidia-smi / PowerShell de EJEMPLO (inyectadas): simulado. |
| `test/lab/recursos-admision.test.ts` | Pruebas SIMULADAS de lib/lab/recursos/admision.ts (equipos y cifras inventados; no miden GPU ni Windows reales). |
| `test/lab/recursos-arbitro.test.ts` | Pruebas SIMULADAS de lib/lab/recursos/arbitro.ts (reloj y motores inventados; sin temporizadores reales ni procesos). |
| `test/lab/recursos-hardware.test.ts` | Pruebas SIMULADAS de lib/lab/recursos/hardware.ts (salidas de nvidia-smi y valores inventados; no miden GPU ni Windows reales). |
| `test/lab/recursos-monitor.test.ts` | Pruebas SIMULADAS de lib/lab/recursos/monitor.ts (lecturas y reloj inventados; sin temporizadores reales ni GPU real). |
| `test/lab/recursos-recuperacion.test.ts` | Pruebas SIMULADAS de lib/lab/recursos/recuperacion.ts (motores, memoria y reloj de espera inventados; sin GPU ni procesos reales). |
| `test/lab/recursos-reservas.test.ts` | Pruebas SIMULADAS de lib/lab/recursos/reservas.ts (mediciones inventadas; no miden el equipo real). |
| `test/lab/recursos.test.ts` | Pruebas SIMULADAS de lib/lab/recursos (datos inventados; no miden GPU ni Windows reales). |
| `test/lab/regeneracion-fragmentos.test.ts` | [real: ffmpeg] Regeneración selectiva de fragmentos (continuidad/regeneracion.ts) con un generador SINTÉTICO (lavfi), no el motor real. |
| `test/lab/registro-asistente.test.ts` | Bloque E · motores del asistente en el GESTOR de recursos. REAL: GestorRecursos (lib/lab/recursos/motores.ts), registrarMotoresAsistente, |
| `test/lab/reintentos-reiniciar.test.ts` | «Reintentar» (continúa desde la última etapa válida) vs «Reiniciar desde cero» (borra el progreso guardado). |
| `test/lab/remotion-adaptador.test.ts` | Adaptador Remotion: detección, props validadas, argumentos sin shell, progreso, cancelación y tiempo máximo. |
| `test/lab/remotion-ejecutor.test.ts` | Ejecutor de Motion con el motor elegido: ffmpeg por defecto sin cambios, Remotion bajo petición, sin sustitución silenciosa. |
| `test/lab/remotion-enrutador.test.ts` | Enrutador ffmpeg ↔ Remotion (puro, sin procesos): cada operación va al motor esperado y, sin Remotion, las operaciones de |
| `test/lab/remotion-pantalla.test.ts` | Pantalla de Motion: muestra el motor Remotion (disponibilidad y licencia) y acepta el motor en el formulario. |
| `test/lab/remotion-render-real.test.ts` | Render REAL con Remotion (Chromium local + ffmpeg). Solo se ejecuta si Remotion está instalado y hay navegador; |
| `test/lab/revision-hallazgos-2.test.ts` | Hallazgos de la revisión independiente corregidos por el coordinador (T15): P4 (límite de renders de Automatización |
| `test/lab/revision-hallazgos.test.ts` | Correcciones de la revisión independiente (M2, B3, B4, P1, P2, P3). M1 está en cola-motor-liberacion.test.ts. |
| `test/lab/secuencia-almacen.test.ts` | Secuencia cinematográfica — almacén por usuario, operaciones de escena, validación y planificación. REAL: disco temporal. |
| `test/lab/secuencia-animar.test.ts` | «Animar escena» (bloque U1): «crear-video» con imagen inicial (imagen→vídeo) desde la pantalla de Secuencia cinematográfica. |
| `test/lab/secuencia-app.test.ts` | Secuencia cinematográfica — pantalla sobre servidor HTTP REAL en 127.0.0.1 con servicios reales en carpeta temporal, y Chromium real. |
| `test/lab/secuencia-ejecutores.test.ts` | Secuencia cinematográfica — ejecutores de la cola contra un ComfyUI FALSO. SIMULADO: ComfyUI/GPU/modelos (no existen aquí). |
| `test/lab/secuencia-montaje.test.ts` | Secuencia cinematográfica · Unir imágenes y crear video (bloque S2). |
| `test/lab/secuencia-nodos.test.ts` | Secuencia cinematográfica en el editor visual de nodos: categoría «Secuencia», plantillas, ejecución real, permisos, reanudación, |
| `test/lab/seguridad-host.test.ts` | Pruebas REALES (servidor HTTP en 127.0.0.1) de la protección contra DNS rebinding de lib/lab/app/servidor.ts (hallazgo X1). |
| `test/lab/seguridad-lightx2v.test.ts` | [simulado] Revisión de seguridad del cliente LightX2V: solo loopback, sin redirecciones, rutas peligrosas en el cuerpo |
| `test/lab/seguridad-modelos.test.ts` | [sintético] Revisión de seguridad de lectores de cabecera (safetensors/GGUF), hash e inventario: cabeceras maliciosas, |
| `test/lab/seguridad-multidisco-2.test.ts` | Segunda revisión de seguridad del multidisco (M1, B1-B6). REAL: disco temporal, servidor HTTP y servicios reales. SIMULADO: volúmenes |
| `test/lab/seguridad-paginas.test.ts` | [simulado] Revisión de seguridad de pantallas de sistema/recursos y del informe de calidad: un invitado no ve procesos de |
| `test/lab/seguridad-recursos.test.ts` | [simulado] Revisión de seguridad de recursos y cola: concesiones que caducan, callbacks que fallan, cancelación durante |
| `test/lab/seleccion-perfil-automatico.test.ts` | Pruebas SIMULADAS: el perfil «automático» no baja la precisión sin decisión explícita del usuario. |
| `test/lab/seleccion-planificador.test.ts` | Pruebas SIMULADAS (biblioteca y memoria inventadas, sin GPU ni modelos) del planificador conjunto modelo/LoRA/workflow. |
| `test/lab/seleccion-sin-degradar.test.ts` | Pruebas SIMULADAS (motores, biblioteca y memoria sintéticos, sin GPU): la selección automática no degrada en silencio. |
| `test/lab/sensores.test.ts` | Pruebas de recursos/sensores.ts: salidas de nvidia-smi SIMULADAS, sin nvidia-smi (todo null, nunca inventado), sensores de CPU |
| `test/lab/sistema-asistente.test.ts` | Configuración → «Servidor del asistente» (solo administración): selector Ollama / OpenAI compatible / personalizado que fija `llmUrl` |
| `test/lab/trabajos-detener-escrituras.test.ts` | detener() vacía las escrituras de progreso en vuelo: ninguna aterriza en disco después de parar la cola. |
| `test/lab/transversal-autorizacion.test.ts` | Pruebas TRANSVERSALES de autorización (prioridad 11): cada operación con un actor ajeno responde como "no encontrado" (igual que si no existiera) y el almacén queda IDÉNTICO después (sin efectos secundarios). También pue |
| `test/lab/transversal-datos.test.ts` | Pruebas TRANSVERSALES de datos no confiables (prioridad 11): inyección de delimitadores y de bloques nexus-* en resultados de herramientas y adjuntos del asistente; JSON hostil (__proto__, constructor, profundidad, tamañ |
| `test/lab/transversal-recuperacion.test.ts` | Pruebas TRANSVERSALES de recuperación (prioridad 11): simulacros de reinicio cruzado. Los almacenes se envuelven para que el "proceso muera" en la N-ésima escritura (esa y todas las siguientes fallan), se "reinicia" con |
| `test/lab/transversal-recursos.test.ts` | Pruebas TRANSVERSALES de recursos (prioridad 11): entradas enormes que deben rechazarse con un límite claro y rápido (sin colgarse ni agotar memoria): máscaras de resolución gigante, polígonos/trazos con miles de vértice |
| `test/lab/transversal-rutas.test.ts` | Pruebas TRANSVERSALES de rutas (prioridad 11): traversal, rutas absolutas, separadores Windows, unidades, UNC, NUL, Unicode raro y enlaces simbólicos REALES en un directorio temporal, contra cada función del laboratorio |
| `test/lab/union-completa.test.ts` | [real: ffmpeg] Etapa 13 «unión» completa (continuidad/union-completa.ts) sobre clips sintéticos (lavfi): fps distintos, un fragmento |
| `test/lab/union-etapa13.test.ts` | [real: ffmpeg] Etapa 13 «unión» como manejador real del ejecutor de etapas y etapa 16 «exportación» a partir de su salida. |
| `test/lab/validar-workflow.test.ts` | Bloque I — validador de grafos contra un /object_info (FALSO, construido de los INPUT_TYPES de ComfyUI d57b9d0). Pruebas SIMULADAS. |
| `test/lab/video-ffmpeg.test.ts` | Pruebas de constructores de argumentos (puras/simuladas) y prueba "real local, CPU" con ffmpeg. |
| `test/lab/video-fragmentos.test.ts` | Pruebas puras (simuladas, sin ffmpeg) del planificador de fragmentos. |
| `test/lab/worker_robustez.test.ts` | Pruebas SIMULADAS de robustez de Nexus Worker (Fase 17): respuestas firmadas, rotación, persistencia, límites. Worker SIMULADO en 127.0.0.1 (no ejecuta modelos, sin GPU, sin red real, sin Windows). |
| `test/lab/worker.test.ts` | Pruebas SIMULADAS de Nexus Worker (Fase 17): sin GPU, sin modelos reales, solo 127.0.0.1. |
| `test/lab/workflows-convertir.test.ts` | Pruebas del conversor visual → API (lib/lab/workflows/convertir.ts) y de su botón en /workflows/:id. REAL: conversión, servidor HTTP, disco. SIMULADO: el /object_info es un esquema escrito a mano con la forma del de Comf |
| `test/lab/workflows-persistencia.test.ts` | Pruebas SIMULADAS de interrupción de la biblioteca de workflows: se corta el proceso (excepción) en CADA escritura de cada operación, se "reinicia" con una biblioteca nueva sobre los mismos datos y se comprueba que recup |
| `test/lab/workflows.test.ts` | Pruebas SIMULADAS (esquema object_info de prueba, almacenes en memoria). No usan ComfyUI, GPU ni modelos reales. |
| `test/library-jobs.test.ts` | Archivo de ts |
| `test/licensing.test.ts` | Archivo de ts |
| `test/model.test.ts` | Archivo de ts |
| `test/models-compat.test.ts` | Archivo de ts |
| `test/models-downloader.test.ts` | Archivo de ts |
| `test/models-helpers.ts` | Utilidades de las pruebas del administrador de modelos: contenido determinista, servidor HTTP local y entorno de prueba. |
| `test/models-routes.test.ts` | Archivo de ts |
| `test/models-token.test.ts` | Archivo de ts |
| `test/montage.test.ts` | the pack's default pick: the photo when on screen 12+ frames at 2%+ of the frame |
| `test/object.test.ts` | Archivo de ts |
| `test/ownership-helpers.ts` | Cuentas para las pruebas de propiedad (fase 4): un administrador con cuenta ("duenio") y dos invitados ("ana" y "beto"). Requiere NEXUSJUTSU_DATA_DIR ya fijado y el registro de next/server hecho por el archivo de pruebas |
| `test/ownership-jobs.test.ts` | Fase 4: rutas heredadas (/api/jobs, /api/picture) y borrar una cuenta con sus datos (borrar o conservar). |
| `test/ownership-library.test.ts` | Fase 4: cada invitado solo ve y usa lo suyo; la administración ve todo. Biblioteca, cola, proyectos y personajes. |
| `test/ownership-tools.test.ts` | Fase 4: al crear un trabajo de las herramientas nuevas, un invitado solo puede citar lo suyo (personajes, archivos de la biblioteca, detección y generación de origen). El trabajo queda a su nombre y en su carpeta. |
| `test/ownership-unit.test.ts` | Archivo de ts |
| `test/picture-pipeline.test.ts` | Archivo de ts |
| `test/picture-route.test.ts` | Archivo de ts |
| `test/picture-settings.test.ts` | Archivo de ts |
| `test/proxy.ts` | Just enough of comfy-api-proxy 0.1.6 for the upload, job, output and delete paths. Like the proxy, identical bytes map to one asset id, and uploads are counted rather than kept. |
| `test/queue-order.test.ts` | Fase 6: orden de turnos de la cola (función pura) y estimación del tiempo de espera. |
| `test/queue-scheduler.test.ts` | Fase 6: cola por turnos de las herramientas nuevas contra un ComfyUI simulado, con una cuenta de administración y dos invitados (Ana y Beto). Un solo trabajo activo, rotación entre dueños, adelantar, cancelar en espera, |
| `test/region.ts` | Los trabajos que usan MiniMax H3 se rechazan en la región por defecto (US): las pruebas eligen una carpeta de datos propia y otra región. |
| `test/security-auth.test.ts` | Revisión de seguridad: contraseña temporal (4), fugas a invitados (5), sesiones y scrypt (6), principal «dev» (7), cuentas borradas durante una creación (8) y clave del límite de inicios de sesión (9). Ver docs/DISENO_MU |
| `test/security-queue.test.ts` | Revisión de seguridad: registro manual que saltaba la cola (1), carrera de maxQueued (2) y disco de invitados (3). Ver docs/DISENO_MULTIUSUARIO.md, «Correcciones de la revisión de seguridad». |
| `test/settings.test.ts` | Archivo de ts |
| `test/setup.test.ts` | Archivo de ts |
| `test/simple.test.ts` | Archivo de ts |
| `test/store.test.ts` | Archivo de ts |
| `test/system.test.ts` | Archivo de ts |
| `test/tools-bind.test.ts` | bindGraph por herramienta contra las plantillas reales de workflows/tools (las aceptadas por ComfyUI v0.41.2). |
| `test/tools-runner.test.ts` | Ejecución de punta a punta contra un ComfyUI simulado (HTTP + WebSocket): subida, cola, progreso, cancelación, historial, copia de resultados, traducción, detección de personas y sustitución encadenada. |
| `test/tools.test.ts` | Archivo de ts |
| `test/user-presets.test.ts` | Archivo de ts |
| `tools/catalog/build_catalog.py` | Script Python |
| `tools/catalog/fetch_hf_api.sh` | uso: fetch_hf_api.sh <carpeta_cache> <repo1> <repo2> ... Guarda https://huggingface.co/api/models/<repo>?blobs=true como <carpeta_cache>/<owner>_<repo>.json (no repite los ya guardados). |
| `tools/diagnostico/diagnostico_pc.bat` | Script de Windows |
| `tools/diagnostico/diagnostico_pc.ps1` | Archivo de ps1 |
| `tools/workflows/bind_samples.ts` | Genera los grafos ENLAZADOS (lib/tools/bindings.ts) con entradas de ejemplo para cada herramienta, más los grafos auxiliares de traducción y detección de personas, para que comfy-validate.yml los envíe a POST /prompt de |
| `tools/workflows/install_nodes.py` | Script Python |
| `tools/workflows/print_engine_config.ts` | Imprime en JSON las versiones fijadas del motor (lib/engine) para que el workflow de validación use exactamente las mismas. Uso: node --experimental-strip-types tools/workflows/print_engine_config.ts > engine-config.json |
| `tools/workflows/real_cpu.ts` | Generación REAL en CPU (GitHub Actions) con el mismo código de lib/tools que usa la app: descarga de Hugging Face tres modelos pequeños verificando su sha256 con lib/models, crea medios de prueba con ffmpeg y genera de v |
| `tools/workflows/templates.txt` | Plantillas oficiales de ComfyUI (paquete comfyui-workflow-templates-json) que Nexusjutsu convierte a workflows/tools/<nombre>.api.json. Una por línea; las líneas que empiezan por # se ignoran. |
| `tools/workflows/test_ui_to_api.py` | Script Python |
| `tools/workflows/test_validate_graphs.py` | Script Python |
| `tools/workflows/ui_to_api.py` | Script Python |
| `tools/workflows/validate_graphs.py` | Script Python |
| `tsconfig.json` | Configuración/datos JSON |
| `workflows/advanced_maxq.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/advanced.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/build/oneclick_advanced_build.js` | Advanced motion transfer: SAM tracks labelled by role (Qwen3-VL), only the labelled people regenerated. Builds "H3 One-Click Advanced Swap (DMAD 6 step)". Set globalThis.H3_MAX_QUALITY = true before running it to build t |
| `workflows/build/oneclick_object_build.js` | Archivo de js |
| `workflows/build/oneclick_single_build.js` | Archivo de js |
| `workflows/build/openjutsu_face_build.py` | Script Python |
| `workflows/build/openjutsu_picture_pipeline.py` | Script Python |
| `workflows/color.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/face.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/fit.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/mask.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/montage.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/object.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/people.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/picture/from_picture_describe_flux3.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/picture/from_picture_motion_flux3.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/picture/from_picture_prepare_flux3.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/picture/from_picture_solar_flux3.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/picture/README.md` | Documento: From picture pipelines |
| `workflows/simple.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/tools/image_flux2_klein_image_edit_4b_distilled.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/tools/image_flux2_klein_text_to_image.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/tools/image_qwen_image_edit_2511_int8.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/tools/image_z_image_turbo_int8.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/tools/utility_birefnet_remove_background.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/tools/utility_seedvr2_3b_int8_upscale_image.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/tools/utility_seedvr2_3b_int8_upscale_video.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/tools/utility_video_frame_interpolation.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/tools/utility_video_segment_sam3.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/tools/utility-gan_upscaler.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/tools/VALIDACION.md` | Documento: Validación contra ComfyUI real (GitHub Actions, CPU) |
| `workflows/tools/video_wan_animate2.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/tools/video_wan_dancer.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/tools/video_wan2_2_14B_i2v.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/tools/video_wan2_2_5B_ti2v.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
| `workflows/tools/video_wan21_scail2_character_replacement_int8.api.json` | Workflow de ComfyUI, formato API ({id:{class_type,inputs}}) |
