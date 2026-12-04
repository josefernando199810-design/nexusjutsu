# Auditoría del estado real de Nexusjutsu (laboratorio)

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: informe

> Actualizada tras el encargo «Cierre definitivo del desarrollo» (T51–T60): §1 (bloque G), §2 (filas de `secuencia/`, `auditoria-modelos/`, `genjutsu/`, `etapas/`, `motores/`, `pruebas-pc/`), §3, §4 y §5.

Encargo del usuario «Asistente inteligente, optimización global y revisión visual», punto 18. Se clasifica **por el código**
(existencia de manejador, motor y prueba), no por lo que dicen las fichas. Fuentes: lectura del código (agente Explore, con
rutas y líneas) y comprobaciones del coordinador (`grep motorFragmentos`, `ls lib/lab`, recuento de pruebas). Ningún motor
de IA real (ComfyUI, LightX2V, Ollama con modelos, Whisper, GPU) existe en la nube: nada de eso se da por verificado.

**Clasificación usada:** ✅ verificado realmente (Linux, binarios y HTTP reales) · 🧪 verificado mediante simulación ·
🪟 pendiente de Windows · 🎮 pendiente de GPU / modelos reales · ◐ parcial · ✗ no desarrollado.

## 1. GENJUTSU: las 16 etapas (`lib/lab/genjutsu/etapas.ts`, `ETAPAS`)

> Actualizado tras el encargo «Cierre definitivo» (bloque G, ficha T56). Detalle: `docs/lab/genjutsu/ETAPAS_IMPLEMENTACION.md`.

Las **16 etapas tienen manejador** y la app pasa `comfy` y `motorFragmentos` desde `lib/lab/app/ejecutores/video.ts`. Todo grafo
de ComfyUI se valida contra el `/object_info` del ComfyUI conectado antes de enviarse. Un nodo o modelo ausente bloquea la etapa
con un motivo legible. Sin ComfyUI, la etapa queda bloqueada con «No hay motor disponible»; nunca se simula.

| # | Etapa | Manejador | Estado |
| --- | --- | --- | --- |
| 1 | analisis_escena | `manejadores-ffmpeg.ts` | ✅ ffmpeg real |
| 2 | seguimiento_personajes | `manejadores-comfy.ts` (SAM 2 por personaje + `seguimiento.ts`) | ✅ CPU · 🧪 SAM 2 · 🎮 |
| 3 | extraccion_pose | `manejadores-comfy.ts` (DWPose / AnimalPose / flujo según anatomía de destino) | ✅ CPU · 🧪 nodos · 🎮 |
| 4 | profundidad_camara | `manejadores-comfy.ts` (Depth Anything V2); cámara no estimada (declarado) | 🧪 · 🎮 |
| 5 | mascaras | CPU (ffmpeg) | ✅ |
| 6 | audio | `manejadores-ffmpeg.ts` | ✅ |
| 7 | instrucciones | `manejadores-instrucciones.ts` (determinista + refinado opcional) | ✅ |
| 8 | preparacion | CPU (ffmpeg) | ✅ |
| 9 | movimiento | CPU (ffmpeg) | ✅ |
| 10 | fragmentos | `manejadores-fragmentos.ts` + `fragmento-comfy.ts` (Wan 2.1 VACE) | ✅ continuidad/recorte · 🧪 VACE · 🎮 |
| 11 | continuidad | `manejadores-fragmentos.ts` | ✅ |
| 12 | sincronia_labial | `manejadores-comfy.ts` (LatentSync) | 🧪 · 🎮 |
| 13 | union | `manejadores-ffmpeg.ts` | ✅ ahora alcanzable en la app |
| 14 | interpolacion | `manejadores-comfy.ts` (RIFE VFI) | 🧪 · 🎮 |
| 15 | restauracion | `manejadores-comfy.ts` (SeedVR2) | 🧪 · 🎮 |
| 16 | exportacion | `manejadores-ffmpeg.ts` | ✅ |

**Conclusión honesta:**
- La ejecución de extremo a extremo de las 16 etapas en la app está **verificada mediante simulación**: ComfyUI falso con esquemas
  leídos del código oficial, y ffmpeg real en las etapas de CPU (`test/lab/genjutsu-etapas-gpu.test.ts`).
- Con GPU y modelos reales queda **pendiente**: `test/lab/pc/genjutsu-real.test.ts`, que se ejecuta en el PC con `NX_COMFY_URL`.
- Límites declarados:
  - la cámara no se estima;
  - la transferencia humano→cuadrúpedo es «adaptada»;
  - solo LatentSync (sin InfiniteTalk);
  - un único prompt por vídeo.

## 2. Módulos de `lib/lab/`

| Módulo | Qué hace | Estado | Depende de |
| --- | --- | --- | --- |
| `acceso/` | licencias por país, Tailscale | ✗ / 🪟 | Tailscale |
| `app/` | servidor HTTP, sesiones, páginas, cola, ejecutores | ✅ servidor y páginas (HTTP + Chromium) · 🧪 ejecutores de IA | ComfyUI, Ollama |
| `asistente/` | chat completo + flotante, adjuntos, análisis, memoria, experiencias, RAG (T43, T44, T49) | 🧪 (Ollama falso) · ✅ ffprobe/pdftotext/BM25 · 🎮 Qwen 3.5 9B, visión, Whisper, embeddings | Ollama, ffmpeg, pdftotext, whisper-cli |
| `automatizacion/` | carpetas vigiladas → nodos (T34, T39) | ✅ Linux · 🪟 Windows, discos de red | disco, ffprobe |
| `benchmark/` | plan y comparación | 🧪 · 🎮 medidas | GPU |
| `biblioteca/` | recursos, versiones, compatibilidad | 🧪 | — |
| `buscador/` | Hugging Face, Civitai, Registro de ComfyUI (T28, T38) | 🧪 contratos leídos del código fuente oficial; APIs no alcanzables desde la nube | red |
| `calidad/` | métricas (negro, congelado), decisión, reintentos | ✅ ffmpeg · 🎮 cara, identidad, labios | ffmpeg |
| `compartir/` | bibliotecas compartidas | 🧪 | almacén |
| `continuidad/` | costura, color, unión, regeneración selectiva (T35) | ✅ ffmpeg con generador sintético · 🎮 generación real | ffmpeg, Wan/LTX |
| `diseno/` | componentes visuales | ✅ Chromium | — |
| `edicion/` | imagen/vídeo, regiones, máscaras, GENJUTSU CONTROL | ◐: ✅ sin IA (ffmpeg) · 🧪/🎮 con IA | ComfyUI |
| `edicion-inteligente/` | silencios, cortes, reencuadre, clips, subtítulos, música | ✅ ffmpeg · 🎮 transcripción y seguimiento | ffmpeg, Whisper |
| `etapas/` | ejecutor con manifiesto, reanudación, cancelación; **16 manejadores** (ffmpeg, ComfyUI, instrucciones; T56) | ✅ ffmpeg/CPU · 🧪 manejadores de ComfyUI (ComfyUI falso con esquema oficial) · 🎮 con GPU (§1) | ffmpeg, ComfyUI |
| `genjutsu/` | plan de 16 etapas, anatomías, esqueletos, `control-pose`, `poses`, 9 plantillas ComfyUI en `workflows/` (T56, T58) | ✅ asignación de poses y seguimiento · 🧪 plantillas y detección · 🎮 DWPose, AP-10K, SAM 2, Wan/VACE reales | DWPose, AP-10K, SAM 2, Wan/VACE |
| `secuencia/` (+ `montaje/`) | secuencia cinematográfica: almacén, guía visual, escenas, planificación, generación secuencial, mejora Medio/Ultra, montaje, nodos `sq-*` (T52, T54, T58, T59, T60) | ✅ almacén, HTTP, Chromium, montaje con ffmpeg 6.1.1 y Remotion · 🧪 generación y mejora (ComfyUI falso) · 🎮 calidad Ultra y calibración de umbrales · 🪟 ffmpeg «full», fuentes, 4K | ffmpeg, Remotion, ComfyUI |
| `auditoria-modelos/` | inventario multidisco sin copiar, motor reanudable, clasificación, `NO_UTIL_NEXUSJUTSU`, consolidación, restauración (T53, T60) | ✅ árboles reales en Linux (SIGKILL, restauración byte a byte) · 🧪 ComfyUI, Ollama y GPU simulados · 🪟 FAT/exFAT, `restaurar.ps1` | disco, ComfyUI, Ollama |
| `importador/` | importación segura de modelos | 🧪 · 🪟 junctions y `D:\` | — |
| `interfaz/` | menú | 🧪 | — |
| `largos/` | escenas 5–12, calidades, reanudación | ✅ detección ffmpeg · 🎮 generación de 5 min | ffmpeg |
| `mantenimiento/` | limpieza segura (T47) | ✅ árbol real en Linux · 🪟 OneDrive/antivirus/SSD externo | disco |
| `modelos/` | inventario, multidisco, descargas únicas (T18, T32, T42) | ✅ disco y HTTP locales · 🪟 `vol`/`Get-Volume` | Windows |
| `motion/` | historias (también Doodle 2D, T48), publicidad, creativa, flujos, editor de nodos, Remotion | ✅ render ffmpeg/librsvg y Remotion en Linux, editor en Chromium · ✗ TTS, Blender · 🪟 ffmpeg con librsvg | ffmpeg, Remotion |
| `motores/` | catálogo, selector, canalización, adaptadores (incl. `fragmento-comfy`), `validar-workflow` contra `/object_info` (T51), registro en el gestor y `registro-asistente` (T55) | 🧪 · ✅ adaptador ffmpeg · 🎮 ComfyUI, LightX2V, RIFE, SeedVR2 reales | ComfyUI, LightX2V |
| `progreso/` | ETA | 🧪 | — |
| `prompts/` | creación de prompts, borradores con confirmación, seguridad; destinos `motion-historias` y `secuencia-cinematografica` y planificar secuencias (T55) | 🧪 (Ollama falso) · 🎮 | Ollama |
| `pruebas-pc/` | baterías para el PC y ejecutor único de 17 fases (`orquestador`, `fases-auditoria`; T57) más `test/lab/pc/**` | 🧪 supervisor, reanudación, cerrojo y señales reales en Linux con motores falsos · 🪟 🎮 PowerShell y motores reales (se ejecutan en el PC) | PowerShell |
| `recursos/` | árbitro → gestor global (T46), OOM, sensores, perfiles, panel (T47) | 🧪 (motores falsos y nvidia-smi simulado) + servidor real · 🎮 nvidia-smi, liberación real · 🪟 temperatura de la CPU | nvidia-smi |
| `seleccion/` | selección de modelo, LoRA y workflow sin degradar | 🧪 | — |
| `video/` | ffmpeg/ffprobe, fragmentos | ✅ ffmpeg · 🎮 Wan | ffmpeg |
| `workflows/` | biblioteca, conversión, validación; plantillas por arquitectura de imagen y de vídeo (T51, T58) | 🧪 (`/object_info` simulado) | ComfyUI |
| `worker/` | Nexus Worker (HMAC) | 🧪 · 🪟 dos equipos con Tailscale | Tailscale |

## 3. Funciones del encargo «Cierre definitivo del desarrollo» (T51–T60)

> Sustituye a la tabla del encargo anterior («Asistente inteligente…», T43–T49), que sigue descrita en sus fichas y en `COBERTURA_PLAN.md`. Su perfil «32→64 GB» queda obsoleto: el hardware definitivo es de 32 GB.

| Función | Ficha | Estado |
| --- | --- | --- |
| GENJUTSU: 16 etapas con manejador, plantillas ComfyUI validadas contra `/object_info`, etapa 10 conectada, puntos por personaje, topología, interpolar y restaurar en pantalla | T56, T58 | ✅ ffmpeg/CPU, app 1→16 y Chromium · 🧪 SAM 2, DWPose, AnimalPose, UniMatch, DepthAnything, VACE, LatentSync, RIFE, SeedVR2 · 🎮 `test/lab/pc/genjutsu-real.test.ts` |
| Secuencia cinematográfica: pantalla `/secuencia-cinematografica`, guía visual, editor de escenas, generación secuencial, mejora Medio/Ultra, «Animar escena» | T54, T58, T60 | ✅ almacén, HTTP, Chromium · 🧪 generación y mejora · 🎮 calidad Ultra y denoise estimados |
| Montaje «Unir imágenes y crear video» (ffmpeg o Remotion) | T52 | ✅ Linux (22 pruebas medidas) · 🪟 ffmpeg «full», fuentes, 4K, Remotion con Chrome/Edge |
| Nodos `sq-*` en el editor visual y plantillas versionadas | T59 | 🧪 · umbrales de evaluación sin calibrar (🎮) |
| Modelos de imagen por arquitectura, componentes separados y validador de grafos | T51 | 🧪 · 🎮 una generación por arquitectura |
| Auditoría multidisco de modelos, clasificación, `NO_UTIL_NEXUSJUTSU`, consolidación | T53, T60 | ✅ árboles reales en Linux · 🧪 motores · 🪟 FAT/exFAT y `restaurar.ps1` |
| Asistente conectado: planificar secuencias, reranker, explicar errores, motores en el gestor, «Detener» flotante, perfil de 32 GB, diagnóstico de dependencias | T55 | 🧪 + gestor/cola/HTTP/Chromium reales · 🎮 Ollama real · bloqueado: binarios de whisper.cpp para Windows |
| Ejecutor único de auditoría local: 17 fases reanudables (`Auditar-Nexusjutsu.ps1`) | T57, T60 | 🧪 · 🪟 PowerShell · 🎮 motores reales |
| Revisión independiente de T51–T59: 0 críticos, 13 medios y bajos corregidos con prueba | T60 | ✅ Linux |
| Auditoría de la interfaz (todas las pantallas y botones) | bloque A, en curso | pendiente: `docs/lab/cierre/AUDITORIA_INTERFAZ.md` |

## 4. Pruebas

- Archivos (contados con Grep, 2026-12-04): `test/lab/*.test.ts` **197** (más 10 en `test/lab/pc/`, que ese glob no ejecuta); `test/*.test.ts` **47**.
- Batería completa de T60 (coordinador, HEAD de T59, antes de las correcciones): `test/lab` **1597/1601** (4 omitidas: 3 del buscador en vivo y 1 de `pwsh`); `npm test` **409/409** (incluye `tsc --noEmit`); `npm run build` correcto. Tras las correcciones de T60 solo se repitieron suites (88/89 y 153/153); la batería completa final va en la ficha del último bloque.
- Cifras anteriores (T50: 1393/1396 con 174 archivos) quedan como historia.

## 5. Siguiente paso (en el PC, Codex)

1. Abrir [`INICIO_RAPIDO_CODEX.md`](INICIO_RAPIDO_CODEX.md) y ejecutar `scripts\auditoria\Auditar-Nexusjutsu.ps1` (fases 1–4, después 5–17).
2. Qué validar y qué no aplicar sin confirmación: `GUIA_DEFINITIVA_CODEX.md` §8 «Qué debe hacer Codex exactamente».
3. Brechas que solo cierra el PC: GENJUTSU con GPU real (`test/lab/pc/genjutsu-real.test.ts`), `format.codec` frente a `codec`, calibración de umbrales y denoise de la secuencia, validaciones del gestor y los sensores (pasos 30 y siguientes de la guía).
