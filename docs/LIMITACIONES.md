# Limitaciones y pendientes

Lista honesta de lo que Nexusjutsu 0.2.0 todavía no hace, no ha podido comprobar o tiene como riesgo conocido. Se actualiza con cada versión. Fuentes: [RELEVO.md](../RELEVO.md), [SEGURIDAD.md](SEGURIDAD.md), [arquitectura/MOTOR.md](arquitectura/MOTOR.md), [arquitectura/HERRAMIENTAS.md](arquitectura/HERRAMIENTAS.md) y [workflows/tools/VALIDACION.md](../workflows/tools/VALIDACION.md).

## 1. Lo más importante: generación real en GPU sin validar

El desarrollo y las pruebas se hicieron sin una tarjeta gráfica. Lo que **sí** está comprobado (en GitHub Actions):

- El instalador se compila, se instala en silencio, arranca, se desinstala y conserva los datos.
- Los 15 grafos de las herramientas nuevas son aceptados por un ComfyUI real (v0.47.0, la versión fijada) con los nodos y tipos reales, y los grafos enlazados con los parámetros reales también.
- Tres herramientas ligeras generan de verdad **en CPU**: Real-ESRGAN, BiRefNet y RIFE.

Lo que **no** está comprobado y queda **pendiente de validar en GPU**:

- La calidad, el tiempo y el consumo de memoria reales de cada herramienta con modelos grandes (Wan 2.2, SCAIL-2, Wan-Animate-2, Wan-Dancer, Qwen-Image-Edit, FLUX.2, SeedVR2…).
- La instalación del ComfyUI portable con una GPU NVIDIA.
- La selección de persona de SCAIL-2 mediante máscara inicial, el encadenado de pasadas de varias personas, los tramos clonados en vídeos de más de 81 fotogramas y Wan-Dancer con duraciones largas.
- La traducción de instrucciones con Qwen.
- Las cifras de [Requisitos](REQUISITOS.md): son aproximaciones del catálogo, no mediciones.

## 2. Herramientas no disponibles y por qué

Aparecen en la interfaz como «No disponible», con este motivo:

| Herramienta | Motivo |
|---|---|
| Vídeo a vídeo | La plantilla de Wan 2.2 Fun Control aún no está convertida ni validada. |
| Editar objetos del vídeo | Solo se puede seguir y enmascarar el objeto (SAM 3.1); cambiarlo o quitarlo con IA necesita un modelo que no está permitido o no cabe en el equipo. |
| Cambiar fondo de vídeo | Solo se puede recortar a la persona (SAM 3.1); regenerar el fondo con IA no está conectado. |
| Alargar vídeo | Necesita extraer el último fotograma; aún no está conectado. |
| Corregir rostros del vídeo | No hay un modelo local con licencia adecuada. |
| Audio para vídeo | No hay un modelo local permitido para añadir audio a un vídeo. |

Otros límites:
- **Baile desde música** está conectada en el motor, pero ninguna página del menú la agrupa todavía.
- Modelos del catálogo **sin plantilla convertida** (no se usan): FLUX 3 Image Klein, SeedVR2 7B, RelayVSR, HunyuanVideo, Wan 2.2 T2V 14B, Wan 2.2 Fun Control, SCAIL-2 fp16, Wan-Animate-2 destilado, RMBG 3 y Z-Image bf16.
- Elegir a qué persona sustituir o seguir solo funciona con **SCAIL-2**; con Wan-Animate-2 se usa todo el vídeo. Una persona que no aparece en el primer fotograma de un tramo no se puede elegir.
- Los resultados de sustitución de personajes y de transferencia de movimiento **pueden no ser perfectos**.
- MiniMax H3 (modo clásico) **no se puede usar en EE. UU., UE, Reino Unido ni Corea del Sur** por su licencia; el código se conserva, bloqueado por región.
- Solo hay motor para **tarjetas NVIDIA**; no hay soporte validado para AMD, Intel ni Mac.

## 3. Trabajos en curso

**Los trabajos en curso no se reenganchan tras reiniciar** Nexusjutsu: si cierras la aplicación o el equipo a mitad de una generación, hay que repetirla desde la Cola. Las descargas de modelos sí se pueden reanudar.

## 4. Seguridad y cadena de suministro

Detalle en [SEGURIDAD.md](SEGURIDAD.md).

- **Instalador sin firma.** Windows SmartScreen avisa de «editor desconocido». La firma está preparada en el flujo de compilación (secretos `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD` y variable `WIN_PUBLISHER_NAME`) pero requiere un certificado que aún no existe.
- **Actualizaciones sin autenticidad hasta firmar.** electron-updater comprueba la huella SHA-512 de `latest.yml`, que viene de la misma publicación: protege la integridad en tránsito, no demuestra el autor. Quien controle la cuenta de GitHub o un token con permiso de escritura podría publicar una versión maliciosa. La versión portable no se actualiza sola.
- **`runAsNode` activo en Electron.** El servidor de Next se lanza con `ELECTRON_RUN_AS_NODE=1`; para desactivar ese fusible hay que pasar a `utilityProcess.fork` y validarlo en la prueba de humo.
- **ComfyUI y el proxy sin autenticación local.** Escuchan solo en `127.0.0.1` y con puertos aleatorios, pero otro usuario de Windows con sesión en el mismo equipo podría descubrir el puerto y ver archivos o lanzar flujos. En equipos compartidos con usuarios no fiables, no dejes el motor en marcha sin usarlo. Mitigación completa pendiente (reenviador local con token o canal con ACL).
- **7-Zip 21.07.** El `7za.exe` incluido (7zip-bin 5.2.0) tiene fallos conocidos (CVE-2023-31102, CVE-2023-40481, CVE-2025-0411, CVE-2025-11001/11002). Exposición actual limitada: el paquete de ComfyUI se verifica por SHA-256 antes de extraerlo y se rechazan enlaces simbólicos y rutas fuera de la carpeta. Pendiente: incluir un 7-Zip 25.01 o posterior verificado.
- **`COMFYUI_PORTABLE_SHA256` sin fijar.** Mientras no se fije en `lib/engine/versions.ts`, se usa el digest de la API de GitHub para el ComfyUI portable; el flujo `comfy-validate` imprime el digest actual para fijarlo.
- **Nodos personalizados heredados sin commit fijado.** Ninguno tiene SHA de commit, así que **hoy no se instala ninguno** (marcados `TODO(fijar-commit)`). Es lo que necesita el modo clásico con H3.

## 5. Contenido y diseño

- **Higgsfield: sin estilos por bloqueo.** La referencia de diseño ([diseno/REFERENCIA_HIGGSFIELD.md](diseno/REFERENCIA_HIGGSFIELD.md)) se hizo con capturas sin hojas de estilo (el dominio de recursos estaba bloqueado en la red de desarrollo), así que no se pudo ver el diseño visual real.
- **Autores de las imágenes de Unsplash pendientes.** Las fotografías de la portada y de las herramientas son de Unsplash (licencia que permite uso gratuito); el nombre de cada autor figura como «Pendiente» en `public/demo/CREDITOS.md` porque no se pudo leer sin saltarse la verificación anti-robots.
- Las vistas previas de los modelos del catálogo indican su origen; ninguna imagen ilustrativa ha sido generada por Nexusjutsu.

## 6. Otros

- La **carpeta de datos** cambiada desde la aplicación se aplica en el siguiente arranque y no mueve los datos existentes.
- No se ha verificado que haya una **Release** publicada: hoy el instalador se obtiene de los artefactos de GitHub Actions. Las actualizaciones automáticas leen `latest.yml` de las Releases, así que dependen de que se publiquen.
- El repositorio no pudo subir la etiqueta de respaldo `respaldo-pre-auditoria-2026-12-02`; el commit `7fe118b` en `origin/main` sirve como punto de restauración.
- El modo clásico depende de piezas heredadas (proxy de Python, nodos personalizados) y se considera transitorio hasta trasladar sus funciones a las herramientas nuevas.
