# Inventario mecánico de integración laboratorio ↔ programa original

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: informe

Complementa `docs/lab/integracion/INTEGRACION_CODEX.md` §1–§3 (mapa por pares); no lo repite. Todo lo de aquí sale de comandos sobre el código de la rama `ccr-121d3786-khqmzu` (etiqueta: **[verificado]** = salida real de un comando; **[supuesto]** = deducción; **[propuesta]** = decisión nueva, sin ratificar). No se ha ejecutado nada en el PC Windows ni sobre ComfyUI/GPU real.

## 0. Estado de partida medido

| Comando | Resultado real |
|---|---|
| `npx tsc --noEmit` | sin errores [verificado] (`tsconfig.json` incluye `lib/**/*.ts` y `test/**/*.ts`, luego **ya cubre `lib/lab` y `test/lab`**) |
| `node --test --experimental-strip-types test/*.test.ts` | 390 pruebas, 390 pasan, 0 fallan [verificado] (45 archivos) |
| `node --test --experimental-strip-types test/lab/*.test.ts` | 1007 pruebas, 1007 pasan, 0 fallan [verificado] (122 archivos) |
| `node -v` / `npx tsc -v` | v22.23.5 / 7.0.2; `engines: node >=22.6.0` [verificado] |

`npm test` (`package.json:14`) **no** ejecuta `test/lab/`; sí hace `tsc` sobre todo. `npm run build` no se ejecutó aquí (no verificado).

## 1. Grafo de dependencias

Script reproducible (resuelve cada `from "."`/`import("…")` relativo a ruta del repo): `/tmp/claude-0/s/110682507454/scratchpad/g.mjs` (temporal; se pierde con la sesión, por eso va el equivalente con grep); equivalente simple:
`grep -rnE "(from|import\()\s*[\"'](\.\./)+" lib/lab --include=*.ts` y filtrar las que salen de `lib/lab`.

### 1.1 Laboratorio → fuera de `lib/lab` [verificado]

Solo **3 archivos** importan algo del original, y los tres solo `import type { Region }` de `lib/contracts.ts`:
- `lib/lab/acceso/licencias.ts:10` (`"../../contracts.ts"`)
- `lib/lab/biblioteca/compatibilidad.ts`
- `lib/lab/biblioteca/recurso.ts`

Ningún otro archivo de `lib/lab` importa `lib/store`, `lib/auth`, `lib/queue`, `lib/engine`, `lib/system`, `lib/models`, `app/` ni `components/`. Paquetes externos: solo `node:*` (fs/promises 49, path 45, crypto 24, fs 8, child_process 7, http 4, os 2, zlib, util, url, stream/promises, net) y `react` (5) / `react-dom/server` (4) en `diseno/`, `app/paginas/{video,imagen,prompts}.ts`. `lib/lab` no tiene `.tsx` (0) [verificado]. Comando: `grep -rhoE "from \"(node:[a-z/_]+|[a-z@][^\"./][^\"]*)\"" lib/lab | sort | uniq -c`.

### 1.2 Original → laboratorio [verificado]

`grep -rnE "lib/lab|\.\./lab/" app components lib electron workflows build next.config.* instrumentation.ts --include=*.ts --include=*.tsx | grep -v "^lib/lab"` → **cero** coincidencias. Solo `scripts/continuidad/{verificar,registro,respaldo}.mjs` mencionan `lib/lab` (herramientas de documentación). Hoy el original no usa nada del laboratorio: **no hay importaciones cruzadas**; la integración es 100 % por añadir enchufes en el original.

### 1.3 Dependencias entre carpetas de `lib/lab` [verificado]

Todo depende de `app/` (servicios y ejecutores importan de casi todas: `app→recursos` 18, `edicion` 19, `modelos` 12…). Carpetas sin aristas salientes hacia otras de `lib/lab` en la salida del script: `acceso`, `benchmark`, `worker` (el resto aparece en la tabla «cross»; contraste con el script). Ciclos a nivel de carpeta [verificado]:
- `app ⇄ motores`: `motores/adaptadores/comfyui.ts:12` importa `../../app/ejecutores/comfy.ts`; `app` importa `motores`.
- `largos ⇄ etapas`: `largos/reanudar.ts:15 → etapas/manifiesto.ts` y `etapas/manejadores-ffmpeg.ts:7 → largos/escenas.ts`.
- `etapas → largos → progreso/video`; `genjutsu → etapas, continuidad, largos`.
Consecuencia [supuesto]: no los rompe (ESM los resuelve; `tsc` pasa) pero **`lib/lab/app` y `lib/lab/motores` no se pueden extraer por separado**; mover carpetas en bloque.

Lista completa de aristas: salida «cross» del script.

## 2. Duplicados funcionales y cuál prevalece

Las decisiones A1–A7 (almacén), sesiones, cola, motores y hardware están en INTEGRACION_CODEX §2.1–§2.5; resumen de la decisión ya tomada ahí y de lo que NO cubre:

| Concepto | Original | Laboratorio | Prevalece / fusión |
|---|---|---|---|
| Persistencia | `lib/store/index.ts` (`db/*.json`) | `lib/lab/app/nucleo/almacen.ts` (`tablas/`) | Prevalece `lib/store`; adaptador `almacen-store.ts` (decidido en INTEGRACION_CODEX §2.1) |
| Usuarios/sesión | `lib/auth/{users,sessions,passwords}.ts`, cookie `nexusjutsu_user` | `app/nucleo/sesion.ts`, cookie `nx_sesion` | Prevalece `lib/auth` (decidido §2.2) |
| Cola | `lib/queue/{scheduler,order,limits}.ts` | `app/nucleo/trabajos.ts` + `lib/lab/app/servicios.ts` | Prevalece `lib/queue`; árbitro compartido (§2.3) |
| ComfyUI | `lib/engine/*` (supervisor, install), `lib/comfy.ts` (cliente, `COMFYUI_URL`), `lib/tools/client.ts` | `app/ejecutores/comfy.ts`, `motores/adaptadores/comfyui.ts` | Prevalece `lib/engine` para arrancar; el cliente del laboratorio queda como ejecutor [decidido §2.4]. **No cubierto**: hay **tres** clientes HTTP de ComfyUI (`lib/comfy.ts:251`, `lib/tools/client.ts:38`, `ejecutores/comfy.ts`) → [propuesta] no unificarlos ahora; solo garantizar que usan la misma URL (§3.4) |
| Hardware | `lib/system/hardware.ts`, `usage.ts`, `commands.ts` | `lib/lab/recursos/{hardware,snapshot,admision}.ts` (+ `nvidia-smi` en `app/nucleo/{motor,recursos}.ts`) | Prevalece `lib/system` como fuente de la interfaz; el inventario del laboratorio (VRAM libre) se **añade** [decidido §2.5] |
| Modelos y descargas | `lib/models/{service,state,downloader,catalog.json,hashes,env,hf-token}.ts`, rutas `/api/catalog*`, `/api/models`, `/api/downloads` | `lib/lab/modelos/*` (inventario multidisco, `descargas.ts`, `ubicaciones.ts`), `lib/lab/importador/*` | **No cubierto en INTEGRACION_CODEX §2**. [propuesta] `lib/models` prevalece para catálogo y descarga real; `lib/lab/modelos` aporta clasificación, ubicaciones, bloqueo y comprobación previa (ver §4.2). `protegerDescarga` se enchufa sobre `DownloadManager` (`lib/models/downloader.ts:51`) |
| Biblioteca/proyectos | `lib/library/*`, `lib/characters.ts`, `/api/projects`, `/api/characters` | `lib/lab/biblioteca/*`, `compartir/*` | [propuesta] coexisten; el laboratorio guarda en tablas propias (`lab-*`); fusión de datos queda fuera de este punto |
| Workflows | `workflows/*.api.json` (original, versionado) + `lib/*.ts` por flujo | `lib/lab/workflows/*` (biblioteca, validar, convertir) | Distintos: el original son plantillas JSON; el laboratorio gestiona los del usuario. Sin conflicto de archivos [verificado: ningún archivo de `workflows/` es escrito por `lib/lab/workflows`] |
| Licencias/regiones | `lib/licensing.ts`, `lib/contracts.ts` | `lib/lab/acceso/licencias.ts` | Ya acoplado (único import, §1.1): amplía `Region`; prevalece el original |
| Asistente (Ollama) | no existe | `lib/lab/asistente/*` (`127.0.0.1:11434`) | Sin duplicado |

## 3. Conflictos concretos

### 3.1 Rutas HTTP [verificado]
Comandos: `find app -name page.tsx`, `find app/api -name route.ts`, `grep -rhoE "\.(get|post|delete|put)\(\"/[^\"]*\"" lib/lab/app | sort -u` (116 rutas).

Páginas del original: `/ /biblioteca /bienvenida /clasico /cola /configuracion /control-movimiento /crear-imagen /crear-video /editar-imagen /editar-video /entrar /modelos /personajes /proyectos /sustituir-personajes /usuarios`.

**Colisión de prefijo con el laboratorio (mismo path, distinta implementación)**: `/`, `/biblioteca`, `/bienvenida`, `/cola`, `/configuracion`, `/crear-imagen`, `/crear-video`, `/editar-imagen`, `/editar-video`, `/entrar`, `/modelos`, `/personajes`, `/proyectos`, `/usuarios`. Además el laboratorio define `/salir`. Es decir **14 de las 17 páginas del original colisionan**. Mientras corran en procesos separados (Next en su puerto, laboratorio en 4600) no hay choque; el choque aparece si se montan bajo el mismo servidor.
API: el original tiene `/api/{auth,catalog,characters,configuraciones,downloads,engine,generations,jobs,models,picture,presets,projects,queue,settings,setup,system,tools,users}`; el laboratorio `/api/{editar-video/:id/regiones,modelos/estado,prompts/:id/turno,subidas,subidas/:id/borrar,trabajos,trabajos/:id,trabajos/eventos}`. **Sin colisión exacta** en `/api` [verificado]; ojo semántico: `/api/modelos/estado` (lab) ≈ `/api/models` (orig) y `/api/trabajos` ≈ `/api/jobs`+`/api/queue`.
Solo laboratorio (sin equivalente): `/colecciones, /creacion-prompts, /elementos, /genjutsu-control, /motion-graphics, /recursos, /salidas, /subidas, /video, /workflows`.
[propuesta] montar todo el laboratorio bajo el prefijo `/lab/…` (o `/nx/…`) al integrarlo en Next, y mantener las rutas originales sin cambios; el laboratorio ya construye URLs absolutas (`/entrar?volver=`, `servidor.ts:70`) → habría que parametrizar el prefijo (trabajo no hecho, no verificado cuánto).

### 3.2 Variables de entorno [verificado]
- `lib/lab`: **cero** `process.env`/`OPENJUTSU_*`/`NX_*`/`NEXUSJUTSU_*` (`grep -rhoE "\b(OPENJUTSU|NX|NEXUSJUTSU|COMFYUI)_[A-Z0-9_]+" lib/lab` vacío; `grep -rn "process\.env" lib/lab` sin resultados en código no-test). Se configura por argumentos (`--datos`, `--puerto`) y opciones de `crearServicios`.
- Original usa: `NEXUSJUTSU_{DATA_DIR,PASSWORD,PORT,REMOTE,MANAGED_ENGINE,SESSION_TOKEN,MODELS_DIR,APP_DIR,RESOURCES_DIR,CATALOG,7ZA,WATCH_MS}`, `OPENJUTSU_PASSWORD`, `COMFYUI_{URL,INPUT_DIR,TAG,REPO,PORTABLE_*}`.
- Conflicto: ninguno de nombres. Hueco: el laboratorio **no lee** `NEXUSJUTSU_DATA_DIR` ni `COMFYUI_URL` → al integrar hay que pasarlos explícitamente (`datos`, URL de ComfyUI). `COMFYUI_URL` por defecto `http://127.0.0.1:8188` en `lib/comfy.ts:251`; el motor gestionado usa puerto aleatorio 20000–60000 (INTEGRACION_CODEX §1) → [supuesto] el laboratorio debe recibir la URL del supervisor, no 8188.

### 3.3 Archivos/carpetas de datos
Original: `<datos>/{db,library,characters,models,engine,logs}`; laboratorio: `<datos>/{tablas,workflows,adjuntos,subidas,salidas}` (`lib/lab/app/servicios.ts:93,107,137,138,164,165`). **`workflows` y `salidas` son nombres nuevos; no existe `<datos>/workflows` en el original** [verificado: el original usa `workflows/` solo en el repositorio, `<repo>/workflows`]. Riesgo [supuesto]: si el laboratorio se apunta a la raíz del repo en vez de a la carpeta de datos, mezclaría `workflows/` del repo con los del usuario: pasar siempre `datos = NEXUSJUTSU_DATA_DIR`. Tablas con id fijo (`ajustes.general`, usuarios por nombre) → ver A2 de INTEGRACION_CODEX.

### 3.4 Puertos [verificado]
Laboratorio 4600 por defecto (`lib/lab/app/iniciar.ts:15`), solo `127.0.0.1` y comprueba `Host` (`servidor.ts:102-123`); asistente Ollama 11434 (`asistente/ollama.ts:16`). Original: Next vía `NEXUSJUTSU_PORT`, ComfyUI 8188 (`lib/comfy.ts:251`) o aleatorio 20000–60000 (supervisor). Sin choque de números por defecto; `instrumentation.ts` ya impide escuchar fuera de loopback sin contraseña (el servidor del laboratorio, al ser proceso aparte, **no pasa por ese control**: lo reimplementa con el chequeo de `Host`) [supuesto sobre equivalencia; no verificado en pruebas cruzadas].

### 3.5 Node / TypeScript / build [verificado]
- Laboratorio importa con extensión `.ts` (`"../../contracts.ts"`). `tsconfig.json` tiene `allowImportingTsExtensions` y `noEmit`, y `tsc` pasa. Node 22.23.5 con `--experimental-strip-types` ejecuta las pruebas; `package.json` exige `>=22.6.0` y CI usa Node 22 (`.github/workflows/ci.yml:21`). Compatible.
- **No verificado**: que `next build` (Turbopack/webpack de Next ^16.4.6) acepte importar `lib/lab/**` con sufijo `.ts` desde `app/`; el original ya importa con `.ts`? Comprobar con `grep -rn "from \"\..*\.ts\"" lib/store lib/queue` (no ejecutado). Primera prueba de la fase 4 (§5).
- `electron/tsconfig.json` compila aparte (`build:electron`): si Electron importara `lib/lab`, hace falta ampliar su `include` (no hecho, [supuesto]).

### 3.6 Dependencias npm [verificado]
`package.json` dependencias: `@comfyorg/sdk, 7zip-bin, electron-updater, next, react, react-dom`; el laboratorio solo importa `node:*`, `react` y `react-dom/server`, todos ya presentes. **El laboratorio no añade ninguna dependencia** y `package.json` no fue tocado por él (`git log` de `package.json` solo cita commits de continuidad/seguridad). Ojo: `react-dom/server` en Node puro funciona; dentro de Next (App Router) importar `react-dom/server` desde un Route Handler lo bloquea Next [supuesto, no probado] → razón para mantener el servidor del laboratorio separado o llamarlo desde `route.ts` con cuidado.

### 3.7 Pruebas
`npm test` = 390 originales + `tsc` y **no** incluye los 1007 del laboratorio. [propuesta] añadir script `"test:lab"` (`node --test --experimental-strip-types test/lab/*.test.ts`) en `package.json` — requiere tocar `package.json` (no permitido para este agente; lo hace Codex).

## 4. Conexiones pendientes (puntos de enchufe) [verificado salvo marca]

1. **Árbitro entre motores**: `lib/lab/app/servicios.ts:45` usa `Symbol.for("nexusjutsu.arbitro")` en `globalThis` con `arbitro: "global"`. El original **no crea ni lee** ese símbolo (`grep -rn "arbitro\|Symbol.for" lib/queue lib/engine lib/system` solo da `nexusjutsu.{queue-locks,storage-usage,tool-queue,engine.install,engine.supervisor,store.queues}`). Pendiente: que `lib/queue/scheduler.ts` consulte el árbitro antes de lanzar un pesado (aditivo). El gancho vale el de la primera instancia (`servicios.ts:44`).
2. **`protegerDescarga` «sin gestor de descargas»**: el texto de `app/paginas/modelos.ts:640` y el comentario de `modelos/descargas.ts:7` dicen que no hay gestor; **eso ya no es cierto en el original**: existe `lib/models/downloader.ts` (`DownloadManager`, :51) y `lib/models/service.ts`/`/api/downloads`. Pendiente: envolver el inicio de descarga de `DownloadManager` con `protegerDescarga` (`modelos/servicio.ts:113`) y actualizar el texto de la página.
3. **`liberarMotor`** (`servicios.ts`): por defecto `POST /free` a la URL de ComfyUI; el original ya tiene `lib/engine/free.ts` → [propuesta] inyectarlo en lugar del propio.
4. **`liberarAsistente`**: descarga Ollama (keep_alive 0); sin equivalente en el original; se queda.
5. **`motorDe`/`MOTOR_POR_TIPO`**: tabla de tipos de trabajo → motor; los tipos del original (`generations`, `jobs`) no figuran: hay que mapear los del original al enchufar el árbitro [supuesto].
6. **`ubicaciones`/`vigilarUbicaciones`**: vigilancia multidisco con E/S inyectable; en producción SOLO EN EL PC (`D:\`, `E:\`) [no verificado en discos reales].
7. **`recursos`** (guardián, `nvidia-smi` por `child_process`): real solo en el PC con NVIDIA.
8. **Sesiones/almacén**: `crearServicios` crea `crearAlmacenArchivo` fijo (`servicios.ts:~96`); no hay opción para inyectar el almacén ni la sesión → **hay que añadir un parámetro `almacen` (y de sesión) a `crearServicios`**: es un cambio en `lib/lab`, aditivo, previo a la fase 2.
9. **Prefijo de rutas** (§3.1): sin parámetro actual.

## 5. Lista ordenada de integración (para Codex)

Rama `integracion/lab-nube`; un commit por fase; antes de empezar anotar el recuento de pruebas de su base (las «613»).

| Fase | Qué | Archivos concretos | Prueba que valida | Criterio de aceptación |
|---|---|---|---|---|
| 0 | Línea base | (ninguno) | `npm test`; `node --test --experimental-strip-types test/lab/*.test.ts`; `npm run build` | Referencia: aquí 390/390 y 1007/1007, `tsc` limpio; en su base, números anotados |
| 1 | Traer el laboratorio inerte (sin enchufar) | `lib/lab/**` (26 carpetas), `test/lab/**` (122), `docs/lab/**`; `package.json` (script `test:lab`) | `tsc --noEmit`, `test/lab/*`, `npm run build` | Sin cambios en `app/`; el build de Next compila (resuelve el riesgo §3.5); 0 dependencias nuevas |
| 2 | Almacén | nuevo `lib/lab/app/nucleo/almacen-store.ts`; parámetro `almacen` en `servicios.ts`; tablas `lab-*` | `test/lab/` de almacén/servicios + `test/store*.test.ts` | Mismas pruebas del lab pasan con el adaptador; `insert` conserva id (A2); `db/` sin tocar |
| 3 | Sesiones y usuarios | adaptador sobre `lib/auth/{users,sessions}.ts`; `app/nucleo/sesion.ts` | `test/lab/acceso.test.ts`, `app-nucleo.test.ts`, pruebas de `auth` | Un solo login (cookie del original); `nx_sesion` retirada |
| 4 | Servidor/rutas | prefijo `/lab`, `app/lab/[[...ruta]]/route.ts` (o proceso aparte 4600 detrás de proxy) | `test/lab/app-navegador.test.ts` + prueba nueva de prefijo; `npm run build` | 14 colisiones de §3.1 resueltas; `/api/*` original intacto |
| 5 | Motor y árbitro | `lib/queue/scheduler.ts` (consulta aditiva a `nexusjutsu.arbitro`), `lib/engine/free.ts` como `liberarMotor`, URL del supervisor | `test/lab/` de motores/árbitro + tests de cola | Un solo trabajo pesado a la vez entre ambas colas; fallos del gancho no tumban la cola |
| 6 | Hardware | `lib/system/hardware.ts` ← inventario `lib/lab/recursos/hardware.ts` (aditivo) | pruebas `recursos` + `system` | `HardwareInfo` original sin cambios; VRAM libre disponible |
| 7 | Modelos y descargas | `lib/models/downloader.ts` + `protegerDescarga`; `app/paginas/modelos.ts:640` texto | `test/lab/app-modelos.test.ts`, `descargas` + tests de `models` | Dos descargas simultáneas bloqueadas; texto actualizado |
| 8 | Datos y UI | `electron/servidor.ts` (pasa `datos`), `installer.nsh` (carpetas nuevas) | `npm run build:electron`; humo en PC | **SOLO EN EL PC**: instalador, GPU, ComfyUI real, discos D:/E: |

## 6. Conflictos más graves (orden)
1. 14 de 17 páginas colisionan de ruta si se montan en el mismo servidor (§3.1).
2. Dos escritores de persistencia/sesión con semánticas distintas (`insert` con id; caché sin refresco) (§2, INTEGRACION_CODEX A2/A3).
3. El árbitro no tiene contraparte en el original: dos colas podrían lanzar dos pesados a la vez (§4.1).
4. Texto/lógica obsoleta sobre «sin gestor de descargas»: ya existe `lib/models/downloader.ts` (§4.2).
5. `npm test` no incluye `test/lab/` y compatibilidad de `next build` con importaciones `.ts` sin probar (§3.5, §3.7).
