---
name: windows-electron
description: Aplicaciones de escritorio Windows con Electron y electron-builder: empaquetado, instalador NSIS y versión portable, actualizaciones automáticas (electron-updater), recuperación ante fallos, firma de ejecutables, almacenamiento de datos independiente de la instalación y compilación/prueba en GitHub Actions windows-latest. Úsala al tocar electron/, build/, electron-builder.yml o los workflows de Windows.
---
<!-- Última actualización: 2026-12-04 · Sesión: recuperación ZIP 65766f9 (cabecera añadida; contenido original del laboratorio) · Tipo: normativo -->

# Windows y Electron

## Estructura (Nexusjutsu)
`electron/main.ts` lanza el servidor Next standalone en `127.0.0.1` con puerto libre y token; `preload.ts` expone `window.nexusjutsuDesktop` vía `contextBridge`. Empaquetado: `build/prepare-server.mjs`, `build/prepare-app.mjs`, `electron-builder.yml`, `build/installer.nsh`. Ver `docs/ESCRITORIO.md`.

## Reglas
- **Datos fuera de la carpeta de instalación**: `%LOCALAPPDATA%\<App>\datos` (o `NEXUSJUTSU_DATA_DIR`). Actualizar o desinstalar no borra datos salvo que el usuario lo elija.
- **Seguridad**: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`; fusibles (`RunAsNode` off, `EnableNodeOptionsEnvironmentVariable` off, `OnlyLoadAppFromAsar` on, validación de integridad de asar). Procesos auxiliares con `utilityProcess` en vez de `child_process` + `ELECTRON_RUN_AS_NODE` cuando sea posible.
- **Instancia única** (`requestSingleInstanceLock`), cierre ordenado de los procesos hijos (servidor, ComfyUI) incluso si la app se cierra de golpe; pantalla de arranque con errores legibles y enlace al log.
- **Recuperación**: si el servidor muere, reiniciarlo con límite de reintentos y mostrar estado; logs rotados en `datos/logs/`.
- **Rutas Windows**: usar `path.win32`/`path.join`, comillas en rutas con espacios, longitud > 260 caracteres, nombres reservados (`CON`, `NUL`…), mayúsculas/minúsculas insensibles.
- **Actualizaciones**: `electron-updater` con publicación en GitHub Releases; en repos privados necesita token y configuración aparte. Sin Release publicada el actualizador no tiene nada que hacer.
- **Firma**: sin certificado, SmartScreen avisa de "editor desconocido". La firma se configura con secretos (`WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD`); nunca subir el certificado al repo. Comprar un certificado es un gasto: requiere autorización.

## Compilar y probar
- Desde Linux no se puede probar el `.exe` de forma fiable: compila y prueba en Actions (`windows.yml` en `windows-latest`): instalación silenciosa (`/S`), comprobar archivos, arranque (prueba de humo), desinstalación silenciosa y datos conservados.
- Local en Windows: `npm run build:next && npm run build:electron && npm run dist:win` → `release/`.
- Cita siempre el run de Actions y el commit cuando digas que el instalador funciona.
