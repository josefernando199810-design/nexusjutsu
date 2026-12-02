# Contrato de arquitectura de Nexusjutsu

Tipos: `lib/contracts.ts`. Todas las rutas usan `apiAccess(request)` de `lib/http.ts`, responden JSON y devuelven los errores en español como `{ error }`.

## Datos locales
- `NEXUSJUTSU_DATA_DIR`: la app de escritorio lo fija en la carpeta elegida por el usuario. En desarrollo, si no está definida, se usa `./.nexusjutsu-data` (está en `.gitignore`).
- Estructura:
  - `db/*.json`: un archivo por colección (settings, generations, characters, projects, downloads), escrito de forma atómica (temporal más rename) y con una cola de escritura.
  - `library/<generationId>/`: entradas y salidas de cada generación.
  - `characters/<characterId>/`: fotos de cada personaje.
  - `models/`: carpeta de modelos por defecto, configurable en ajustes.
  - `engine/`: ComfyUI portable gestionado.
  - `logs/`: registros.
- **Nunca** se envían archivos personales fuera de `127.0.0.1`.

## Rutas API (propietario entre paréntesis)
| Método y ruta | Respuesta |
|---|---|
| GET `/api/system` (backend) | `{ hardware: HardwareInfo, usage: ResourceUsage }`. Datos reales; `null` cuando no se pueden leer. |
| GET/PUT `/api/settings` (backend) | `Settings` |
| GET `/api/tools` (backend) | `ToolInfo[]`, con disponibilidad según la región, los modelos instalados y el motor |
| GET `/api/catalog` (modelos) | `CatalogItem[]`, clasificados según el hardware detectado y la región |
| POST `/api/catalog/[id]/download`, `/pause`, `/resume`, `/cancel`, `/verify`; DELETE `/api/catalog/[id]` (modelos) | `CatalogItem` |
| GET `/api/downloads` (modelos) | `DownloadInfo[]` |
| GET, POST `/api/generations`; GET, PATCH, DELETE `/api/generations/[id]` (backend) | `Generation` |
| GET `/api/generations/[id]/files/[name]` (backend) | Archivo, con soporte de `Range` |
| POST `/api/generations/[id]/retry`, `/cancel` (backend) | `Generation` |
| GET `/api/queue` (backend) | `Generation[]` no terminadas más las 20 últimas terminadas |
| GET, POST `/api/characters`; GET, PATCH, DELETE `/api/characters/[id]`; POST `/api/characters/[id]/photos`; GET y DELETE `/api/characters/[id]/photos/[file]` (backend) | `Character` |
| GET, POST `/api/projects`; PATCH, DELETE `/api/projects/[id]` (backend) | `Project` |
| GET `/api/engine`; POST `/api/engine/start`, `/stop`, `/restart`, `/install` (motor) | `EngineStatus`, más el final del registro si `developerMode` está activo |
| Rutas heredadas `/api/jobs`, `/api/picture`, `/api/models`, `/api/setup`, `/api/presets` | Se conservan. `/api/jobs` POST crea además un registro `Generation`. |

## Licencias y región
`lib/licensing.ts` expone `allowedInRegion(license, region)`. MiniMax H3 excluye EE. UU., la UE, el Reino Unido y Corea del Sur según el texto oficial (sección I.5, leído el 2026-12-02). Con esas regiones, las herramientas que dependen de H3 aparecen como `blocked-region`, no se descargan sus modelos y `/api/jobs` rechaza esos trabajos.

## Propiedad de archivos (evita conflictos)
| Área | Archivos |
|---|---|
| Interfaz | `app/**/page.tsx`, `app/layout.tsx`, `app/globals.css`, `components/**`, `public/brand/**`, `public/demo/**` |
| Backend | `lib/store/**`, `lib/system/**`, `lib/library/**`, `lib/licensing.ts`, `lib/tools.ts`, `app/api/{system,settings,tools,generations,queue,characters,projects}/**`, y los mensajes en español de `lib/*.ts`, `app/api/{jobs,picture,models,setup,presets}/**` y sus pruebas |
| Modelos | `lib/models/**`, `app/api/{catalog,downloads}/**` |
| Investigación de modelos | `lib/models/catalog.json`, `docs/INVENTARIO_MODELOS.md`, `docs/INVENTARIO_LICENCIAS.md` |
| Motor | `lib/engine/**`, `app/api/engine/**`, `workflows/tools/**`, `tools/workflows/**`, `.github/workflows/comfy-validate.yml` |
| Escritorio | `electron/**`, `build/**`, `electron-builder.yml`, `package.json`, `package-lock.json`, `.github/workflows/windows.yml` |

Ninguna área añade dependencias npm salvo la de escritorio: pídeselo al coordinador.
