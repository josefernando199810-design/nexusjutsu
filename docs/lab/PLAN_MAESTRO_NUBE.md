# PLAN MAESTRO DE LA NUBE — Nexusjutsu (laboratorio)

**Actualizado:** 2026-12-04 (añadidas T28–T35 y el encargo «Completar funciones pendientes»; añadidas T38–T44 y los encargos «Últimos ajustes de integración» y «Asistente IA completo y flotante»; conciliado tras recuperar el ZIP; rama de trabajo `ccr-121d3786-khqmzu`; añadido el encargo «Cierre definitivo del desarrollo…» con T51–T60) · **Rama original:** `lab/nube-fases-5-17` (sin push: el origin es público) · El `PLAN_MAESTRO.md` real solo existe en el PC del usuario (`D:\claude\nexusjutsu`); este archivo es su equivalente para el trabajo de la nube y debe fusionarse con él.

**Orden de prioridades del usuario:** 1 Estabilidad · 2 Calidad visual · 3 Protección de recursos · 4 Privacidad · 5 Compatibilidad · 6 Automatización · 7 Velocidad.

**Cómo continuar sin el historial:** leer `MAPA_PROYECTO.md` (sección Laboratorio) → `docs/lab/RELEVO_NUBE.md` (última sesión y «siguiente paso exacto») → este plan → `docs/lab/arquitectura/CONEXIONES.md`. Reglas: `docs/lab/REGLAS_LAB.md` (incluida la regla permanente 11–15: documentar y hacer commit tras cada tarea).

Etiquetas de estado: Implementado · Integrado · Probado automáticamente · Probado mediante simulación · Probado con hardware real · Pendiente de Windows · Pendiente de GPU · Experimental · No compatible.

## Bloques del encargo «Desarrollo integral, LightX2V y Nexus AI Engine» (2026-12-04)
| # | Bloque | Estado | Dónde | Pendiente / siguiente paso |
|---|---|---|---|---|
| 1 | Continuidad (verificar; al cierre `test/lab` 1007+, `npm test` 388+, `tsc`; 17 pantallas; 70 capturas) | Probado automáticamente | — | — |
| 2 | Detección y adaptación de hardware | Implementado · Probado mediante simulación | `lib/lab/recursos/hardware.ts`, `snapshot.ts` | Pendiente de Windows/GPU: salida real de nvidia-smi en la RTX 5070 Ti |
| 3 | Análisis de LightX2V | Investigado (código, commit 0e5e721) | `docs/lab/investigacion/LIGHTX2V.md` | Probar servidor real (Pendiente de GPU); Windows sin build oficial de kernels |
| 4 | Nexus AI Engine multimotor | Implementado · adaptadores reales (ffmpeg real; ComfyUI/LightX2V simulados) · etapas ejecutables con manifiesto (2026-12-04) | `lib/lab/motores/`, `lib/lab/motores/adaptadores/`, `lib/lab/etapas/ejecutar.ts` | Cableado en la app (T11); Pendiente de GPU: manejadores de etapas 2–5, 7–15, nodos y flags reales |
| 5 | Administrador de recursos y cola compartida | Integrado (admisión, árbitro y recuperación OOM en la cola, 2026-12-04) · Probado mediante simulación | `lib/lab/recursos/`, `lib/lab/app/nucleo/{recursos,trabajos}.ts` | `ctx.estrategia` y `guardarProgreso` con manifiesto ya cableados (T11); calibrar reservas con mediciones (Pendiente de GPU) |
| 6 | Biblioteca central y plan de descargas | Integrado (varias raíces, 12 clases, firmas ampliables, workflows, duplicados; 2026-12-04) · Probado mediante simulación | `lib/lab/modelos/`, `lib/lab/importador/`, `lib/lab/app/paginas/modelos.ts`, `docs/lab/investigacion/PLAN_DESCARGAS.md` | Pendiente del PC: escanear D:\lora, D:\text_encoders, D:\descargas_nexusjutsu, ComfyUI\models (sin mover nada) y verificar firmas con archivos reales |
| 7 | GENJUTSU CONTROL (2 herramientas) | Implementado · Probado mediante simulación | `lib/lab/genjutsu/`, `lib/lab/edicion/genjutsu-control.ts`, app | Detección real (DWPose/SAM 2) y workflow de vídeo real: Pendiente de GPU · 2026-12-04: anatomía por identidad (humanoide/cuadrúpedo/ave/serpentiforme/otro) y `etapas.json` planificado integrados (`lib/lab/app/ejecutores/genjutsu-etapas.ts`, 788/788); ave/serpentiforme/otro sin mapa de esqueleto → error explícito |
| 8 | Producción por 16 etapas con caché | Ejecutable (`ejecutarEtapasGenjutsu`; etapas 1, 6, 16 con ffmpeg real; resto bloqueadas sin motor) | `lib/lab/genjutsu/etapas.ts` + `lib/lab/etapas/` | Integrada en GENJUTSU (T11); manejadores de ComfyUI con GPU, empezando por `union` (13) |
| 9 | Vídeos largos (≤5 min) | Implementado · Probado mediante simulación | `lib/lab/genjutsu/plan-largo.ts`, `lib/lab/largos/`, `lib/lab/video/` | Generación real: Pendiente de GPU |
| 10 | Calidad automática | Integrado (informe + decisión + reintento selectivo propuesto, 2026-12-04) · Probado automáticamente (ffmpeg real) | `lib/lab/calidad/`, `lib/lab/app/ejecutores/calidad.ts` | Detectores de cara/extremidades/identidad/labios: requieren modelo (no evaluados) |
| 11 | Laboratorio de benchmarking | Implementado · Probado mediante simulación | `lib/lab/benchmark/` | Sin datos medidos: ejecutar `generarPlan` en el PC |
| 12 | Workflows y asistente | Integrado (app) · Asistente implementado (T12/T16, Ollama solo loopback; simulado sin servidor real) | `lib/lab/workflows/`, `lib/lab/prompts/`, `docs/lab/investigacion/ASISTENTE_LOCAL.md` | Ollama qwen3.5:9b real con `keep_alive: 0` antes de trabajos pesados |
| 13 | Seguridad y privacidad | Revisión independiente hecha (T14, 2026-12-04) y sus 11 hallazgos corregidos con pruebas (T15) | `test/lab/revision-hallazgos*.test.ts` | Junctions NTFS y rutas `D:\` reales; L8 en Windows |
| 14 | Orquestación | Hecho en la nube (T0–T19) | `.claude/skills/orquestar/`, `.claude/agents/` | Conciliar con `docs/REGLAS_AGENTES.md` del PC |
| 15 | Documentación y respaldo para Codex | Respaldo completo generado y restaurado en limpio | `docs/lab/paquete/crear-respaldo-completo.sh`, `docs/lab/INSTRUCCIONES_CLAUDE_CODEX.md` | Subir a repositorio PRIVADO cuando se autorice |

## Validaciones en el PC (2026-12-04, cierre de la fase de la nube)
Orden sugerido; cada punto indica la ficha de `RELEVO_NUBE.md` con el detalle. Nada de esto se ha validado en la nube.
1. **Seguridad en Windows** (T3): junctions NTFS y rutas `D:\` en `importador/rutas.ts` y raíces de modelos; L8 (regla de cortafuegos para el puerto de métricas de LightX2V).
2. **Biblioteca** (T8): «Volver a escanear» sobre `D:\lora`, `D:\text_encoders`, `D:\descargas_nexusjutsu`, `ComfyUI\models` (sin mover nada); verificar firmas con un archivo real por familia (empezar por VACE y Animate) y marcar `verificado: true` con `sha256Prueba`.
3. **ComfyUI real** (T10/T11): `/object_info` de `VAEDecodeTiled`; flags `--reserve-vram`/`--cache-none`; nombres de nodo RIFE/FILM/SeedVR2; reintento tras OOM en la RTX 5070 Ti 16 GB.
4. **Recursos** (T7): calibrar reservas y necesidades por tipo (hoy ESTIMADAS) con mediciones reales; `nvidia-smi` real.
5. **Etapas GENJUTSU** (T10/T11): manejadores con GPU para 2–5 y 7–15, empezando por `union` (13) con `continuidad/union.ts`.
6. **Calidad** (T9): gancho `reintentar` por fragmento en `crear-video` y calibración de `UMBRALES_INICIALES`.
7. **Asistente** (T12/T16): `ollama pull qwen3.5:9b`, `llmUrl=http://127.0.0.1:11434`, medir VRAM antes/después de `keep_alive: 0`, calidad del español.
8. **Edición inteligente** (T6): voz real, ruido de fondo, fps variable, vídeos > 1 h; Whisper local para subtítulos y muletillas.
10. **Multidisco** (T18): `vol`/`Get-Volume` reales, SSD extraíble con cambio de letra, desconexión a mitad de trabajo, `extra_model_paths.yaml` leído por ComfyUI real, argumentos de Forge Neo; pasos en `INTEGRACION_CODEX.md` §3.6.
11. **Reintentos** (T17): «Reintentar» con parámetros editados en etapas con GPU repite solo las dependientes; «Reiniciar desde cero» con salidas grandes; §3.7.
12. **Buscador de recursos** (T28): con respuestas reales de Hugging Face, Civitai y Registro de ComfyUI, corregir los analizadores (formatos SUPUESTOS); verificar la tabla de exclusiones regionales.
13. **Anatomía** (T29): detectores reales de pose para ave y cuerpos alargados; transferencia con modelos.
14. **Remotion** (T30): `cd remotion && npm ci`, Chrome/Edge, render de prueba en Windows, revisar la licencia para empresas (`remotion/README.md`), decidir cómo se distribuye con el instalador.
15. **Instalador y desinstalación** (T31): compilar NSIS y probar E1, E5 y E6 de `INSTALADOR_Y_RECUPERACION.md` con datos ficticios y una junction; multidisco con `vol` real y SSD físico (`docs/lab/cierre/MULTIDISCO_VERIFICACION.md`).
16. **Descargas** (T32): descargar un modelo pequeño real con el gestor; decidir si absorbe `DownloadManager`.
17. **Editor de nodos** (T33): gestos táctiles, lector de pantalla y Windows.
18. **Carpetas vigiladas** (T34): discos de red y extraíbles, uniones y bloqueos de Windows.
19. **Regeneración y unión** (T35): ComfyUI real, manejadores de las etapas 10/11 (`fragmentos.json`) y validar la decisión de 5 a 12 escenas.
20. **Buscador en vivo** (T38): `NX_BUSCADOR_VIVO=1 node --test --experimental-strip-types test/lab/buscador-vivo.test.ts` y las 9 comprobaciones de `docs/lab/cierre/BUSCADOR_CONTRATOS_API.md`; decidir la segunda petición `?blobs=true` de Hugging Face.
21. **Carpetas vigiladas con entrada real** (T39): disco externo y de red con archivos grandes y `.crdownload`; decidir si `editar-imagen`/IA aceptan la entrada.
22. **Etapas 10/11 con motor real** (T40): plantilla `fragmento` de ComfyUI y/o tarea de LightX2V, `motorFragmentos` desde `video.ts`, manejadores 2–9, fotogramas exactos y umbrales de costura con Wan.
23. **Editor de nodos en dispositivos** (T41): tablet y teléfono reales, Safari y Firefox (los gestos están verificados solo mediante simulación).
24. **Descarga única** (T42): el mismo modelo pequeño desde catálogo y buscador a la vez, una sola transferencia; enlace duro y `process.kill(pid,0)` en Windows.
25. **Asistente completo** (T43): modelo de visión de Ollama (p. ej. `qwen2.5vl`/`gemma3`), `whisper-cli` con `NEXUS_WHISPER_MODELO`, `pdftotext` y ffmpeg en Windows, análisis junto a una generación real.
26. **Chat flotante** (T44): navegadores y dispositivos reales; botón «Detener» pendiente.
9. **Integración Codex** (T5): `docs/lab/integracion/INTEGRACION_CODEX.md` (almacén, sesiones, cola con árbitro común `Symbol.for("nexusjutsu.arbitro")`, motores, hardware, instalador, `D:\Nexusjutsu`/`D:\NexusjutsuData`).

## Verificado en la nube frente a lo que requiere el PC (cierre, 2026-12-04)

Pruebas de cierre: `test/lab` 1007/1007 tres veces seguidas (T19) y 1062/1062 al cierre definitivo (T27); `npm test` 390/390 (incluye `tsc --noEmit`). Orden de integración en el PC: `docs/lab/cierre/GUIA_DEFINITIVA_CODEX.md`; cobertura por función: `docs/lab/cierre/COBERTURA_PLAN.md`. «Real» = ffmpeg, disco, servidor HTTP y navegador Chromium reales en Linux; «simulado» = motor, GPU o sistema operativo sustituidos por dobles inyectados.

| Función | Verificado en la nube | Requiere Windows | Requiere GPU | Requiere modelos reales |
| --- | --- | --- | --- | --- |
| Aplicación de laboratorio (17 pantallas, sesiones, CSRF, multiusuario, baja de usuario) | Real (HTTP + Chromium, 70 capturas) | Rutas `D:\`, junctions | — | — |
| Cola, árbitro entre motores, recuperación tras OOM | Real (cola) · simulado (memoria, OOM) | — | Calibrar reservas, `nvidia-smi` | — |
| «Reintentar» desde la última etapa / «Reiniciar desde cero» / invalidación selectiva (T17) | Real (ffmpeg en etapas 1, 6, 16; manejadores simulados) | — | Etapas 2–5 y 7–15 | Sí |
| Multidisco: ubicaciones, identidad de volumen, desconexión, estados, sin descargas duplicadas (T18) | Real con carpetas temporales · Windows simulado (`vol`/`Get-Volume` inyectados) | Letras, SSD extraíble, `vol` real | — | Archivos de varios GB |
| Biblioteca compartida con ComfyUI (`extra_model_paths.yaml`) y Forge Neo (argumentos) | Generación real del YAML y de los argumentos | Sí | ComfyUI/Forge Neo reales | Sí |
| Edición inteligente de vídeo (silencios, cortes, 9:16, clips, música) | Real (ffmpeg) | Rutas largas | — | Whisper (subtítulos, muletillas) |
| Motion Graphics y «Ejecutar flujo» | Real (ffmpeg CPU; pruebas estables bajo carga, T19) | Render 1080p en Windows | — | TTS real |
| Calidad automática (informe, decisión, reintento propuesto) | Real (ffmpeg) | — | Regeneración por tramo | Detectores de cara/identidad/labios |
| GENJUTSU (anatomías, `etapas.json`, 16 etapas) | Simulado (detección) · real (etapas ffmpeg) | — | Sí | DWPose/SAM 2, Wan/VACE |
| Canalización ComfyUI / LightX2V / RIFE / FILM / SeedVR2 | Simulado (bloquea si falta motor o nodo) | Sí | Sí | Sí |
| Asistente local (Ollama, `keep_alive: 0`) | Simulado (servidor de prueba) | Sí | VRAM antes/después | `qwen3.5:9b` |
| Instalador Electron, Tailscale, acceso móvil | No probado | Sí | — | — |
| Buscador de recursos y modelos en internet (T28) | Simulado (analizadores, servicio y HTTP local; 36 pruebas) | Sin validar | — | Respuestas reales de las 3 API (red); formatos hoy SUPUESTOS |
| Ave, serpentiforme y «otro» (T29) | Simulado y HTTP real (19 pruebas); modo flujo sin esqueleto humano | — | Transferencia real | Detectores de pose reales |
| Remotion + FFmpeg (T30) | Real en Linux (render real, 36 pruebas) | Chrome/Edge, procesos, 1080p | — | — |
| Desinstalación conservadora y multidisco real (T31) | Multidisco real (HTTP, disco y cola); instalador solo por análisis del guion | Compilar NSIS, E1/E5/E6, junctions, `vol` real | — | ComfyUI/Forge Neo leyendo el YAML |
| Gestor de descargas con red (T32) | Real contra servidor HTTP local (21 pruebas) | Sin validar | — | Hugging Face real, archivos multi-GB |
| Editor visual de nodos (T33) | Real (Chromium y ffmpeg reales) | Sin validar | — | — |
| Carpetas vigiladas (T34) | Real en Linux (15 pruebas con disco real) | Discos de red/extraíbles, uniones | — | — |
| Regeneración por fragmentos, etapa 13 y 5–12 escenas (T35) | Real con ffmpeg y generador sintético | — | Generación real con ComfyUI | Wan/VACE; manejadores 10/11: ver fila de T40 |
| Contratos del buscador (T38) | Contrastados con fuentes oficiales en GitHub; **sin respuesta real** (dominios inaccesibles); 9 pruebas de contrato | Sin validar | — | Respuesta real de HF, Civitai y Registro (red); `NX_BUSCADOR_VIVO=1` |
| Carpetas vigiladas como entrada real de nodos (T39) | Real en Linux (disco, ffmpeg y ffprobe reales; 63/63 del coordinador) | Discos de red/extraíbles, bloqueos, archivos grandes | — | — |
| Etapas 10/11 y avisos del modo de máscaras (T40) | Real: ffmpeg, manifiesto, HTTP · simulado: motor de vídeo (69/69 del coordinador) | — | Plantilla `fragmento` y manejadores 2–9 | Wan/VACE |
| Editor de nodos: rehacer, gestos, selección múltiple, autoguardado (T41) | Real en Chromium · **gestos mediante simulación** (CDP sintético) | Sin validar | — | Tablet/teléfono físicos, Safari |
| Gestor de descargas único (T42) | Real contra servidor HTTP local (`npm test` 409/409) | Enlace duro, `process.kill(pid,0)` | — | Hugging Face real, archivos multi-GB |
| Asistente completo con adjuntos (T43) | Real: HTTP, ZIP, ffprobe/ffmpeg, `pdftotext`, docx/xlsx · simulado: visión (Ollama falso) y whisper | `pdftotext`, ffmpeg | Análisis junto a una generación real | Modelo de visión, `whisper-cli` + modelo ggml |
| Chat flotante en todas las pantallas (T44) | Real en Chromium con Ollama falso | Sin validar | — | Modelo real; Safari/Firefox y dispositivo físico |

Integración T36 y T37 (anatomía en etapas, defectos D1/D2 de modelos, buscador con gestor y menú, entrada de carpetas a `motion-flujo`): hecha; ver sus fichas en `docs/lab/RELEVO_NUBE.md`.

## Encargo «Completar funciones pendientes» (2026-12-04)
Ocho funciones; estado según las fichas de `docs/lab/RELEVO_NUBE.md`.
| # | Función | Ficha | Estado |
| --- | --- | --- | --- |
| 1 | Regeneración selectiva de fragmentos | T35 | Verificado realmente con ffmpeg y generador sintético; con ComfyUI real, bloqueado (GPU) |
| 2 | Etapa 13 «unión» y «Crear video» con 5 a 12 escenas | T35 | Verificado realmente (ffmpeg); decisión de escenas por validar |
| 3 | Editor visual de nodos | T33 | Verificado realmente en Chromium; táctil y rehacer pendientes |
| 4 | Gestor de descargas con red | T32 | Verificado realmente contra servidor local; sin red externa; fusión con `DownloadManager` pendiente |
| 5 | Remotion como complemento de FFmpeg | T30 | Verificado realmente en Linux; Windows sin validar |
| 6 | Carpetas vigiladas | T34 | Verificado realmente en Linux; Windows sin validar |
| 7 | Buscador de recursos en internet | T28 | Verificado mediante simulación; API reales sin validar |
| 8 | Ave, serpentiforme y otras estructuras | T29 | Verificado mediante simulación y HTTP real; cableado en etapas en curso (T36); detectores reales pendientes |

## Encargo «Últimos ajustes de integración» (2026-12-04)
Siete decisiones del usuario (`docs/continuidad/RELEVO.md` §4); estado según las fichas.
| # | Decisión | Ficha | Estado |
| --- | --- | --- | --- |
| 1 | Un único gestor de descargas | T42 | Verificado realmente con servidor local; sin red externa ni Windows |
| 2 | Anatomías sin mapeo: máscaras y movimiento con aviso, nunca esqueleto humano | T40 | Avisos verificados por HTTP y simulación; calidad real sin validar |
| 3 | Archivo de carpeta vigilada como entrada real, nunca procesado mientras se copia | T39 | Verificado realmente en Linux; Windows sin validar |
| 4 | Editor de nodos con rehacer, gestos, selección múltiple, duplicar y autoguardado | T41 | Chromium real; gestos mediante simulación |
| 5 | Etapas 10 y 11 preparadas sin GPU | T40 | Implementadas con motor inyectado; ejecución real bloqueada (GPU) |
| 6 | Contratos del buscador con documentación oficial | T38 | Contrastados con fuentes oficiales; sin respuesta real |
| 7 | Confirmadas: una sola aplicación, 5 escenas (hasta 12), Remotion+FFmpeg, desinstalación conservadora, multidisco nativo, conservar ramas y LoRA | — | Decisiones; validar en el PC |

## Encargo «Asistente IA completo y flotante» (2026-12-04)
Un solo asistente con chat completo (en el menú) y chat flotante en todas las pantallas, mismo motor, historial y conversaciones. Contrato: `docs/lab/asistente/CONTRATO_CHAT.md`.
| Parte | Ficha | Estado |
| --- | --- | --- |
| Adjuntos múltiples y análisis local, contexto, confirmación antes de modificar, privacidad y árbitro de recursos | T43 | Real con HTTP y herramientas existentes; visión y whisper mediante simulación |
| Chat flotante (ampliar, minimizar, redimensionar, estado entre páginas, adjuntos) | T44 | Real en Chromium con Ollama falso; sin modelo real |
| Pendiente | — | Modelo de visión y whisper reales; botón «Detener» del flotante; prueba de navegador del chat completo con adjuntos; sincronización entre pestañas |

Además, T31 (desinstalación conservadora, `D:\descargas_nexusjutsu`, verificación del multidisco): multidisco verificado en la nube; desinstalador implementado sin validación real.

## Encargo «Asistente inteligente, optimización global y revisión visual» (2026-12-04)
| Parte | Ficha | Estado |
| --- | --- | --- |
| Gestor global de recursos: motores registrados, carga bajo demanda, inactividad 3 min (global y por motor), liberación manual, un pesado a la vez, externos sin cerrarlos | T46 | 🧪 motores falsos + servidor real (navegar → 0 cargas); 🎮 liberación real de VRAM, `descargar()` de LightX2V |
| Supervisión (temperaturas, VRAM, RAM, disco), perfil 7800X3D/5070 Ti/32→64 GB, panel `/recursos`, limpieza segura multidisco | T47 | 🧪 nvidia-smi simulado; ✅ Chromium y árbol real en Linux; 🪟🎮 sensores y umbrales reales |
| Estilo Doodle 2D en Historias animadas | T48 | ✅ render real en Linux (ffmpeg+librsvg y Remotion); 🪟 ffmpeg con librsvg; validación artística del usuario |
| Memoria por usuario, experiencias, RAG (BM25 + embeddings ya instalados), herramientas/skills, espera de recursos | T49 | 🧪 Ollama falso; ✅ HTTP, disco, Chromium, BM25 real; 🎮 Qwen 3.5 9B, embeddings, visión, Whisper |
| Demostración visual y auditoría del estado real | T50 | ✅ 39 capturas + vídeo en Chromium real (`docs/lab/demo/`); `docs/lab/cierre/AUDITORIA_ESTADO_REAL.md` |
| Pendiente | — | GENJUTSU de extremo a extremo (la 10 sin motor en la app; etapas 2–5, 8, 9, 12, 14, 15 sin manejador); visión, embeddings, Whisper y Remotion como motores del gestor; botón «Detener» del flotante; TTS; temperatura de la CPU en Windows |

## Encargo «NEXUSJUTSU — Cierre definitivo del desarrollo, secuencia cinematográfica y preparación de auditoría local» (2026-12-04)
Estado según las fichas T51–T60 de `docs/lab/RELEVO_NUBE.md`. Clasificación: **verificado realmente** (Linux: disco, ffmpeg, HTTP, Chromium, procesos) · **mediante simulación** (ComfyUI, Ollama, whisper y GPU sustituidos por dobles) · **pendiente de Windows** · **pendiente de GPU** · **bloqueado**. Lo que dice «pendiente» en el encargo anterior sobre GENJUTSU sin manejador, botón «Detener» y motores del asistente en el gestor queda **obsoleto**: lo cierran T55 y T56 (el encargo anterior se conserva como historia).

| # | Prioridad | Ficha | Estado |
| --- | --- | --- | --- |
| 1 | GENJUTSU: las 16 etapas con manejador y la app conectada | T56, T58 | **Verificado realmente:** ffmpeg (etapas 5, 8, 9, 13, 16 y composición del control, PSNR > 30 fuera de la máscara), app de extremo a extremo 1→16 y reanudación, HTTP y Chromium (puntos por personaje, topología, interpolar y restaurar). **Mediante simulación:** SAM 2, DWPose, AnimalPose, UniMatch, DepthAnything, Wan VACE, LatentSync, RIFE y SeedVR2 (ComfyUI falso con esquema del código oficial). **Pendiente de GPU:** `test/lab/pc/genjutsu-real.test.ts`, SAM 2 con puntos reales, RIFE y SeedVR2. Límites: la cámara no se estima, humano→cuadrúpedo «adaptado», sin InfiniteTalk, un prompt único |
| 2 | Secuencia cinematográfica (pantalla, guía visual, generación secuencial, mejora, montaje, «Animar escena», nodos) | T52, T54, T58, T59, T60 | **Verificado realmente:** almacén, aislamiento por usuario, HTTP con CSRF, Chromium a 1440/1024/390 px, montaje con ffmpeg 6.1.1 y Remotion (22 pruebas medidas). **Mediante simulación:** generación y mejora con ComfyUI falso, flujo de 7 escenas con nodos `sq-*`. **Pendiente de GPU:** calidad Ultra real, calibrar los denoise (Medio 0,25; Ultra 0,30 y 0,20) y los umbrales de evaluación (nitidez 5, exposición 25–230, salto 60 ΔE, desvío 70 ΔE; estimados). **Pendiente de Windows:** ffmpeg «full» (libass, fontconfig, librsvg), fuentes, 4K, rutas con tildes y Remotion con Chrome o Edge |
| 3 | Integración de motores: modelos por arquitectura, validador de grafos, catálogo de nodos, asistente en el gestor | T51, T55, T56 | **Mediante simulación:** Z-Image, FLUX.1, FLUX.2 Klein, Qwen-Image/Edit, SDXL y SD1.5 con `/object_info` falso hecho de los `INPUT_TYPES` reales; reranker, `explicarError`, planificar secuencias y motores `vision`, `embeddings`, `whisper` y `remotion` en el gestor. **Pendiente de GPU:** una generación por arquitectura, pasos de Klein destilado y FLUX.1 schnell, LightX2V real, Ollama real. **Bloqueado:** nombres de los binarios de whisper.cpp para Windows (releases inaccesibles) |
| 4 | Auditoría multidisco de modelos sin copiar, clasificación, `NO_UTIL_NEXUSJUTSU`, consolidación | T53, T60 | **Verificado realmente** con árboles reales en Linux: reanudación tras SIGKILL, restauración idéntica byte a byte, cerrojo entre procesos (10 rondas × 3). ComfyUI, Ollama y GPU simulados. **Pendiente de Windows:** pasos 1–7 de `AUDITORIA_MODELOS.md`, `restaurar.ps1` sin ejecutar, FAT/exFAT (sin `link`, se usa `rename` como riesgo aceptado). Consolidar no aparta originales por defecto y los LoRA nunca se apartan |
| 5 | Optimización para el hardware definitivo: **32 GB de RAM, sin ampliación prevista** | T55 | Perfil de 32 GB definitivos implementado (**mediante simulación**: cifras derivadas). Ya no se planifica el paso a 64 GB (el paso 13 de la guía de Codex queda obsoleto). **Pendiente de Windows y GPU:** calibrar reservas con mediciones reales, VRAM real de los 4 motores del asistente |
| 6 | Sistema de pruebas local en el PC: ejecutor único de 17 fases reanudables | T57, T60 | **Mediante simulación:** supervisor, reanudación, cerrojo y señales reales en Linux con motores falsos (`auditoria-ejecutor`, `pruebas-pc`, `auditoria-modelos*`: 75/76 con 1 omitida por `pwsh`). **Pendiente de Windows** (PowerShell) **y de GPU** (fases con motores reales). Un `node --test` anidado hereda `NODE_TEST_CONTEXT`; la prueba lo limpia (en el PC no ocurre) |
| 7 | Auditoría de código e interfaz | T60 + bloque A (en curso) | Código: revisión independiente de solo lectura de T51–T59 con 0 hallazgos críticos y 13 medios y bajos, todos corregidos con prueba que falla sin la corrección (**verificado realmente** en Linux). Interfaz: auditoría de todas las pantallas y botones en curso en el bloque A; su resultado irá en `docs/lab/cierre/AUDITORIA_INTERFAZ.md` y en su ficha (**pendiente** hasta entonces) |
| 8 | Traspaso a Codex | T57 + este bloque D | `docs/lab/cierre/INICIO_RAPIDO_CODEX.md` (un solo comando: `scripts\auditoria\Auditar-Nexusjutsu.ps1`), `GUIA_DEFINITIVA_CODEX.md` con «Qué debe hacer Codex exactamente», `COBERTURA_PLAN.md` y `AUDITORIA_ESTADO_REAL.md` al día. **Pendiente de Windows y GPU:** todo lo que Codex ejecuta |

Cifras de la batería de T60 (HEAD de T59, coordinador): `test/lab` 1597/1601 (4 omitidas), `npm test` 409/409 (con `tsc`), `npm run build` correcto. Las correcciones posteriores se comprobaron por suites (88/89 y 153/153), no con la batería completa. Los puntos de la lista «Validaciones en el PC» siguen vigentes salvo el punto 5 (etapas 2–5 y 7–15: ahora con manejador, falta la validación con GPU) y la ampliación a 64 GB.

## Pasos para Codex en el PC (cuando se entregue el paquete)
1. Verificar archivos (sha256 del paquete y del bundle). 2. Integrar el paquete (bundle → rama `integracion/lab-nube`, cherry-pick sobre la base de Codex). 3. Instalar dependencias autorizadas (ninguna nueva en npm; Python de LightX2V solo con autorización). 4. Configurar rutas reales (`D:\Nexusjutsu` app, `D:\NexusjutsuData` datos). 5. Detectar modelos descargados (`lib/lab/modelos/inventario.ts`, solo registrar en sitio). 6. Validar Windows y la GPU (nvidia-smi, ComfyUI). 7. Pruebas reales de calidad y rendimiento (`benchmark/plan.ts`). 8. Ajustar estrategias de memoria (`calibrarReservas`, perfiles). 9. Validar el acceso móvil. 10. Construir el instalador.
