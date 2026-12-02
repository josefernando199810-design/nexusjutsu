# Informe de pruebas — Nexusjutsu 0.2.0

Fecha: 2026-12-02 · Rama: `claude/audit-local-ai-windows-qbo0fb`

Leyenda: ✅ verificado con evidencia · ⏳ pendiente de validar en el equipo del usuario (GPU NVIDIA y Windows real con interfaz) · ❌ no disponible.

## 1. Pruebas automáticas (`npm test`)

| Conjunto | Resultado |
|---|---|
| Suite completa (`node --test` + `tsc --noEmit`) | ✅ **304 / 304**. Las 131 pruebas originales siguen en la suite; algunas se adaptaron a los mensajes en español sin perder ninguna comprobación |
| Pruebas Python del convertidor y validador (`tools/workflows`) | ✅ 16 / 16 |
| `next build` (producción, standalone) | ✅ sin errores ni avisos |
| `tsc -p electron/tsconfig.json` | ✅ |

Las pruebas cubren, entre otras cosas:

- seguridad HTTP: contraseña, origen, token de sesión y *path traversal*;
- almacén atómico y recuperación ante corrupción;
- hardware con `nvidia-smi` simulado;
- bloqueo de MiniMax H3 por región;
- descargas: hash, reanudación, pausa, hosts permitidos, token de Hugging Face, deduplicación y falta de espacio;
- compatibilidad y selección automática de modelos;
- supervisor del motor: arranque, caída, reinicio y parada;
- instalación verificada de ComfyUI y del proxy (con hashes);
- enlace de los 15 grafos con las entradas del usuario;
- ejecutor contra un ComfyUI simulado: subida, cola, progreso real por WebSocket, cancelación, historial y copia de resultados;
- biblioteca, personajes, proyectos y cola.

## 2. Validación con ComfyUI real (GitHub Actions, `comfy-validate.yml`)

| Prueba | Resultado |
|---|---|
| ComfyUI **v0.47.0** clonado y arrancado (CPU) | ✅ |
| 15 plantillas oficiales convertidas a formato API | ✅ aceptadas por `POST /prompt` |
| 33 grafos enlazados por `lib/tools` con entradas reales (incluidos traducción y detección de personas) | ✅ aceptados |
| Grafos heredados de MiniMax H3 | Solo informativo: necesitan nodos personalizados sin versión fijada; además están bloqueados en EE. UU. |
| Digest del paquete portable `ComfyUI_windows_portable_nvidia.7z` v0.47.0 | ✅ leído de GitHub y fijado en `lib/engine/versions.ts` |

## 3. Generación real (GitHub Actions, `generacion-real-cpu`)

Se ejecutó con el mismo código de la app (`lib/tools`) sobre ComfyUI real en CPU. Los modelos se descargaron de Hugging Face y se verificó su SHA‑256. Evidencia en [`docs/pruebas/generacion-real-cpu/`](pruebas/generacion-real-cpu/).

| Herramienta | Modelo | Resultado | Tiempo (CPU) |
|---|---|---|---|
| Ampliar imagen ×4 | Real-ESRGAN x4plus | ✅ PNG 384×256 | 2,1 s |
| Quitar fondo | BiRefNet | ✅ PNG RGBA con transparencia real | 33,4 s |
| Interpolar ×2 | RIFE 4.26 | ✅ MP4: de 8 fotogramas a 15 (comprobado con `ffprobe`) | 1,3 s |

Las herramientas grandes no se pueden ejecutar sin GPU (⏳): SCAIL‑2, Wan Animate 2, Wan 2.2, Wan‑Dancer, Z‑Image, FLUX.2 klein, Qwen‑Image‑Edit y SeedVR2.

## 4. Instalador de Windows (GitHub Actions, `windows.yml`, `windows-latest`)

| Prueba | Resultado |
|---|---|
| Compilar `Nexusjutsu-Setup.exe` y `Nexusjutsu-Portable.exe` | ✅ |
| Instalación silenciosa: ejecutable, servidor, flujos, 7za, catálogo, acceso directo en el escritorio, entrada de desinstalación y carpeta de datos en el registro | ✅ |
| Prueba de arranque (`--smoke-test`): ventana oculta, servidor, API, puente seguro, cookie de sesión y 403 sin token | ✅ |
| Desinstalación silenciosa: se elimina la instalación, el acceso directo y la entrada; los datos se conservan | ✅ |
| Asistente gráfico del instalador | ⏳ revisión visual en tu PC |
| SmartScreen | ⏳ el instalador no está firmado y Windows avisará |

## 5. Interfaz (Chromium con Playwright, backend real conectado y sin datos simulados)

| Prueba | Resultado |
|---|---|
| 14 páginas a 1366×768, 1920×1080 y 2560×1440 | ✅ sin desbordes horizontales ni textos recortados ([capturas](capturas/)) |
| Menú lateral completo visible a 1366×768 | ✅ (corregido en esta fase) |
| Asistente inicial: los 6 pasos navegan; el paso 5 informa del motor y de las descargas | ✅ |
| Páginas protegidas con contraseña o token | ✅ 401/403 sin credenciales y 200 con ellas |
| Errores de consola | ✅ ninguno |
| Generación desde la interfaz con GPU | ⏳ |

## 6. Errores encontrados y corregidos durante las pruebas

- Instalador NSIS: aviso tratado como error en la pasada del desinstalador.
- electron-builder omitía `node_modules` y `7zip-bin` del servidor empaquetado.
- Ruta del catálogo de prueba incorrecta en Windows (`URL.pathname`).
- El indicador mostraba «Motor externo conectado» con ComfyUI apagado.
- La contraseña solo protegía la portada.
- ComfyUI v0.41.2 no tiene paquete portable publicado: se fijó v0.47.0.
- El convertidor perdía valores de entradas promovidas de subgrafo (plantilla SCAIL‑2).
- Menú lateral cortado a 1366×768.
- Hallazgos de la revisión de seguridad: ver [SEGURIDAD.md](SEGURIDAD.md).

## 7. Pendiente de validar en tu equipo

Consulta [LIMITACIONES.md](LIMITACIONES.md):

- generación real en GPU;
- memoria y tiempos reales por herramienta;
- instalación del motor con descarga real de unos 2 GB;
- calidad de la sustitución de personajes y elección de la persona correcta con SCAIL‑2;
- `icacls` y fusibles de Electron en una sesión interactiva;
- diagnóstico de hardware (`tools/diagnostico/diagnostico_pc.bat`).
