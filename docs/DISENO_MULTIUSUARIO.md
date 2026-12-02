# Diseño técnico: multiusuario y acceso remoto

Complementa [PLAN_MULTIUSUARIO.md](PLAN_MULTIUSUARIO.md). Si el código y este documento se contradicen, hay que corregir uno de los dos y anotarlo aquí.

## Principios
- **El PC del dueño sigue siendo administrador sin iniciar sesión.** La ventana de Electron lleva el token de sesión por arranque (`NEXUSJUTSU_SESSION_TOKEN`, cookie `nexusjutsu_session`), y quien lo presenta es administrador.
- **Las cuentas solo son necesarias para entrar desde fuera** (celular o tablet por Tailscale).
- **Compatibilidad hacia atrás:** sin usuarios creados, todo funciona como antes. El modo con contraseña única (`NEXUSJUTSU_PASSWORD`, Basic) se mantiene para despliegues sin Electron y cuenta como administrador.
- **Sin dependencias nativas.** Hash con `scrypt` de `node:crypto` y almacenamiento con `lib/store` (JSON con escritura atómica).

## Identidad: `Principal`
`lib/auth/principal.ts` exporta `getPrincipal(request): Promise<Principal | null>`, con esta forma:

```ts
type Principal = { kind: "local" | "user" | "password" | "dev"; role: "admin" | "guest"; userId: string | null; username: string | null };
```

Orden de resolución:
1. **Token de Electron válido** → `{kind: "local", role: "admin", userId: <id del administrador principal o null>}`.
2. **Cookie de usuario** `nexusjutsu_user` válida y usuario activo → `{kind: "user", role: <rol del usuario>, userId}`.
3. **Basic con `NEXUSJUTSU_PASSWORD`** correcto → `{kind: "password", role: "admin", userId: null}`.
4. **Sin contraseña, sin token configurado y Host local** (desarrollo con `npm run dev`) → `{kind: "dev", role: "admin", userId: null}`.

En cualquier otro caso, `null`.

`apiAccess(request)` deja de devolver solo un error y pasa a devolver `{ principal } | { response }`, o existe `requireAccess(request, { admin?: boolean })` con esa misma forma. Todas las rutas lo usan. Además, las rutas de administración exigen `role === "admin"`.

**Protección CSRF:** se mantiene la comprobación de `Origin` y `Sec-Fetch-Site`. Detrás de `tailscale serve`, el esquema llega por `X-Forwarded-Proto`. Si falta, se acepta un `Origin` cuyo **host** coincide con `Host`.

## Usuarios (`db/users.json`)
```ts
type User = {
  id: string;            // igual que el username: [a-z0-9_-]{3,32}, inmutable
  username: string;
  role: "admin" | "guest";
  passwordHash: string;  // "scrypt$N$r$p$salt_b64$hash_b64"
  disabled: boolean;
  createdAt: string;
  mustChangePassword?: boolean;
};
```
- **Contraseñas:** mínimo 10 caracteres.
- **Administrador principal:** el primer administrador creado. Solo se puede crear con `POST /api/auth/setup`, que exige que no haya usuarios y que quien llama sea `kind: "local"` o `"dev"`. Desde fuera no se puede.
- **No hay registro abierto.** Las cuentas se crean con `POST /api/users`, solo con rol administrador.
- **No se puede eliminar ni desactivar** al último administrador activo, ni a uno mismo.

## Sesiones (`db/sessions.json`)
- **Identificador:** se generan 32 bytes aleatorios y la cookie lleva su valor en base64url. En disco solo se guarda `sha256(token)`.
- **Datos guardados:** `{ id: sha256, userId, createdAt, lastSeenAt, expiresAt }`. Caducan a los 30 días o tras 7 días sin uso.
- **Cookie:** `nexusjutsu_user`, `HttpOnly`, `SameSite=Lax`, `Path=/`, y `Secure` cuando la petición llega por https (`X-Forwarded-Proto: https`).
- **Invalidación:** cambiar la contraseña, desactivar o eliminar un usuario borra sus sesiones. Cerrar sesión borra la sesión actual.
- **Intentos fallidos:** el inicio de sesión reutiliza la espera progresiva de `lib/http.ts` (`waitAfter` y `recordFailure`).

## Rutas nuevas
| Ruta | Quién | Qué hace |
|---|---|---|
| `GET /api/auth/me` | cualquiera con acceso | principal actual y si hay usuarios |
| `POST /api/auth/login` | público | `{username, password}` → cookie |
| `POST /api/auth/logout` | sesión de usuario | borra la sesión |
| `POST /api/auth/setup` | local o dev, sin usuarios | crea el administrador principal |
| `PUT /api/auth/password` | usuario | cambia su contraseña (pide la actual) |
| `GET/POST /api/users` | administrador | listar y crear |
| `PATCH/DELETE /api/users/[id]` | administrador | rol, desactivar, restablecer contraseña; al eliminar, `?archivos=borrar\|conservar` |

**Páginas:**
- `/entrar` (pública): inicio de sesión.
- `/usuarios` (administrador): gestión de cuentas, más el asistente para crear el administrador principal si aún no existe.
- **Menú de cuenta** en `AppShell`: muestra el usuario, permite cambiar la contraseña y cerrar sesión.

En `proxy.ts`, una página sin principal redirige a `/entrar?next=…`. Con contraseña Basic se mantiene el 401.

## Propiedad de los datos (fase 4)
- `Generation`, `Character` y `Project` reciben `ownerId?: string`, que se asigna al crear con `principal.userId`.
- **Visibilidad:**
  - el administrador ve todo;
  - un invitado ve solo lo que tiene `ownerId === userId`;
  - los registros sin `ownerId` (anteriores a esta fase o creados por el administrador sin cuenta) solo los ve el administrador.
- **Carpetas en disco:**
  - con dueño: `<outputsDir>/usuarios/<userId>/<generationId>/` y `<dataDir>/characters/usuarios/<userId>/<id>/`;
  - sin dueño: las rutas actuales, sin migración.
- **Rutas con id** (generaciones, sus archivos, cancelar y repetir, personajes y sus fotos, proyectos): si no es del principal, se responde **404**, no 403, para no revelar que existe.
- **Rutas legado:**
  - `/api/jobs/[id]` y sus eventos y salidas: se busca la generación por `jobId` y se comprueba su dueño; si no hay generación, solo pasa el administrador;
  - `/api/picture` y `POST /api/jobs` (modo clásico): solo administrador.
- **Solo administrador:**
  - motor (`/api/engine/*`);
  - catálogo y descargas de modelos (escritura);
  - `PUT /api/settings`;
  - token de Hugging Face;
  - usuarios.

## Acceso remoto (fase 2)
- Ajuste `remoteAccess: { enabled: boolean; port: number }`, por defecto `{false, 47860}`. Solo se puede activar si existe un administrador principal.
- **Electron** lee el ajuste de `db/settings.json` al arrancar. Si está activo, usa ese puerto fijo; si no, uno aleatorio, como ahora. Siempre escucha en `127.0.0.1`.
- **Al cambiar el ajuste** hay que reiniciar la app; la interfaz lo indica.
- **Guía para el dueño** (`docs/ACCESO_REMOTO.md`): `tailscale serve --bg <puerto>`, compartir el dispositivo con amigos y **nunca** `funnel`.

## Ajustes por usuario (fase 5)
- Colección `db/user-presets.json`:
  ```ts
  { id, ownerId: string | null, tool, name, params, recommended: boolean, submittedToAdmin: boolean, createdAt, updatedAt }
  ```
- **Rutas:** en `/api/configuraciones`, porque `/api/presets` ya existe y sirve los tonos DCTL.

  | Ruta | Quién | Qué hace |
  |---|---|---|
  | `GET /api/configuraciones?tool=` | cualquiera con acceso | `{ role, presets }`; cada una con `mine` y `ownerName` |
  | `POST /api/configuraciones` | cualquiera | `{tool, name, params}`; 201 |
  | `PATCH` / `DELETE /api/configuraciones/[id]` | dueño o administración | `{name?, params?}`; ajena → 404 |
  | `POST` / `DELETE …/[id]/recomendar` | solo administración | marca o desmarca (403 a un invitado) |
  | `POST …/[id]/enviar` | invitado dueño | pone `submittedToAdmin: true` |
- **Permisos:**
  - un invitado ve sus configuraciones y las recomendadas; solo edita y borra las suyas (una ajena o una recomendada ajena responde 404);
  - el administrador ve todas (con dueño y si fue enviada), edita o borra cualquiera y marca o desmarca recomendadas;
  - **recomendar la de un invitado crea una COPIA con `ownerId: null`** y `recommended: true`; la original sigue siendo del invitado. Repetir la acción no duplica. Recomendar una propia del administrador la marca en el sitio;
  - un principal sin `userId` (local sin administrador creado, contraseña, desarrollo) guarda con `ownerId: null`; si hay administrador principal, el equipo local usa su id.
- **Validación:** nombre de 1 a 60 caracteres (se recorta), herramienta de `TOOL_IDS`, `params` objeto JSON de hasta 32 KB (413 si se pasa) y máximo 50 por usuario (409). Las copias recomendadas con `ownerId: null` no cuentan.
- **Qué se guarda** (decisión): solo parámetros técnicos y el modelo, **nunca archivos de entrada, personajes ni personas elegidas ni la semilla**. Son: `profile`, `modelId` (solo si se eligió a mano), `quality`, `durationSeconds` (si la herramienta lo usa), `format`, `negativePrompt`, `variations` y `options` (las opciones propias de cada herramienta, `tool-specs.ts`). Las instrucciones (`prompt`) solo si quien guarda marca «Guardar también las instrucciones». Al aplicar se valida cada valor contra lo que admite esa herramienta y lo desconocido se ignora, así una configuración vieja no rompe la página.
- **Interfaz:** `PresetPicker({ tool, params, prompt?, onApply })`, con grupos Recomendadas / Mías / Enviadas por invitados (y De otros usuarios, solo administración). Acciones: Guardar como…, Actualizar, Eliminar, Restaurar recomendada (la más reciente de la herramienta, o los valores por defecto si no hay), Enviar al administrador (invitado) y Marcar como recomendada (administración). Las seis páginas de creación comparten `components/workspace/Workspace.tsx`, así que se montó una sola vez ahí (`presetParams` y `applyPreset`).

## Cola por turnos y límites (fases 6 y 7)
**Planificador** en `lib/queue/scheduler.ts` para las herramientas nuevas (flujo B, `lib/tools/runner.ts`):
- Las ejecuciones nuevas quedan en etapa `queued`.
- Hay un solo trabajo activo a la vez contra ComfyUI.
- **Siguiente turno:** se elige por rotación entre los dueños que esperan. Si solo espera uno, sus trabajos se ejecutan en orden.
- **Adelantar:** el administrador puede marcar un trabajo para que vaya primero (`priority`).
- **Al reiniciar** la app, los trabajos en espera se reanudan en vez de marcarse como fallidos.

**Posición y tiempo:** `GET /api/queue` devuelve, por trabajo, `position`, `total` y `etaSeconds`. La estimación es la media de duración de los últimos trabajos de esa herramienta.

**Límites:**
- `settings.guestLimits = { maxQueued: 10, maxDurationSec, maxLongSidePx, maxSteps }`, editables por el administrador.
- Se aplican al crear un trabajo de invitado. Si se superan, responde 400 o 429 con un mensaje claro en español.
- El administrador no tiene límites.

**Flujo legado A** (modo clásico): va directo a ComfyUI y queda fuera del planificador. Solo lo puede usar el administrador.

## Notas de implementación (fases 6 y 7)
- **Dónde vive:** `lib/queue/order.ts` (orden y estimación, funciones puras), `lib/queue/scheduler.ts` (bucle, `enqueue`, `advance`, `snapshot`, `queueEntries`) y `lib/queue/limits.ts` (límites de invitados). `lib/tools/requests.ts` ya no arranca nada: `createFromForm`, `retryToolGeneration` y `detectFromRequest` terminan con `enqueue(id)`. `startRun` (runner) solo lo llama el planificador.
- **Etapa nueva `queued`** (contrato `GenerationStage`, `STAGES`, `STAGE_LABEL` «En espera»). Campos nuevos en `Generation`: `queuedAt` y `priority`. Mientras se crea (subida de archivos) la generación sigue en `pending`; al encolarse pasa a `queued`; al empezar su turno, `execute` la pone en `pending` con `startedAt` y sigue con las etapas reales de ComfyUI. La detección de personas también va por la cola (usa la GPU).
- **Un solo activo:** hay un único bucle (`drain`) por proceso, guardado en `globalThis` como `state.runs`. Ejecuta un trabajo, espera a que termine (la promesa de `startRun` nunca rechaza: un fallo queda en la generación) y vuelve a leer la cola. Si llega trabajo nuevo mientras corre, solo se marca `again`.
- **Orden (`planOrder`):** primero los adelantados (`priority` más alto primero; `POST /api/queue/[id]/adelantar` pone el máximo + 1). Después, rotación: le toca al dueño atendido hace más tiempo según el `startedAt` más reciente de sus trabajos (persistido, así que sobrevive a un reinicio); a igualdad, al que lleva más esperando; dentro de cada dueño, por `queuedAt`. Sin dueño (administración sin cuenta) cuenta como un dueño más (clave `""`). Con A,A,A,B en espera sale A,B,A,A; con un solo dueño, seguidos. Un adelantado también cuenta como turno servido de su dueño.
- **Cancelar en espera:** `cancelRun` marca `canceled` sin llamar a ComfyUI (ni `/free`). Para que el planificador no lo arranque a la vez, el id queda en `state.blocked` mientras se cancela y el planificador comprueba `isBlocked` justo antes de `startRun`, sin `await` entre medias; si aun así llegó a arrancar, se interrumpe como uno en curso. La administración cancela cualquier trabajo con la ruta de siempre (`getGenerationFor` le deja ver todos).
- **Reinicio (`resumeRuns`, una vez por proceso):** lo que estaba `queued` sigue en la cola y el planificador lo retoma en su turno; lo que se estaba ejecutando (cualquier otra etapa sin terminar) no tiene ejecutor y se marca `failed` como antes («Nexusjutsu se reinició mientras se generaba…»). Solo la primera llamada busca huérfanos: así un `pending` que se está creando en ese momento no se marca como fallido en llamadas posteriores. La llaman `GET /api/generations` y `GET /api/queue`. `simulateRestart()` existe solo para las pruebas.
- **Flujo heredado (modo clásico, `POST /api/jobs`, solo administración):** no pasa por la cola. Mientras haya un trabajo heredado vigilado (`legacyActive()` en `lib/library/watcher.ts`, que cuenta los vigilantes activos), el planificador no arranca nada nuevo y lo reintenta cada 3 s. Los vigilantes se cierran solos al terminar el trabajo o tras perder ComfyUI (como mucho unos 60 s), así que un trabajo heredado colgado no bloquea la cola para siempre. Un trabajo heredado que empieza mientras corre uno de la cola no espera: ComfyUI los ordena en su propia cola.
- **`GET /api/queue`** devuelve `QueueEntry[]`: lo que el principal ve (como antes) y, en los que esperan, `position` (1 = el siguiente), `total` (en espera en toda la cola) y `etaSeconds`. Los que esperan van primero, en el orden real. `ownerName` solo se rellena para la administración (`null` = administración/sin dueño). Un invitado ve su posición y el total, nunca los trabajos ajenos.
- **Estimación:** media de duración (`finishedAt − startedAt`) de los últimos 10 trabajos completados de cada herramienta. La espera de un trabajo es lo que le queda al activo (su media menos lo que lleva, mínimo 0) más la media de cada trabajo que va por delante, cada uno con la de su herramienta (más exacto que multiplicar la media de la propia herramienta cuando delante hay imágenes y vídeos mezclados; con una sola herramienta es lo mismo). Si falta la media de alguno, `null`. Es la espera hasta que empieza, no hasta que termina.
- **Interfaz:** `/cola` separa «En curso», «En espera» («Turno N de M · empieza en unos X min» y el aviso «Puedes cerrar la app; tu trabajo seguirá en la cola») y «Terminados». La administración ve el dueño de cada trabajo y los botones Adelantar y Cancelar. En las páginas de creación (`ResultStage`), un trabajo en espera muestra «En espera: turno N de M…» consultando `/api/queue` solo mientras espera.
- **Límites (fase 7)**, `settings.guestLimits` (por defecto `{ maxQueued: 10, maxDurationSec: null, maxLongSidePx: null, maxSteps: null }`; `null` = sin límite). Validación: `maxQueued` 1-100, duración 1-3600 s, lado largo 64-16384 px, pasos 1-1000; un valor guardado dañado vuelve al predeterminado. Se editan en Configuración → «Límites para invitados». La administración no tiene límites.
  - **Trabajos en la cola:** al crear, repetir y detectar personas, si el invitado ya tiene `maxQueued` trabajos propios sin terminar (en espera, en curso o creándose) → 429 «Ya tienes N trabajos en la cola (máximo M). Espera a que terminen.».
  - **Duración:** `plan.seconds` del enlace del modelo (la duración pedida o, si no se pide, la del vídeo de entrada). Afecta a los vídeos: texto/imagen a vídeo (Wan), sustitución y control de movimiento (SCAIL, Wan-Animate), baile, ampliación de vídeo e interpolación.
  - **Lado largo:** `plan.size` del enlace; si el enlace no lo da (Qwen-Image-Edit, BiRefNet y Real-ESRGAN conservan la entrada), el tamaño de la entrada × el factor de ampliación (`upscaleFactor`, 4 por defecto en las herramientas `*-upscale`). Si no hay ni plan ni entrada medible, no se limita.
  - **Pasos:** ninguna herramienta deja elegirlos; casi todas los fija la plantilla. Se limitan solo donde dependen de la petición, a través de la calidad: Wan 2.2 5B (12/20/30 en borrador/estándar/alta) y Qwen-Image-Edit (4 con LoRA Lightning, 40 en alta). `Plan.steps` (opcional) lo informa; en el resto no hay nada que limitar.
  - Al repetir se recalcula el plan con los parámetros y archivos guardados. Mensajes: 400 «El vídeo duraría X s y el máximo para invitados es Y s…», «El resultado tendría X px de lado largo…», «Con esta calidad el modelo usaría X pasos…».
- **Ajustes de pruebas existentes:** `test/settings.test.ts` (valores por defecto: incluye `guestLimits`) y `test/tools-runner.test.ts` («cancelar»: el segundo trabajo ya no llega a ComfyUI, espera su turno y se cancela sin llamar al motor; antes se comprobaba el borrado de la cola de ComfyUI con `POST /queue`, que sigue en `ComfyClient.cancel` para un trabajo nuestro que ComfyUI tenga en su cola detrás de otro).
- **Riesgos conocidos:** la primera petición tras arrancar podría marcar como fallido un trabajo que se esté creando en ese mismo instante (ventana mínima, ya existía). Un trabajo heredado lanzado durante uno de la cola se ejecuta después en ComfyUI sin pasar por la rotación. La estimación es orientativa (depende de la calidad y la duración de cada trabajo).
- **Pruebas:** `test/queue-order.test.ts` (6), `test/queue-scheduler.test.ts` (7) y `test/guest-limits.test.ts` (5).

## Notas de implementación (fase 3)
- **`requireAccess`** vive en `lib/auth/access.ts` y devuelve `{ principal } | { response }`. `apiAccess` (síncrona) se conserva en `lib/http.ts` solo como comprobación heredada sin cuentas; ninguna ruta la usa ya.
- **Los modos sin cuenta (`local`, `password`, `dev`) pasan por `authorize()` igual que antes**, incluida la comprobación de Host local con el token de Electron. Por eso, si hay token y contraseña Basic a la vez, siguen haciendo falta los dos (como antes). La cookie de usuario no necesita Host local: el navegador solo la envía al sitio que la creó.
- **Sin principal:** sin cuentas o con contraseña Basic, la API responde exactamente lo mismo que antes (401/403); con cuentas, 401 «Tu sesión ha terminado».
- **`proxy.ts` valida la sesión de verdad:** Next 16 ejecuta Proxy en el runtime de Node.js (no edge), así que puede leer `db/users.json` y `db/sessions.json` con `lib/store`. La redirección a `/entrar` usa el Host y `X-Forwarded-Proto` públicos (Next exige URL absoluta y `request.url` lleva la dirección interna). Además devuelve a Inicio a un invitado que abre `/modelos`, `/configuracion`, `/usuarios`, `/clasico` o `/bienvenida`.
- **`POST /api/users`** exige que ya exista el administrador principal, para que nadie salte el asistente creando antes un invitado.
- **`PUT /api/auth/password`** también vale para el equipo local (cambia la contraseña del administrador principal) y aplica la misma espera progresiva a la contraseña actual.
- **Pendiente para la fase 4** (resuelto en la fase 4, ver abajo): `/api/picture` y `POST /api/jobs` abiertos a invitados y `?archivos=borrar` sin efecto.

## Notas de implementación (fase 4)
- **Un solo sitio para la visibilidad:** `lib/auth/ownership.ts` (`canSee`, `visibleTo`, `assertVisible`, `ownerIdOf`, `ownerFolder`). La lógica de `lib` recibe el `Principal` desde la ruta; nunca lee la petición.
- **Funciones con y sin dueño:** las rutas usan las que reciben el principal (`listGenerations`, `getGenerationFor`, `patchGeneration`, `createManual`, `resolveFile`, `queue`, `listProjects`, `getProjectFor`, `createProject`, `renameProject`, `deleteProject`, `listCharacters`, `getCharacterFor`, `createCharacter`, `patchCharacter`, `deleteCharacter`, `removePhoto`, `photoPath`, `createFromRequest`, `addPhotosFromRequest`, `createFromForm`, `detectFromRequest`, `retryToolGeneration`, `recordSubmission`). Las que no comprueban dueño son solo para el servidor: `getGeneration`, `allGenerations` (vigilantes y ejecutor), `deleteGeneration`, `allCharacters`, `removeCharacter`, `removeProject`.
- **404, nunca 403,** para un id ajeno o sin dueño, con el mismo mensaje que si no existiera.
- **Crear un trabajo** (`POST /api/generations` multipart): `characterIds`, el `characterId` de cada persona, las referencias `ref.<hueco>=<generación>/<archivo>`, `detectionId` y `fromGeneration` deben ser visibles para el principal. Si no, 400 con el mismo mensaje que si no existieran («Ese personaje ya no existe.», etc.). `projectId` (registro manual y `PATCH`) solo admite proyectos visibles.
- **Repetir:** la copia es de quien repite. Repetir una generación del modo clásico (no es de las herramientas nuevas) envía un trabajo por el flujo A, así que es solo de administración (403), aunque la generación sea propia.
- **Carpetas:** `generationDir(registro)` y `characterDir(registro)` reciben el registro. `ownerFolder` valida que el `ownerId` cumple `[a-z0-9_-]{3,32}` antes de usarlo en una ruta (500 si no). Los ids de registro siguen validándose como UUID.
- **Rutas heredadas `/api/jobs/[id]`** (GET, DELETE, `events`, `outputs/[outputId]`): `assertJobVisible` busca la generación por `jobId`; si existe decide `canSee`; si no, solo pasa la administración. Lo demás es 404. `POST /api/jobs` y `/api/picture` (GET y POST): `requireAccess(..., { admin: true })`.
- **Eliminar una cuenta** (`lib/library/user-data.ts`), después de `deleteUser` (que aplica las reglas de siempre):
  - antes de nada se cancela lo que tenga en curso (si ComfyUI no responde, se registra y se sigue);
  - `archivos=borrar`: se eliminan sus generaciones, personajes y proyectos, y las carpetas `usuarios/<id>` de la biblioteca y de personajes;
  - `archivos=conservar`: los registros se quedan **sin dueño** (solo los ve la administración) y sus carpetas se mueven a la ruta sin dueño. **No se deja el `ownerId` del usuario borrado:** el id es el nombre de usuario y otra cuenta creada después con ese nombre heredaría los datos.
- **Sin migración:** lo creado antes de esta fase no tiene `ownerId`; solo lo ve la administración y sigue en su carpeta de siempre. El administrador con cuenta crea registros a su nombre (`usuarios/<su id>/`); el equipo local sin cuentas o el modo desarrollo, sin dueño.
- **Limitaciones conocidas:** la administración puede vincular la generación de un invitado a un proyecto suyo; el invitado ve el `projectId` pero no el proyecto. `deleteProject` desasigna las generaciones de todos los dueños.
- **Pruebas:** `test/ownership-unit.test.ts` (3), `test/ownership-library.test.ts` (7), `test/ownership-jobs.test.ts` (4) y `test/ownership-tools.test.ts` (5), con dos invitados y una cuenta de administración (`test/ownership-helpers.ts`).

## Notas de implementación (fase 2)
- **`electron/acceso.ts`** (sin dependencias de Electron, probado con `node --test`): `leerAccesoRemoto` lee `db/settings.json` de forma tolerante (archivo ausente, JSON dañado o puerto fuera de 1024-65535 dan «desactivado»); `elegirPuerto` devuelve `fijo`, `ocupado` (el puerto del ajuste estaba en uso: se usa otro aleatorio) o `local`.
- **Estado efectivo:** `electron/servidor.ts` pasa al servidor `NEXUSJUTSU_PORT` (puerto real) y `NEXUSJUTSU_REMOTE` (`fijo`, `ocupado` o `local`). No hace falta tocar la lista blanca de `seguridad.ts`: solo filtra el entorno heredado, no las variables propias. `GET /api/settings` devuelve `remoteAccessStatus { activePort, matches, restartNeeded, portBusy }` (solo lectura; `activePort` es `null` fuera de la app de escritorio, y entonces no se pide reinicio). Si el puerto estaba ocupado también se escribe una línea en `logs/app-servidor.log`.
- **Validación** (`lib/settings.ts`): puerto entero 1024-65535; activar el ajuste exige administrador principal (`primaryAdmin`), con el mensaje «Crea primero tu cuenta de administrador en Usuarios.». Reenviar un ajuste ya activo no repite la comprobación.
- **Proxy y CSRF:** `test/auth-routes.test.ts` comprueba que, con Host `pc.tail1234.ts.net`, Origin `https://pc.tail1234.ts.net` y cookie válida, pasan `/api/auth/me`, `POST /api/projects` y las páginas, tanto con `X-Forwarded-Proto: https` como sin él. Un Origin ajeno sigue dando 403 y sin sesión la redirección a `/entrar` usa el host público en https. No hizo falta cambiar `proxy.ts` ni la comprobación de origen.
- **Interfaz:** sección «Mis dispositivos» en `components/settings/SettingsView.tsx`. La guía se menciona por su ruta (`docs/ACCESO_REMOTO.md`) porque la app no sirve la carpeta `docs/`.
