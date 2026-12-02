# Motor gestionado (ComfyUI)

El usuario nunca instala ni abre ComfyUI. El supervisor vive en el proceso del servidor Next.js (`lib/engine`).

## Modos
- **Gestionado** (`NEXUSJUTSU_MANAGED_ENGINE=1`, lo fija la app de escritorio): Nexusjutsu instala, arranca, vigila, reinicia y detiene ComfyUI y el proxy. `instrumentation.ts` llama a `startManagedEngine()` si la instalación existe; nunca bloquea el arranque de Next.
- **Externo** (sin la variable): ComfyUI lo arranca el usuario a mano en `COMFYUI_URL` (por defecto `http://127.0.0.1:8188`). `getEngineStatus()` devuelve `external` con un mensaje que dice si responde. Las rutas de control responden 409.

## Archivos (`<dataDir>/engine`, `dataDir` = `NEXUSJUTSU_DATA_DIR` o `./.nexusjutsu-data`)
- `ComfyUI_windows_portable/` ComfyUI portable oficial (NVIDIA) con su `python_embeded`.
- `proxy_packages/` comfy-api-proxy 0.1.6 instalado con `pip --target` y `run_proxy.py` (lanzador). El python embebido ignora `PYTHONPATH`, por eso el lanzador añade la carpeta a `sys.path`; así las dependencias del proxy no tocan las de ComfyUI. `patch_proxy.py` se aplica con ese mismo Python.
- `extra_model_paths.yaml` se reescribe en cada instalación y arranque desde `settings.modelsDir` (leído de `db/settings.json`; por defecto `<dataDir>/models`).
- `install.json` marcador de instalación terminada (se escribe al final: una instalación interrumpida no cuenta). `pids.json` ayuda a limpiar procesos huérfanos. `logs/engine.log` (rotación a `engine.log.1` a los 5 MB).

## Versiones fijadas
`lib/engine/versions.ts`: `COMFYUI_TAG` (debe ser **>= v0.41.2**: H3 nativo, SAM 3.1, TextGenerate y plantillas nuevas), `PROXY_VERSION`. La versión de ComfyUI se descarga de `api.github.com/repos/comfyanonymous/ComfyUI/releases/tags/<tag>` y se verifica con el campo `digest` (`sha256:...`) del asset; sin digest no se instala.

## Nodos personalizados
`lib/engine/nodes.ts`. Solo se instala lo que tiene **SHA completo** fijado (ZIP de `codeload.github.com/<repo>/zip/<sha>`). Ningún nodo lo tiene todavía: están marcados `TODO(fijar-commit)` y `verified: false`. El workflow `comfy-validate` lista los SHA resueltos en su resumen para fijarlos. Los nodos `legacy` (H3) solo se instalan si la región (`settings.region`) no es US, EU, UK ni KR.

## Puertos
Preferidos: ComfyUI 8188, proxy 8189 (`127.0.0.1`). Si uno está ocupado por algo que no es nuestro, el supervisor elige el siguiente libre y **exporta `COMFYUI_URL` (ComfyUI) y `COMFY_BASE_URL` (proxy)** en `process.env`; `lib/comfy.ts` los lee en cada llamada. Un motor huérfano de una sesión anterior se detiene solo si su puerto responde aún como ComfyUI.

## Ciclo de vida
`not-installed → installing → stopped → starting → ready`. Una caída reinicia con espera exponencial (2, 4, 8 s); a la 4.ª caída en 10 minutos queda en `error` con un mensaje en español (hay que pulsar Reiniciar). Una vigilancia comprueba `/system_stats` y el proxy cada 10 s (3 fallos = caída). Al cerrar el servidor se detienen ambos (`taskkill /PID <pid> /T /F` en Windows; señales en Linux).

## Rutas API
`GET /api/engine` (estado, más las últimas 200 líneas del registro si `developerMode`), `POST /api/engine/{start,stop,restart,install}`. `install` lanza la instalación en segundo plano y arranca el motor al terminar; el progreso sale en `message`.

## Liberar memoria
`freeMemory()` de `lib/engine/free.ts` (POST `/free`) está pensada para que la biblioteca la llame al terminar cada trabajo.

## Validación de workflows
`.github/workflows/comfy-validate.yml` y `tools/workflows/`: ver el encabezado de cada script. No se commitean los grafos convertidos: salen como artefacto y en `workflows/tools/` dentro del runner.
