# Manual de instalación de Nexusjutsu

Guía para instalar, actualizar y desinstalar Nexusjutsu en Windows. Para usar la aplicación, ve al [Manual de usuario](MANUAL_USUARIO.md).

## 1. Requisitos

- **Windows 10 versión 22H2 (compilación 19045) o superior, o Windows 11, de 64 bits.** El instalador lo comprueba y se detiene con un mensaje si no se cumple.
- Tarjeta gráfica **NVIDIA** para vídeo y modelos grandes. Las cifras por herramienta están en [Requisitos](REQUISITOS.md); son aproximaciones hasta medirlas en tu equipo.
- Espacio libre en disco: decenas de GB (los modelos pesan de unos MB a unos 50 GB cada uno). La aplicación en sí es pequeña; el motor ComfyUI y los modelos son lo que ocupa.
- Internet para descargar el motor y los modelos.
- No necesitas ser administrador: el instalador es por usuario (no por equipo).

Para comprobar tu equipo antes de instalar, ejecuta `tools\diagnostico\diagnostico_pc.bat` (solo lectura; no instala ni envía nada).

## 2. Descarga

El instalador se compila automáticamente en GitHub Actions.

1. Abre el repositorio [josefernando199810-design/nexusjutsu](https://github.com/josefernando199810-design/nexusjutsu) y entra en **Actions**.
2. Elige la última ejecución verde de **Instalador de Windows** y descarga el artefacto **nexusjutsu-windows** (un `.zip`).
3. Descomprímelo. Contiene:
   - `Nexusjutsu-Setup.exe`: instalador.
   - `Nexusjutsu-Portable.exe`: versión portable.
   - `latest.yml`: lo usan las actualizaciones; no hace falta para instalar.

Cuando se publiquen Releases, `Nexusjutsu-Setup.exe` también estará en la sección **Releases**.

### Aviso de SmartScreen

El instalador **todavía no está firmado digitalmente**. Windows mostrará «Windows protegió su PC» (editor desconocido). Pulsa **Más información** y después **Ejecutar de todas formas**. Esto es esperable y se resolverá cuando exista un certificado de firma ([Limitaciones](LIMITACIONES.md)). Descarga el archivo solo desde el repositorio oficial.

## 3. Asistente del instalador

El instalador está en español y tiene estos pasos:

1. **Licencia.** Lee y acepta la licencia.
2. **Carpeta de instalación.** Puedes cambiarla (por defecto es una carpeta de tu usuario).
3. **Carpeta de datos y modelos.** Pantalla propia: «Elige dónde se guardarán tus generaciones, personajes y modelos de IA». Es donde irán imágenes, vídeos, personajes, el motor y los modelos, que pueden ocupar decenas de GB, así que elige una unidad con mucho espacio. Por defecto: `%LOCALAPPDATA%\Nexusjutsu\datos`. Reglas:
   - Tiene que ser una carpeta concreta (no la raíz de una unidad) con ruta completa.
   - Debe estar **vacía o nueva**, o ser la de una instalación anterior de Nexusjutsu, para que tus datos no se mezclen con los de otros programas.
   - Puedes cambiar luego las carpetas de modelos y de la biblioteca en **Configuración → Almacenamiento**.
4. **Instalación.** Se copian los archivos, se crean los accesos directos (escritorio y menú Inicio) y la entrada de desinstalación.

**Permisos de la carpeta de datos.** Al crearla, el instalador la marca con el archivo `.nexusjutsu-data` y limita el acceso al usuario actual, al sistema y a los administradores, quitando permisos a «Todos», «Usuarios autenticados» y «Usuarios». Si no puede ajustar los permisos, lo avisa en el registro de la instalación y continúa.

Al terminar, el instalador puede abrir Nexusjutsu.

## 4. Primer arranque e instalación del motor

1. Abre **Nexusjutsu** desde su acceso directo. La primera vez aparece el asistente de seis pasos (ver [Manual de usuario](MANUAL_USUARIO.md#1-primer-arranque-y-asistente)).
2. **Instalación del motor** (ComfyUI): el asistente inicial la lanza automáticamente en su paso 5; si lo omites, ve a **Configuración → Motor** y pulsa **Instalar motor**. Nexusjutsu descarga el ComfyUI portable oficial de NVIDIA en una versión fija (v0.47.0, unos 2 GB), **verifica su huella digital (SHA-256)** antes de extraerlo, instala el proxy local con dependencias verificadas por hash y lo arranca. Una instalación interrumpida no cuenta como instalada: vuelve a pulsar el botón.
3. Cuando veas «Motor listo», descarga al menos un modelo desde **Modelos de IA** (o en el paso 3 del asistente).

Todo ello requiere conexión a Internet. El motor se instala en `<carpeta de datos>\engine`.

Esta instalación del motor con una GPU real **está pendiente de validar en GPU**: se ha comprobado el flujo y la verificación en pruebas automáticas, pero no en un equipo con tarjeta NVIDIA.

## 5. Desinstalación

Desde **Configuración de Windows → Aplicaciones**, o ejecutando el desinstalador, busca **Nexusjutsu**.

- Al desinstalar, el programa **pregunta si quieres borrar también tus datos** (generaciones, personajes y modelos). La opción por defecto es **No**.
- **Si eliges «No»**, se conservan todos tus datos y podrás reutilizarlos si vuelves a instalar.
- **Si eliges «Sí»**, se borran solo las carpetas que crea Nexusjutsu dentro de la carpeta de datos (`db`, `library`, `characters`, `models`, `engine`, `logs`), el marcador, los datos del programa en `%APPDATA%\Nexusjutsu` y la clave de registro de Nexusjutsu. Si la carpeta de datos no lleva el marcador `.nexusjutsu-data`, **no se borra nada** y te avisa de que la borres a mano si quieres.
- La desinstalación **silenciosa** y las **actualizaciones** nunca borran tus datos.
- Las carpetas de modelos o de la biblioteca que hayas movido fuera de la carpeta de datos no se tocan: bórralas tú si no las quieres.

Lo que se elimina siempre: los archivos del programa, los accesos directos y la entrada de desinstalación.

## 6. Versión portable

`Nexusjutsu-Portable.exe` funciona sin instalador: ejecútalo directamente. Tiene las mismas funciones, pero:

- **No se actualiza sola.** Para actualizar, descarga la nueva versión portable.
- No pasa por el asistente del instalador, así que la carpeta de datos es la predeterminada del programa (`%LOCALAPPDATA%\Nexusjutsu\datos`) salvo que la cambies.
- SmartScreen también avisa (no está firmada).

## 7. Actualización

- En la aplicación instalada: **Configuración → Actualizaciones → Buscar actualizaciones**. Si hay una versión nueva se descarga y aparece **Reiniciar y actualizar**. La descarga la hace el actualizador (electron-updater) leyendo `latest.yml` de las Releases de GitHub y comprobando su huella SHA-512.
- **Aviso:** mientras el instalador no esté firmado, esa comprobación protege la integridad pero no demuestra el autor de la actualización. Detalles en [Seguridad](SEGURIDAD.md) y [Limitaciones](LIMITACIONES.md).
- Para actualizar a mano, ejecuta el nuevo `Nexusjutsu-Setup.exe` sobre la instalación existente: tus datos se conservan.

## 8. Instalación manual (para desarrolladores)

Requisitos: Node.js 22.6 o superior.

```
git clone https://github.com/josefernando199810-design/nexusjutsu.git
cd nexusjutsu
npm ci
npm test               # pruebas y comprobación de tipos
npm run dev            # http://127.0.0.1:3000
```

En modo desarrollo el motor es **externo**: arranca tú un ComfyUI en `http://127.0.0.1:8188` (o define `COMFYUI_URL`). Para usar el motor gestionado, define `NEXUSJUTSU_MANAGED_ENGINE=1` (la app de escritorio lo hace sola).

Aplicación de escritorio y paquete:

```
npm run build:next       # next build (standalone) + build/server
npm run build:electron   # dist-electron
npm run start:desktop    # abre la app (necesita el binario de Electron)
npm run dist:win         # instalador y portable en release/ (Windows)
```

Sin acceso a GitHub: `ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm install` instala todo menos el binario de Electron. Más en [Escritorio](ESCRITORIO.md). `start_nexusjutsu.bat` es el arranque manual heredado (ver el [README](../README.md#desarrollo)).
