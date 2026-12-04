# Seguridad de Nexusjutsu (aplicación de escritorio)

Este documento resume el modelo de amenazas de la app de escritorio de Windows, las medidas aplicadas y los riesgos que
quedan. Complementa el informe de auditoría (hallazgos A1-A3, M1-M8, B1-B7).

## Modelo de amenazas

- **Dentro del alcance:** páginas web abiertas en cualquier navegador del equipo (CSRF, DNS rebinding), otros usuarios
  de Windows del mismo equipo, procesos de otra sesión, paquetes de terceros comprometidos (npm, PyPI, GitHub Releases)
  y quien consiga ejecutar el flujo de CI con secretos.
- **Fuera del alcance:** código que ya se ejecuta como el mismo usuario de Windows (puede leer sus archivos y depurar
  sus procesos de todos modos) y administradores del equipo.

## Servicios locales

| Servicio | Escucha en | Autenticación |
| --- | --- | --- |
| Servidor de Next (interfaz y API) | 127.0.0.1, puerto aleatorio del sistema | Token de sesión por arranque + comprobación de Host + Origin/Sec-Fetch-Site en la API |
| ComfyUI (motor gestionado) | 127.0.0.1, puerto aleatorio entre 20000 y 60000 | **Ninguna** (ComfyUI no tiene) |
| comfy-api-proxy | 127.0.0.1, puerto aleatorio entre 20000 y 60000 | **Ninguna** |

### Token de sesión (servidor de Next)

1. En cada arranque, `electron/main.ts` genera `randomBytes(32)` (64 hex). Nunca se escribe en disco.
2. Se pasa al servidor en la variable `NEXUSJUTSU_SESSION_TOKEN`.
3. Antes de cargar la ventana, se fija como cookie `nexusjutsu_session` con `HttpOnly`, `SameSite=Strict` y solo para
   el origen local (`session.cookies.set`). La página no puede leerla, pero el navegador la envía en cada petición.
4. `lib/http.ts` (`authorize`) exige la cookie o la cabecera `X-Nexusjutsu-Session` cuando la variable existe, con
   comparación en tiempo constante (sobre SHA-256, así no depende de la longitud). Se aplica a las páginas (`proxy.ts`)
   y a todas las rutas `/api` (`apiAccess`). Además siguen activas la comprobación de Host (DNS rebinding) y la de
   origen (CSRF).
5. Las comprobaciones de salud del proceso principal y la prueba de humo usan la cabecera; la prueba de humo verifica
   que sin token la respuesta es 403 y que la página no puede leer la cookie.

Fuera de la app de escritorio (`npm run dev`, navegador) la variable no existe y el comportamiento no cambia: solo
localhost o `NEXUSJUTSU_PASSWORD`.

### Puertos aleatorios del motor

`lib/engine/supervisor.ts` elige puertos libres al azar (`crypto.randomInt`) en cada arranque y reinicio del motor
gestionado y exporta `COMFYUI_URL` (ComfyUI) y `COMFY_BASE_URL` (proxy) en `process.env`. Hasta que hay puertos, y en
cuanto se detiene el motor, ambas variables valen `http://127.0.0.1:0`, que nunca conecta: así ningún cliente habla con
un ComfyUI ajeno levantado en 8188 ni con la nube de Comfy por defecto. `instrumentation.ts` fija ese valor antes de que
Next atienda la primera petición.

**Regla para el código nuevo** (incluido `lib/tools`): leer `process.env.COMFYUI_URL` / `COMFY_BASE_URL` en cada
llamada (o usar `comfyUi()` / `client()` de `lib/comfy.ts`), nunca guardarlas en una constante de módulo.

### Riesgo residual: ComfyUI y el proxy sin autenticación

ComfyUI y comfy-api-proxy no admiten autenticación. Aunque solo escuchan en 127.0.0.1, **otro usuario de Windows con
sesión en el mismo equipo** (o un proceso de otra sesión) que descubra el puerto puede:

- ver y descargar las imágenes y vídeos de entrada y salida (`/view`, `/history`, assets del proxy);
- subir archivos y lanzar flujos, lo que con nodos personalizados equivale a ejecutar código como el usuario dueño.

Mitigaciones aplicadas: puertos aleatorios en cada arranque (no se pueden fijar de antemano y dificultan el DNS
rebinding desde el navegador, que además Chrome 142+ bloquea con Local Network Access), y permisos de la carpeta de
datos solo para el usuario (ver más abajo). Un usuario local puede, aun así, enumerar los puertos en escucha
(`netstat`) y conectarse. Mitigación completa pendiente: un reenviador local delante de ComfyUI que exija el token de
sesión y Host = 127.0.0.1, o servir ComfyUI por un named pipe con ACL. En equipos compartidos con otros usuarios no de
confianza, no dejes el motor en marcha sin usarlo.

## Carpeta de datos

- **Permisos (M7):** al crearla, la app (`electron/datos.ts`) y el instalador (`build/installer.nsh`) aplican con
  `icacls` permisos solo para el usuario actual, SYSTEM (`*S-1-5-18`) y Administradores (`*S-1-5-32-544`), quitan la
  herencia y los permisos explícitos de Todos, Usuarios autenticados y Usuarios. Si `icacls` falla, se registra un
  aviso (`logs/app-avisos.log` o el registro del instalador) y la app sigue funcionando.
- **Marcador (M8):** la carpeta lleva el archivo `.nexusjutsu-data`. El desinstalador solo ofrece borrar datos si existe
  el marcador, y aun así solo borra las subcarpetas que crea Nexusjutsu. Cambiar la carpeta desde Configuración o en el
  instalador exige una carpeta vacía o ya marcada (el instalador acepta también la de la instalación anterior).
- **Abrir rutas (M3):** el puente solo abre carpetas dentro de la carpeta de datos; un archivo se muestra seleccionado en
  el Explorador (`showItemInFolder`), nunca se ejecuta.

## Proceso de Electron

- `contextIsolation`, `sandbox`, sin `nodeIntegration`, preload mínimo, IPC solo desde el marco principal del origen
  local, navegación y ventanas nuevas bloqueadas.
- **DevTools (B2):** en la app empaquetada solo si `developerMode: true` en `config.json` (carpeta de datos de usuario de
  Electron); ni `--developer` ni `NEXUSJUTSU_DEVELOPER` las activan.
- **Entorno del servidor (M2):** en la app empaquetada el servidor recibe una lista blanca de variables del sistema
  (`electron/seguridad.ts`) más las propias. No hereda `NODE_OPTIONS`, `NEXUSJUTSU_7ZA`, `NEXUSJUTSU_APP_DIR`,
  `NEXUSJUTSU_CATALOG`, `NEXUSJUTSU_PASSWORD`, `COMFYUI_URL`, `COMFY_API_KEY`, `PYTHONPATH`…
- **Fusibles (M2), en `electron-builder.yml`:** desactivados `NODE_OPTIONS` y `--inspect`; activados la validación de
  integridad del asar, la carga solo desde `app.asar` y el cifrado de cookies.
  - **Pendiente:** `runAsNode` sigue activo porque el servidor se lanza con `ELECTRON_RUN_AS_NODE=1`. Para desactivarlo
    hay que migrar `electron/servidor.ts` a `utilityProcess.fork` (stdio `pipe`, `taskkill /T` sobre su PID) y
    validarlo con la prueba de humo de `windows.yml`; aquí no hay binario de Electron para probarlo. Mientras tanto, el
    ejecutable firmado puede usarse como intérprete de Node por quien ya ejecuta código como el usuario.
  - El servidor (`resources/server`) va fuera del asar y no está cubierto por la validación de integridad.

## Actualizaciones y firma (M1)

electron-updater descarga `latest.yml` y el instalador de GitHub Releases y comprueba su SHA-512. Eso protege la
integridad en tránsito, **no la autenticidad**: el SHA-512 viene del mismo release. Sin certificado de firma no hay
`publisherName` y electron-updater no verifica Authenticode; quien controle la cuenta o un token de GitHub con permiso
de escritura podría publicar una versión maliciosa.

Configuración: con los secretos `WIN_CSC_LINK` / `WIN_CSC_KEY_PASSWORD` y la variable del repositorio
`WIN_PUBLISHER_NAME` (CN exacto del certificado), `windows.yml` firma y pasa
`-c.win.signtoolOptions.publisherName=<CN>`; a partir de esa versión, electron-updater rechaza actualizaciones no
firmadas por ese editor. No se fija en `electron-builder.yml` porque, sin certificado, las actualizaciones dejarían de
instalarse. Recomendado además: publicar releases solo desde un `environment` de GitHub con revisores obligatorios.

## Cadena de suministro y CI

- **CI (A2):** los secretos de firma solo los recibe el paso «Empaquetar» y solo en `main` o etiquetas `v*`; en ramas
  `claude/**` se compila sin firmar. Permisos `contents: read`, `checkout` sin credenciales persistidas y todas las
  acciones fijadas por SHA de commit (con la etiqueta en un comentario; actualízalas a propósito).
- **Paquete de Electron (A1):** `electron-updater` con versión exacta; su árbol sale de `build/app-package-lock.json`
  (derivado del lock raíz con `node build/prepare-app.mjs --actualizar-lock`) e instalado con
  `npm ci --omit=dev --ignore-scripts`.
- **Proxy de Python (M4):** `comfy-api-proxy` y todas sus dependencias están fijadas con hashes en
  `lib/engine/proxy-lock.ts` (generado con `node build/generate-proxy-lock.mjs`, para Python 3.12 y 3.13 de Windows) y
  se instalan con `--require-hashes --no-deps --only-binary=:all:`.
- **ComfyUI portable (M6):** el `.7z` se verifica con SHA-256 antes de extraerlo. `COMFYUI_PORTABLE_SHA256` en
  `lib/engine/versions.ts`, si está fijado, prevalece sobre el digest de la API de GitHub y exige que coincidan (un
  asset sustituido en el release no se instala). El workflow `comfy-validate` imprime el digest actual en su resumen
  para fijarlo. Las descargas del motor solo aceptan https y los hosts `github.com`, `objects.githubusercontent.com`,
  `release-assets.githubusercontent.com` y `codeload.github.com`, comprobados en cada redirección.
- **7-Zip (M5):** el 7za.exe incluido (7zip-bin 5.2.0, versión 21.07) tiene fallos conocidos (CVE-2023-31102,
  CVE-2023-40481, CVE-2025-0411, CVE-2025-11001/11002). Exposición actual: el paquete de ComfyUI siempre se verifica
  por SHA-256 antes de extraerlo, así que solo se extrae contenido conocido; los ZIP de nodos personalizados (hoy no se
  instala ninguno: ninguno tiene commit fijado) se descargan por SHA de commit desde codeload y, tras extraerlos, se
  rechaza cualquier enlace simbólico, unión o ruta que resuelva fuera de su carpeta. **Pendiente:** incluir un 7-Zip ≥
  25.01 verificado por SHA-256 en `build/prepare-server.mjs` (descarga fijada desde 7-zip.org o GitHub de ip7z) y usarlo
  en lugar de 7zip-bin; no se hizo aquí porque requiere descargar y verificar el binario oficial.
- **nvidia-smi (B3):** en Windows solo se ejecuta por ruta absoluta (System32 o la carpeta NVSMI).

## Revisión de seguridad del modo multiusuario (fases 3 a 7)

Hallazgos de una revisión independiente y su estado. Detalle técnico y pruebas en `docs/DISENO_MULTIUSUARIO.md`,
«Correcciones de la revisión de seguridad» (`test/security-queue.test.ts` y `test/security-auth.test.ts`).

| # | Gravedad | Hallazgo | Estado |
|---|---|---|---|
| 1 | Alta | El registro manual (`POST /api/generations` con JSON) podía crear un trabajo «en espera» que el planificador ejecutaba sin cola, límites, licencia ni modelo instalado, y con la detección de otro usuario | Corregido: registro manual solo de administración, solo etapas terminales y sin claves reservadas; la cola solo ejecuta lo encolado por el servidor (`queuedAt`); la ejecución revalida la detección; un registro a medias no impide liberar la VRAM |
| 2 | Media | Carrera en `maxQueued` (comprobar y crear no eran atómicos) | Corregido: cerrojo por dueño que abarca comprobación y creación |
| 3 | Media/baja | Un invitado podía llenar el disco (subidas de hasta 512 MB leídas antes de comprobar nada) | Corregido: hueco y cuota antes de leer; `maxUploadMB` (200 por defecto) y `maxStorageGB` (sin límite por defecto) |
| 4 | Baja | La contraseña temporal solo se exigía en la interfaz | Corregido: la API responde 403 salvo sesión, cambio de contraseña y salir |
| 5 | Baja | Rutas del equipo, acceso remoto y autor de configuraciones visibles para invitados | Corregido: vistas reducidas de ajustes, sistema y configuraciones |
| 6 | Baja | Sesiones ilimitadas y scrypt sin límite de concurrencia | Corregido: 10 sesiones por usuario; 2 cálculos scrypt a la vez |
| 7 | Media (fuera de Electron) | Sin token ni contraseña, una petición a través de un proxy era administración («dev») | Corregido: «dev» solo sin cuentas y sin proxy; aviso al arrancar si hay cuentas sin token ni contraseña |
| 8 | Baja | Una creación en curso podía dejar registros con el `ownerId` de una cuenta recién borrada | Corregido: la cuenta se comprueba dentro de la cola del almacén al insertar |
| 9 | Baja | Un proceso local podía falsificar `X-Forwarded-For` para repartir sus intentos de inicio de sesión | Corregido en lo razonable: sin `X-Forwarded-Proto: https` todos cuentan como el cliente «local» |

**Riesgos residuales:** un proxy local que no añade `X-Forwarded-*` ni `Forwarded` y reescribe `Host` no se distingue de
una petición local (por eso, con cuentas, ninguna petición sin sesión es administración); un proceso local que falsifica
también `X-Forwarded-Proto: https` puede repartir sus intentos (queda la bolsa común de 20 fallos); la cuota de
almacenamiento se comprueba al empezar un trabajo, no mientras produce resultados.

## Revisión independiente del laboratorio (2026-12-04)

Módulos: `lib/lab/motores/lightx2v-cliente.ts`, `lib/lab/modelos/`, `lib/lab/importador/`, `lib/lab/recursos/`,
`lib/lab/app/nucleo/{recursos,trabajos}.ts`, `lib/lab/app/ejecutores/calidad.ts`, `lib/lab/app/paginas/sistema.ts`,
`lib/lab/app/servidor.ts`. 21 hallazgos corregidos con pruebas de regresión (`test/lab/seguridad-*.test.ts`); 14 de las
pruebas fallan con el código anterior (comprobado). Detalle completo: ficha T3 de `docs/lab/RELEVO_NUBE.md`.

| Pendiente | Motivo / propuesta |
| --- | --- |
| L8 Puerto de métricas de LightX2V escucha en todas las interfaces según su código | No se puede forzar por argumentos: regla de cortafuegos de Windows o verificar con el servidor real (PC) |
| X2/X3 TOCTOU de carpetas de destino y de `extra_model_paths.yaml` | Requiere atacante local con escritura; bajo |
| X4 URLs loopback permitidas en `image_path` de LightX2V | Decisión de diseño; propuesta: enviar imágenes en base64 |
| Junctions NTFS y FIFO en Windows | Sin Windows en la nube; las pruebas de FIFO/enlaces se omiten allí |

## Revisión del código nuevo T16–T19 (2026-12-04, T27)

Revisión independiente limitada al código nuevo desde T15 (sin repetir T3/T14). Sin hallazgos críticos ni altos.
| Hallazgo | Estado |
| --- | --- |
| M1 (media) `disponible()` sin trabajo revelaba a otros invitados el disco y el modelo del trabajo en cabeza de cola | Corregido: sin trabajo no se consulta nada; `trabajoEnTurno` eliminado; prueba HTTP con dos invitados |
| B1 ubicaciones anidadas expuestas por la carpeta padre; rechazados visibles por carpeta compartida | Corregido: anidadas rechazadas; aviso en el plan de compartir |
| B2 `crearMarcador` sin confirmar el volumen | Corregido |
| B3 TOCTOU `lstat`/`open` del marcador | Endurecido (`O_NOFOLLOW`, `fstat`, lectura acotada); sin prueba determinista de la carrera |
| B4 reasociación automática solo por marcador copiable | Corregido: exige también el volumen fuerte |
| B5 `informe-flujo.json` sin `abrirArchivoRegular` | Corregido (límite 1 MB, FIFO no cuelga) |
| B6 carrera «Reintentar»/«Reiniciar desde cero» | Corregido (rechaza con el trabajo en marcha; relee el estado antes de borrar) |
| `cmd.exe`/`powershell.exe` buscados en la carpeta de trabajo | Corregido: ruta absoluta de `%SystemRoot%\System32` |
| X3 se extiende a `escribirExtraModelPaths` | Pendiente (bajo) |
Solo en Windows/Tailscale real: junctions con `fs.rm` y `lstat`, `realpath` a UNC de letras de red, salida real de `vol`/`Get-Volume`, YAML leído por ComfyUI, escucha real de motores (§5 de `INTEGRACION_CODEX.md`).
