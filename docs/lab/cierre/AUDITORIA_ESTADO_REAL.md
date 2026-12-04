# Auditoría del estado real de Nexusjutsu (laboratorio)

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: informe

Encargo del usuario «Asistente inteligente, optimización global y revisión visual», punto 18. Se clasifica **por el código**
(existencia de manejador, motor y prueba), no por lo que dicen las fichas. Fuentes: lectura del código (agente Explore, con
rutas y líneas) y comprobaciones del coordinador (`grep motorFragmentos`, `ls lib/lab`, recuento de pruebas). Ningún motor
de IA real (ComfyUI, LightX2V, Ollama con modelos, Whisper, GPU) existe en la nube: nada de eso se da por verificado.

**Clasificación usada:** ✅ verificado realmente (Linux, binarios y HTTP reales) · 🧪 verificado mediante simulación ·
🪟 pendiente de Windows · 🎮 pendiente de GPU / modelos reales · ◐ parcial · ✗ no desarrollado.

## 1. GENJUTSU: las 16 etapas (`lib/lab/genjutsu/etapas.ts`, `ETAPAS`)

El encargo habla de «13 etapas». El código define **16**: la 13 es «unión». La app ejecuta las etapas en
`lib/lab/app/ejecutores/video.ts` (≈ l. 577–582), mediante `ejecutarEtapasGenjutsu(…, { video, senal, continuarIndependientes })`.
**No pasa `motorFragmentos` ni manejadores de GPU.** `grep motorFragmentos lib/lab/app` solo encuentra la firma en
`genjutsu-etapas.ts`. Las etapas son artefactos adicionales tras la plantilla de ComfyUI del trabajo. Una etapa sin
manejador queda **bloqueada**, nunca simulada (`lib/lab/etapas/ejecutar.ts`).

| # | Etapa | Manejador | Estado |
| --- | --- | --- | --- |
| 1 | analisis_escena | `etapas/manejadores-ffmpeg.ts` (ffprobe + cortes) | ✅ ffmpeg real (T17) |
| 2 | seguimiento_personajes | — (algoritmo `genjutsu/seguimiento.ts` sin manejador) | ✗ manejador · 🎮 |
| 3 | extraccion_pose | — (DWPose/AP-10K; detectores por anatomía declarados en T36) | ✗ manejador · 🎮 |
| 4 | profundidad_camara | — (Depth Anything V2) | ✗ manejador · 🎮 |
| 5 | mascaras | — (SAM 2) | ✗ manejador · 🎮 |
| 6 | audio | `etapas/manejadores-ffmpeg.ts` (`audio.wav`) | ✅ ffmpeg real (T17) |
| 7 | instrucciones | — (texto/CPU; el plan lo deja sin implementar) | ✗ |
| 8 | preparacion | — (ffmpeg + ComfyUI) | ✗ manejador · 🎮 |
| 9 | movimiento | — (Wan/VACE); la 10 lee `movimiento.mp4` pero nadie lo produce | ✗ manejador · 🎮 |
| 10 | fragmentos | `etapas/manejadores-fragmentos.ts` con motor **inyectado**; sin motor → `EtapaBloqueada` | 🧪 (motor simulado, T40) · 🎮 falta la plantilla `fragmento` de ComfyUI/LightX2V y el cableado en `video.ts` |
| 11 | continuidad | `etapas/manejadores-fragmentos.ts` (costura, color, referencias con ffmpeg) | ✅ ffmpeg real en prueba · en la app sin entrada (depende de la 10) |
| 12 | sincronia_labial | — (LatentSync/InfiniteTalk) | ✗ manejador · 🎮 |
| 13 | union | `etapas/manejadores-ffmpeg.ts` (`unirFragmentos`) | ✅ ffmpeg real (T35) · en la app depende de la 11 |
| 14 | interpolacion | — (adaptador RIFE en `motores/adaptadores/comfyui.ts`, **sin conectar**) | ◐ contrato · 🎮 |
| 15 | restauracion | — (adaptador SeedVR2, **sin conectar**) | ◐ contrato · 🎮 |
| 16 | exportacion | `etapas/manejadores-ffmpeg.ts` (`final.mp4` + `informe.json`) | ✅ ffmpeg real en `etapas-ejecutar.test.ts` · en la app bloqueada por dependencia |

**Conclusión honesta.** En la app solo corren de verdad las etapas 1 y 6. En pruebas también se ejecutan con ffmpeg real
la 11, la 13 y la 16, pero en la app quedan bloqueadas en cadena porque la 10 no tiene motor. **No existe una ejecución
GENJUTSU de extremo a extremo.** Para tenerla hacen falta en el PC:
- plantillas `fragmento` de ComfyUI/LightX2V;
- pasar `motorFragmentos` desde `video.ts`;
- manejadores reales de las etapas 2–5, 8, 9, 12, 14 y 15.

Las anatomías (humano, cuadrúpedo, ave, serpentiforme, otro) y el modo «máscaras y movimiento» con aviso están planificados
y probados mediante simulación (T29, T36, T40).

**Correcciones a `COBERTURA_PLAN.md`:**
- Las etapas 2–5, 7–9, 12, 14 y 15 no están «bloqueadas sin motor»: **no tienen manejador**. Las 14 y 15 tienen un
  adaptador sin conectar.
- La etapa 16 sí tiene prueba específica.
- La etapa 13 está verificada en prueba, no en el flujo de la app.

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
