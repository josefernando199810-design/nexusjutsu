# Integración del laboratorio en la aplicación definitiva — instrucciones exactas para Codex (PC Windows)

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: normativo

Este documento sale de **leer el código** de la rama `ccr-121d3786-khqmzu` (la original `lab/nube-fases-5-17` se recuperó desde ZIP en el commit `7b95f9d`). No se ejecutó nada en Windows, no se tocó ninguna GPU y **la nube no ha inspeccionado ninguno de los discos del usuario** (`D:\lora`, `D:\imagenes`, `D:\video`, `D:\text_encoders`, `D:\descargas_nexusjutsu`). Cada afirmación lleva `archivo:línea` (líneas a 2026-12-04; en `lib/lab/modelos/`, `lib/lab/importador/` y `lib/lab/recursos/` otros agentes editan en paralelo y pueden desplazarse unas líneas: busca por el nombre del símbolo). Lo que solo se puede saber en el PC se marca **«SOLO EN EL PC»**; lo que no pude comprobar, **«NO VERIFICADO»**.

**La base de Codex** (`D:\claude\nexusjutsu`, rama `integracion/claude-cloud-fase5-20261203`, commit `72deb3b`, «613 pruebas») **no está en este repositorio**: no puedo saber qué difiere entre ella y el código que he leído (`lib/store`, `lib/auth`, `lib/queue`, `lib/engine`, `lib/system`, `electron/` de esta rama, que sí son los de Codex hasta `f3896ce`). `docs/lab/INSTRUCCIONES_CLAUDE_CODEX.md:33` cita 388 pruebas originales con `npm test`; `package.json:14` muestra que `npm test` solo ejecuta `test/*.test.ts` (45 archivos) más `tsc --noEmit` y **no** `test/lab/` (92 archivos). Antes de tocar nada, Codex debe anotar cuántas pruebas pasan en su base (las «613») y comparar al final.

---

## 0. Reglas inviolables (aplican a todo lo demás)

1. **No se elimina ninguna función original de Codex.** Todo cambio en `lib/store`, `lib/auth`, `lib/queue`, `lib/engine`, `lib/system`, `electron/`, `build/` es **aditivo** (un adaptador, una opción nueva) y se prueba con `npm test` antes y después.
2. **Una sola fuente de verdad por concepto**: usuarios y sesiones = `lib/auth`; persistencia = `lib/store`; ComfyUI = `lib/engine`; hardware = `lib/system`; carpeta de datos = `electron/datos.ts` + `lib/settings.ts`. El laboratorio se adapta a ellos, no al revés.
3. **Nada de red pública**: ningún listener fuera de `127.0.0.1`, nada de Funnel (sección 5). `instrumentation.ts:5-20` ya hace fallar el arranque si un servidor del proceso escucha fuera de loopback sin contraseña: no lo desactives.
4. **Nunca borrar datos del usuario** (ni modelos, ni `D:\NexusjutsuData`, ni los discos de origen): solo mover verificado, copiar, anotar.
5. **No se declara «validado»** ningún instalador, GPU, ComfyUI real ni migración sin la prueba real en el PC con su evidencia (sección 4.5 y 6).
6. Cada paso termina con: pruebas verdes, `git status` revisado y un commit pequeño (regla `git-recuperacion`). Rama de trabajo: `integracion/lab-nube` desde `integracion/claude-cloud-fase5-20261203` (`INSTRUCCIONES_CLAUDE_CODEX.md:40-42`).

---

## 1. Qué hay en cada lado (resumen verificado en el código)

| Aspecto | Codex (original) | Laboratorio (nube) |
|---|---|---|
| Proceso | Electron lanza Next standalone en 127.0.0.1 (`electron/servidor.ts:66`), con `NEXUSJUTSU_DATA_DIR`, `NEXUSJUTSU_MANAGED_ENGINE`, token de sesión (`servidor.ts:72-75`) | Servidor HTTP propio de Node (`lib/lab/app/servidor.ts:111`, `iniciar.ts`, puerto 4600), TypeScript sin compilar (`node --experimental-strip-types`) |
| Persistencia | `lib/store/index.ts`: `<datos>/db/<nombre>.json` | `lib/lab/app/nucleo/almacen.ts`: `<datos>/tablas/<nombre>.json` (`servicios.ts:42`) |
| Usuarios/sesiones | `lib/auth/*` (cookie `nexusjutsu_user`, `sessions.ts:8`) | `lib/lab/app/nucleo/sesion.ts` (cookie `nx_sesion`, `servidor.ts:16`) |
| Cola | `lib/queue/scheduler.ts`: estado en las generaciones; bucle único en `globalThis` | `lib/lab/app/nucleo/trabajos.ts`: tabla propia + bucle propio |
| ComfyUI | `lib/engine/supervisor.ts` lo arranca (puerto aleatorio 20000–60000, `versions.ts:28`) | Solo **cliente** (`ejecutores/comfy.ts`); no lanza ningún proceso |
| Hardware | `lib/system/hardware.ts` (HardwareInfo para la interfaz) | `lib/lab/recursos/hardware.ts` (inventario con VRAM libre y procesos externos) |
| Datos del usuario | `db`, `library`, `characters`, `models`, `engine`, `logs` (`installer.nsh:179-184`) | `tablas`, `workflows`, `adjuntos`, `subidas`, `salidas` (`servicios.ts:42-103`) |

---

## 2. Mapa de integración por pares

### 2.1 Almacén: `lib/lab/app/nucleo/almacen.ts` ↔ `lib/store/index.ts`

**Qué hace cada lado**
- `lib/store`: funciones sueltas con el nombre de la colección: `list/get/insert/update/remove/mutate` y `readDoc/writeDoc` (`index.ts:68-129`). Archivo `<dataDir>/db/<nombre>.json` (`:14-17`), cola por colección en `globalThis` (`:20`), escritura temporal + `rename` **sin fsync** (`:48-59`).
- Laboratorio: `crearAlmacenArchivo(dir, nombre)` devuelve `{list,get,insert,update,remove}` (`almacen.ts:12-18, 56`), con **caché en memoria que no se vuelve a leer del disco** (`:73`), `fsync` del archivo y del directorio (`:24-41`), tope de 64 MB por colección (`:21`) y una instancia por archivo en un `Map` de módulo (`:54`).

**Solapamientos**: ambos son «un array JSON por colección, escritura atómica, serializada». El tipo de fila es el mismo (`{id: string, …}`): `store/index.ts:66` ≈ `almacen.ts:11`.

**Conflictos**

| # | Conflicto | Evidencia | Consecuencia si no se resuelve |
|---|---|---|---|
| A1 | **Ruta distinta**: `db/` frente a `tablas/` | `store/index.ts:16` / `servicios.ts:42` | Dos carpetas de datos; el desinstalador solo borra `db` (`installer.nsh:179`), `tablas` quedaría huérfana |
| A2 | **`insert` ignora el `id` recibido** en `lib/store` (siempre `randomUUID`) pero el laboratorio **conserva el id** y lo usa como clave (usuario = su nombre) | `store/index.ts:81` / `almacen.ts:~113`, `sesion.ts:48` | Un adaptador ingenuo rompe `usuarios`, `ajustes` (id «general», `servicios.ts:~70`) y cualquier tabla con id propio |
| A3 | **Caché que nunca refresca** (lab) frente a lectura en cada operación (store) | `almacen.ts:73` / `store/index.ts:61-64` | Si ambos escriben el mismo archivo, el laboratorio pisa con datos viejos |
| A4 | **Archivo dañado**: store lo aparta (`.corrupt-<fecha>`) y empieza vacío; el laboratorio **lanza error y no arranca** | `store/index.ts:38-45` / `almacen.ts:87-89` | Comportamiento distinto ante un corte de luz; con el adaptador mandará el de store |
| A5 | Regex de nombre distinta (`[a-z0-9_-]{0,63}` con `i` frente a `[a-z0-9-]{0,40}`) | `store/index.ts:12` / `almacen.ts:20` | Un nombre con guion bajo es válido en store e inválido en el laboratorio |
| A6 | Caché de módulo `ABIERTOS` + `olvidarAlmacenesAbiertos` | `almacen.ts:54-67` | Si Next empaqueta el módulo dos veces (por eso store usa `globalThis`, `store/index.ts:20`), habría **dos cachés** del mismo archivo |
| A7 | `fsync` solo en el laboratorio; en Windows el `fsync` de un directorio puede fallar (se captura, `almacen.ts:40`) | `almacen.ts:24-41` | Sin problema, pero **SOLO EN EL PC**: confirmar que `rename` sobre un archivo que el antivirus tiene abierto no falla (`almacen.ts:5` ya lo declara sin verificar) |

**Resolución exacta**
1. **Se conserva `lib/store` como único escritor.** No se borra `almacen.ts` (las pruebas de `test/lab/` lo usan): se añade un adaptador nuevo `lib/lab/app/nucleo/almacen-store.ts` con la misma interfaz `Almacen<T>` (`almacen.ts:12-18`) sobre `lib/store`:
   - `list/get/update/remove` → `list/get/update/remove` de store con el nombre `lab-<tabla>` (el prefijo evita choques con `users`, `sessions`, `settings`, `generations`… y cumple ambas regex: `lab-trabajos`, `lab-elementos`…; el más largo, `lab-auditorias`, cabe en 41).
   - `insert(item)` con `id` dado → usar `mutate` (`store/index.ts:111`): comprobar que no existe (`Ya existe un registro con ese id`, igual que `almacen.ts:114`), empujar `{...item, id}`. Sin `id` → `store.insert`. **Prueba obligatoria**: usuario con id = nombre (`sesion.ts:48`).
   - Devolver copias (`structuredClone`) como hace `almacen.ts:~108`: las filas de store ya son objetos nuevos por lectura; documentarlo.
2. `crearServicios` (`servicios.ts:38-60`) recibe la fábrica de tablas por parámetro (hoy fija `crearAlmacenArchivo(dirTablas, n)`, `:45`): cambio mínimo = `opciones.tabla ?? crearAlmacenArchivo(...)`. Sin esa opción el laboratorio sigue funcionando como hasta ahora.
3. **Migración**: si existe `<datos-lab>/tablas/*.json` (datos de pruebas en el PC, **SOLO EN EL PC**: la nube no tiene datos reales), **copiar** (no mover) cada `<t>.json` a `db/lab-<t>.json` solo si el destino no existe. Nunca fusionar a mano. Los usuarios del laboratorio **no se migran** (ver 2.2).
4. Tope de 64 MB (`almacen.ts:21`): mantenerlo como guarda en el adaptador (lanzar error claro) o, mejor, medir `JSON.stringify(...).length` en `mutate`.
5. **Pruebas**: `node --test --experimental-strip-types test/lab/*.test.ts` (cuántas pasan hoy es la referencia), `npm test`, y una prueba nueva `test/lab-almacen-store.test.ts` (id dado, id duplicado, archivo corrupto, 2 escrituras concurrentes sobre la misma colección, reinicio simulado). **No tocar** pruebas existentes para que pasen.

### 2.2 Sesiones y usuarios: `lib/lab/app/nucleo/sesion.ts` ↔ `lib/auth/`

**Qué hace cada lado**
- `lib/auth`: `users.ts` (cuentas, roles `admin|guest`, administrador principal, reglas «siempre queda un admin activo», `users.ts:8-16, 96-239`), `sessions.ts` (token aleatorio 32 B, solo su sha256 en disco; caducidad máx. 30 d / inactividad 7 d / 10 sesiones por usuario, `:9-13`), `passwords.ts` (formato `scrypt$N$r$p$sal$hash`, N=2^15, máx. 2 cálculos simultáneos, `:4-19`), `principal.ts` (`identify`: token de Electron → cookie → contraseña Basic → dev, `:29-47`), `ownership.ts` (`canSee`, `ownerFolder` → `["usuarios", id]`, `:11, 31`).
- Laboratorio: `crearSesiones({usuarios, sesiones})` con API propia (`sesion.ts:34-137`): usuario con `id = nombre` (`:48`), scrypt con parámetros por defecto de Node y `sal`/`hash` en campos separados (`:13, 38`), sesión con **token CSRF por sesión** (`:113`), caducidad fija de 7 días (`:17`), bloqueo de 5 fallos/60 s **en memoria** (`:36`), cookie `nx_sesion` `SameSite=Strict` (`servidor.ts:16`, `http.ts:69`).

**Solapamientos**: mismo concepto de rol (`admin`/`guest`), mismo patrón de id = nombre de usuario con la **misma regex** `^[a-z0-9_-]{3,32}$` (`users.ts:21` = `sesion.ts:18`) y la misma carpeta por dueño (`usuarios/<id>`), contraseña mínima de 10 (`passwords.ts:5` = `sesion.ts:29`).

**Conflictos**

| # | Conflicto | Evidencia |
|---|---|---|
| B1 | **Sesiones duplicadas**: dos cookies (`nexusjutsu_user` Lax / `nx_sesion` Strict) y dos tablas; el usuario tendría que iniciar sesión dos veces | `sessions.ts:8` / `servidor.ts:16` |
| B2 | **Dos «primer administrador»**: `/bienvenida` del laboratorio crea su propia cuenta admin mientras no haya usuarios en *su* tabla (`sesion.ts:55-58`) aunque en Codex ya exista | `sesion.ts:55` / `users.ts:95-100` |
| B3 | **Hashes incompatibles**: `scrypt$32768$8$1$<sal b64>$<hash b64>` frente a `sal` hex + `hash` hex con scrypt por defecto de Node | `passwords.ts:4,9,45-49` / `sesion.ts:38,48` → **no se pueden convertir** sin la contraseña original |
| B4 | **Nombres de campo**: `username/role/disabled/passwordHash/createdAt` ↔ `nombre/rol/activo(=!disabled)/hash+sal/creadoEn` | `users.ts:8-16` / `sesion.ts:13` |
| B5 | **CSRF**: Codex usa comprobación de `Origin`/`Sec-Fetch-Site` (`lib/http.ts:184-213`) sin token por sesión; el laboratorio exige token `_csrf`/`x-csrf` ligado a la sesión (`servidor.ts:78-80`) | `deToken` devuelve `csrf` (`sesion.ts:118-126`); la sesión de Codex **no tiene** campo `csrf` (`sessions.ts:6`) |
| B6 | **Principal sin cuenta**: Codex permite `userId: null` (modo `dev`/`password`/`local` sin cuentas, `principal.ts:6, 31-33, 44`); el laboratorio exige `ownerId: string` en trabajos (`trabajos.ts:15`) | trabajos del laboratorio no se pueden crear sin cuenta |
| B7 | **Baja de usuario duplicada**: Codex borra `library/usuarios/<id>` y `characters/...` (`lib/library/user-data.ts:34-72`); el laboratorio borra `salidas/<id>`, `subidas/<id>`, trabajos, chats y **al final la cuenta** (`servicios.ts:113-148`) | si se llama solo a una, quedan datos huérfanos; si se llama a ambas sin orden, la segunda falla con «Usuario no encontrado» |
| B8 | Caducidad (30 d/7 d/10 sesiones vs 7 d fijos) y bloqueo por fallos (solo laboratorio, memoria) | `sessions.ts:9-13` / `sesion.ts:17,36` |
| B9 | `docs/ACCESO_REMOTO.md:14` dice «12 caracteres o más» pero el código exige 10 | `passwords.ts:5` — documentación desfasada (no es del laboratorio; corregir en Codex) |

**Resolución exacta**
1. **Se conserva `lib/auth` íntegro y como única fuente.** El laboratorio **deja de tener usuarios propios** cuando corre integrado. No se borra `sesion.ts`.
2. Nuevo adaptador `lib/lab/app/nucleo/sesion-codex.ts` que cumple el **mismo contrato** que `Sesiones = ReturnType<typeof crearSesiones>` (`sesion.ts:139`: `hayUsuarios, crearPrimerAdmin, crearUsuario, listar, obtener, activos, cambiarActivo, cambiarContrasena, eliminarUsuario, verificarContrasena, entrar, salir, deToken, csrfValido, purgarCaducadas`) delegando en `lib/auth/users.ts` y `sessions.ts`:
   - Mapa de campos B4; `rol←role`, `activo←!disabled`, `creadoEn←createdAt`.
   - `deToken(token)` → `findSession(token)` + `getUser` (como `principal.ts:8-16`). **CSRF**: el adaptador debe fabricar un token determinista por sesión sin cambiar `Session` de Codex: `csrf = HMAC-SHA256(secreto de arranque, session.id)` donde el secreto es `NEXUSJUTSU_SESSION_TOKEN` (`servidor.ts:75`) o, si falta, un `randomBytes` de proceso. `csrfValido` se conserva tal cual (`sesion.ts:128`). Alternativa válida: aceptar `crossOriginDenied` de `lib/http.ts` como único CSRF cuando el laboratorio vive bajo el mismo origen. **Decisión pendiente D2** (ver sección 7).
   - `entrar/salir/crearUsuario/cambiar*` → **no implementar**: en modo integrado el login lo hace Next. Que lancen `ErrorSesion("prohibido", …)` con mensaje claro, o redirijan a `/entrar` de Codex. Las pantallas `/entrar` y `/bienvenida` del laboratorio se desactivan (`servidor.ts` ya redirige a `/bienvenida` si no hay usuarios, línea de cabecera 2).
   - `eliminarUsuario`: **orden obligatorio** en la baja de Codex: (1) llamar a la parte de datos del laboratorio (extraer de `servicios.ts:113-146` una función `eliminarDatosDeUsuario(admin, id, privados)` **sin** la última línea `sesiones.eliminarUsuario(id)`), (2) borrar datos de Codex (`user-data.ts`), (3) `deleteUser` de `users.ts`. Hasta hacerlo, **la pantalla Usuarios de Codex no debe poder borrar cuentas que tengan trabajos del laboratorio** (comprobarlo con una consulta a `lab-trabajos`).
   - B6: el laboratorio solo se habilita si existe administrador principal (`primaryAdmin()`, `users.ts:156`); `ownerId = principal.userId ?? primary.id`. Documentarlo en la pantalla («crea primero tu cuenta de administración»), igual que ya hace `settings.ts:132` para el acceso remoto.
3. **Usuarios existentes del laboratorio** (si hubiera, **SOLO EN EL PC**): no migrar hashes. Crear la cuenta en Codex con contraseña temporal (`createUser(..., {temporary:true})`, `users.ts:177`) y que el usuario la cambie al entrar.
4. **Pruebas**: `npm test` (las de auth no deben cambiar), nueva `test/lab-sesion-codex.test.ts` (invitado no ve trabajos ajenos; admin sí; sesión expirada; usuario desactivado → `deToken` null; `ownerId` = id Codex; carpeta `ownerFolder` válida), más `node --test … test/lab/*.test.ts`. **Prueba manual**: iniciar sesión una sola vez en la ventana de Electron y entrar a las pantallas del laboratorio sin segundo login.

### 2.3 Cola: `lib/lab/app/nucleo/trabajos.ts` ↔ `lib/queue/`

**Qué hace cada lado**
- `lib/queue/scheduler.ts`: **un solo trabajo activo contra ComfyUI** (`:2`), bucle `drain` único por proceso en `globalThis` (`:16, 95-108`), estado en las generaciones (`stage: "queued"`, `queuedAt`, `priority`, `:3`), orden por rotación entre dueños y adelantar por administración (`order.ts:17-66`), se detiene mientras el flujo heredado tiene un trabajo vigilado (`scheduler.ts:99`). `limits.ts`: límites de invitado (`maxQueued`, duración, lado largo, pasos, subida, cuota; `:27-123`) y cerrojo por dueño (`:42`).
- `trabajos.ts`: tabla propia (`TrabajoFila`, `:14-20`), **un trabajo a la vez** con su propio bucle (`:76-99`), estados `en-cola|ejecutando|completado|fallido|cancelado|pendiente-validacion` (`:12`), reanudación tras reinicio máx. 3 intentos (`:41, 161-169`), orden con `restoreQueueOrder` (`:84`), guardián de recursos antes de ejecutar (`:124-132`), ejecutores inyectados por tipo (`:27-33`). **No** hay límites por invitado ni rotación entre dueños.

**Conflictos**

| # | Conflicto | Evidencia |
|---|---|---|
| C1 | **Dos colas compitiendo por la GPU**: cada una garantiza «uno a la vez» *dentro de sí*, pero entre ambas pueden correr **dos trabajos pesados simultáneos** | `scheduler.ts:95-108` + `trabajos.ts:76-99`; el árbitro que lo impediría **no está conectado** (`CONEXIONES.md`, fila `recursos/arbitro.ts`: «Pendiente»; `arbitro.ts:67` `adquirir`) |
| C2 | **Dos representaciones del estado**: generaciones (`GenerationStage`, `contracts.ts:142-143`) frente a `TrabajoFila`; la página `/cola` de Codex solo muestra generaciones | los trabajos del laboratorio serían invisibles en la cola de Codex |
| C3 | **Dos «Mis generaciones»**: el laboratorio crea un elemento en su biblioteca compartida al completar (`servicios.ts:106-112`); Codex registra una `Generation` con archivos en `library/…` | duplicidad de galerías |
| C4 | **Sin límites de invitado** en el laboratorio (`encolar`, `trabajos.ts:173-183`) | un invitado se saltaría `assertQueueRoom/assertStorageRoom` (`limits.ts:27, 90`) |
| C5 | Directorio de salida: lab = `<salidas>/<ownerId>/<trabajoId>` (`trabajos.ts:60`) frente a `library/usuarios/<id>/<generationId>` (`library/generations.ts:34`, `ownership.ts:31`) | archivos fuera de lo que cuentan/borran `storageBytes` (`limits.ts:90`) y `user-data.ts:40,72` |
| C6 | **Vocabulario de estados** sin equivalencia para `pendiente-validacion` (motor/recurso no disponible, `trabajos.ts:109`) | Codex no tiene ese estado |
| C7 | Reanudación: el laboratorio reencola «ejecutando» al arrancar (`:161-169`); en Codex el bucle recoge `queued` tras reiniciar (`scheduler.ts:3-4`), pero **qué pasa con un trabajo «generating» si el proceso murió: NO VERIFICADO** (leer `lib/tools/runner.ts` y `lib/library/watcher.ts`) | posible trabajo «fantasma» |

**Resolución exacta (por fases; no pasar a la siguiente sin cerrar la anterior)**
1. **Fase Q1 — exclusión mutua de GPU (obligatoria antes de exponer el laboratorio en la interfaz).** Una sola `ArbitroRecursos` por proceso (`lib/lab/recursos/arbitro.ts`, ya existe, 1 pesado a la vez). Conectarla en **ambos** lados:
   - Laboratorio: envolver `ej.ejecutar` de cada tipo pesado (`NECESIDADES_POR_TIPO`, `nucleo/recursos.ts:22-28`) con `adquirir({clase:"pesado"})` (paso 1 de «Cómo conectar lo pendiente», `CONEXIONES.md`).
   - Codex: añadir (aditivo) la misma concesión alrededor de `startRun` en `scheduler.ts:104` (`const done = startRun(next.id)` → adquirir antes, liberar en `finally`). Cambio de 5–8 líneas; no cambia orden ni estados. Guardar el árbitro en `globalThis` con `Symbol.for("nexusjutsu.arbitro")` (mismo patrón que `scheduler.ts:16`) para que lo compartan los bundles de Next.
   - Gancho «antes de pesado»: `freeMemory(comfyUrl())` (`lib/engine/free.ts:6`) cuando el motor anterior fue ComfyUI.
   - `pesadosActivos` hoy es constante 0 en el guardián (`nucleo/recursos.ts:80`): alimentarlo con el árbitro.
2. **Fase Q2 — límites y visibilidad.** En `encolar` del laboratorio, para invitados: `withQueueRoom`-equivalente (`limits.ts:~60`) contando **ambas** colas, y `assertStorageRoom` (`limits.ts:~104`). Adaptador de lectura para `/cola`: listar `lab-trabajos` del principal con `QueueEntry` sintético (posición = orden de `restoreQueueOrder`; `etaSeconds: null`). Estados: `en-cola→queued`, `ejecutando→generating`, `completado→completed`, `fallido→failed`, `cancelado→canceled`; `pendiente-validacion` se muestra en una sección propia «Pendientes de validación» (no se mapea).
3. **Fase Q3 — unificar salida.** Pasar `dirSalidas` (inyectable, `servicios.ts:103`) = `<libraryDir>/usuarios` para que `dirDe` (`trabajos.ts:60`) produzca `library/usuarios/<id>/<trabajoId>` y entre en cuotas y bajas. `libraryDir()` es asíncrona (`library/generations.ts:27`): resolverla una vez al crear los servicios. Al completar (`alCompletar`, `servicios.ts:106`) registrar además una `Generation` (`tool: "lab:<tipo>"`, `stage: "completed"`, `ownerId`) vía `createGeneration`; `createManual` (`generations.ts:129`) es **solo administración** (`:130`), así que usar `createGeneration` directamente. **NO VERIFICADO**: forma exacta de `outputs` y rutas (`lib/library/record.ts`, `serve.ts`) — leerlos antes.
4. **No fusionar bucles** en esta fase: el laboratorio conserva su cola (reanudación, `pendiente-validacion`, estados finos); Codex conserva la suya. La exclusión la da el árbitro. Fusionar ambas queda como mejora futura (decisión D3).
5. **Pruebas**: `npm test`; prueba nueva con dos trabajos «pesados» (uno por cola) y ejecutores falsos que verifican que **nunca** se solapan; límites de invitado; reinicio simulado con un trabajo del laboratorio en «ejecutando». **Prueba real SOLO EN EL PC** con GPU: dos trabajos a la vez (uno de cada cola) y `nvidia-smi` mostrando un único proceso pesado.

### 2.4 Motores: `lib/lab/motores/`, `ejecutores/comfy.ts` ↔ `lib/engine/`

**Qué hace cada lado**
- `lib/engine`: instala ComfyUI portable v0.47.0 verificado por SHA-256 (`versions.ts:8-20`, `install.ts`), nodos con commit fijado (`nodes.ts`), `EngineSupervisor` con reinicios, logs, `taskkill /T /F` (`supervisor.ts:82-99`), PIDs y recogida de huérfanos (`reapOrphans`, `:328`), **puertos aleatorios 20000–60000 en cada arranque** (`managedConfig.comfyPort: 0`, `supervisor.ts:~289`; `versions.ts:28`) exportados a `COMFYUI_URL` (`:297-300`); `extra_model_paths.yaml` regenerado en cada arranque con `settings.modelsDir` (`install.ts:37-49`, `supervisor.ts:296`); `freeMemory` (`free.ts:6`); `comfyUrl()` (`status.ts:7`).
- Laboratorio: `crearMotor` solo **detecta** (`/system_stats`, `/object_info`, ffmpeg, `nvidia-smi`) con URL de los ajustes del laboratorio (`motor.ts:29-80`; por defecto `http://127.0.0.1:8188`, `servicios.ts:22`); `ComfyCliente` (HTTP+WS, `comfy.ts`, **«NO PROBADO CONTRA UN COMFYUI REAL»**, `comfy.ts:5`); `motores/*` catálogo/selector/canalización (puro); `lightx2v-cliente.ts` (solo cliente y `argumentosServidor()`).

**Conflictos**

| # | Conflicto | Evidencia |
|---|---|---|
| M1 | **Puerto de ComfyUI**: el laboratorio guarda `comfyUrl` fijo en 8188 en su tabla de ajustes; el motor gestionado de Codex usa un puerto aleatorio distinto en cada arranque | `servicios.ts:22` / `supervisor.ts:~289-300`. (`MAPA_PROYECTO.md` dice «preferidos 8188 y 8189»: **está desfasado**, el código usa 0=aleatorio.) |
| M2 | **El laboratorio, como proceso aparte, no vería `COMFYUI_URL`**: la app empaquetada solo pasa al servidor una lista blanca de variables y descarta `COMFYUI_URL` | `electron/seguridad.ts:13-14, 32-41`; la variable la fija `onPorts` dentro del proceso de Next (`supervisor.ts:297`) |
| M3 | **Dos supervisores de ComfyUI** (riesgo futuro): hoy el laboratorio no lanza nada (sin `spawn`), pero `CONEXIONES.md` («motores/lightx2v-cliente.ts… Pendiente: lanzar el proceso desde lib/engine») y la skill `comfyui` invitan a arrancar procesos | `supervisor.ts:101` limita `Running.name` a `"comfy"|"proxy"` |
| M4 | **Modelos visibles para ComfyUI**: `registrar en sitio` (`inventario.ts:65`) **no copia ni enlaza**, y ComfyUI solo ve lo que cuelga de `settings.modelsDir` (yaml regenerado y «no lo edites», `install.ts:38`) → un LoRA registrado en `D:\lora` **no es utilizable** | `inventario.ts:3-8` / `install.ts:37-49` |
| M5 | **Dos fuentes de la carpeta de modelos**: `settings.modelsDir` (`settings.ts:81`, usado por engine y por `lib/models/env.ts:72`) frente a `carpetaModelos` de los ajustes del laboratorio (`servicios.ts:22`) | rutas contradictorias |
| M6 | **Nodos personalizados**: Codex solo instala nodos con commit fijado (`nodes.ts`); los workflows del laboratorio pueden pedir otros (`motor.ts` lo detecta con `/object_info`) | trabajo «pendiente de validación»; **no** clonar nodos a mano en `custom_nodes` |
| M7 | Subcarpeta de subidas en ComfyUI: `nexus-lab` (`comfy.ts:35`) frente a `nexusjutsu` (`lib/tools/client.ts:46`) | sin choque; **NO VERIFICADO** si el laboratorio limpia `input/nexus-lab` tras cada trabajo (Codex sí borra sus subidas temporales, `MAPA_PROYECTO.md` flujos) |
| M8 | **Clasificadores duplicados**: `lib/lab/modelos/clasificar.ts` (tipos `modelo-base|lora|lycoris|vae|codificador-texto|clip-vision|controlnet|upscaler|ipadapter`, `:17-19`) frente a `lib/lab/importador/clasificar.ts` (`checkpoint|diffusion_model|lora|…`, `escanear.ts:397-407`), más `lib/models/compat.ts`/`catalog.json` de Codex | tres vocabularios; usar **uno** (el de `modelos/`) y una tabla de traducción a carpetas (sección 3.4) |

**Resolución exacta**
1. **ComfyUI único = el de `lib/engine`.** El laboratorio debe leer la URL **en cada llamada** con `comfyUrl()` (`status.ts:7`) en lugar de `ajustes.comfyUrl`: cambio aditivo en `servicios.ts` (la función `ajustes()` del motor, `motor.ts:29`) → `comfyUrl: process.env.COMFYUI_URL ?? ajustes.comfyUrl` cuando `NEXUSJUTSU_MANAGED_ENGINE === "1"` (`paths.ts:70`). Si el motor no está listo (`UNASSIGNED_ENGINE_URL`, `versions.ts:30`, puerto 0), `crearMotor` ya devuelve «no disponible» y los trabajos quedan «pendiente de validación» (`trabajos.ts:108-109`).
2. **Esto obliga a ejecutar el laboratorio dentro del mismo proceso de Next** (o a recibir la URL por una llamada interna autenticada). Recomendación **D1** (decisión del usuario/Codex, sección 7): arrancarlo desde `instrumentation.ts` (donde ya vive el supervisor) en `127.0.0.1` con puerto aleatorio y exponerlo **solo** a través de una ruta de Next autenticada (`app/lab/[[...ruta]]/route.ts`) que traduce `Request`↔`Peticion` (existe `peticionDesdeNode`, `nucleo/http.ts:~132`) tras `identify()`. Hallazgos que condicionan esto: (a) `servidor.ts:42,57` lee `estatico/*` y `../diseno/nexus-lab.css` **del disco con `import.meta.url`**; en el standalone de Next eso apunta al chunk compilado, así que hay que copiar `lib/lab/app/estatico/` y `lib/lab/diseno/nexus-lab.css` en `build/prepare-server.mjs` (hoy no menciona `lab`, `:16-26`) y/o resolver la ruta con `process.cwd()` como ya hace con `lib/models/catalog.json` (`prepare-server.mjs:22-23`); (b) Node **no quita tipos en archivos bajo `node_modules`**: nada del laboratorio puede acabar allí; (c) no hay versión de Node del Electron 45 verificada aquí: **SOLO EN EL PC** `$env:ELECTRON_RUN_AS_NODE=1; & "D:\Nexusjutsu\Nexusjutsu.exe" -e "console.log(process.version)"`.
3. **Prohibido un segundo supervisor de ComfyUI.** LightX2V (Python, sin kernels oficiales para Windows, `INSTRUCCIONES_CLAUDE_CODEX.md:53`; requiere permiso del usuario) se lanza, si se autoriza, con **una segunda instancia** de `EngineSupervisor` (la clase está exportada, `supervisor.ts:103`) con su propio `pidFile` (`pids-lightx2v.json`) y `argumentosServidor()` (siempre `--host 127.0.0.1`, `lightx2v-cliente.ts:198`), sin tocar el singleton de ComfyUI (`getSupervisor`, `:318`). `reapOrphans` (`:328`) solo conoce `pids.json`: añadir la recogida del nuevo archivo (aditivo).
4. **Modelos**: una sola carpeta = `settings.modelsDir` (M5). Los modelos que el usuario quiere conservar se **mueven a `models\<carpeta ComfyUI>`** (sección 3.4); no se usa «registrar en sitio» para ComfyUI. Si más adelante se quiere usar una carpeta externa sin mover, hay que ampliar `extraModelPathsYaml` (`install.ts:37`) con más `base_path` — cambio de Codex, no del laboratorio.
5. **Nodos**: solo por `lib/engine/nodes.ts` (con commit fijado y validación `comfy-validate.yml`).
6. **Pruebas**: `npm test` (engine) + `node --test … test/lab/app-comfy.test.ts` (contra ComfyUI **falso**); prueba nueva: con `COMFYUI_URL` cambiando entre llamadas el motor del laboratorio sigue al nuevo puerto. **Validación real SOLO EN EL PC**: ComfyUI real, un grafo mínimo desde el laboratorio, WebSocket de progreso, `/interrupt`, salida descargada con `/view` (la forma real de `/history`, `/queue` y WS no está verificada, `comfy.ts:5-6`).

### 2.5 Hardware: `lib/lab/recursos/hardware.ts` ↔ `lib/system/hardware.ts`

**Qué hace cada lado**
- `lib/system`: `collectHardware` → `HardwareInfo` para la interfaz (SO, CPU, RAM total, GPUs con VRAM total, discos, avisos; caché 10 min, `hardware.ts:12, 91, 130`); `commands.ts`: `run` con `execFile`, tiempos límite y **ruta absoluta de `nvidia-smi` en Windows** (System32 y NVSMI) para que no se ejecute un `nvidia-smi.exe` plantado en la carpeta actual o el PATH (`commands.ts:19-30`).
- Laboratorio: `construirInventario` con VRAM **usada/libre**, temperatura, utilización, procesos de cómputo ajenos y espacio en disco temporal/salida (`hardware.ts:137-149`), `inventarioASnapshot` (`:152`) para la admisión. Corre `nvidia-smi` **por nombre** a través de `runnerNodo` (`nucleo/recursos.ts:31-32`) y en `motor.ts:75`.

**Conflictos**

| # | Conflicto | Evidencia |
|---|---|---|
| E1 | **`nvidia-smi` por nombre** (laboratorio) frente a ruta absoluta (Codex): en Windows busca primero en la carpeta actual/PATH | `nucleo/recursos.ts:32`, `motor.ts:75` / `commands.ts:19-30` — es una regresión de seguridad que Codex ya cerró |
| E2 | Dos consultas independientes a `nvidia-smi` (distintas columnas) y dos cachés | `commands.ts:~22` / `hardware.ts:17-18` — duplicidad, sin conflicto de datos |
| E3 | Unidades y campos distintos (`vramTotalMB` en ambos; solo el laboratorio tiene `vramFreeMB`, procesos ajenos y temperatura) | `contracts.ts` `GpuInfo` frente a `GpuInfo` del lab |
| E4 | Disco: Codex mide `dataDir` y `modelsDir` (`system/hardware.ts:100`); el laboratorio mide `dirTemporal`/`dirSalida` que le pasan (`nucleo/recursos.ts:63`; hoy `datos` y `datos/salidas`, `servicios.ts:99`) | con la unificación de rutas (3.1) deben apuntar a `D:\NexusjutsuData` |

**Resolución exacta**
1. **Se conservan los dos módulos.** `lib/system/hardware.ts` sigue siendo la fuente de la pantalla «Sistema/Requisitos»; `lib/lab/recursos/hardware.ts` sigue siendo el que decide admisión (necesita VRAM libre y procesos externos, que Codex no mide).
2. **Un único ejecutor de comandos**: inyectar `run`/`nvidiaSmi` de `lib/system/commands.ts` como `Runner` del laboratorio:
   ```ts
   const runner: Runner = async (cmd, args) => {
     if (cmd !== "nvidia-smi") throw new Error("Comando no permitido: " + cmd);
     const salida = await nvidiaSmi(run, process.platform, args);
     if (salida === null) throw new Error("nvidia-smi no disponible");
     return salida;
   };
   ```
   (`runnerNodo`, `nucleo/recursos.ts:31`, queda solo para pruebas.) Misma sustitución para `motor.ts:75` (`exec`). Lista blanca: solo `nvidia-smi`.
3. `dirTemporal`/`dirSalida` del guardián = `dataDir()` y `library` (E4).
4. **Pruebas**: `npm test` + `test/lab/recursos*.test.ts`; prueba nueva: el runner rechaza cualquier comando que no sea `nvidia-smi`. **SOLO EN EL PC**: la salida real de `nvidia-smi` en Windows con la RTX 5070 Ti (en WDDM `used_memory` por proceso suele ser `[N/A]`, `hardware.ts:9-10`): ejecutar `& "$env:SystemRoot\System32\nvidia-smi.exe" --query-gpu=name,memory.total,memory.used,memory.free,temperature.gpu,utilization.gpu,driver_version,compute_cap --format=csv,noheader,nounits` y `… --query-compute-apps=pid,process_name,used_memory --format=csv,noheader,nounits`, y comparar con el parser.

### 2.6 Orden de pasos de la integración (con puertas de verificación)

| Paso | Qué | Puerta (debe pasar antes del siguiente) |
|---|---|---|
| 0 | Rama `integracion/lab-nube`, cherry-pick `f3896ce..` (`INSTRUCCIONES_CLAUDE_CODEX.md:40-42`); resolver `MAPA_PROYECTO.md` y `.claude/skills/` conservando ambas versiones | `npm ci`, `npm test` = nº de la base (613 si son las suyas), `node --test --experimental-strip-types test/lab/*.test.ts`, `npx tsc --noEmit`, `npm run continuidad` |
| 1 | Almacén (2.1) | pruebas nuevas + las 3 baterías |
| 2 | Hardware/runner seguro (2.5) | idem |
| 3 | Sesiones delegadas (2.2) | idem + prueba manual de un solo login |
| 4 | Decisión D1 (cómo corre el laboratorio) + `COMFYUI_URL` dinámico (2.4) | idem + `npm run build:next` |
| 5 | Árbitro compartido (2.3 Q1) | prueba de no-solape |
| 6 | Límites y cola visible (Q2), salida unificada (Q3) | idem |
| 7 | Empaquetado (4.3) y rutas de datos (3) | `npm run dist:win` + pruebas manuales de la 4.5 |
| 8 | Pruebas reales con GPU (`lib/lab/benchmark/plan.ts`, `calibrarReservas`) | evidencia guardada; **hasta aquí nada de GPU está validado** |

---

## 3. Organización de archivos local

### 3.1 Qué hace hoy Codex (verificado)
- `electron/datos.ts:148-165` (`resolverCarpetaDatos`): carpeta = **registro `HKCU\Software\Nexusjutsu\DataDir`** (gana) → `config.json` de `userData` → `%LOCALAPPDATA%\Nexusjutsu\datos`. La app la pasa al servidor como `NEXUSJUTSU_DATA_DIR` (`electron/servidor.ts:72`).
- Subcarpetas reales: `db\*.json`, `library\<id>`, `characters\<id>`, `models`, `engine`, `logs` (`MAPA_PROYECTO.md` «Datos locales»; `installer.nsh:179-184`). `lib/settings.ts:46-52` deja `modelsDir` y `outputsDir` **configurables** (por defecto `<datos>\models` y `<datos>\library`).
- Marcador `.nexusjutsu-data` (`seguridad.ts:6`) y ACL propia al crearlo (`datos.ts:84-112`).
- `nx:set-data-dir` **no mueve datos** (`main.ts:262-271`: «Los datos actuales no se mueven»).

### 3.2 Disposición recomendada (no se renombra nada de Codex)

El desinstalador, el motor y los contratos fijan los nombres `db`, `library`, `characters`, `models`, `engine`, `logs`. **No se renombran a español.** Los nombres que pidió el usuario se cubren así:

```
D:\Nexusjutsu\                    aplicación (instalador; allowToChangeInstallationDirectory, electron-builder.yml:65)
D:\NexusjutsuData\                carpeta de datos (marcador .nexusjutsu-data)
  db\                             «bases de datos» y «configuracion»: settings.json (ajustes), users.json, sessions.json,
                                  generations.json, characters.json, projects.json («proyectos»: solo metadatos, sin carpeta propia),
                                  downloads.json y lab-*.json (laboratorio, 2.1)
  models\                         «modelos» (settings.modelsDir)
    loras\                        «lora»  (carpeta estándar ComfyUI, install.ts:31)
    checkpoints\ diffusion_models\ text_encoders\ vae\ clip_vision\ controlnet\ upscale_models\ …   (MODEL_FOLDERS)
  library\                        «generaciones» (settings.outputsDir)
    usuarios\<id>\<generationId>\ («usuarios/<id>/…», ownership.ts:31)
  characters\                     «personajes»
    usuarios\<id>\<characterId>\  (characters.ts:28)
  engine\  logs\                  ComfyUI portable y registros (ya existen)
  lab\                            NUEVA: ficheros propios del laboratorio (datos = esta carpeta en crearServicios, servicios.ts:38)
    workflows\                    «workflows» del usuario (biblioteca del laboratorio, servicios.ts:85)
    adjuntos\  subidas\<id>\
  respaldos\                      NUEVA: copias de db\ y registros de migración (no existe en Codex; el desinstalador no la toca)
  importados\                     NUEVA, opcional: imágenes/vídeos de D:\imagenes y D:\video sin registrar en db (ver 3.5)
```
Notas de encaje:
- **«proyectos»** no tiene carpeta en Codex (son filas de `db\projects.json` y generaciones con `projectId`, `contracts.ts:164`). No crear `D:\NexusjutsuData\proyectos`.
- **«configuracion»**: los ajustes están en `db\settings.json`; además existe `%APPDATA%\Nexusjutsu\config.json` (**fuera** de `D:`; `datos.ts:14`) y la clave de registro. Incluirlos en el respaldo.
- Los trabajos del laboratorio van a `library\usuarios\<id>\` (Q3, 2.3) para entrar en cuotas y bajas; `lab\salidas` queda solo si no se hace Q3.
- **El desinstalador solo borra `db, library, characters, models, engine, logs`** (`installer.nsh:179-184`) y **solo si el usuario responde «Sí»** (por defecto «No», `:176`; nunca en silencio ni en actualización, `:165-166`). `lab\`, `respaldos\` e `importados\` sobreviven incluso a «Sí»: es lo deseado para `respaldos`, pero deja `lab\` huérfano (documentarlo; si se quiere, añadir `RMDir /r "$NxDataDir\lab"` en `customUnInstall` — decisión del usuario).

### 3.3 Dejar el instalador aceptar `D:\NexusjutsuData` (hallazgos, probar en el PC)
1. **La página del instalador rechaza una carpeta que ya tenga archivos y no lleve el marcador** (`installer.nsh:48-100`, mensaje `:97`). `D:\NexusjutsuData` con contenido previo fallaría. Solución sin tocar código: crear **antes** el marcador `D:\NexusjutsuData\.nexusjutsu-data` (texto de `installer.nsh:155`). Consecuencia: `marcarCarpetaDatos` sale pronto (`datos.ts:105`) y **no aplica la ACL propia**; si se quiere el endurecimiento, ejecutar a mano `icacls` con los argumentos de `seguridad.ts:62-68` (en una carpeta con cientos de GB de modelos tarda y el límite de `datos.ts:91` es 60 s: otro motivo para hacerlo a mano). Decidir con el usuario (D4).
2. **Instalación silenciosa no permite elegir la carpeta de datos**: la página se omite. Para fijarla: `New-Item -Path "HKCU:\Software\Nexusjutsu" -Force; Set-ItemProperty "HKCU:\Software\Nexusjutsu" DataDir "D:\NexusjutsuData"` **antes** de instalar (lo lee `customInit`, `installer.nsh:121-124`, y la app, `datos.ts:152`).
3. **Hallazgo (riesgo de pérdida aparente de datos)**: si `D:\NexusjutsuData` no está disponible al arrancar (disco desconectado, letra distinta), `resolverCarpetaDatos` **cae a la carpeta por defecto y la guarda en `config.json` y en el registro** (`datos.ts:154-163`). La siguiente vez la app abre una carpeta vacía en `%LOCALAPPDATA%` y el puntero a `D:` se ha perdido. Cambio recomendado (de Codex, aditivo): no persistir la carpeta de reserva y avisar con un diálogo. Hasta entonces: si algo parece «vacío», **no seguir usando la app**; comprobar el registro (`reg query HKCU\Software\Nexusjutsu /v DataDir`) y restaurarlo.

### 3.4 Dónde va cada tipo de modelo (tabla de traducción para el procedimiento 3.5)

Basada en `MODEL_FOLDERS` (`install.ts:31-35`) y en los tipos de `lib/lab/modelos/clasificar.ts:17-19`. **La clasificación del laboratorio son heurísticas escritas de memoria, sin contrastar con archivos reales** (`clasificar.ts:5-7`): toda decisión con confianza «baja» o «pendiente» **no se mueve**.

| Tipo (`modelos/clasificar.ts`) | Carpeta destino bajo `models\` | Regla |
|---|---|---|
| `lora`, `lycoris` | `loras` | plana; la familia base queda en el registro, no en la ruta (cómo Nexusjutsu lista LoRA: NO VERIFICADO) |
| `vae` | `vae` | |
| `codificador-texto` | `text_encoders` | (`clip` no se usa salvo que Codex lo exija) |
| `clip-vision` | `clip_vision` | |
| `controlnet` | `controlnet` | |
| `upscaler` | `upscale_models` | |
| `modelo-base` | `checkpoints` si la familia es `sd15`/`sdxl*` y el archivo es completo; `diffusion_models` si es flux/wan/qwen/z-image/hidream/hunyuan | el clasificador **no distingue** checkpoint de modelo de difusión suelto (no hay tal campo): ante duda, **no mover** y anotar |
| `ipadapter` | — (no existe en `MODEL_FOLDERS`) | no mover; anotar «requiere añadir la carpeta a Codex» |
| `desconocido`, estado `pendiente` o `inseguro` (`.ckpt/.pt/.pth/.bin`, pickle) | — | **nunca** mover ni abrir |

### 3.5 Procedimiento para analizar y ordenar `D:\lora`, `D:\imagenes`, `D:\video`, `D:\text_encoders`, `D:\descargas_nexusjutsu`

**Declaración**: la nube **no ha visto esos discos**. Todo lo siguiente es un procedimiento, no un resultado. Nada de esto se ha ejecutado.

**Principios**: solo lectura hasta el paso 6; nunca ejecutar nada de lo encontrado (los `.ckpt/.pt/.pth/.bin` son pickle: `cabeceras.ts:4` los marca `formato-inseguro` sin deserializar); nunca borrar; nunca sobrescribir; cada movimiento queda en un registro con hash antes/después y se puede deshacer.

**Paso 0 — Preparación (PowerShell, administrador no necesario)**
```powershell
$ErrorActionPreference = "Stop"
$Datos = "D:\NexusjutsuData"
if (-not (Test-Path -LiteralPath "$Datos\.nexusjutsu-data")) { throw "Falta el marcador: ver 3.3" }
if (Get-Process Nexusjutsu, python, ComfyUI, pinokio -ErrorAction SilentlyContinue) { throw "Cierra Nexusjutsu, ComfyUI y Pinokio antes de migrar" }
$Stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$Reg = "$Datos\respaldos\migracion-$Stamp"
New-Item -ItemType Directory -Force -Path $Reg | Out-Null
Get-PSDrive D | Select-Object Used, Free | Tee-Object "$Reg\espacio-disco.txt"
# Respaldo de metadatos antes de empezar (no de modelos):
Copy-Item -Recurse -LiteralPath "$Datos\db" "$Reg\db-antes" -ErrorAction SilentlyContinue
reg export HKCU\Software\Nexusjutsu "$Reg\registro-nexusjutsu.reg" /y
Copy-Item "$env:APPDATA\Nexusjutsu\config.json" "$Reg\config.json" -ErrorAction SilentlyContinue
```

**Paso 1 — Inventario bruto (solo lectura, sin hash)**
```powershell
$Origenes = "D:\lora","D:\imagenes","D:\video","D:\text_encoders","D:\descargas_nexusjutsu"
foreach ($o in $Origenes) {
  if (-not (Test-Path -LiteralPath $o)) { "NO EXISTE: $o" | Out-File "$Reg\avisos.txt" -Append -Encoding utf8; continue }
  Get-ChildItem -LiteralPath $o -Recurse -File -Force -ErrorAction Continue |
    Where-Object { -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) } |
    Select-Object @{n="Origen";e={$o}}, FullName, Length, LastWriteTimeUtc, Extension |
    Export-Csv "$Reg\inventario-bruto.csv" -Append -NoTypeInformation -Encoding UTF8
}
Import-Csv "$Reg\inventario-bruto.csv" | Group-Object Extension | Sort-Object Count -Descending | Select-Object Count, Name
```
Qué buscar: extensiones no modelo (`.part`, `.tmp`, `.crdownload`, `.zip`, `.7z`, `.exe`, `.py`, `.bat`: **no se tocan**, se anotan), archivos de 0 bytes, rutas de más de 260 caracteres, nombres reservados (`CON`, `NUL`…: `rutas.ts:30`).

**Paso 2 — Clasificar modelos (solo lectura de cabeceras) con `lib/lab/modelos/`**
Crear (Codex, no existe) `scripts/lab-migracion/clasificar-solo-lectura.mjs`:
```js
// Solo lectura. Usa escanearInventario (lib/lab/modelos/inventario.ts:99): lee cabeceras, calcula SHA-256 completo, NO mueve nada.
import { writeFile } from "node:fs/promises";
import { escanearInventario } from "../../lib/lab/modelos/inventario.ts";
const [, , salida, ...raices] = process.argv;
const r = await escanearInventario({ raices, hash: "completo", maxArchivos: 200000, profundidadMax: 12,
  onProgreso: (e) => process.stderr.write(`\r${e.fase} ${e.archivos} ${e.ruta.slice(-60)}   `) });
await writeFile(salida, JSON.stringify(r, null, 2), "utf8");
console.log(`\nentradas=${r.entradas.length} duplicados=${r.duplicados.length} omitidos=${r.omitidos.length} truncado=${r.truncado} cancelado=${r.cancelado}`);
```
```powershell
node --experimental-strip-types scripts\lab-migracion\clasificar-solo-lectura.mjs "$Reg\clasificacion.json" D:\lora D:\text_encoders D:\descargas_nexusjutsu
```
Si `truncado=true`, repetir por subcarpetas (el tope por defecto es 5000, `inventario.ts` cabecera de opciones). El SHA-256 completo de decenas de GB tarda mucho: es normal. **Se ejecuta con `node` del sistema, no con Electron.** Resultado por archivo: `ruta, tamano, formato, clasificacion.tipo/familia (valor+confianza+evidencia), estado (verificado|pendiente|inseguro), sha256, avisos`.

**Paso 3 — Verificar integridad**
- «Verificado» del laboratorio = cabecera legible + tipo con confianza media/alta; **no** implica que el contenido esté completo ni que coincida con la fuente (`inventario.ts` cabecera, «NO implica hash comparado con una fuente externa»).
- Añadir una comprobación de **truncado** para `.safetensors`: leer los 8 primeros bytes (longitud de cabecera N), el JSON, y comprobar `8 + N + max(data_offsets[1]) == tamaño del archivo`. El código leído **no valida offsets contra el tamaño** (`cabeceras.ts` cabecera: «El importador no valida que offsets/shape cuadren…»; NO VERIFICADO si `safetensors.ts` lo hace): un archivo cortado con cabecera válida pasaría. Para `.gguf`: el lector comprueba la estructura (`gguf.ts`); añadir la misma comparación de tamaño si es posible, si no, marcar «integridad no comprobada».
- **Integridad frente a una fuente**: solo si hay hash de referencia: `lib/models/catalog.json` (34 modelos con sha256; `lib/models/hashes.ts`), o el hash publicado por Hugging Face/Civitai (AutoV2 = 10 primeros caracteres del SHA-256, `hash.ts:83`). Sin referencia, el archivo es «íntegro según cabecera y tamaño, sin contraste externo»: se mueve igualmente, pero el registro lo anota.
- Duplicados: mismo `sha256` en dos rutas (`duplicados`, `criterio: "sha256"`, `certeza: "confirmado"`).

**Paso 4 — Decidir (hoja de decisiones, la revisa el usuario antes de mover)**
Generar `$Reg\decisiones.csv` con una fila por archivo y exactamente una de estas decisiones:

| Decisión | Condición | Acción |
|---|---|---|
| **MOVER** | estado `verificado`, tipo y carpeta de 3.4 inequívocos, tamaño coincide con la cabecera, sin duplicado ya colocado, destino libre o con el mismo hash | mover (paso 6) |
| **MOVER-LENTO** | igual que MOVER pero con aviso «posible lento» (p. ej. fp32/bf16 de muchos GB frente a los 16 GB de VRAM; **no hay datos medidos**, `CONEXIONES.md` benchmark) | mover; **la lentitud nunca excluye** |
| **DEJAR-EN-D:\lora** (o en su origen) | incompatible con los motores soportados, dañado/truncado, `desconocido`, `pendiente`, `inseguro` (pickle), `ipadapter`, `modelo-base` ambiguo, familia sin soporte, archivo no modelo | **no se toca**; motivo anotado |
| **DUPLICADO** | mismo hash que uno ya decidido MOVER | se queda donde está; anotar con cuál coincide |
| **CONFLICTO** | existe destino con **distinto** hash | **no mover**; anotar ambos hashes |
| **MEDIOS** | imágenes/vídeos de `D:\imagenes` y `D:\video` | ver paso 7 |

«Innecesario» solo significa duplicado exacto o parcial/temporal (`.part`, `.tmp`); **nunca** se borra: se queda en origen.

**Paso 5 — Pilotos (mover 3 archivos pequeños primero, uno por tipo, y probar deshacer).**

**Paso 6 — Mover verificado, sin sobrescribir, con registro**
Mismo volumen `D:` ⇒ `Move-Item` es un `rename` atómico (no copia ni borra datos). Si origen y destino estuvieran en volúmenes distintos, **no usar `Move-Item`**: copiar, verificar el hash y **dejar el original** (decisión explícita del usuario para retirarlo después). `applyImportPlan` (`lib/lab/importador/escanear.ts:539-640`) ya implementa «copiar a temporal, verificar hash, publicar sin sobrescribir (`COPYFILE_EXCL`, `:623`; `conflicto_destino`, `:599`) y, solo con `authorizedMove`, `unlink` del origen (`:634`)»; está disponible, pero usa **su** vocabulario de tipos (`CARPETA_POR_TIPO`, `:397`) distinto del de `modelos/` (M8) y **borra el origen** al mover: por esa razón el procedimiento oficial es el siguiente script, que no borra nada.
```powershell
$Log = "$Reg\movimientos.csv"
if (-not (Test-Path $Log)) { "Fecha,Accion,Origen,Destino,Bytes,Sha256Antes,Sha256Despues,Tipo,Familia,Confianza,Nota" | Out-File $Log -Encoding utf8 }
function Escribir-Log($acc,$o,$d,$b,$h1,$h2,$tipo,$fam,$conf,$nota) {
  ('{0},{1},"{2}","{3}",{4},{5},{6},{7},{8},{9},"{10}"' -f (Get-Date -Format o),$acc,$o,$d,$b,$h1,$h2,$tipo,$fam,$conf,$nota) | Out-File $Log -Append -Encoding utf8
}
function Mover-Verificado($Origen,$Destino,$Tipo,$Fam,$Conf) {
  $Origen  = (Resolve-Path -LiteralPath $Origen).Path
  $len = (Get-Item -LiteralPath $Origen).Length
  $h1  = (Get-FileHash -LiteralPath $Origen -Algorithm SHA256).Hash.ToLower()
  if (Test-Path -LiteralPath $Destino) {
    $hd = (Get-FileHash -LiteralPath $Destino -Algorithm SHA256).Hash.ToLower()
    if ($hd -eq $h1) { Escribir-Log "YA_EXISTE_IGUAL" $Origen $Destino $len $h1 $hd $Tipo $Fam $Conf "origen conservado"; return }
    Escribir-Log "CONFLICTO_HASH_DISTINTO" $Origen $Destino $len $h1 $hd $Tipo $Fam $Conf "NO movido"; return
  }
  if ((Split-Path $Origen -Qualifier) -ne (Split-Path $Destino -Qualifier)) { Escribir-Log "OMITIDO_OTRO_VOLUMEN" $Origen $Destino $len $h1 "" $Tipo $Fam $Conf "usar copia verificada"; return }
  New-Item -ItemType Directory -Force -Path (Split-Path $Destino) | Out-Null
  Move-Item -LiteralPath $Origen -Destination $Destino          # sin -Force: no sobrescribe
  $h2 = (Get-FileHash -LiteralPath $Destino -Algorithm SHA256).Hash.ToLower()
  if ($h2 -ne $h1) { Escribir-Log "ERROR_HASH_TRAS_MOVER" $Origen $Destino $len $h1 $h2 $Tipo $Fam $Conf "PARAR: revisar disco"; throw "Hash distinto tras mover: $Destino" }
  Escribir-Log "MOVIDO" $Origen $Destino $len $h1 $h2 $Tipo $Fam $Conf ""
}
# Uso: Mover-Verificado "D:\lora\x.safetensors" "D:\NexusjutsuData\models\loras\x.safetensors" "lora" "wan2.2" "alta"
```
**Deshacer** (restaura cada `MOVIDO` solo si el origen sigue libre y el hash coincide):
```powershell
Import-Csv "$Reg\movimientos.csv" | Where-Object Accion -eq "MOVIDO" | Sort-Object Fecha -Descending | ForEach-Object {
  if ((Test-Path -LiteralPath $_.Destino) -and -not (Test-Path -LiteralPath $_.Origen)) {
    $h = (Get-FileHash -LiteralPath $_.Destino -Algorithm SHA256).Hash.ToLower()
    if ($h -eq $_.Sha256Antes) { New-Item -ItemType Directory -Force -Path (Split-Path $_.Origen) | Out-Null; Move-Item -LiteralPath $_.Destino -Destination $_.Origen }
    else { Write-Warning "Hash cambiado, no se deshace: $($_.Destino)" }
  } else { Write-Warning "No se puede deshacer (falta destino o origen ocupado): $($_.Origen)" }
}
```
Al terminar: reiniciar Nexusjutsu; **Configuración → Modelos**: las carpetas de `models\` se reescriben en `extra_model_paths.yaml` en cada arranque (`supervisor.ts:296`); verificar que ComfyUI lista los LoRA nuevos (`GET /object_info/LoraLoader`) y ejecutar la verificación de modelos de Codex (`lib/models/state.ts`, comprueba tamaño y hash conocido de cada archivo del catálogo, `:7-27`). Un archivo movido que **no** esté en el catálogo de Codex será visible para ComfyUI pero Nexusjutsu no lo reconocerá como «modelo instalado» (NO VERIFICADO cómo lista LoRA manuales).

**Paso 7 — Imágenes y vídeos (`D:\imagenes`, `D:\video`)**
No son modelos y **no** deben copiarse a `library\`: `library\` está indexado por `db\generations.json` y lo cuentan y borran `storageBytes` (`limits.ts:90`) y la baja de usuario (`user-data.ts:40,72`); archivos sueltos allí se contarían y podrían borrarse sin tener ficha. Procedimiento: inventario con `ffprobe` (solo lectura; debe estar en el PATH, `INSTRUCCIONES_CLAUDE_CODEX.md:30`): `ffprobe -v error -show_entries format=duration,size:stream=codec_name,width,height -of json "<archivo>"`; descartar (dejar en origen) lo ilegible; mover lo útil a `D:\NexusjutsuData\importados\imagenes|video\` con el **mismo** `Mover-Verificado`. Registrarlas en la biblioteca es una función que Codex tiene que construir (existe `createManual`, `library/generations.ts:129`, pero solo administración y sin adjuntar archivos: NO VERIFICADO cómo vincular salidas).

**Paso 8 — Informe final** (en `$Reg\resumen.md`): totales por decisión, GB movidos, lista de `CONFLICTO`/`DEJAR`, hashes de `movimientos.csv`. Guardar también `Get-FileHash` del propio `movimientos.csv`.

---

### 3.6 Almacenamiento multidisco (T18, añadido 2026-12-04)

Medidas provisionales del usuario, solo como ejemplo: interno 115,01 GiB · SSD externo 233,65 GiB · en evaluación 44,50 GiB. **SOLO EN EL PC**; nada de esto se ha probado con discos reales.

1. Abrir «Modelos y LoRA → Ubicaciones» (`/modelos/ubicaciones`) como administración. Añadir `D:\<carpeta de modelos>` como «Interna» y la carpeta del SSD como «Externa»; marcar «Escribir marcador» solo si se quiere (crea `.nexusjutsu-ubicacion.json`, nunca sobrescribe). La carpeta en evaluación se registra «En evaluación» y «Solo lectura»: no se le escribe nada y por defecto no se expone a los motores.
2. Escanear y «Comprobar conexión ahora»: cada disco debe salir «Conectada». Si Windows cambia la letra del SSD, debe reasociarse solo (aviso «ahora está en F:\…»). Comprobar que `cmd /d /c vol X:` y `(Get-Volume -DriveLetter X).UniqueId` devuelven lo que espera `lib/lab/modelos/volumenes.ts` (**NO VERIFICADO** con salidas reales; el patrón no depende del idioma).
3. Desconectar el SSD: sus modelos deben salir «Desconectado» (no «Faltante» ni «Dañado»); un trabajo que los use queda «Pendiente de validación» con «el disco «SSD externo» no está conectado», salvo que exista copia idéntica (por hash) en el interno, que se usa. Desconectarlo a mitad de un trabajo debe dar «Ubicación desconectada… El modelo no está dañado». Reconectar: todo vuelve a «Disponible».
4. Generar `extra_model_paths.yaml` (vista previa → escribir con confirmación en la carpeta de ComfyUI con `main.py`; si existe uno propio se guarda `extra_model_paths.yaml.bak`). Reiniciar ComfyUI y comprobar que lista los modelos de ambos discos. No se usan enlaces simbólicos.
5. Forge Neo: copiar los argumentos de «Forge Neo (argumentos equivalentes)» (`--ckpt-dirs`, `--lora-dirs`, `--vae-dirs`, `--text-encoder-dirs`, leídos del código de la rama `neo`; los marcados «sin verificar» no están confirmados) en `COMMANDLINE_ARGS` de `webui-user.bat`.
6. Integración en el código de Codex: `s.modelosMultidisco` y `s.ubicaciones` cuelgan de `lib/lab/app/servicios.ts`; si se sustituye `servicios.ts` por la capa de Codex, conservar la envoltura `conGuardiaDeModelos` de los ejecutores, la llamada `fijarClasificadorErrorDisco` y que la cola pase el trabajo a `disponible(t)`. Ningún paso borra ni mueve modelos (`POLITICA_CONSERVACION`): todos los LoRA de imagen y sus bases se conservan; la vista «LoRA ↔ base» avisa de bases ausentes.

### 3.7 Reintentos (T17, añadido 2026-12-04)

«Reintentar» reanuda desde la última etapa válida (`manifiesto.json`); «Reiniciar desde cero» (`POST /cola/:id/reiniciar`) borra el progreso y repite todo. Si cambia una etapa, solo se repiten sus dependientes (motivo en `estado-etapas.json` → `invalidacion`). Si la cola de Codex (`lib/queue/`) sustituye a la del laboratorio, debe ofrecer las dos acciones con la misma semántica. **SOLO EN EL PC:** comprobarlo con etapas que usen GPU.

### 3.8 Cierre de la nube (añadido 2026-12-04)

- **Orden exacto de integración, errores conocidos y criterios de aceptación: `docs/lab/cierre/GUIA_DEFINITIVA_CODEX.md`** (prevalece en el orden).

- Qué está verificado en la nube y qué requiere Windows, GPU o modelos reales: tabla en `docs/lab/PLAN_MAESTRO_NUBE.md` → «Verificado en la nube frente a lo que requiere el PC». Lo que la tabla no marca como real **no se da por bueno** hasta validarlo en el PC.
- Cola: `detener()` vacía las escrituras de progreso en vuelo (T19). Si la cola de Codex sustituye a la del laboratorio, conservar esa garantía (prueba `test/lab/trabajos-detener-escrituras.test.ts`).
- Ramas: no se ha borrado ninguna (orden del usuario). `wip/agentes-en-curso` contiene solo instantáneas ya integradas en `ccr-121d3786-khqmzu`; las ramas de sesiones anteriores siguen en `origin`. Borrarlas solo con autorización expresa.
- Integración: partir de `ccr-121d3786-khqmzu` (al día en GitHub). Sin ZIP: el código está en GitHub. Pruebas en el PC: `npm test`, `node --test --experimental-strip-types test/lab/*.test.ts` y `npm run build`.

## 4. Instalador Electron: instalación limpia, actualización, reparación, restauración, rollback, datos existentes

### 4.1 Lo que ya existe (verificado en el código)
| Capacidad | Dónde | Estado |
|---|---|---|
| NSIS por usuario (`perMachine: false`), elegir carpeta de instalación, accesos directos, licencia, idioma es_ES | `electron-builder.yml:61-77` | existe |
| Portable (no se actualiza solo) | `electron-builder.yml:79-80`, `main.ts:277` | existe |
| Requisito Windows 10 22H2 (build 19045) / x64 | `installer.nsh:106-118` | existe |
| Página de carpeta de datos (`HKCU\Software\Nexusjutsu\DataDir`), rechaza carpeta con contenido ajeno sin marcador | `installer.nsh:18-103, 127-129` | existe |
| ACL propia y marcador en datos | `installer.nsh:130-160`, `datos.ts:84-112` | existe |
| **Detección de datos existentes**: reinstalar reutiliza `DataDir` del registro y acepta esa carpeta aunque no tenga marcador (versiones antiguas) | `installer.nsh:89-92, 121-124`, `datos.ts:152` | existe |
| **Desinstalación que conserva datos** por defecto, nunca en silencio ni en actualización; solo borra subcarpetas conocidas y solo si hay marcador | `installer.nsh:164-190`, `electron-builder.yml:71` (`deleteAppDataOnUninstall: false`) | existe |
| **Actualización** con `electron-updater` desde GitHub Releases, `autoDownload = false`, `sha512` de `latest.yml`, firma opcional con `publisherName` | `main.ts:277-290`, `electron-builder.yml:40-59` | existe; **nunca probada de extremo a extremo** (sin Release publicada no hay nada que descargar, skill `windows-electron`) |
| Instancia única, cierre ordenado de hijos, reintentar si el servidor cae, `--smoke-test` | `main.ts:406-435, 164-200, 19` | existe |
| CI en `windows-latest`: instalar `/S /D=C:\NxTest`, comprobar archivos y DataDir, prueba de humo, desinstalar en silencio y comprobar que se conservan datos | `windows.yml:107-209` | existe, **sin ejecución real citada en este repositorio** |

### 4.2 Lo que falta (búsqueda sin resultados en `electron/`, `build/`, `docs/ESCRITORIO.md`, `docs/MANUAL_INSTALACION.md`)
1. **Reparación**: no hay opción «Reparar». Camino soportado por NSIS: volver a ejecutar el mismo `Nexusjutsu-Setup.exe` sobre la instalación existente (misma carpeta). **NO VERIFICADO** que conserve todo; probarlo (4.5, T7).
2. **Restauración de datos**: no hay función. Camino: respaldo manual de `db\` y de `%APPDATA%\Nexusjutsu\config.json` + clave de registro (3.5 paso 0). Codex puede añadir una copia automática de `db\` a `respaldos\` antes de actualizar (aditivo).
3. **Rollback**: no hay. `electron-updater` instala sobre la versión previa; para volver atrás: conservar el `Nexusjutsu-Setup.exe` anterior (artefactos de Actions o Release) y reinstalarlo **sobre** la misma carpeta con los datos intactos. No existe versionado de esquema de datos (solo `schema: 1` en ajustes, `settings.ts:76`, y en `install.json`): una versión antigua puede no entender datos nuevos (`db\lab-*.json` se ignorarían por nombre, pero **NO VERIFICADO**). Regla: **respaldo de `db\` obligatorio antes de cada actualización**.
4. **Migración de datos al cambiar de carpeta**: `nx:set-data-dir` no mueve nada (`main.ts:262-271`). Para pasar de `%LOCALAPPDATA%\Nexusjutsu\datos` a `D:\NexusjutsuData`: cerrar la app, **copiar** (`robocopy ... /E /COPY:DAT /DCOPY:DAT /R:1 /W:1`, sin `/MIR` ni `/PURGE`), comparar tamaños y hashes de `db\*.json`, fijar el registro y arrancar; el original se conserva hasta que el usuario decida.
5. **Empaquetado del laboratorio**: `build/prepare-server.mjs` y `electron-builder.yml` no incluyen nada de `lib/lab` salvo lo que Next trace (4.3).
6. **El instalador no instala Python/LightX2V ni modelos** (por diseño, `electron-builder.yml:29-30`).
7. **Firma**: sin certificado SmartScreen avisa (`windows.yml:78-81`); comprar uno requiere autorización del usuario.

### 4.3 Qué cambiar para que el laboratorio vaya dentro del instalador (cuando se decida D1)
- Si corre **en el proceso de Next** (recomendado): el código TS lo compila Next al importarlo; copiar los estáticos (`lib/lab/app/estatico/**`, `lib/lab/diseno/nexus-lab.css`) a `build/server/lib/lab/...` en `prepare-server.mjs` y construir las rutas con `process.cwd()` (el servidor se ejecuta con `cwd = carpeta del servidor`, `electron/servidor.ts:58`). Comprobar que `build\server` contiene esos archivos y que `resources\server\lib\lab\app\estatico\cliente.js` existe tras instalar (añadirlo a la lista de `windows.yml:121`).
- Si corre como **proceso aparte** con `node --experimental-strip-types`: hay que empaquetar `lib/lab` **fuera de `node_modules`**, usar el Node de Electron (`ELECTRON_RUN_AS_NODE=1`, fusible activo, `electron-builder.yml:16`), pasarle la URL del motor por una variable **añadida a la lista blanca** (`seguridad.ts:15-26`) o consultar la API de Next, y arrancarlo/pararlo en `electron/servidor.ts` junto al servidor. Más piezas móviles: menos recomendado.
- En cualquier caso, **ampliar la prueba de humo** (`modoPrueba`, `main.ts`) para que compruebe que las pantallas del laboratorio responden 200 en loopback.

### 4.4 Cómo conservar `D:\NexusjutsuData` en instalación, actualización y desinstalación
- **Instalar**: fijar el registro (3.3.2) y crear el marcador (3.3.1) antes; en el instalador interactivo la página muestra `D:\NexusjutsuData`; **no** elegir una carpeta dentro de `D:\Nexusjutsu` (la desinstalación elimina la carpeta de la app).
- **Actualizar** (autoupdater o Setup nuevo): `isUpdated` evita el borrado (`installer.nsh:165`). Antes: respaldo de `db\` en `respaldos\`.
- **Desinstalar**: responder **«No»** a «¿borrar también tus datos?» (`installer.nsh:176`, botón por defecto). Con «Sí» se borrarían `db, library, characters, models, engine, logs` de `D:\NexusjutsuData` **incluidos los LoRA ya movidos**. Antes de la primera prueba de desinstalación hacer copia de `models\` o usar una carpeta de datos de prueba.
- **Detección de datos existentes**: ya la hace el instalador/app por registro + marcador (4.1). **Añadir a la prueba manual** el caso «registro apunta a un disco que no está» (hallazgo 3.3.3).

### 4.5 Pruebas manuales exactas en Windows (el instalador NO se considera validado hasta completarlas con evidencia)
Registrar para cada una: fecha, commit, hash SHA-256 del instalador, captura/log, resultado. Usar una copia de prueba de los datos (`D:\NexusjutsuData-prueba`) salvo T11.

| # | Prueba | Pasos | Aceptación |
|---|---|---|---|
| T1 | Origen del instalador | Descargar el artefacto `nexusjutsu-windows` de un run de Actions con el commit a probar; `Get-FileHash .\Nexusjutsu-Setup.exe -Algorithm SHA256` | hash anotado; `latest.yml` con `sha512` |
| T2 | SmartScreen / firma | Ejecutar el instalador; `Get-AuthenticodeSignature .\Nexusjutsu-Setup.exe` | si no hay firma: aviso esperado y anotado, no es fallo |
| T3 | Instalación limpia interactiva | Equipo sin Nexusjutsu (o usuario nuevo): elegir `D:\Nexusjutsu` y datos `D:\NexusjutsuData-prueba` | Se instala; acceso directo; entrada en «Aplicaciones»; `reg query HKCU\Software\Nexusjutsu /v DataDir` = la elegida; existe `.nexusjutsu-data` |
| T4 | Primer arranque | Abrir Nexusjutsu | ventana principal, sin errores; se crean `db\`, `logs\`; `logs\engine.log` si el motor está instalado |
| T5 | Instalación silenciosa | `Start-Process .\Nexusjutsu-Setup.exe -ArgumentList "/S","/D=D:\Nexusjutsu" -Wait` (con el registro de 3.3.2 ya fijado) | código 0; archivos de `windows.yml:121`; DataDir correcto |
| T6 | Actualización sobre la misma carpeta | Instalar versión N; crear un usuario, un ajuste y una generación; instalar versión N+1 encima (interactivo y `/S`) | datos intactos, sesión conservada o pide login sin perder cuentas; versión nueva en «Acerca de» |
| T7 | Reparación | Borrar a mano `resources\server\server.js`; volver a ejecutar el Setup **de la misma versión** | archivo restaurado; datos intactos |
| T8 | Actualización por electron-updater | Publicar una Release de prueba **privada del usuario** con `latest.yml`; Configuración → comprobar actualizaciones → descargar → reiniciar (`main.ts:277-290, 255-259`) | se instala la versión nueva; `sha512` verificado. **No puede probarse sin Release publicada**; el repositorio es del usuario (`electron-builder.yml:43-44`) |
| T9 | Rollback | Con N+1 instalada y respaldo de `db\`: instalar el Setup de N encima | arranca; si no entiende datos nuevos, **restaurar `db\`** desde `respaldos\`; anotar si hizo falta |
| T10 | Datos existentes / reinstalación | Desinstalar «No»; reinstalar apuntando al mismo `D:\NexusjutsuData-prueba` | sin aviso de «carpeta con otros archivos»; cuentas, ajustes y generaciones presentes |
| T11 | Carpeta con contenido previo | Instalar eligiendo `D:\NexusjutsuData` **con** modelos movidos | sin marcador: el instalador la rechaza (`installer.nsh:97`); con marcador creado a mano: aceptada. Anotar |
| T12 | Desinstalación «Sí» (SOLO con datos de prueba) | Desinstalar, «Sí» | se borran solo `db, library, characters, models, engine, logs`; quedan `lab\`, `respaldos\`, `importados\` y la carpeta si no está vacía |
| T13 | Desinstalación silenciosa | `& "D:\Nexusjutsu\Uninstall Nexusjutsu.exe" /S` | datos intactos (`windows.yml:207`), accesos y entrada de desinstalación retirados |
| T14 | Disco de datos ausente | Con el registro apuntando a una letra no disponible, arrancar | **hallazgo 3.3.3**: documentar qué hace (hoy: cae a `%LOCALAPPDATA%` y reescribe el registro) |
| T15 | Instancia única y cierre | Abrir dos veces; cerrar; `Get-Process Nexusjutsu,python -ErrorAction SilentlyContinue` | una ventana; sin procesos huérfanos (ComfyUI incluido) |
| T16 | Caída del servidor interno | `Stop-Process` del proceso del servidor | diálogo «Reintentar/Salir» (`main.ts:191-200`) y recuperación |
| T17 | Acceso remoto tras actualizar | Ver sección 5 | solo loopback + Serve |
| T18 | Laboratorio dentro del instalador | Con D1 aplicado: abrir cada pantalla del laboratorio desde el instalador | 200 en todas; CSS/JS cargan; un solo login |
| T19 | Antivirus / rutas largas | Instalar con Defender activo; ruta de datos de 200+ caracteres | sin fallo de `rename` en `db\`; si falla, documentar (el `rename` atómico de `store/index.ts:48-59` es el punto sensible) |

---

## 5. Acceso remoto privado con Tailscale (qué hay y prohibiciones)

**Lo que hay** (`docs/ACCESO_REMOTO.md`): la app escucha solo en `127.0.0.1` (`electron/servidor.ts:66`, `electron/acceso.ts:33`); con «Permitir el acceso desde mis dispositivos» usa un **puerto fijo** (47860 por defecto, `settings.ts:11`; modo `fijo`/`ocupado`/`local`, `acceso.ts:45-56`) y el usuario conecta `tailscale serve --bg 47860` (`ACCESO_REMOTO.md:20`). Exige cuenta de administración creada antes (`settings.ts:132`). `lib/lab/acceso/tailscale.ts` **solo lee** `tailscale status --json` y `tailscale serve status --json` y detecta Funnel activo (`:40-58`); **no está conectado** a Configuración (`CONEXIONES.md`) y su formato JSON está **sin verificar** con la versión instalada (`tailscale.ts:5`).

**Pasos para Codex (PowerShell)**
1. Instalar Tailscale (tailscale.com/download) en el PC y en el móvil, **misma cuenta**. `tailscale version`.
2. Crear la cuenta de administración en Nexusjutsu → **Usuarios**; activar Configuración → Mis dispositivos; **reiniciar** hasta ver «Activo en el puerto 47860».
3. `tailscale serve --bg 47860` (una vez). Comprobar: `tailscale serve status` y `tailscale serve status --json`.
4. Que **Funnel esté apagado**: `tailscale funnel status` debe decir que no hay nada expuesto; si algo está: `tailscale funnel reset`.
5. Comprobar que **solo** escucha en loopback:
   ```powershell
   Get-NetTCPConnection -State Listen | Where-Object { $_.OwningProcess -in (Get-Process Nexusjutsu,node,python -ErrorAction SilentlyContinue).Id } |
     Select-Object LocalAddress, LocalPort, OwningProcess | Sort-Object LocalPort
   ```
   Todo debe ser `127.0.0.1` (o `::1`). Cualquier `0.0.0.0`/`::` = **fallo**: parar y corregir.
6. Probar desde el móvil con Tailscale encendido (`https://<equipo>.<tailnet>.ts.net`) y **sin** Tailscale (debe no cargar).
7. Con el laboratorio integrado (D1): **no** crear un segundo `tailscale serve` para su puerto; el laboratorio va por detrás de la ruta autenticada de Next (2.4), con un solo puerto servido. El puerto del laboratorio (loopback, aleatorio) no se publica nunca.
8. Corregir `ACCESO_REMOTO.md:14` («12 caracteres») a 10, que es lo que exige el código (`passwords.ts:5`).

**Prohibiciones explícitas (no negociables)**
- **PROHIBIDO `tailscale funnel`** (ninguna variante, ni `--funnel` en `serve`, ni habilitar «Funnel» en el panel de Tailscale para este equipo): publica la app en Internet (`ACCESO_REMOTO.md:37-38`).
- **PROHIBIDO** exponer el laboratorio (`lib/lab/app`) o ComfyUI/LightX2V/el proxy en `0.0.0.0` o `::`; ComfyUI y el proxy no tienen autenticación (`supervisor.ts` comentario de `managedConfig`; `lightx2v-cliente.ts:176-198` ya fuerza `--host 127.0.0.1` y avisa de que el servidor por defecto abre métricas en `0.0.0.0:8001` sin autenticación).
- **PROHIBIDO** abrir puertos en el router (NAT/UPnP), reglas de entrada del Firewall de Windows, túneles de terceros (ngrok, cloudflared…) o `tailscale serve --tls-terminated-tcp` hacia puertos distintos del de Nexusjutsu.
- **PROHIBIDO** desactivar `instrumentation.ts:5-20` (fallo de arranque si hay listener no loopback sin contraseña) o la comprobación `crossOriginDenied` (`lib/http.ts:184-213`).
- Cada invitado = cuenta propia con rol `guest` (límites en `settings.guestLimits`, `settings.ts:12`); nunca compartir la de administración.

---

## 6. Lista de comprobación final para Codex (PowerShell) y criterios de aceptación

Ejecutar en `D:\claude\nexusjutsu` (rama `integracion/lab-nube`). Cada bloque debe quedar con su salida guardada en `docs\lab\pruebas\INTEGRACION_<fecha>.md`.

```powershell
# 6.1 Base y limpieza
git status --short; git branch --show-current; git log --oneline -3
git diff --stat integracion/claude-cloud-fase5-20261203 -- lib/store lib/auth lib/queue lib/engine lib/system electron build   # solo cambios ADITIVOS
# 6.2 Dependencias y baterías
npm ci
npm test                                                           # = N pruebas de la base + las nuevas; tsc --noEmit incluido
node --test --experimental-strip-types test/lab/*.test.ts          # pruebas del laboratorio (no están en npm test)
npx tsc --noEmit
npm run continuidad                                                # mapa y documentación
# 6.3 Compilación
npm run build:next; npm run build:electron; node build/make-icons.mjs; npm run dist:win
Get-FileHash release\Nexusjutsu-Setup.exe, release\Nexusjutsu-Portable.exe -Algorithm SHA256
Select-String -Path release\latest.yml -Pattern sha512
# 6.4 Seguridad de red
Get-NetTCPConnection -State Listen | Where-Object { $_.LocalAddress -notin "127.0.0.1","::1" -and $_.OwningProcess -in (Get-Process Nexusjutsu,node,python -ErrorAction SilentlyContinue).Id }   # debe estar VACÍO
tailscale funnel status; tailscale serve status
# 6.5 Datos y motor
reg query HKCU\Software\Nexusjutsu /v DataDir                      # = D:\NexusjutsuData
Test-Path D:\NexusjutsuData\.nexusjutsu-data
Get-ChildItem D:\NexusjutsuData -Directory | Select-Object Name
Get-Content D:\NexusjutsuData\logs\engine.log -Tail 30
& "$env:SystemRoot\System32\nvidia-smi.exe"
# 6.6 Migración de modelos (si se hizo)
Import-Csv (Get-ChildItem D:\NexusjutsuData\respaldos\migracion-*\movimientos.csv | Select-Object -Last 1) | Group-Object Accion | Select-Object Count, Name
```

**Criterios de aceptación** (todos; si uno falla, no está terminado)
1. `npm test` verde con **≥ el número de pruebas de la base de Codex** (ninguna prueba original modificada ni borrada: `git diff` sobre `test/*.test.ts` solo añade archivos nuevos); pruebas de `test/lab/` verdes; `tsc` 0 errores; `npm run continuidad` sin errores.
2. Diff de `lib/store`, `lib/auth`, `lib/queue`, `lib/engine`, `lib/system`, `electron`, `build` = solo adiciones o cambios mínimos justificados; ninguna función original eliminada.
3. **Una** identidad (un login), **un** almacén (`db\lab-*.json`), **un** supervisor de ComfyUI, **un** árbitro de GPU; prueba de no-solape verde.
4. `COMFYUI_URL` dinámico: el laboratorio funciona tras reiniciar el motor (puerto nuevo).
5. Cuotas, límites de invitado y baja de usuario cubren también los datos del laboratorio.
6. Ningún listener fuera de loopback; Funnel apagado; `tailscale serve --bg 47860` funcionando.
7. Instalación limpia, actualización, reparación, desinstalación «No» y datos existentes (T3–T13) **con evidencia**; hasta entonces el informe dice «instalador **no validado**».
8. Migración de discos (si se hace): `movimientos.csv` completo, **0** archivos sobrescritos, **0** borrados, todos los `MOVIDO` con `Sha256Antes = Sha256Despues`, y `deshacer` probado en el piloto.
9. Documentación al día: `MAPA_PROYECTO.md`, `docs/lab/RELEVO_NUBE.md`, `docs/lab/arquitectura/CONEXIONES.md` (filas «Aislado/Pendiente» actualizadas), cabecera fechada y regla «lo más reciente gana» (`docs/continuidad/REGLAS_DE_DOCUMENTACION.md`).
10. Lo que sigue **sin validar** se declara: GPU/ComfyUI real del laboratorio (`comfy.ts:5`), LightX2V en Windows, benchmark y calibración de reservas (`INSTRUCCIONES_CLAUDE_CODEX.md:53` pasos 6-8), Tailscale JSON (`tailscale.ts:5`).

---

## 7. Lo que NO se puede saber desde aquí y decisiones pendientes

**SOLO EN EL PC / no determinable por la nube**
- Todo el contenido de `D:\lora`, `D:\imagenes`, `D:\video`, `D:\text_encoders`, `D:\descargas_nexusjutsu` (nunca inspeccionados), su estructura, tamaños, hashes, qué es compatible o está dañado.
- La base `integracion/claude-cloud-fase5-20261203` (`72deb3b`, 613 pruebas): su diferencia con este árbol, qué incluyen las 613, y los archivos que solo viven allí (`PLAN_MAESTRO.md`, `AGENTS.md`, `CLAUDE.md`, `docs/REGLAS_AGENTES.md`, `INSTRUCCIONES_CLAUDE_CODEX.md:8`).
- Comportamiento real de `rename`/`fsync` con antivirus en Windows (A7), de `nvidia-smi` con la RTX 5070 Ti, de ComfyUI real con el cliente del laboratorio, del WebSocket, de LightX2V en Windows, de `tailscale serve status --json` en la versión instalada, de la versión de Node dentro de Electron 45.
- Si hay `D:\ComfyUI`, Pinokio o Forge-Neo (las rutas de `carpetas-conocidas.ts:29-35` son suposiciones, estado «sin verificar en el PC»).
- Si existe una Release publicada en GitHub (actualizaciones) y si el repositorio es privado (necesita token, skill `windows-electron`).

**NO VERIFICADO por falta de lectura** (Codex debe leerlo antes de implementar): `lib/tools/runner.ts`, `lib/library/record.ts`, `serve.ts`, `watcher.ts` (recuperación tras caída, forma de `outputs`); `lib/models/env.ts`/`compat.ts` (cómo se listan LoRA manuales); `lib/http.ts` completo; `lib/lab/importador/safetensors.ts` (validación de offsets); si el laboratorio limpia `input/nexus-lab` de ComfyUI.

**Decisiones pendientes (las toma el usuario con Codex; mi recomendación entre paréntesis)**
- **D1** — Cómo corre el laboratorio: en el proceso de Next desde `instrumentation.ts` con puerto de loopback detrás de una ruta autenticada (recomendado) / proceso aparte con Node de Electron / reescribir pantallas como páginas Next (más trabajo).
- **D2** — CSRF del laboratorio: token derivado por sesión (recomendado, 2.2) / solo `crossOriginDenied` de Codex.
- **D3** — Cola: mantener dos colas con árbitro común (recomendado ahora) / fusionar más adelante.
- **D4** — Marcador y ACL de `D:\NexusjutsuData`: crear el marcador a mano y aplicar `icacls` aparte (recomendado) / dejar que la app lo haga (lento y puede cortar herencia sobre contenido existente).
- **D5** — Borrar `lab\` en el desinstalador al responder «Sí» (sí, si se quiere coherencia) / dejarlo.
- **D6** — Si se quiere usar modelos sin moverlos: ampliar `extraModelPathsYaml` con varias raíces (cambio de Codex).
- **D7** — Certificado de firma (gasto: requiere autorización del usuario).

**Resumen de conflictos**: ver las tablas A1–A7, B1–B9, C1–C7, M1–M8 y E1–E4 de las secciones 2.1–2.5 y el hallazgo 3.3.3 (reescritura del puntero de datos).
