# Auditoría del estado real de Nexusjutsu (laboratorio)

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: informe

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
| `etapas/` | ejecutor con manifiesto, reanudación, cancelación | ✅ · 🎮 manejadores GPU (§1) | ffmpeg |
| `genjutsu/` | plan de 16 etapas, anatomías, esqueletos | 🧪 · 🎮 detección real | DWPose, AP-10K, SAM 2, Wan/VACE |
| `importador/` | importación segura de modelos | 🧪 · 🪟 junctions y `D:\` | — |
| `interfaz/` | menú | 🧪 | — |
| `largos/` | escenas 5–12, calidades, reanudación | ✅ detección ffmpeg · 🎮 generación de 5 min | ffmpeg |
| `mantenimiento/` | limpieza segura (T47) | ✅ árbol real en Linux · 🪟 OneDrive/antivirus/SSD externo | disco |
| `modelos/` | inventario, multidisco, descargas únicas (T18, T32, T42) | ✅ disco y HTTP locales · 🪟 `vol`/`Get-Volume` | Windows |
| `motion/` | historias (también Doodle 2D, T48), publicidad, creativa, flujos, editor de nodos, Remotion | ✅ render ffmpeg/librsvg y Remotion en Linux, editor en Chromium · ✗ TTS, Blender · 🪟 ffmpeg con librsvg | ffmpeg, Remotion |
| `motores/` | catálogo, selector, canalización, adaptadores, registro en el gestor | 🧪 · ✅ adaptador ffmpeg · 🎮 ComfyUI, LightX2V, RIFE, SeedVR2 | ComfyUI, LightX2V |
| `progreso/` | ETA | 🧪 | — |
| `prompts/` | creación de prompts, borradores con confirmación, seguridad | 🧪 (Ollama falso) · 🎮 | Ollama |
| `pruebas-pc/` | baterías para el PC | 🪟 🎮 (se ejecutan en el PC) | PowerShell |
| `recursos/` | árbitro → gestor global (T46), OOM, sensores, perfiles, panel (T47) | 🧪 (motores falsos y nvidia-smi simulado) + servidor real · 🎮 nvidia-smi, liberación real · 🪟 temperatura de la CPU | nvidia-smi |
| `seleccion/` | selección de modelo, LoRA y workflow sin degradar | 🧪 | — |
| `video/` | ffmpeg/ffprobe, fragmentos | ✅ ffmpeg · 🎮 Wan | ffmpeg |
| `workflows/` | biblioteca, conversión, validación | 🧪 (`/object_info` simulado) | ComfyUI |
| `worker/` | Nexus Worker (HMAC) | 🧪 · 🪟 dos equipos con Tailscale | Tailscale |

## 3. Funciones nuevas de este encargo

| Punto del encargo | Estado |
| --- | --- |
| 2–7 Asistente central, chat completo y flotante, adjuntos, memoria, RAG, conexiones con confirmación | 🧪 + ✅ HTTP/Chromium (T43, T44, T49) · 🎮 modelos reales |
| 8–11 Gestor global de recursos, carga y descarga, inactividad de 3 min, el asistente no compite por la GPU | 🧪 + servidor real (T46, T49) · 🎮 liberación real de VRAM |
| 12 Perfiles 7800X3D / 5070 Ti / 32→64 GB | 🧪 cifras derivadas (T47) · 🪟🎮 validar |
| 13–14 Temperaturas y panel `/recursos` | 🧪 nvidia-smi simulado; ✅ Chromium (T47) · 🪟🎮 sensores reales |
| 15 Limpieza que nunca borra lo protegido; multidisco | ✅ Linux (T47, T18, T31) · 🪟 |
| 16 Doodle 2D | ✅ render real en Linux (T48) · validación artística del usuario pendiente |
| 17 Demostración visual | `docs/lab/demo/DEMO.md` |
| 19 Privacidad y seguridad | 🧪 + ✅ (aislamiento por usuario con 404, CSRF, solo 127.0.0.1, adjuntos nunca ejecutados, sin descargas de modelos, sin entrenamiento) |

## 4. Pruebas

- Archivos: `test/lab/*.test.ts` 174; `test/*.test.ts` 47.
- Resultados de la última batería completa: ver la ficha T50 en `docs/lab/RELEVO_NUBE.md`.

## 5. Siguiente paso para cerrar las brechas reales (en el PC, Codex)

1. Plantilla `fragmento` de ComfyUI/LightX2V y `motorFragmentosDesdeEjecutor` pasado desde `video.ts` (desbloquea 10 → 11 → 13 → 16).
2. Manejadores de las etapas 3 y 5 (pose y máscaras) con los modelos ya instalados en el PC, comprobando antes que existen (sin descargar).
3. Conectar RIFE (14) y SeedVR2 (15) si están instalados.
4. Validaciones del gestor y los sensores: `GUIA_DEFINITIVA_CODEX.md`, pasos 30 y siguientes.
