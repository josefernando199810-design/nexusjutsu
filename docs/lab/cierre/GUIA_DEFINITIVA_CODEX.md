# Guía definitiva para Codex: integración de Nexusjutsu en el PC

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: normativo
> Actualizada el 2026-12-04 con T28–T35 (pasos 14–21, lista de «sigue sin implementar» y decisiones).
> Actualizada el 2026-12-04 con T38–T44 (pasos 22–29 y sección 7 «Preparado para la integración definitiva en Windows»).

> **Empieza aquí: [`docs/lab/cierre/INICIO_RAPIDO_CODEX.md`](INICIO_RAPIDO_CODEX.md)** (un solo comando: `scripts\auditoria\Auditar-Nexusjutsu.ps1`).
> Después, la sección 8 «Qué debe hacer Codex exactamente». Los pasos 1–35 de abajo son el detalle de integración.
> Actualizada el 2026-12-04 con T51–T60: las 16 etapas de GENJUTSU ya tienen manejador (T56) y el hardware definitivo es de **32 GB, sin ampliación prevista** (T55).

Esta guía es el **punto de entrada único** para la integración en el PC. Ordena y enlaza los documentos de detalle. Si
algo se contradice, prevalece esta guía en el **orden** y el documento de detalle en el **contenido técnico**.

## 0. Reglas que no cambian

1. No reconstruir Nexusjutsu desde cero ni eliminar funciones ni pruebas: 388 originales (390 tras T20) más las del
   laboratorio, unas 1040 al cierre.
2. Ninguna prueba se modifica para ocultar un error real.
3. Etiquetar cada resultado como: verificado realmente · mediante simulación · sin validación real · pendiente ·
   bloqueado. Nada se declara funcional si solo se ha simulado.
4. Nada se expone a internet: no se usa Tailscale Funnel, y los motores escuchan solo en 127.0.0.1.
5. Nunca se borran ni se mueven modelos ni LoRA (`POLITICA_CONSERVACION`).
6. No hay dependencias npm nuevas sin justificar licencia, tamaño y necesidad.
7. Commit y push tras cada fase. No se usa force push.
8. No borrar ramas antiguas sin autorización del usuario. Están en `origin`:
   - `wip/agentes-en-curso`;
   - `wip/genjutsu-anatomia`;
   - `ccr-113075ca-qxrbvu`;
   - `claude/audit-local-ai-windows-qbo0fb`;
   - `claude/ecstatic-mendel-dfpbrm`.
9. Conciliar `CLAUDE.md`, `AGENTS.md`, `PLAN_MAESTRO.md` y `docs/REGLAS_AGENTES.md` del PC con sus versiones de la nube
   (`docs/continuidad/provisionales/`). Se fusionan sin perder ninguna regla de ninguna de las dos.

## 1. Punto de partida

- Rama: `ccr-121d3786-khqmzu` en GitHub, al día. Todo el trabajo de la nube está ahí y no hay ZIP.
- Leer, en este orden:
  1. `docs/continuidad/RELEVO.md` §1–4;
  2. esta guía;
  3. `docs/lab/PLAN_MAESTRO_NUBE.md`, tabla «Verificado en la nube frente a lo que requiere el PC»;
  4. `docs/lab/cierre/COBERTURA_PLAN.md`;
  5. `docs/lab/cierre/INVENTARIO_INTEGRACION.md`.
- Documentos de detalle:

| Tema | Documento |
| --- | --- |
| Integración por pares (almacén, sesiones, cola, motores, hardware), carpetas, instalador, Tailscale | `docs/lab/integracion/INTEGRACION_CODEX.md` |
| Inventario mecánico, conflictos y fases | `docs/lab/cierre/INVENTARIO_INTEGRACION.md` |
| Instalador, actualización, reparación, recuperación (H1–H10, escenarios E1–E10) | `docs/lab/cierre/INSTALADOR_Y_RECUPERACION.md` |
| Pantallas y controles (0 destinos rotos; funciones bloqueadas sin motor) | `docs/lab/cierre/AUDITORIA_PANTALLAS.md` |
| Selección automática sin degradar | `docs/lab/cierre/SELECCION_AUTOMATICA.md` |
| Pruebas locales del PC | `docs/lab/cierre/PRUEBAS_LOCALES_PC.md` |
| Cobertura del plan (no implementadas, discrepancias, pendientes) | `docs/lab/cierre/COBERTURA_PLAN.md` |
| Seguridad (auditoría T3, revisión T14, revisión T16–T19) | `docs/SEGURIDAD.md`, fichas T3, T14, T15 y T27 de `docs/lab/RELEVO_NUBE.md` |
| Qué hizo cada tarea | `docs/lab/RELEVO_NUBE.md` (fichas T0–T27) |

## 2. Orden exacto de integración

Cada paso termina con:
- su prueba en verde;
- una ficha en `docs/lab/RELEVO_NUBE.md`;
- `node scripts/continuidad/verificar.mjs` sin errores;
- commit y push.

| Paso | Qué | Prueba que lo valida | Criterio de aceptación |
| --- | --- | --- | --- |
| 1 | **Línea base del PC.** Anotar las cifras de la base de Codex. Ejecutar `scripts\pruebas-pc\Ejecutar-PruebasPC.ps1 -Fases entorno,gpu,motores,benchmark` y guardar el informe de 32 GB. | Informe `informe.md` | Cifras anotadas en la ficha. Nada en «fallo» sin explicación. |
| 2 | **Traer el laboratorio inerte.** Copiar `lib/lab/**`, `test/lab/**` y `docs/lab/**`, y añadir el script `test:lab` (fase 1 del inventario). | `npm test`, `npm run test:lab`, `npm run build` | Build de Next en verde con las importaciones `.ts`. 0 dependencias nuevas. `app/` sin cambios. |
| 3 | **Almacén.** Adaptador `almacen-store.ts` e inyección en `crearServicios` (fase 2). | Pruebas del almacén del laboratorio y `test/store*` | Las mismas pruebas del laboratorio pasan con el adaptador. `db/` intacto. |
| 4 | **Sesiones y usuarios únicos** (fase 3). | `acceso`, `app-nucleo` y pruebas de `auth` | Un solo inicio de sesión. Aislamiento entre usuarios mantenido. |
| 5 | **Rutas.** El laboratorio va bajo `/lab` o en un proceso aparte (fase 4; 14 colisiones de página). | `app-navegador`, `controles-conectados` y prueba de prefijo | `controles-conectados` sigue con 0 destinos rotos. `/api/*` del original intacto. |
| 6 | **Cola y árbitro común.** `lib/queue/scheduler.ts` consulta `Symbol.for("nexusjutsu.arbitro")`; `liberarMotor` pasa a `lib/engine/free.ts` (fase 5). | Pruebas de motores, árbitro y cola | Nunca dos trabajos pesados a la vez entre las dos colas. Se mantienen «Reintentar» y «Reiniciar desde cero» (`INTEGRACION_CODEX.md` §3.7) y la garantía de `detener()` (`trabajos-detener-escrituras`). |
| 7 | **Hardware** (fase 6). | Pruebas de `recursos` y `system` | `HardwareInfo` del original sin cambios. |
| 8 | **Modelos, multidisco y descargas.** `protegerDescarga` se apoya en `lib/models/downloader.ts`, y se actualiza el texto de `paginas/modelos.ts:640` y `modelos/descargas.ts:7` (fase 7). Después, los pasos de `INTEGRACION_CODEX.md` §3.6 con D:\ y el SSD reales. | `multidisco*` y `app-modelos`; pasos manuales §3.6 | Dos descargas iguales: la segunda se bloquea. Con el SSD fuera, sus modelos salen «Desconectado» y sus trabajos «Pendiente». La letra cambia y el disco se reasocia. ComfyUI lista los modelos de los dos discos. |
| 9 | **Motores reales.** ComfyUI, LightX2V y Ollama en 127.0.0.1. Ejecutar las pruebas locales completas. | `Ejecutar-PruebasPC.ps1`, todas las fases | Nodos `VAEDecodeTiled`, RIFE, FILM y SeedVR2 confirmados o anotados como ausentes. Sin «fallo». |
| 10 | **Validaciones con GPU y modelos.** `PLAN_MAESTRO_NUBE.md`, «Validaciones en el PC», puntos 1–11. | Por punto | Cada punto pasa a «verificado realmente» o queda como pendiente con su motivo. |
| 11 | **Instalador y recuperación** (fase 8). Corregir H2 en NSIS, H3, H4 y H5 y ejecutar los escenarios E1–E10. | `npm run build:electron` y escenarios E1–E10 | Ningún escenario pierde modelos, LoRA, personajes, proyectos ni configuración. |
| 12 | **Acceso remoto privado.** `INTEGRACION_CODEX.md` §5: `tailscale serve status`, `tailscale funnel status` y `Get-NetTCPConnection`. | Comandos de §5 | Todo en loopback salvo el servicio privado de Tailscale. Funnel apagado. L8 cerrado con el cortafuegos. |
| 13 | ~~**Ampliación a 64 GB.**~~ **OBSOLETO (T55, 2026-12-04): el hardware definitivo es de 32 GB y no se planifica ninguna ampliación.** En su lugar: repetir el paso 9 con `-Comparar <informe anterior>` y calibrar reservas con `-CalibrarReposo` en el perfil de 32 GB. | Informe comparado | Perfil de 32 GB detectado. Reservas calibradas con mediciones reales (hoy son ESTIMADAS). |
| 14 | **Remotion** (T30). `cd remotion && npm ci`. Requiere Chrome o Edge, o el navegador de Remotion. Revisar la licencia de Remotion para empresas (`remotion/README.md`). Render de prueba con Publicidad y con título tipográfico. | `test/lab/remotion-*.test.ts` (las 3 de render real dejan de omitirse con `node_modules`) y render manual | Render real en Windows sin errores. Sin Remotion, las operaciones de Remotion salen «no disponible» y no se cambian por ffmpeg. Decisión sobre cómo se distribuye `remotion/` con el instalador. |
| 15 | **Instalador NSIS y desinstalación conservadora** (T31). Compilar el instalador y probar E1, E5 y E6 de `INSTALADOR_Y_RECUPERACION.md` con datos ficticios y una junction. | `test/electron-desinstalacion.test.ts` y escenarios E1, E5, E6 | Desinstalar con las respuestas por defecto conserva modelos, LoRA, proyectos y datos. El borrado solo ocurre con las dos confirmaciones y no sigue la junction. Datos dentro de la carpeta de instalación rechazados (H2). |
| 16 | **Buscador de recursos** (T28). Con respuestas reales de Hugging Face, Civitai y el Registro de ComfyUI, comprobar los analizadores: hoy usan formatos SUPUESTOS. Verificar la tabla de exclusiones regionales de licencias. | `test/lab/buscador-*.test.ts` más búsquedas manuales con consentimiento | Cada analizador corregido o confirmado con una respuesta real guardada como ejemplo. Proveedores apagados por defecto. Nunca se solicita pickle. |
| 17 | **Descargas reales y fusión** (T32). Descargar con el gestor un modelo pequeño real (con consentimiento por descarga). Decidir si el gestor absorbe `DownloadManager` (`lib/models/downloader.ts`). | `test/lab/descargas-*.test.ts` y descarga manual | Progreso, pausa, reanudación y SHA-256 correctos con un host real. Una segunda descarga igual se bloquea. Decisión de fusión anotada en la ficha. |
| 18 | **Anatomía y detectores de pose** (T29). Elegir y validar detectores reales de pose para ave y para cuerpos alargados (serpiente). | `test/lab/anatomia-*.test.ts` y clip de prueba | Detector elegido y verificado con archivos reales; mientras tanto, ave/serpiente/otro siguen en modo flujo sin esqueleto humano. |
| 19 | **Carpetas vigiladas** (T34) en discos de red y extraíbles de Windows, uniones y archivos bloqueados. | `test/lab/carpetas-vigiladas*.test.ts` y prueba manual | Un archivo que cae lanza el flujo una sola vez; nada se borra; mover a procesados/errores no sobrescribe. |
| 20 | **Regeneración real y etapas 10/11** (T35). Con ComfyUI real, escribir los manejadores de las etapas 10/11 (`fragmentos.json`) y regenerar por fragmentos. | `test/lab/regeneracion-fragmentos.test.ts` más un trabajo real | Regenerar un fragmento no cambia el sha256 de los aprobados; la unión (13) compone el resultado y la etapa 16 lo exporta. |
| 21 | **Decisiones del usuario a validar** (2026-12-04): 5 escenas por defecto hasta 12; Remotion y FFmpeg complementarios; desinstalación conservadora. | Prueba manual con el usuario | El usuario confirma o corrige cada una; se anota en la ficha. |
| 22 | **Contratos del buscador en vivo** (T38). Con red: `NX_BUSCADOR_VIVO=1 node --test --experimental-strip-types test/lab/buscador-vivo.test.ts` (solo GET anónimos, consulta «lora», 3 resultados) y las 9 comprobaciones de `docs/lab/cierre/BUSCADOR_CONTRATOS_API.md` (OpenAPI de HF en `/.well-known/openapi.json`, `?blobs=true`, Civitai, Registro). | `buscador-vivo.test.ts` (3 pruebas) y `buscador-contratos.test.ts` (9) | 3 pruebas OK y una línea por proveedor. Ninguna ruta obligatoria fallida; cada fila FO del documento pasa a VR o se corrige en `analizadores.ts`, `contratos.ts` y el fixture. Decisión anotada: hacer o no la segunda petición `?blobs=true` a HF. Hasta entonces ningún formato se declara verificado con respuesta real. |
| 23 | **Descarga única** (T42). Descargar un modelo pequeño del catálogo y el mismo desde el buscador a la vez, en el PC. | `test/descargas-unificado.test.ts` y prueba manual | Una sola transferencia y un solo archivo; la segunda solicitud se une o espera consentimiento. Límite 2 (`NEXUSJUTSU_DESCARGAS_CONCURRENTES`) respetado. Reanudación con un único registro. Token de HF ausente de vistas y errores. Comprobar el enlace duro y `process.kill(pid,0)` en Windows; ningún archivo final ni LoRA sobrescritos o borrados. |
| 24 | **Carpetas vigiladas con archivos reales** (T39). Carpeta en disco externo y de red, con archivos grandes, y descarga de navegador con `.crdownload` (más `.part`, `.tmp`). | `test/lab/carpetas-entrada-nodos.test.ts`, `carpetas-vigiladas*.test.ts` y prueba manual | Un archivo no se encola hasta terminar de copiarse o descargarse; el renombrado final lo procesa una sola vez; un archivo bloqueado (EBUSY) espera; uno truncado acaba en `errores/` con motivo. `informe-flujo.json` con `entradaUsada` y sha256. Nada se borra. Decidir si `editar-imagen`/IA aceptan la entrada de carpeta. |
| 25 | **Editor de nodos en dispositivos reales** (T41). Tablet y teléfono físicos, y Safari y Firefox. | `test/lab/editor-nodos-gestos.test.ts` y prueba manual | Pellizco, desplazamiento con un dedo, selección múltiple, duplicar, rehacer y autoguardado funcionan con dedos reales; sin desbordamiento en 390×844, 1024×768 y 1366×768; objetivos ≥ 44 px. Hasta entonces los gestos constan como «verificado mediante simulación» (eventos sintéticos). |
| 26 | **Etapas 10 y 11 con motor real** (T40; actualizado por T56). La plantilla `fragmento` de ComfyUI (Wan 2.1 VACE), `motorFragmentosDesdeEjecutor` pasado desde `lib/lab/app/ejecutores/video.ts` y los manejadores 2–9 **ya existen** (T56): ya no hay que escribirlos. Falta la tarea `fragmento` de LightX2V y validar con el motor real (los fragmentos leen `artefactos.parametros`, `movimiento`, `imagen_inicial`, `ultimo_fotograma_anterior`). | `test/lab/etapas-10-11.test.ts` más un trabajo real 10 → 11 → 13 → 16 | Cada fragmento con fotogramas, fps y tamaño exactos medidos con ffprobe; `fragmentos.json` válido para la 13; la 11 predice los fotogramas que mide la 13; umbrales de costura medidos con Wan. Sin motor, la etapa 10 sigue «bloqueada» con motivo. |
| 27 | **Asistente con visión y audio reales** (T43). `ollama pull` de un modelo de visión (p. ej. `qwen2.5vl` o `gemma3`; solo con autorización del usuario), `whisper-cli` con modelo ggml y `NEXUS_WHISPER_MODELO`, y `pdftotext` y ffmpeg en Windows. | `test/lab/asistente-adjuntos.test.ts`, `asistente-api.test.ts` y prueba manual | Imagen y fotogramas descritos solo si el modelo declara capacidad `vision`; sin ella, «no-disponible». Transcripción solo con whisper detectado. PDF, docx y xlsx leídos; `.doc`/`.xls` «no disponible». Varias imágenes por petición. Nada se inventa. |
| 28 | **Asistente junto a una generación real** (T43, T44). Con ComfyUI generando, abrir el chat flotante y adjuntar un archivo. | Prueba manual, VRAM con `nvidia-smi` | El análisis espera sin cargar modelo y nunca interrumpe la generación; navegar entre pantallas con una respuesta en curso no duplica el turno; el turno sigue si se cierra la pestaña y se cancela con `POST /api/prompts/:id/cancelar`. Modificaciones solo tras confirmación. |
| 29 | **Chat flotante en el PC** (T44). Probar en Edge/Chrome, Safari y teléfono. | `test/lab/chat-flotante-navegador.test.ts` y prueba manual | Burbuja en todas las pantallas con sesión y no en `/entrar`; estado por usuario entre páginas; «Abrir en pantalla completa» a la misma conversación. El flotante ya tiene botón «Detener» (T55): comprobar que detiene el turno en curso. |
| 30 | **Gestor global de recursos con motores reales** (T46). ComfyUI, LightX2V y Ollama reales; secuencia del usuario: asistente → imagen → vídeo, y 3 min de inactividad. | `test/lab/gestor-recursos*.test.ts` y prueba manual con `nvidia-smi` cada segundo | La VRAM baja de verdad al liberar (Ollama `keep_alive 0`, ComfyUI `POST /free`); LightX2V: implementar `descargar()`, que hoy no hace nada. Ningún archivo de modelo se borra. Un pesado a la vez. Las aplicaciones externas en la GPU se listan pero no se cierran. Ajustar `ramMB`/`vramMB` de cada motor a lo medido. Registrar visión, embeddings, Whisper y Remotion como motores si consumen GPU. |
| 31 | **Sensores, umbrales y perfil del hardware** (T47). Ryzen 7 7800X3D, RTX 5070 Ti 16 GB, 32 GB (y después 64 GB) en Windows. | `test/lab/sensores.test.ts`, `perfiles-hardware.test.ts` y panel `/recursos` | Temperatura, uso, VRAM y potencia reales de la GPU. Temperatura de la CPU: conectar LibreHardwareMonitor/WMI o dejar «sin sensor», nunca inventada. Validar los umbrales (aviso 83 °C, pausa de pesados nuevos 88 °C, reanudar < 80 °C) y las cifras del perfil. Nada toca BIOS, voltajes ni relojes. |
| 32 | **Limpieza en discos reales** (T47). OneDrive, antivirus, SSD externo desconectado y descargas en curso. | `test/lab/limpieza.test.ts` y vista previa en `/recursos/limpieza` | Solo temporales, cachés, trabajos fallidos o cancelados y `.part` huérfanos. Nunca modelos, LoRA, personajes, proyectos, generaciones aprobadas, archivos personales, memoria ni adjuntos. Una ubicación desconectada se omite y los modelos internos siguen funcionando. |
| 33 | **Memoria, RAG y espera de recursos con modelos reales** (T49). `qwen3.5:9b` en Ollama y un modelo de embeddings ya instalado (solo si el usuario lo autoriza). | `test/lab/asistente-{memoria,experiencias,conocimiento,herramientas,espera-navegador}.test.ts` y `docs/lab/asistente/ARQUITECTURA_MEMORIA.md` §10 | Tool calling real con `nexus-herramienta`/`nexus-borrador`; embeddings + BM25 frente a solo BM25; modelo ligero en CPU (`num_gpu: 0`) con latencia anotada; con ComfyUI generando, «Esperando recursos…» y ninguna interrupción; VRAM de los embeddings junto a ComfyUI. |
| 34 | **Doodle 2D en Windows** (T48). ffmpeg «full» con librsvg, o Remotion. | `test/lab/motion-doodle.test.ts` | Render a 1080p; fuentes de Windows en los globos; el usuario valida el estilo artístico. TTS sigue pendiente. |
| 35 | **GENJUTSU con motor real** (T56, T58; sustituye a «Brechas de GENJUTSU» de la auditoría anterior: las 16 etapas ya tienen manejador). | `test/lab/pc/genjutsu-real.test.ts` (con `NX_COMFY_URL`), `test/lab/pc/genjutsu-workflows.test.ts`, `docs/lab/genjutsu/ETAPAS_IMPLEMENTACION.md` §5 y `docs/lab/cierre/AUDITORIA_ESTADO_REAL.md` §1 | La app ejecuta 1 → 16 con ComfyUI real. Cada etapa de ComfyUI pasa la validación contra el `/object_info` real o queda bloqueada con el nodo o modelo ausente (etapas 14 y 15: RIFE y SeedVR2 si están instalados). SAM 2 con puntos reales; LatentSync; humano→cuadrúpedo «adaptado». |

## 3. Errores conocidos y riesgos abiertos

- **Instalador:**
  - H3: desinstalar con «Sí» borra `models\`.
  - H4: sin copia previa de `db\` ni migraciones.
  - H5: sin modo seguro.
  - H6: la verificación del editor solo funciona con certificado.
  - H2 en NSIS.
  - H1: el aviso al usuario solo se escribe en el log.
- **Seguridad:**
  - L8: métricas de LightX2V en `0.0.0.0:8001`; se cierra con el cortafuegos.
  - X2/X3: carreras TOCTOU de baja gravedad. X3 incluye ahora `escribirExtraModelPaths`.
  - X4: URLs loopback en `image_path`.
  - Junctions y FIFO en Windows sin probar.
  - Estado de M1 y B1–B6: ficha T27.
- **Cola:** hasta el paso 6, las dos colas no comparten árbitro.
- **Sigue sin implementar** (`COBERTURA_PLAN.md` §3, reescrita tras T28–T35):
  - manejadores de las etapas 10/11 que escriban `fragmentos.json` (bloqueado, GPU);
  - registro automático en «recursos» al terminar una descarga;
  - pantalla de cuarentena de descargas;
  - gestos táctiles y «rehacer» del editor de nodos;
  - fusión con `lib/models/downloader.ts` (decisión pendiente);
  - detectores reales de pose para ave y serpiente.
- **Cambios tras T38–T44** (2026-12-04): ya no están en la lista anterior los manejadores de las etapas 10/11 (existen con motor inyectado; falta el motor real), los gestos táctiles y «rehacer» (T41, verificados mediante simulación) ni la fusión con `DownloadManager` (T42, gestor único). **Sigue pendiente:** plantillas `fragmento` de ComfyUI y LightX2V y manejadores reales 2–9; visión y whisper reales del asistente; `editar-imagen`/IA con entrada de carpeta; ejecutor de audio; botón «Detener» del chat flotante; pantalla de cuarentena; segunda petición `?blobs=true` de HF (decisión abierta).
- **Cambios tras T51–T60** (2026-12-04; prevalecen sobre las dos listas anteriores): ya no están pendientes de desarrollo las plantillas `fragmento` de ComfyUI ni los manejadores 2–9, 12, 14 y 15 (T56: las 16 etapas tienen manejador) ni el botón «Detener» del flotante (T55). **Sigue pendiente en el PC (validación, no desarrollo):** la ejecución con GPU de esas etapas, la tarea `fragmento` de LightX2V, los límites declarados de GENJUTSU (cámara no estimada, humano→cuadrúpedo «adaptado», sin InfiniteTalk, un prompt único), los nombres de binarios de whisper.cpp para Windows (bloqueado), la pantalla de cuarentena y las decisiones abiertas de la sección 5.
- **Ya implementado tras T28–T35** (estado y límites en `COBERTURA_PLAN.md` §2): regeneración por fragmentos, etapa 13 «unión», esqueletos de ave, serpentiforme y «otro» (modo flujo o mapeo explícito), lienzo visual de nodos, Remotion, gestor de descargas con red, carpetas vigiladas y buscador de recursos. Una integración T36 (buscador con gestor y menú, entrada de carpetas a `motion-flujo`, anatomía en etapas, defectos D1/D2 de modelos) está **en curso**: sin resultados todavía.
- **Bloqueado por falta de motor** (la acción encola y queda «pendiente de validación» con motivo):
  - crear imagen y vídeo con IA;
  - GENJUTSU con IA (prueba y render): desde T56 sus etapas de ComfyUI quedan bloqueadas con el motivo exacto si falta ComfyUI, un nodo o un modelo; nunca se simulan;
  - asistente sin LLM;
  - voz TTS;
  - detectores de calidad;
  - Whisper.
- **Selección:**
  - más propuestas de confirmación que antes, por diseño (T24);
  - el umbral del perfil automático y las penalizaciones de calidad son ESTIMADAS;
  - un motor con `modelos: []` acepta cualquier modelo (decisión pendiente).
- **Pruebas:** `npm test` no ejecuta `test/lab` (CI sí); hay que añadir `test:lab`. `npm run build` terminaba con código 1 por el aviso de vulnerabilidad de Next.js: revisarlo en el paso 2.

## 4. Dependencias

- **npm:** ninguna nueva. El laboratorio usa `node:*`, `react` y `react-dom/server`, que ya existían. Necesita Node con `--experimental-strip-types`.
- **Sistema:**
  - ffmpeg y ffprobe en el PATH;
  - `nvidia-smi`;
  - ComfyUI con los nodos de `NODOS_MOTOR`;
  - LightX2V: Python solo con autorización; sus kernels no tienen build oficial para Windows;
  - Ollama con `qwen3.5:9b` (no se descarga sin autorización);
  - Tailscale.
- **Modelos:** solo los que ya hay en el equipo. El inventario solo los registra donde están (no los mueve). Las descargas nuevas necesitan autorización del usuario.

## 5. Decisiones pendientes del usuario

1. Montar el laboratorio bajo `/lab` o en un proceso aparte.
2. Máximo de escenas (D1): decidido el 2026-12-04 (5 por defecto, hasta 12); validar en el PC.
3. Remotion o ffmpeg para motion (D8): decidido, complementarios; validar en el PC y revisar la licencia de Remotion.
4. `D:\descargas_nexusjutsu` en las carpetas conocidas (D9): hecho en código (T31); falta la pantalla que la proponga.
5. Confirmación separada para `models\` al desinstalar (H3): implementada en el guion NSIS (T31) con «No» por defecto; sin validación real hasta compilar el instalador.
5b. ~~Fusionar o no el gestor de descargas nuevo con `DownloadManager` (T32)~~: **resuelta por el usuario el 2026-12-04**: un único gestor para toda la aplicación (implementado en T42).
5c. Segunda petición `?blobs=true` a Hugging Face en el buscador (T38), `editar-imagen`/IA con entrada de carpeta (T39) y botón «Detener» del flotante (T44): abiertas.
6. Política para motores con `modelos: []`.
7. Borrar las ramas antiguas (solo cuando el usuario lo diga).
8. Nombre en el código: `openjutsu` o `Nexusjutsu`.

## 6. Criterios de aceptación final

- `npm test`, `npm run test:lab` y `npm run build` en verde en Windows, con las cifras en la ficha.
- `Ejecutar-PruebasPC.ps1` completo sin «fallo», y cada «pendiente» o «bloqueado» con su motivo.
- Pasos 1–29 con su ficha. Las validaciones 1–11 de `PLAN_MAESTRO_NUBE.md` (y las 12–19 añadidas para T28–T35 y las 20–26 para T38–T44) quedan verificadas realmente o documentadas como pendientes.
- Remotion renderiza en Windows; el instalador compilado pasa E1, E5 y E6 sin perder datos; los analizadores del buscador coinciden con respuestas reales; una descarga real pequeña pasa SHA-256; las decisiones del usuario del paso 21 quedan anotadas.
- Escenarios E1–E10 del instalador sin pérdida de datos.
- Ningún servicio fuera de loopback salvo Tailscale privado. Funnel apagado.
- Mapa, plan, relevo, conexiones y registro al día. `verificar.mjs` sin errores. Rama subida.

## 7. Preparado para la integración definitiva en Windows

> Añadida el 2026-12-04. Decisión del usuario: **una sola aplicación Nexusjutsu**. El laboratorio es temporal y sus funciones se integran en el programa original. Nada de esto se ha ejecutado en Windows: es el orden que debe seguir Codex.

Garantías que acompañan a todo el proceso:
- No se pierde ninguna función ni prueba: 388 originales (390 tras T20, 409 tras T42) más las del laboratorio.
- Se conservan **todas las ramas antiguas** (sección 0, regla 8) y **todos los LoRA**: ninguna operación automática los borra, mueve ni sustituye (`POLITICA_CONSERVACION`).
- Almacenamiento **multidisco nativo** (ubicaciones, identidad de volumen, desconexión), `D:\descargas_nexusjutsu` entre las carpetas conocidas.
- «Crear video» con **5 escenas por defecto, ampliable a 12**.
- **Remotion y FFmpeg complementarios** según la operación; sin Remotion, «no disponible», nunca sustitución silenciosa.
- **Desinstalación conservadora**: por defecto conserva modelos, LoRA, proyectos y datos; borrarlos exige una confirmación independiente.

Orden, en resumen (cada punto remite al paso de la sección 2):
1. Conciliar `CLAUDE.md`, `AGENTS.md`, `PLAN_MAESTRO.md` y `docs/REGLAS_AGENTES.md` del PC con los provisionales de la nube, sin perder reglas (sección 0, regla 9). Incluye las reglas 21–25 de `docs/continuidad/provisionales/REGLAS_AGENTES.md`.
2. Línea base del PC y traer el laboratorio inerte, con `test:lab` y build en verde (pasos 1–2).
3. Unificar datos y acceso: almacén, sesiones y usuarios únicos, rutas del laboratorio bajo `/lab` o integradas en el menú único (pasos 3–5).
4. Unificar cola, árbitro, hardware y descargas: un solo árbitro; **un solo gestor de descargas** (`lib/descargas/`, T42) usado por el catálogo, el buscador y el laboratorio; hardware del original sin cambios (pasos 6–8 y 23).
5. Integrar modelos y multidisco con D:\ y el SSD reales; comprobar que ComfyUI ve los modelos de los dos discos (paso 8).
6. Conectar los motores reales (ComfyUI, LightX2V, Ollama) en 127.0.0.1 y las validaciones con GPU y modelos (pasos 9–10), incluidas las etapas 10/11 y las demás con motor real (pasos 26 y 35; los manejadores ya existen desde T56).
7. Integrar las funciones nuevas con sus pruebas manuales: Remotion (14), buscador en vivo (16 y 22), carpetas vigiladas (19 y 24), editor de nodos (25), anatomía y avisos (18), regeneración (20), asistente completo y flotante (27–29).
8. Unificar las pantallas: una sola aplicación, un solo menú, el chat flotante en todas las pantallas con sesión y el chat completo conservado en el menú. Sin pantallas del laboratorio duplicadas con las del original; `controles-conectados` con 0 destinos rotos.
9. Instalador NSIS y desinstalación conservadora; escenarios E1–E10 (pasos 11 y 15).
10. Acceso privado con Tailscale (Funnel apagado) y calibración de reservas en el perfil de 32 GB (pasos 12–13; la ampliación a 64 GB quedó obsoleta, T55).
11. Confirmar con el usuario las decisiones del paso 21 y las abiertas de la sección 5; solo entonces retirar el laboratorio como aplicación aparte, sin borrar ramas.
12. Cierre: criterios de la sección 6, fichas, mapa, registro y `verificar.mjs`; commit y push.

## 8. Qué debe hacer Codex exactamente

> Añadida el 2026-12-04 (T57, T60 y bloque D). Codex **ejecuta, observa y corrige incompatibilidades**; no programa funciones nuevas ni investiga. Comando y parámetros: [INICIO_RAPIDO_CODEX.md](INICIO_RAPIDO_CODEX.md).

1. **Preparar** (una vez): rama `ccr-121d3786-khqmzu`, dependencias de Windows detectadas por la auditoría (no las instala), ComfyUI y Ollama ya arrancados en 127.0.0.1.
2. **Ejecutar las fases 1 a 4:** `scripts\auditoria\Auditar-Nexusjutsu.ps1 -Fases 1,2,3,4`. Revisar `RESUMEN.txt`; corregir lo que falle por Windows; repetir con el comando de «REPETIR SOLO LO AFECTADO» hasta que no quede `fallo`.
3. **Ejecutar después las fases 5 a 17** (`-Desde 5 -Hasta 17`), con el mismo criterio. Un `pendiente` por falta de motor, modelo o dato no es un fallo: se anota su motivo.
4. **Corregir solo incompatibilidades de Windows:** rutas y unidades, PowerShell, nombres de binarios, permisos, FAT/exFAT. No se cambia el diseño ni se añaden funciones.
5. **Validar en el PC lo que la nube no pudo** (cada punto pasa a «verificado realmente» o queda pendiente con su motivo):
   - `format.codec` frente a `codec` suelto en `SaveVideo`: la plantilla nueva (`lib/lab/workflows/plantillas-video.ts`) usa `format.codec` y el `grafoFragmento` existente usa `codec`; confirmar cuál acepta el ComfyUI instalado (`test/lab/pc/video-real.test.ts`);
   - nombres de codificadores y VAE por arquitectura (`lib/lab/pruebas-pc/fases-auditoria.ts`, `docs/lab/motores/CATALOGO_MOTORES_NODOS.md`);
   - umbrales de evaluación de secuencia (nitidez 5, exposición 25–230, salto 60 ΔE, desvío 70 ΔE) y denoise de mejora (Medio 0,25; Ultra 0,30 y 0,20): son estimados y están sin calibrar;
   - SAM 2 con puntos reales por personaje (`test/lab/pc/genjutsu-real.test.ts`);
   - LatentSync, RIFE y SeedVR2 con los nodos y modelos instalados;
   - FAT/exFAT (sin enlaces: el movimiento usa `rename`) y PowerShell (`restaurar.ps1`, `Auditar-Nexusjutsu.ps1`);
   - ffmpeg «full» (libass, fontconfig, librsvg), fuentes, 4K y rutas con tildes en el montaje de la secuencia.
6. **No aplicar `NO_UTIL_NEXUSJUTSU` ni consolidar modelos sin confirmación del usuario.** La fase 16 solo prepara `COMANDOS_PENDIENTES.txt`: para consolidar, primero `node scripts/auditoria/modelos.mjs consolidar --plan` y solo con confirmación humana `--aplicar`. Nunca se borra un modelo, nunca se aparta un LoRA y `--apartar-originales` exige su propia confirmación (reglas 30–32 de `docs/continuidad/provisionales/REGLAS_AGENTES.md`).
7. **Cerrar:** ficha en `docs/lab/RELEVO_NUBE.md`, `node scripts/continuidad/verificar.mjs` sin errores, commit y push (sin force push).
