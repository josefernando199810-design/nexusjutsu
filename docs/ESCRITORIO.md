# Nexusjutsu de escritorio (Windows)

Electron + electron-builder (NSIS y portable). La app abre una ventana que muestra el servidor Next local (`127.0.0.1`, puerto libre, sin contraseña). El supervisor de ComfyUI vive en el servidor (`NEXUSJUTSU_MANAGED_ENGINE=1`); Electron solo gestiona el servidor y la ventana.

## Desarrollo
```
npm ci
npm run build:next        # next build (standalone) + build/server (static, public, workflows)
npm run build:electron    # dist-electron
npm run start:desktop     # abre la app (necesita el binario de Electron)
```
Sin red a GitHub: `ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm install` instala todo menos el binario de Electron.

## Empaquetado
`node build/make-icons.mjs` (Playwright) genera `build/icon.ico` y `build/icon.png`; `npm run dist:win` prepara `build/app` y ejecuta electron-builder. Lo hace `.github/workflows/windows.yml` en `windows-latest` y además instala en silencio en `C:\NxTest`, ejecuta `--smoke-test`, desinstala y verifica.

## Datos
Por defecto `%LOCALAPPDATA%\Nexusjutsu\datos`. El instalador permite elegir otra carpeta (HKCU\Software\Nexusjutsu\DataDir); la app guarda la elegida en `userData/config.json` y la refleja en el registro. Cambiarla desde la app (`setDataDir`) se aplica en el siguiente arranque, no mueve los datos y exige una carpeta vacía o ya marcada. La carpeta lleva el marcador `.nexusjutsu-data` y permisos solo para el usuario (ver [SEGURIDAD.md](SEGURIDAD.md)). Al desinstalar se pregunta si borrar los datos solo si la carpeta está marcada (por defecto no; en silencio nunca).

## Puente para la web (`window.nexusjutsuDesktop`)
`chooseFolder(titulo)` (devuelve `{ ok, ruta?, mensaje? }`; cancelar = `{ ok: false }`), `openPath(ruta)` (solo carpetas dentro de la carpeta de datos; un archivo se muestra en el Explorador, nunca se ejecuta), `appVersion()`, `checkForUpdates()` (comprueba y descarga si hay versión nueva), `restartToUpdate()`, `setDataDir(ruta)`. Solo existe dentro de la app de escritorio; la web debe comprobar `window.nexusjutsuDesktop` antes de usarlo.

## Actualizaciones, firma y SmartScreen
electron-updater lee `latest.yml` de las Releases de GitHub (`josefernando199810-design/nexusjutsu`), sin descarga automática, y verifica el sha512. La versión portátil no se actualiza sola.

Sin certificado de firma de código, Windows SmartScreen muestra "Windows protegió su PC / editor desconocido" y el usuario debe pulsar "Más información > Ejecutar de todas formas". Se recomienda firmar con Authenticode (certificado EV para reputación inmediata). La configuración está preparada: define `WIN_CSC_LINK` (certificado .pfx en base64) y `WIN_CSC_KEY_PASSWORD` como secretos del repositorio y el flujo los pasa a electron-builder como `CSC_LINK` y `CSC_KEY_PASSWORD`, solo en `main` y etiquetas `v*`. Con la variable `WIN_PUBLISHER_NAME` además exige que las actualizaciones vengan firmadas por ese editor. Nunca guardes el certificado en el repositorio.

## Modo de prueba
`Nexusjutsu.exe --smoke-test --smoke-out ruta.json` arranca el servidor con datos temporales y el motor desactivado, comprueba `/`, que sin el token de sesión se rechaza (403), `/api/settings` (si existe), que la ventana carga con el puente seguro y llama a la API con la cookie de sesión HttpOnly, escribe el JSON y sale con 0 o 1 sin mostrar ventana.
