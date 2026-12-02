# Nexusjutsu

**Nexusjutsu** es un estudio local de imagen y vídeo con inteligencia artificial para **Windows**. Todo se ejecuta en tu propio ordenador, con modelos de pesos abiertos y tu tarjeta gráfica NVIDIA: tus fotos, vídeos y personajes no salen del equipo. La interfaz está completamente en español y se organiza en tareas que se entienden a primera vista: crear imagen, crear vídeo, copiar un movimiento, sustituir personajes y editar.

Por debajo trabaja [ComfyUI](https://github.com/comfyanonymous/ComfyUI), que Nexusjutsu instala, arranca y vigila por ti. No tienes que abrir ComfyUI ni conocerlo.

> **Estado honesto:** la aplicación, el instalador y los flujos de cada herramienta están construidos y se prueban automáticamente en GitHub Actions (el instalador se compila, se instala en silencio, arranca y se desinstala; los grafos se aceptan en un ComfyUI real; tres herramientas ligeras generan de verdad en CPU). **La generación con los modelos grandes en una GPU real todavía no se ha validado**: calidad, tiempos y memoria reales están **pendientes de validar en GPU**. Lee [docs/LIMITACIONES.md](docs/LIMITACIONES.md).

Nexusjutsu nace como evolución de Openjutsu (creado por D3voz, licencia MIT), cuya atribución se conserva (ver [Licencias](#licencias)).

## Capturas

| Inicio | Sustituir personajes |
| --- | --- |
| ![Pantalla de inicio](docs/capturas/inicio_1920.png) | ![Sustituir personajes](docs/capturas/sustituir-personajes_1920.png) |
| **Crear vídeo** | **Modelos de IA** |
| ![Crear vídeo](docs/capturas/crear-video_1920.png) | ![Catálogo de modelos](docs/capturas/modelos_1920.png) |
| **Mis generaciones** | **Configuración** |
| ![Biblioteca](docs/capturas/biblioteca_1920.png) | ![Configuración](docs/capturas/configuracion_1920.png) |

Hay más en [docs/capturas/](docs/capturas/). Las fotografías de la portada y de las herramientas son ilustrativas (Unsplash), no las ha generado Nexusjutsu.

## Descarga e instalación

1. Abre la pestaña **Actions** del repositorio ([josefernando199810-design/nexusjutsu](https://github.com/josefernando199810-design/nexusjutsu)), entra en la última ejecución verde de **Instalador de Windows** y descarga el artefacto **nexusjutsu-windows**. Cuando haya Releases publicadas, también podrás descargar `Nexusjutsu-Setup.exe` desde la sección **Releases**.
2. Descomprime el artefacto (GitHub lo entrega en un `.zip`). Contiene `Nexusjutsu-Setup.exe` (instalador), `Nexusjutsu-Portable.exe` (versión portable) y `latest.yml` (lo usan las actualizaciones).
3. Ejecuta `Nexusjutsu-Setup.exe`.

**Aviso de Windows SmartScreen.** El instalador **todavía no está firmado digitalmente**, así que Windows mostrará «Windows protegió su PC» o «editor desconocido». Es esperable. Pulsa **Más información** y después **Ejecutar de todas formas**. La firma de código está preparada en el flujo de compilación y se activará cuando exista un certificado.

La guía paso a paso, con el asistente del instalador, está en [docs/MANUAL_INSTALACION.md](docs/MANUAL_INSTALACION.md). Para empezar a usar la aplicación, [docs/MANUAL_USUARIO.md](docs/MANUAL_USUARIO.md).

## Requisitos

- Windows 10 versión 22H2 (compilación 19045) o superior, o Windows 11, de 64 bits (el instalador lo comprueba).
- Para vídeo y los modelos grandes de imagen: tarjeta gráfica **NVIDIA** (el motor que se instala es el ComfyUI portable de NVIDIA). Según el catálogo, la VRAM mínima va de 1 GB (ampliadores y modelos pequeños) a 24 GB (los modelos de vídeo más grandes); ver [docs/REQUISITOS.md](docs/REQUISITOS.md).
- Espacio en disco: cada modelo ocupa entre unos MB y unos 50 GB. Reserva decenas de GB.
- Conexión a Internet solo para descargar el motor y los modelos, y para las actualizaciones.

Las cifras de memoria son **aproximaciones** hasta medirlas en cada equipo. Para ver qué detecta Nexusjutsu en tu PC, usa `tools/diagnostico/diagnostico_pc.bat` (solo lectura).

## Herramientas y su estado real

La interfaz agrupa 23 herramientas en seis páginas. Una herramienta aparece **disponible** solo si hay un flujo conectado, un modelo compatible instalado, tu región lo permite y el motor está en marcha. Si no, la propia interfaz dice el motivo.

| Página | Herramienta (modelos) | Estado |
| --- | --- | --- |
| Crear imagen | Texto a imagen (Z-Image-Turbo, FLUX.2 klein) | Conectada |
| Crear imagen | Imagen a imagen (FLUX.2 klein fp8, Qwen-Image-Edit) | Conectada |
| Crear vídeo | Texto a vídeo (Wan 2.2 TI2V 5B) | Conectada |
| Crear vídeo | Imagen a vídeo (Wan 2.2 TI2V 5B, Wan 2.2 I2V 14B) | Conectada |
| Control de movimiento | Transferir movimiento (SCAIL-2, Wan-Animate-2) | Conectada |
| Sustituir personajes | Cambiar personaje y varios personajes en vídeo (SCAIL-2) | Conectada |
| Sustituir personajes | Cambiar persona en imagen (Qwen-Image-Edit) | Conectada |
| Editar imagen | Editar, vestuario, quitar objetos, fondo, ampliar y restaurar rostros (Qwen-Image-Edit, FLUX.2 klein fp8, BiRefNet, Real-ESRGAN, SeedVR2) | Conectada |
| Editar vídeo | Ampliar vídeo (Real-ESRGAN, SeedVR2) y más fluidez (RIFE, FILM) | Conectada |
| Editar vídeo | Vídeo a vídeo, objetos del vídeo, fondo del vídeo, alargar vídeo, corregir rostros del vídeo, audio para vídeo | **No disponible** (motivos en [docs/LIMITACIONES.md](docs/LIMITACIONES.md)) |

Además, la herramienta **Baile desde música** (Wan-Dancer 14B) está conectada en el motor, aunque ninguna de las seis páginas del menú la agrupa todavía.

«Conectada» significa que el grafo existe y ComfyUI lo acepta; **no** significa que se haya medido la calidad en GPU (pendiente de validar en GPU). El detalle técnico está en [docs/arquitectura/HERRAMIENTAS.md](docs/arquitectura/HERRAMIENTAS.md) y [docs/arquitectura/TOOL_WORKFLOWS.md](docs/arquitectura/TOOL_WORKFLOWS.md).

El **modo clásico** (se abre escribiendo `/clasico` en la dirección; no aparece en el menú) conserva las herramientas de Openjutsu basadas en MiniMax H3. **MiniMax H3 está bloqueado en Estados Unidos, la Unión Europea, el Reino Unido y Corea del Sur** por su licencia, así que en esas regiones no se instala ni se habilita.

## Privacidad

- Todo se procesa en tu equipo. El servidor local solo escucha en `127.0.0.1`.
- Tus archivos no se envían a ningún servicio externo. No hay APIs de pago integradas.
- Se usa Internet únicamente para descargar el motor, los modelos (desde Hugging Face y los repositorios oficiales) y las actualizaciones, y para cargar las fotos ilustrativas de la portada (Unsplash).
- Las subidas temporales que se hacen al motor se borran al terminar cada generación.

Detalles en [docs/SEGURIDAD.md](docs/SEGURIDAD.md).

## Licencias

- **Código de Nexusjutsu:** licencia MIT ([LICENSE](LICENSE)). Se conserva el aviso de copyright y la atribución a **Openjutsu, de D3voz** (MIT), de quien deriva.
- **Modelos de IA:** cada uno tiene su **propia licencia**, que no es la del código. Muchos son Apache-2.0 o MIT; FLUX 3 Image Klein usa la FLUX Kommunity License y tiene acceso condicionado en Hugging Face; RMBG 3.0 es solo no comercial; HunyuanVideo 1.5 excluye UE, Reino Unido y Corea del Sur; **MiniMax H3 excluye EE. UU., UE, Reino Unido y Corea del Sur**. Inventario completo y verificado: [docs/INVENTARIO_LICENCIAS.md](docs/INVENTARIO_LICENCIAS.md). Revisa la licencia de cada modelo antes de usar resultados con fines comerciales.

## Desarrollo

Requisitos: Node.js 22.6 o superior. El empaquetado de Windows se hace en Windows (o en GitHub Actions, `.github/workflows/windows.yml`).

```
npm ci                 # instala dependencias
npm test               # pruebas (node --test) y comprobación de tipos (tsc)
npm run dev            # servidor de desarrollo en http://127.0.0.1:3000
npm run build:next     # next build (standalone) + build/server
npm run build:electron # compila la app de escritorio a dist-electron/
npm run dist:win       # genera el instalador y la versión portable en release/
npm run start:desktop  # abre la app de escritorio (necesita el binario de Electron)
```

`start_nexusjutsu.bat` es el arranque manual heredado (sin Electron): crea un entorno de Python con `comfy-api-proxy`, compila y arranca la web, y espera a que haya un ComfyUI en `127.0.0.1:8188` que **tú** debes iniciar. Para uso normal, usa el instalador.

Variables de entorno útiles:

| Variable | Para qué sirve |
| --- | --- |
| `NEXUSJUTSU_PASSWORD` | Contraseña para acceder a la web cuando no es de uso solo local. El usuario es `nexusjutsu`. Por compatibilidad también se acepta `OPENJUTSU_PASSWORD` (el archivo `.env.example` heredado aún la nombra). |
| `NEXUSJUTSU_DATA_DIR` | Carpeta de datos. La app de escritorio la fija; en desarrollo es `./.nexusjutsu-data`. |
| `NEXUSJUTSU_MANAGED_ENGINE=1` | Activa el motor ComfyUI gestionado (lo fija la app de escritorio). Sin ella, el motor es externo. |
| `COMFYUI_URL`, `COMFY_BASE_URL` | Direcciones de ComfyUI y del proxy heredado en modo externo. |

## Estructura del proyecto

| Ruta | Contenido |
| --- | --- |
| `app/` | Páginas de la interfaz (`page.tsx` por ruta) y rutas API (`app/api/**`) |
| `components/` | Interfaz: estructura, espacio de trabajo, biblioteca, modelos, cola, ajustes, asistente y modo clásico (`legacy/`) |
| `lib/` | Lógica del servidor: `engine/` (motor), `models/` (catálogo y descargas), `tools/` (herramientas nuevas), `store/` (datos JSON), `library/`, `system/` (hardware) y los módulos heredados |
| `workflows/` | Grafos de ComfyUI: heredados y `tools/` (plantillas oficiales convertidas) |
| `electron/`, `build/`, `electron-builder.yml` | App de escritorio, instalador NSIS y empaquetado |
| `tools/` | Diagnóstico de PC, conversor y validadores de grafos, generador del catálogo |
| `test/` | Pruebas con `node --test` |
| `docs/` | Documentación (ver abajo) |

Mapa completo: [MAPA_PROYECTO.md](MAPA_PROYECTO.md).

## Documentación

- Usuarios: [Manual de usuario](docs/MANUAL_USUARIO.md), [Manual de instalación](docs/MANUAL_INSTALACION.md), [Requisitos](docs/REQUISITOS.md), [Usar Nexusjutsu desde el celular o con amigos (Tailscale)](docs/ACCESO_REMOTO.md), [Limitaciones](docs/LIMITACIONES.md), [Cambios](CHANGELOG.md).
- Modelos: [Inventario de modelos](docs/INVENTARIO_MODELOS.md), [Inventario de licencias](docs/INVENTARIO_LICENCIAS.md).
- Desarrolladores: [Mapa del proyecto](MAPA_PROYECTO.md), [Relevo](RELEVO.md), [Escritorio](docs/ESCRITORIO.md), [Seguridad](docs/SEGURIDAD.md), [Contrato](docs/arquitectura/CONTRATO.md), [Motor](docs/arquitectura/MOTOR.md), [Herramientas](docs/arquitectura/HERRAMIENTAS.md), [Flujos de herramientas](docs/arquitectura/TOOL_WORKFLOWS.md), [Validación de grafos](workflows/tools/VALIDACION.md), [Referencia de diseño](docs/diseno/REFERENCIA_HIGGSFIELD.md), [Informe de auditoría](docs/auditoria/INFORME_AUDITORIA.md).
