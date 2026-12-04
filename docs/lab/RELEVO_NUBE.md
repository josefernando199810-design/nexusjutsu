# RELEVO DE LA NUBE — fases 5 a 17 (modo aislado)

**Actualizado:** 2026-12-04 · **Rama local:** `lab/nube-fases-5-17` (sin push: el origin es público) · **Base:** `f3896ce` (388 pruebas)

## Situación
- La base actual de Codex está en el PC (`D:`, rama `integracion/claude-cloud-fase5-20261203`, commit `72deb3b`, 613 pruebas). **No está en esta sesión.** No se pueden leer aquí PLAN_MAESTRO.md, AGENTS.md, CLAUDE.md, docs/REGLAS_AGENTES.md, docs/PLAN_IMPLEMENTACION.md ni docs/arquitectura/NEXUS_AI_ENGINE.md.
- Por eso todo lo de esta rama son **contratos y componentes aislados** en `lib/lab/`, `test/lab/` y `docs/lab/`. **Ninguna fase está integrada.** Reglas: [REGLAS_LAB.md](REGLAS_LAB.md).
- Recuperación: el contenedor es efímero. Cada punto de recuperación se exporta como paquete (`git bundle` + parches + documentación) y se envía al usuario.

## Cómo integrar en la versión de Codex (en el PC)
```
git fetch <ruta>/nexusjutsu-lab.bundle lab/nube-fases-5-17:lab/nube-fases-5-17
git log --oneline integracion/claude-cloud-fase5-20261203..lab/nube-fases-5-17
```
Todos los archivos son nuevos (salvo `.claude/`, que ya existe igual en la versión de Codex): `git cherry-pick` de los commits del laboratorio no debería dar conflictos. Después, conectar cada módulo según su cabecera ("Integración").

## Estado por fase
Leyenda: **C** = componente aislado con pruebas · **S** = pruebas simuladas · **R** = prueba real local (CPU) · **P** = pendiente · **B** = bloqueado (GPU, Windows, Tailscale, modelos o base de Codex).

### Fase 5 — Optimización y recuperación
| Sub | Estado | Dónde | Notas |
|---|---|---|---|
| 5.1 Detección y memoria | C, S | `lib/lab/recursos/snapshot.ts` | RAM física/utilizable/disponible vs. VRAM; clase nominal (31,1→32 GB); cambio 32→64 GB. B: medir en el PC. |
| 5.2 Mecanismos ComfyUI | Investigado | `docs/lab/investigacion/F5_MEMORIA_COMFYUI.md` | Leído en el código de v0.47.0 (extractos y SHA-256 en `evidencia-comfyui-v0.47.0.txt`): DynamicVRAM por defecto, `--lowvram` inerte, `/free` seguro entre prompts. Pinokio sin verificar. |
| 5.3 Perfiles y márgenes | C, S | `lib/lab/recursos/perfiles.ts` | automático/económico/equilibrado/máxima calidad segura. Cifras ESTIMADAS. B: calibrar en RTX 5070 Ti. |
| 5.4 Etapas e intermedios | C, S | `lib/lab/etapas/` | Manifiesto atómico con SHA-256, reanudación sin repetir válidos, reconciliación con ComfyUI, prompts auxiliares sin duplicados, orden de cola. P: conectar con el plan común de Nexus AI Engine (solo en la base de Codex). |
| 5.5 Falta de memoria | C, S | `lib/lab/recursos/oom.ts` | Máx. 2 reintentos, sin bucles, solo dentro de los niveles del perfil elegido; bajar la precisión fuera del perfil pregunta al usuario (corregido tras la revisión independiente). |
| 5.6 Fragmentación de vídeo | C, S, **R** | `lib/lab/video/` | Unión verificada con ffmpeg/ffprobe reales en CPU (6 s, 144 fotogramas exactos, audio reinsertado). B: clips en GPU. |
| 5.7 Progreso y ETA | C, S | `lib/lab/progreso/eta.ts` | "Calculando…" sin evidencia; historial por herramienta/modelo/resolución/hardware. |
| 5.8 Pruebas | Parcial | `test/lab/` | Sin GPU: nada de Normal/Medio/Ultra real ni edición encadenada. |

### Fase 6 — Modelos, LoRA y biblioteca de workflows
| Sub | Estado | Dónde | Notas |
|---|---|---|---|
| 6.1–6.3 Identificación e importador | C, S | `lib/lab/importador/` | Solo cabeceras safetensors/GGUF; pickle nunca se abre; ComfyUI/Pinokio; dedupe SHA-256; compartir/copiar/mover autorizado. |
| 6.2/6.4/6.5/6.7 Biblioteca, estados, selección LoRA, versiones | C, S | `lib/lab/biblioteca/` | Instalado ≠ verificado (exige hash). Remedios sin prometer conversiones. Rollback sin borrar versiones. |
| 6.6 Explorador de recursos | **B** | — | Hugging Face, Civitai y ComfyUI Registry bloqueados por la red de esta sesión. |
| 6.8/6.9 Workflows y aprendizaje | C, S | `lib/lab/workflows/` | Capa de biblioteca para el inspector por lote de Codex (no otro inspector). |
| 6.10 UI y navegador | P | — | Sobre la base de Codex. |

### Fase 7 — Creación de prompts
| Núcleo del asistente | C, S | `lib/lab/prompts/` | Solo servidores locales; sin modelo → estado `sin-modelo`, sin simular. Investigación de modelos: `docs/lab/investigacion/F7_MODELOS_LOCALES.md` (a verificar). B: chat real en el PC. |
|---|---|---|---|

### Fase 8 — Interfaz definitiva
| Contrato del menú | C, S | `lib/lab/interfaz/menu.ts` | Menú exacto del plan; lo no verificado sale "pendiente". P: rediseño visual sobre la base de Codex. |
|---|---|---|---|

### Fases 9 a 13
| Fase | Estado | Dónde | Notas |
|---|---|---|---|
| 9 Imágenes | C, S | `lib/lab/edicion/imagen.ts` | Refinado secuencial; resolución ≠ detalle. B: GPU e investigación de modelos (red bloqueada). |
| 10 Vídeos | C, S | `lib/lab/edicion/video.ts` | Regiones numeradas, solo segmentos necesarios, marcas de agua solo con autorización. |
| 11 GENJUTSU | C, S | `lib/lab/edicion/genjutsu.ts` | Dos herramientas, identidades sin mezcla, clip de prueba primero. |
| 12 Vídeos largos | C, S, **R** | `lib/lab/largos/` | Cortes de escena reales con ffmpeg. 5 min sin verificar. |
| 13 Motion Graphics | C, S, **R** | `lib/lab/motion/` | Render programado real con ffmpeg (títulos + ASS). Voces sin conectar. |

### Fase 14 — Bibliotecas personales y compartidas
| Permisos y filtros | C, S | `lib/lab/compartir/permisos.ts` | privado/compartido/todos; chats y adjuntos siempre privados (la administración solo puede borrarlos). |
|---|---|---|---|

### Fase 15 — Windows, instalador y acceso remoto
| Licencias por país y Tailscale | C, S | `lib/lab/acceso/` | País manual, autorizaciones verificables; Tailscale solo lectura, alerta de Funnel. B: instalador/Actions (push prohibido), firma, PWA, QR. |
|---|---|---|---|

### Fase 17 — Nexus Worker
| Piloto | C, S | `lib/lab/worker/` | HMAC, una GPU por etapa (no suma VRAM), idempotencia, worker SIMULADO por HTTP local. B: dos equipos reales. |
|---|---|---|---|

## Sesión 2 (2026-12-03, continuación)
- Contenedor nuevo sin la rama: se **reconstruyó** reproduciendo el historial de la sesión 1 (mismo contenido, 247/247; otros identificadores de commit). Detalle y diferencias: [paquete/LEEME_INCREMENTAL.md](paquete/LEEME_INCREMENTAL.md).
- Etiqueta local `base-relevo-32` = lo que Codex ya tiene. Todo lo nuevo va en el **paquete incremental** (parches).
- Mapa y estado por prioridad: [MAPA_TRABAJO_NUBE.md](MAPA_TRABAJO_NUBE.md). **Las 12 prioridades tienen implementación con pruebas** (lo que necesita GPU/Windows/modelos queda indicado como «PC»).
- Nuevo en la sesión 2: persistencia atómica de workflows (P1), planificador de selección (P2), asistente de prompts (P3), diseño aislado verificado en Chromium (P4), Crear/Editar imagen (P5), máscaras/regiones de vídeo (P6), GENJUTSU CONTROL (P7), continuidad (P8), 3 herramientas de Motion (P9), servicio de bibliotecas compartidas (P10), batería transversal con 13 fallos reales corregidos (P11), robustez del worker (P12).
- Recuentos al cierre: laboratorio **447/447** (0 todo), `npm test` 388/388, `tsc` 0 errores. Ningún archivo original modificado.
- Siguiente en el PC: aplicar el paquete incremental (`paquete/LEEME_INCREMENTAL.md`), correr las suites sobre la base de Codex y hacer las pruebas «PC» de cada informe (modelo de chat real, GPU para imagen/vídeo, Windows para rutas y fuentes, dos equipos con Tailscale para el worker).

## Sesión 3 — Aplicación de laboratorio (2026-12-03)
- Nueva etapa: aplicación completa en `lib/lab/app/` (ver «Etapa 3» en [MAPA_TRABAJO_NUBE.md](MAPA_TRABAJO_NUBE.md)). Se arranca con `node --experimental-strip-types lib/lab/app/iniciar.ts`; primer arranque → crear la cuenta de administración en /bienvenida.
- Para Codex: cada almacén JSON de `lib/lab/app/nucleo/almacen.ts` tiene la forma de `lib/store`; sesiones ↔ `lib/auth`; cola ↔ `lib/queue`; motor ↔ `lib/engine` + `lib/system/hardware.ts`. Probar en el PC: ComfyUI real con GPU (ejecutores IA), chat local real, Windows (rutas, fuentes, rename atómico).
- Corrección encontrada con Chromium real: `Referrer-Policy: no-referrer` hace que Chrome envíe `Origin: null` en formularios → se usa `same-origin`.
- Estado al cierre de la etapa: las 17 pantallas pedidas existen, navegan y usan servicios reales; tabla REAL/SIMULADO/PC en [MAPA_TRABAJO_NUBE.md](MAPA_TRABAJO_NUBE.md#etapa-3--aplicación-de-laboratorio-completa-2026-12-03). Capturas en `docs/lab/app/capturas/`.
- Cerrado en la nube (antes era contrato o prototipo): conversor visual→API, referencias @n con IP-Adapter detectado, editar-video-ia y GENJUTSU con plantillas de la Biblioteca, Range en la base.
- Para Codex (lo único que queda): 1) integrar `lib/lab/app` en la aplicación definitiva (almacén ↔ `lib/store`, sesiones ↔ `lib/auth`, cola ↔ `lib/queue`, motor ↔ `lib/engine`); 2) en el PC con GPU: ComfyUI real (crear imagen/vídeo, IP-Adapter, una plantilla de vídeo con marcadores), chat local real; 3) Windows (rutas, rename atómico, fuentes); 4) Tailscale y dos equipos para el worker.
- Cancelación intermitente de pruebas en la suite completa (≈1 de cada 6): eran **dos carreras reales de la cola**, ya corregidas con prueba de regresión: (1) un `reintentar`/`encolar` durante la última vuelta del bucle se perdía y el trabajo quedaba «en cola» sin procesar; (2) un aborto (cancelar/detener) justo antes de llamar al ejecutor se perdía y el ejecutor esperaba para siempre. Además, un trabajo cancelado mientras se comprobaba su disponibilidad ya no pasa a «ejecutando». La medición de rendimiento de `transversal-recursos` usa el mínimo de 3. Verificado: 8 ejecuciones seguidas de la suite completa sin fallos.
- Revisión independiente de la etapa (1 alto, 4 medios, 6 bajos), **todo corregido con prueba**: una invitada ya no puede hacer que ComfyUI ejecute un grafo suyo (solo plantillas compartidas por la administración o de cuentas de administración); archivos servidos en flujo (sin cargar vídeos enteros en memoria) y Range mal formado → 200; IP-Adapter solo si hay modelos CLIP Vision e ipadapter; semilla estable entre clip de prueba y render de GENJUTSU; referencias no usadas no se abren; marcadores mal escritos rechazados; bypass del conversor igual que ComfyUI.
- Recuentos: laboratorio 537/537, `npm test` 388/388, `tsc` 0 errores.

## Sesión 4 — Nexus AI Engine, LightX2V y recursos (2026-12-04)
- **Investigado:** código de LightX2V (commit 0e5e721, Apache-2.0) → [investigacion/LIGHTX2V.md](investigacion/LIGHTX2V.md) (endpoints exactos, claves de offload/cuantización, Blackwell, Windows, riesgos del servidor); plan de descargas por fases para 32/64 GB → [investigacion/PLAN_DESCARGAS.md](investigacion/PLAN_DESCARGAS.md); asistente local → [investigacion/ASISTENTE_LOCAL.md](investigacion/ASISTENTE_LOCAL.md). Hugging Face/Civitai/ollama.com no accesibles desde aquí: tamaños citados de buscadores, marcados.
- **Implementado** (todo nuevo, sin tocar archivos originales; funciones en [arquitectura/CONEXIONES.md](arquitectura/CONEXIONES.md)):
  - `lib/lab/motores/` — `declaracion.ts` (`validarDeclaracion`, niveles de validación), `catalogo.ts` (`catalogoDeSerie`: comfyui, lightx2v, ffmpeg, rife, film, seedvr2), `selector.ts` (`elegirMotor`: estabilidad > validación > calidad > velocidad; experimental nunca desplaza a validado; menor calidad solo como propuesta), `canalizacion.ts` (`planificarCanalizacion`, `ejecutarCanalizacion`: descarga entre motores pesados, pasos opcionales, reintento solo del paso fallido), `lightx2v-cliente.ts` (`crearClienteLightX2V`, `argumentosServidor`, `revisarRuta`), `historial.ts`. 45 pruebas.
  - `lib/lab/recursos/` — `hardware.ts` (`construirInventario`, parsers nvidia-smi, procesos externos), `reservas.ts` (`RESERVAS_POR_DEFECTO`, `calibrarReservas`), `admision.ts` (`admitir`), `arbitro.ts` (`Arbitro`: 1 pesado, sin inanición, caducidad), `monitor.ts` (`MonitorRecursos`), `recuperacion.ts` (`ejecutarConRecuperacion`). 69 pruebas nuevas (86 con las anteriores).
  - `lib/lab/calidad/` — `metricas-ffmpeg.ts` (`medirVideo`), `evaluar.ts` (`evaluarVideo`; detectores que requieren modelo = «no-evaluado»), `reintentos.ts` (`decidirReintento`, `mejorIntento`). `lib/lab/benchmark/` — `esquema.ts`, `comparar.ts` (`recomendar`: sin datos medidos no recomienda), `plan.ts` (`generarPlan`), `almacen.ts`. 35 pruebas (1 con ffmpeg real).
  - `lib/lab/genjutsu/` — `personajes.ts`, `esqueletos.ts` (`planearTransferencia`: exacta/adaptada, nunca humano forzado en cuadrúpedo), `seguimiento.ts` (húngaro + oclusiones), `etapas.ts` (16 etapas, `construirPlan`, `clavesDePlan`, `invalidacion`), `plan-largo.ts` (`planificarLargo` ≤5 min). 44 pruebas.
  - `lib/lab/modelos/` — clasificador de cabeceras por familia/cuantización, hash, inventario «registrar en sitio», carpetas conocidas de Windows (en integración: se pidió reutilizar `lib/lab/importador/`).
- **Decisiones:** LightX2V escucha por defecto en 0.0.0.0 sin autenticación y acepta `save_result_path` absoluto → el cliente fuerza `--host 127.0.0.1`, cola 1, y rechaza rutas con «..» o absolutas fuera de raíces permitidas. `DELETE` de LightX2V no detiene la GPU (según el código): cancelar de verdad = parar el proceso. GGUF en LightX2V no admite offload por bloque. Con 32 GB de RAM: GGUF Q4/Q5 para Wan 14B y Qwen-Image-Edit; fp8/INT8 a 64 GB.
- **Errores y soluciones:** los worktrees de los agentes partían de `main` (sin `lib/lab`): verificaron en copias y el coordinador integró y volvió a probar en la rama. Prueba del cliente que usaba una ruta absoluta sin raíz → ahora declara su raíz.
- **Limitaciones:** todo lo de GPU/Windows/modelos es simulado; cifras de VRAM/RAM, umbrales de calidad y penalizaciones de formato del selector son estimaciones sin medir.
- **Integrado en la app después (sesión 4, continuación):** la cola consulta al guardián de recursos antes de cargar nada (`lib/lab/app/nucleo/recursos.ts`, `crearGuardianRecursos`; `nucleo/trabajos.ts` dep `recursos`); `informe-calidad.json` tras cada vídeo de IA (`app/ejecutores/calidad.ts`, `informeCalidadVideo`); pantalla Recursos con reservas, procesos externos, última admisión y catálogo de motores (`paginas/sistema.ts`); ficha de modelo con «Análisis detallado» (`paginas/modelos.ts`, `analisisDetallado`). Clasificador `lib/lab/modelos/` integrado (42 pruebas). Error real encontrado por prueba con ffmpeg: doble prefijo `file:` → corregido.
- **Dónde quedó (2026-12-04):** último commit estable de `lab/nube-fases-5-17` = ver `git log -1` (respaldo: `ESTADO.txt`). Rama `wip/genjutsu-anatomia` con 1 commit incompleto (falta `lib/lab/app/ejecutores/genjutsu-etapas.ts`). La revisión de seguridad independiente de los módulos nuevos se cortó por límite de uso: **pendiente**. Recuentos: laboratorio 779+ (ver ESTADO.txt), `npm test` 388/388, `tsc` 0.
- **Pendiente exacto (en orden):** 1) revisión de seguridad independiente de `lib/lab/{motores,modelos,recursos,calidad,benchmark,genjutsu}` y de los cambios de `lib/lab/app` (cliente LightX2V primero); 2) terminar `wip/genjutsu-anatomia`; 3) árbitro entre motores y recuperación OOM en la cola (`recursos/arbitro.ts`, `recursos/recuperacion.ts`); 4) reintento selectivo por calidad (`calidad/reintentos.ts`) cuando haya GPU; 5) canalización multimotor con ejecutores reales (`motores/canalizacion.ts`); 6) regenerar capturas (`NX_CAPTURAS=1`); 7) subir a un repositorio PRIVADO cuando el usuario lo autorice.
- **Siguiente paso exacto (antiguo):** integrar el clasificador de modelos; conectar admisión + árbitro en la cola de la app, evaluación de calidad tras cada vídeo y pantalla «Motores y recursos» (ver CONEXIONES.md «Cómo conectar lo pendiente»); revisión de seguridad independiente; paquete acumulado.

## Recuentos (2026-12-03, cierre de la sesión 1)
- `npm test`: 388/388 (sin cambios; `test/lab/` va aparte).
- `node --test --experimental-strip-types test/lab/*.test.ts`: **247/247**.
- `npx tsc --noEmit`: 0 errores.
- Dos revisiones independientes: 30 hallazgos (4 altos), **todos corregidos**. Auditoría: [pruebas/FASE_16.md](pruebas/FASE_16.md).

## Limitaciones del entorno
- Red: Hugging Face, Civitai, ComfyUI Registry y docs.comfy.org **bloqueados**; `raw.githubusercontent.com` y PyPI accesibles.
- Sin GPU, sin Windows, sin Tailscale, sin modelos.
- Un commit con las 13 skills (`.claude/`) se subió a `origin/claude/ecstatic-mendel-dfpbrm` **antes** de recibir la orden de no publicar. No contiene código de la aplicación. No se ha borrado (borrar no está autorizado): decide el dueño.

## Siguiente acción concreta (en el PC, con Codex detenido)
1. Descargar el paquete `nexusjutsu-lab-paquete.tgz` y seguir `LEEME.txt`: traer la rama `lab/nube-fases-5-17` desde el bundle y hacer cherry-pick sobre `integracion/claude-cloud-fase5-20261203` en una rama nueva (`integracion/lab-nube`). Todos los archivos son nuevos salvo `.claude/`.
2. Ejecutar `node --test --experimental-strip-types test/lab/*.test.ts` y `npx tsc --noEmit` sobre la base de Codex.
3. Integrar por orden de valor, leyendo la cabecera «Integración» de cada módulo: 5.4 etapas (con el plan común de Nexus AI Engine) → 5.1/5.3/5.5 recursos → 6 importador y biblioteca (con el inspector por lote) → 7 asistente → 14 permisos → resto.
4. Pruebas en GPU: calibrar perfiles en la RTX 5070 Ti, OOM real, fragmentos con un modelo de vídeo, chat local real (FASE_7.md).
5. Decidir qué hacer con el commit de skills subido a `origin/claude/ecstatic-mendel-dfpbrm` antes de la orden de no publicar.

## Registro de tareas

Fichas por tarea (regla R8 de `docs/continuidad/REGLAS_DE_DOCUMENTACION.md`). Sección histórica: solo se añaden fichas al final.

### T0 · 2026-12-04 · Recuperación del ZIP del laboratorio (65766f9)
- **Objetivo:** recuperar el desarrollo de la sesión anterior sin perder funciones ni historial y sin inventar commits.
- **Archivos creados:** 347 en `lib/lab/`, `test/lab/`, `docs/lab/`; `docs/recuperacion/zip-65766f9/` (LEEME, INDICE, PENDIENTES, MANIFIESTO, LEEME_WIP, README). **Archivos modificados:** `.claude/skills/documentacion-relevo/SKILL.md`, `.claude/skills/orquestar/SKILL.md`, `MAPA_PROYECTO.md` (versiones del ZIP).
- **Funciones y responsabilidades:** sin cambios de código; se restituye el laboratorio tal cual (17 pantallas en `lib/lab/app/paginas/`).
- **Conexiones entre módulos:** las de `docs/lab/arquitectura/CONEXIONES.md` (completadas con 16 módulos que faltaban).
- **Dependencias:** las del `package.json` del ZIP (Electron con `ELECTRON_SKIP_BINARY_DOWNLOAD=1` en la nube).
- **Decisiones técnicas:** partir del historial real `59fdd33` (rama remota `claude/ecstatic-mendel-dfpbrm`, base `f3896ce`) y añadir el laboratorio en un único commit con su procedencia; no simular los 93 commits. WIP en rama local separada `wip/genjutsu-anatomia` (parche `0001` aplicado con `git am`). Clon convertido a completo (`git fetch --unshallow`).
- **Errores encontrados:** el `.gitignore` excluía `CLAUDE.md`/`AGENTS.md` (causa de pérdida de continuidad); el repositorio `origin` es público. **Soluciones aplicadas:** se versionan ambos archivos; prohibido el push del laboratorio, respaldos descargables.
- **Pruebas:** `sha256sum` del ZIP = `f2b15200…31ed4` ✔; `sha256sum -c MANIFIESTO.sha256` → 789/789 ✔; `npm test` → 388/388 (incluye `tsc --noEmit`); `node --test --experimental-strip-types test/lab/*.test.ts` → 779/779.
- **Limitaciones:** sin el bundle de la sesión anterior no hay commits individuales del laboratorio; capturas no regeneradas.
- **Estado real:** verificado realmente (integridad, importación y pruebas).
- **Commit:** `7b95f9d` (etiqueta local `lab-65766f9-recuperado`), fusión de continuidad `c2767e9`.
- **Siguiente tarea exacta:** T1 sistema de validación y respaldos.

### T1 · 2026-12-04 · Reglas permanentes, validación automática y respaldos
- **Objetivo:** que el proyecto no dependa de ninguna sesión: reglas, mapas, relevo, validación y respaldos verificados.
- **Archivos creados:** `scripts/continuidad/registro.mjs`, `scripts/continuidad/respaldo.mjs`, `docs/continuidad/REGISTRO_ARCHIVOS.md`, `docs/continuidad/provisionales/PLAN_MAESTRO.md`, `docs/continuidad/provisionales/REGLAS_AGENTES.md`. **Archivos modificados:** `scripts/continuidad/verificar.mjs`, `CLAUDE.md`, `AGENTS.md`, `docs/continuidad/*.md`, `docs/lab/arquitectura/CONEXIONES.md`, cabeceras de `.claude/agents/*.md`, `.claude/skills/*/SKILL.md`, `MAPA_PROYECTO.md`, `docs/lab/MAPA_TRABAJO_NUBE.md`, `docs/lab/REGLAS_LAB.md`, `docs/lab/paquete/RESTAURAR.md`, `.gitignore`.
- **Funciones y responsabilidades:** `verificar.mjs` detecta archivos sin registrar, rutas registradas/documentadas inexistentes, módulos sin conexiones, tareas «verificadas» sin evidencia, fechas que retroceden, bitácoras alteradas, documentación desactualizada, cambios sin guardar, ramas/worktrees sin integrar y respaldos atrasados. `registro.mjs` mantiene el registro de archivos. `respaldo.mjs` genera ZIP acumulado, `.tar.gz` completo (reutiliza `docs/lab/paquete/crear-respaldo-completo.sh`) e incremental, con SHA-256, y verifica la restauración en otra carpeta.
- **Conexiones entre módulos:** `inicio.mjs` (hook SessionStart) → `verificar.mjs`; CI (`.github/workflows/ci.yml`) → `verificar.mjs`; `respaldo.mjs` → `crear-respaldo-completo.sh` y `.respaldos/registro.jsonl` ← `verificar.mjs`.
- **Dependencias:** Node ≥ 22, git, zip/unzip, tar, sha256sum.
- **Decisiones técnicas:** el registro se generó del `INDICE.txt` del ZIP (799 archivos con descripción); las rutas ignoradas por git no cuentan como inexistentes; los documentos maestros del PC tienen provisionales marcados, no copias inventadas.
- **Errores encontrados:** 16 módulos de `lib/lab/` sin conexiones documentadas y documentos sin cabecera fechada. **Soluciones aplicadas:** filas nuevas en `CONEXIONES.md` (estado según imports reales: `worker/` y `acceso/` aislados; `etapas/` parcial) y cabeceras añadidas sin tocar contenido.
- **Pruebas:** pruebas negativas de `verificar.mjs` (fecha que retrocede, bitácora alterada, archivo sin mapear) → detectadas; resto en la ficha del primer respaldo.
- **Limitaciones:** los respaldos viven en el contenedor hasta que se descargan; la subida a un repositorio privado requiere que el usuario lo cree y lo autorice.
- **Estado real:** implementado sin validación real (pendiente del primer respaldo verificado).
- **Commit:** ver siguiente ficha.
- **Siguiente tarea exacta:** integrar la auditoría de seguridad (Prioridad 1) y la rama GENJUTSU (Prioridad 2) tras revisión; primer respaldo.

### T2 · 2026-12-04 · GENJUTSU: anatomía del sustituto por identidad y etapas.json (Prioridad 2)
- **Objetivo:** completar la rama `wip/genjutsu-anatomia`: elegir por identidad la anatomía del sustituto y escribir el plan de 16 etapas sin prometer transferencias imposibles.
- **Archivos creados:** `lib/lab/app/ejecutores/genjutsu-etapas.ts`, `test/lab/app-genjutsu-etapas.test.ts`. **Archivos modificados:** `lib/lab/app/paginas/genjutsu.ts` (selector «El sustituto es», del WIP), `lib/lab/app/ejecutores/video.ts` (llamada, del WIP), `test/lab/app-genjutsu.test.ts` (selector).
- **Funciones y responsabilidades:** `planEtapasGenjutsu(dir, t, herramienta, medios)` escribe `etapas.json` de forma atómica y nunca lanza; `contenidoEtapas()` devuelve `{estado:"planificado", aviso, plan, omitidas, transferencias, claves}` o `{estado:"no_planificado", error}`; `opcionesDePeticion()` valida la petición (ids `^[\w-]{1,64}$`, anatomías de la lista, máx. 16 identidades, duración/fps finitos, `__proto__` no se cuela).
- **Conexiones entre módulos:** `ejecutores/video.ts` → `genjutsu-etapas.ts` → `genjutsu/etapas.ts` (`construirPlanDetallado`, `clavesDePlan`), `genjutsu/personajes.ts` (`ANATOMIAS`), `nucleo/almacen.ts` (`escribirAtomico`). Fila actualizada en `CONEXIONES.md`.
- **Dependencias:** ninguna nueva.
- **Decisiones técnicas:** cada identidad es un origen independiente con `destinoId = destino-<id>` (dos identidades pueden compartir referencia sin chocar); sin anatomía explícita = humanoide; «Video con referencia» = un sujeto `video`→`resultado`.
- **Errores encontrados:** una prueba esperaba 400 ante anatomía inválida y la página responde 303 (convención de la app). **Soluciones aplicadas:** prueba ajustada a la convención (no oculta un error: la anatomía inválida no altera el flujo).
- **Pruebas:** en la rama WIP `npx tsc --noEmit` → 0 errores, `test/lab` → 788/788, `npm test` → 388/388; tras integrar en la rama de trabajo, `test/lab` → 788/788. Caso obligatorio 3 bailarines → 3 gatos: transferencia «adaptada» DWPose-133 → AP-10K en las tres identidades, sin esqueleto humano; caso mixto humano exacta + gato adaptada.
- **Limitaciones:** `etapas.json` es un PLAN; ninguna etapa se ejecuta aún. Ave, serpentiforme y otro no tienen mapa de esqueleto: error explícito (no se inventa). El mapa humano→cuadrúpedo es heurístico, sin validar con modelos. Mensaje de la redirección 303 no comprobado.
- **Estado real:** verificado mediante simulación.
- **Commit:** `db7e37e` (rama WIP), integrado en `a8baa26`.
- **Siguiente tarea exacta:** mostrar `etapas.json` en la ficha del resultado con aviso «plan, no ejecutado» (Prioridad 10); ejecutar etapas reales (Prioridad 4). Antes: integrar la auditoría de seguridad (Prioridad 1, en curso).

### T3 · 2026-12-04 · Auditoría de seguridad independiente del laboratorio (Prioridad 1)
- **Objetivo:** completar la revisión interrumpida y corregir con pruebas de regresión.
- **Archivos creados:** `test/lab/seguridad-lightx2v.test.ts` (5), `test/lab/seguridad-modelos.test.ts` (4), `test/lab/seguridad-recursos.test.ts` (7), `test/lab/seguridad-paginas.test.ts` (2), `test/lab/seguridad-host.test.ts` (2). **Archivos modificados:** `lib/lab/motores/lightx2v-cliente.ts`, `lib/lab/importador/{rutas,safetensors,gguf,escanear}.ts`, `lib/lab/modelos/{cabeceras,hash,clasificar}.ts`, `lib/lab/recursos/{arbitro,monitor,recuperacion}.ts`, `lib/lab/app/nucleo/{recursos,trabajos}.ts`, `lib/lab/app/paginas/sistema.ts`, `lib/lab/app/ejecutores/calidad.ts`, `lib/lab/app/servidor.ts`, `docs/SEGURIDAD.md`.
- **Funciones y responsabilidades:** cliente LightX2V: rechaza rutas «C:foo», UNC, «..» disfrazado, `file://`/`ftp://`, credenciales en URL, `*_name` con carpetas, `presigned_url` anidado, respuestas redirigidas fuera de loopback, opciones inyectadas en argumentos; fija `--host 127.0.0.1` al final y el puerto de métricas. `abrirArchivoRegular` (O_NONBLOCK + archivo regular sobre el descriptor) contra FIFO; límites de profundidad/tamaño en cabeceras; dev+ino contra TOCTOU. Árbitro sirve a quien espera al caducar; monitor y cola sin rechazos sin capturar; recuperación OOM corta al cancelar; guardián sin fuga de oyentes. `/recursos` y la carpeta de modelos solo para administración. Informe de calidad sin rutas internas. `hostPermitido()` + 421 contra DNS rebinding.
- **Conexiones entre módulos:** sin cambios de conexión (correcciones internas).
- **Dependencias:** ninguna nueva.
- **Decisiones técnicas:** el detalle de GPU/procesos y última admisión es dato de administración (privacidad entre usuarios); loopback alternativo (127.1, 0x7f000001…) se normaliza y se acepta por ser loopback real; 0.0.0.0, [::], ::ffff:127.0.0.1, «localhost.» se rechazan.
- **Errores encontrados:** 21 (ver `docs/SEGURIDAD.md` y el informe: L1–L7, M1–M4, R1–R4, T1–T2, P1–P2, C1, X1). **Soluciones aplicadas:** todas corregidas con prueba; aislamiento entre usuarios (ver/cancelar/reintentar/eliminar/descargar) y workflows no autorizados revisados: ya eran correctos.
- **Pruebas:** `node --test --experimental-strip-types test/lab/*.test.ts` → 838/838 (con los módulos de los agentes en paralelo); `npm test` → 388/388 (incluye `tsc --noEmit`); 14 pruebas nuevas fallan con el código de HEAD (comprobado por el revisor).
- **Limitaciones:** junctions NTFS y FIFO en Windows, servidor LightX2V real y `nvidia-smi` real no verificables aquí; carreras TOCTOU corregidas sin prueba determinista. Pendientes: L8, X2, X3, X4 (`docs/SEGURIDAD.md`).
- **Estado real:** verificado mediante simulación (servidor HTTP real en 127.0.0.1, ffmpeg y FIFO reales en Linux; LightX2V y GPU simulados).
- **Commit:** ver `git log --grep "auditoría de seguridad"`.
- **Siguiente tarea exacta:** Prioridad 3: conectar `Arbitro` y `ejecutarConRecuperacion` en `lib/lab/app/nucleo/trabajos.ts`.

### T4 · 2026-12-04 · Motion Graphics: automatización visual con flujos de nodos (Prioridad 9)
- **Objetivo:** modo sencillo (descripción → proyecto) y modo avanzado (nodos conectados) dentro de Motion Graphics, sin eliminar las tres herramientas existentes.
- **Archivos creados:** `lib/lab/motion/flujos/{tipos,grafo,persistencia,metadatos,modo-sencillo,carpetas,index}.ts`, `lib/lab/app/paginas/motion-automatizacion.ts`, `test/lab/motion-flujos.test.ts` (14), `test/lab/motion-flujos-pantalla.test.ts` (3), `docs/lab/investigacion/MOTION_NODOS.md`. **Archivos modificados:** `lib/lab/app/paginas/motion.ts` (3 líneas: import, tarjeta «Automatización», registro de rutas).
- **Funciones y responsabilidades:** 20 tipos de nodo con puertos tipados y ejecutabilidad honesta; `agregarConexion` (tipos, ciclos, entradas duplicadas), `ordenTopologico`, `planificar` (listo/bloqueado con motivo); `guardarFlujo`/`cargarFlujo` (JSON versionado, carga estricta, rechaza `__proto__`)/`duplicarFlujo`; `crearBiblioteca` (marcas, proyectos, estilos, referencias por usuario); `generarMetadatos` (títulos, descripción, hashtags deterministas); `proponerFlujo` (modo sencillo por palabras clave); `validarConfigCarpeta` (carpetas vigiladas: contrato, desactivadas por defecto).
- **Conexiones entre módulos:** pantalla → `motion/flujos/` → almacén `crearAlmacenArchivo` (`escribirAtomico`); fila nueva en `CONEXIONES.md`.
- **Dependencias:** ninguna nueva. `@xyflow/react` (MIT, 1,3 MB, requiere React) recomendado solo para la app Next.js definitiva (`docs/lab/investigacion/MOTION_NODOS.md`).
- **Decisiones técnicas:** sin nodos de publicación (`PUBLICA_EN_REDES = false`, probado); nodos de IA/voz/3D marcados «motor local no disponible», nunca simulados; lista editable en el laboratorio, editor visual en la app definitiva.
- **Errores encontrados:** el modo sencillo conectaba proyecto→tema con tipos incompatibles (lo detectó el propio validador); prueba que esperaba 404 donde la app redirige con 303. **Soluciones aplicadas:** conexión eliminada; aserciones ajustadas a la convención comprobando que no se hace nada.
- **Pruebas:** `test/lab` → 835/835 al terminar el agente y 838/838 en la batería conjunta; `npm test` → 388/388; `npx tsc --noEmit` → 0 errores.
- **Limitaciones:** los flujos aún no se ejecutan (solo propuesta y plan); carpetas vigiladas sin watcher; sin navegador real; `eliminarUsuario` no limpia `flujos-motion`.
- **Estado real:** verificado mediante simulación (servidor HTTP real y almacén en disco; sin motores de IA).
- **Commit:** ver `git log --grep "flujos de nodos"`.
- **Siguiente tarea exacta:** ejecutor `motion-flujo` que lance los nodos «listo» con `construirHistoria/Publicidad/Creativa` y `renderizarProyecto`; limpiar `flujos-motion` al borrar usuario.

### T5 · 2026-12-04 · Guía de integración con Codex y Windows (Prioridades 10–11, secciones 11 y 22 del encargo)
- **Objetivo:** instrucciones exactas para integrar el laboratorio en la aplicación definitiva del PC sin eliminar funciones de Codex.
- **Archivos creados:** `docs/lab/integracion/INTEGRACION_CODEX.md`. **Archivos modificados:** `docs/lab/INSTRUCCIONES_CLAUDE_CODEX.md` (aviso de rama en §0 y §8), `.github/workflows/ci.yml` (CI ejecuta `test/lab/` con ffmpeg), `MAPA_PROYECTO.md`.
- **Funciones y responsabilidades:** documento normativo: pares almacén↔`lib/store`, sesiones↔`lib/auth`, cola↔`lib/queue`, motores↔`lib/engine`, hardware↔`lib/system/hardware.ts` con conflictos y resolución; `D:\Nexusjutsu` / `D:\NexusjutsuData`; procedimiento de solo lectura y traslado verificado para `D:\lora` (nunca borrar ni sobrescribir); ciclo de vida del instalador con 19 pruebas manuales; Tailscale sin Funnel; lista de comprobación final; decisiones D1–D7.
- **Conexiones entre módulos:** documentadas en el propio documento (adaptadores propuestos `almacen-store.ts`, `sesion-codex.ts`, árbitro común de GPU).
- **Dependencias:** ninguna.
- **Decisiones técnicas:** `lib/auth` única fuente de sesiones; un único supervisor de ComfyUI; árbitro de GPU común para las dos colas; contraseñas no se migran (cuentas nuevas con contraseña temporal).
- **Errores encontrados (en el código existente, para Codex):** `electron/datos.ts:154-163` reescribe el puntero de datos si `D:` falta; `build/installer.nsh` rechaza carpetas con contenido sin marcador y el desinstalador con «Sí» borra `models\`; `lib/lab/app/servidor.ts` lee estáticos por `import.meta.url` y `build/prepare-server.mjs` no los copia; `npm test` y CI no ejecutaban `test/lab/`; documentación desfasada (puertos 8188/8189, longitud mínima de contraseña). **Soluciones aplicadas:** CI ya ejecuta `test/lab/`; el resto queda como pasos para Codex en el documento.
- **Pruebas:** no aplica (documentación); `node scripts/continuidad/verificar.mjs` sin errores propios.
- **Limitaciones:** la base de Codex `72deb3b` (613 pruebas) y los discos `D:` no se han visto desde la nube; nada validado en Windows ni con GPU.
- **Estado real:** implementado sin validación real (documento).
- **Commit:** ver `git log --grep "integración con Codex"`.
- **Siguiente tarea exacta:** Prioridad 3 (árbitro + OOM en `lib/lab/app/nucleo/trabajos.ts`), con el árbitro diseñado para poder compartirse con `lib/queue/scheduler.ts` según §2.3 de `INTEGRACION_CODEX.md`.

### T6 · 2026-12-04 · Edición inteligente de vídeo (Prioridad 8)
- **Objetivo:** silencios, cortes revisables, reencuadre vertical, clips cortos, subtítulos y música dentro de «Editar video», sin menú nuevo.
- **Archivos creados:** `lib/lab/edicion-inteligente/{validacion,silencios,cortes,reencuadre,clips,subtitulos-auto,musica,texto,index}.ts`, `test/lab/edicion-inteligente-modulo.test.ts` (13), `test/lab/edicion-inteligente-app.test.ts` (2). **Archivos modificados:** `lib/lab/app/ejecutores/video.ts` (5 operaciones nuevas de «editar-video» + `execCancelable` + `ejecutarInteligente`), `lib/lab/app/paginas/video.ts` (5 formularios; precarga de la última propuesta), `docs/lab/arquitectura/CONEXIONES.md` (fila del módulo).
- **Funciones y responsabilidades:** `detectarSilencios` (`silencedetect`, umbral y duración configurables), `proponerCortes` (pura, acolchado, muletillas «no evaluado»), `aplicarCortes` (trim/atrim + concat, exige `confirmado`), `reencuadreVertical` (9:16, puntos manuales; seguimiento automático «pendiente de modelo»), `proponerClips`/`detectarClipsCompleto`/`extraerClips`, `subtitulosAutomaticos` (SRT/ASS desde segmentos dados), `mezclarMusica` (volumen fijo o ducking).
- **Conexiones entre módulos:** usa `video/ffmpeg.ts`, `largos/escenas.ts` (`detectSceneCuts`, sin duplicar) y `motion/subtitulos.ts`; raíces permitidas = carpeta de la subida y del trabajo.
- **Dependencias:** ninguna nueva (ffmpeg ≥ 4.4 para `amix=normalize=0`).
- **Decisiones técnicas:** recodificar siempre (H.264 + AAC) para cortes precisos; ninguna propuesta se aplica sola; errores de formulario con 303 y mensaje en español.
- **Errores encontrados:** MD5 de fotogramas inestable entre recodificaciones; ducking invisible en la mezcla completa. **Soluciones aplicadas:** comparación por PSNR; medición en la banda de 880 Hz de la música.
- **Pruebas:** `test/lab` → 840/840 al terminar el agente; revisión del coordinador: `edicion-inteligente-*` + `app-video*` → 21/21; `npm test` → 388/388 (incluye `tsc`).
- **Limitaciones:** solo tonos sintéticos (sin voz real, ruido de fondo, fps variable, vídeos > 1 h ni rutas Windows); `musica.ts` y quemado de subtítulos sin pantalla; puntuación de clips heurística; sin navegador real.
- **Estado real:** verificado realmente con ffmpeg/ffprobe en Linux (silencios, cortes, reencuadre, clips, subtítulos, música); transcripción y muletillas **bloqueadas** (Whisper local); seguimiento de personajes **bloqueado** (detector).
- **Commit:** ver `git log --grep "Edición inteligente"`.
- **Siguiente tarea exacta:** operaciones «Mezclar música» y «Subtítulos desde segmentos» en el ejecutor y la pantalla reutilizando `musica.ts` y `subtitulos-auto.ts`; conectar Whisper local cuando exista.

### T7 · 2026-12-04 · Árbitro entre motores y recuperación tras OOM en la cola (Prioridad 3)
- **Objetivo:** un trabajo pesado a la vez con espera visible y cancelable, liberación entre motores, recuperación tras falta de memoria sin bajar la calidad en silencio, ETA solo con evidencia.
- **Archivos creados:** `test/lab/cola-arbitro.test.ts` (12). **Archivos modificados:** `lib/lab/app/nucleo/trabajos.ts`, `lib/lab/app/nucleo/recursos.ts` (`clasificarTipo`), `lib/lab/app/servicios.ts` (inyección de árbitro, gancho de liberación, medición), `lib/lab/app/paginas/cola.ts` (ETA y bloque «Requiere tu decisión»), `lib/lab/recursos/arbitro.ts` (`motivoEspera`), `docs/lab/arquitectura/CONEXIONES.md`.
- **Funciones y responsabilidades:** `crearTrabajos` admite `arbitro`, `clasificar`, `motorDe`, `recuperacion`, `reloj` (opcionales: sin ellos, comportamiento anterior). Pesado + recuperación → `ejecutarConRecuperacion` con estrategia inicial de `resolveProfile`; ≤2 reintentos (`MAX_RETRIES`) dentro del perfil; fuera del perfil → `pendiente-validacion` + `decision`. `TrabajoFila` gana `eta` y `decision`; `ContextoEjecucion` gana `estrategia` e `intento`. ETA con `progreso/eta.ts`: «Calculando…» hasta tener ≥2 muestras y 5 s.
- **Conexiones entre módulos:** cola → árbitro → guardián (admisión) → ejecutor; gancho «antes de pesado» = `lib/engine/free.ts` (`freeMemory`, POST /free) por `import()` dinámico, solo al pasar de ComfyUI a otro motor; árbitro compartible por `globalThis[Symbol.for("nexusjutsu.arbitro")]` (INTEGRACION_CODEX §2.3), sin tocar `lib/queue/`.
- **Dependencias:** ninguna nueva.
- **Decisiones técnicas:** sin estado nuevo (reutiliza `pendiente-validacion` para no romper `Record<EstadoTrabajo>`); sin clasificador todo es pesado (lo seguro); límite alcanzado = «fallido» explicado, distinto de «requiere decisión»; árbitro propio por `crearServicios` salvo `"global"`. **Revisión del coordinador:** el motivo de espera mostraba el id del trabajo de otro usuario → ahora solo nombra el motor (prueba añadida).
- **Errores encontrados:** aserciones de la prueba sobre nº de liberaciones y lectura prematura de la etapa; fuga de id ajeno en el motivo. **Soluciones aplicadas:** aserciones corregidas a la conducta real; motivo sin id.
- **Pruebas:** coordinador: `cola-arbitro` + `recursos*` + `app-recursos` + `seguridad-recursos` + `transversal-recursos` → 121/121; agente: `test/lab` 851/852 con 1 fallo intermitente en `app-modelos.test.ts` mientras el agente P5 modificaba `lib/lab/modelos/` (sola pasa 4/4); `npm test` → 388/388 con `tsc`.
- **Limitaciones:** ningún ejecutor aplica todavía `ctx.estrategia` (el reintento libera y espera pero repite la misma carga); `guardarProgreso` no escribe manifiesto de etapas; historial de ETA no persistido; un ligero tras un pesado en espera sigue detrás (bucle secuencial); la re-adquisición dentro de la recuperación no muestra «Esperando…»; sin `tick()` periódico; caducidad de 30 min ESTIMADA. Sin GPU, ComfyUI ni Windows.
- **Estado real:** verificado mediante simulación.
- **Commit:** ver `git log --grep "árbitro entre motores"`.
- **Siguiente tarea exacta:** aplicar `ctx.estrategia`/`ctx.intento` en `lib/lab/app/ejecutores/comfy.ts` (y vídeo) traduciendo `engineFlags`/`perJobLevers`; implementar `guardarProgreso` con `lib/lab/etapas/manifiesto.ts`; en el PC, cambio Q1 de `lib/queue/scheduler.ts` con la misma clave de `globalThis`.

### T8 · 2026-12-04 · Biblioteca universal de modelos: varias carpetas, clases y firmas ampliables (Prioridad 5)
- **Objetivo:** escanear una lista de raíces autorizadas (clave antigua `carpetaModelos` + adicionales), clasificar en 12 clases con evidencia explícita, firmas ampliables por JSON del usuario, workflows detectados sin ejecutar, pantalla con filtros, duplicados y escaneo cancelable con límites.
- **Archivos creados:** `lib/lab/modelos/{raices,firmas,universal,workflows}.ts`, `test/lab/modelos-multicarpeta.test.ts` (8). **Archivos modificados:** `lib/lab/modelos/inventario.ts` (`mtimeMs`, `tiempoMaxMs`, `procesadorExtra`, `enriquecer`), `lib/lab/app/paginas/modelos.ts`, `lib/lab/app/paginas/sistema.ts` (campo «Otras carpetas de modelos», solo administración), `docs/lab/arquitectura/CONEXIONES.md`, `docs/lab/PLAN_MAESTRO_NUBE.md`, `docs/lab/MAPA_TRABAJO_NUBE.md`, `MAPA_PROYECTO.md`.
- **Funciones y responsabilidades:** `validarRaiz`/`validarListaRaices`/`combinarRaices` (absoluta, existente, directorio; rechaza UNC, `\\?\`, «C:foo», `..`, control, raíz de disco; realpath); `clasificarUniversal` (clase, familia, variantes, cuantización, dependencias «no verificadas», evidencia); `cargarFirmasUsuario`/`validarFirmasUsuario`/`evaluarFirmas` (JSON ≤256 KB, validación estricta, sin regex); `inspeccionarWorkflow`/`leerWorkflow` (UI/API, ≤16 MiB); `escanear` (multi-raíz, 8 niveles, 5000 archivos, 5 min, cancelable); `raicesEfectivas`/`guardarRaicesAdicionales` (tabla `raices-modelos`).
- **Conexiones entre módulos:** `paginas/modelos.ts` → `modelos/inventario.ts` (+ `universal`, `firmas`, `workflows`, `raices`) → `importador/rutas.ts` (`abrirArchivoRegular`); `paginas/sistema.ts` → `paginas/modelos.ts` (guardar raíces).
- **Dependencias:** ninguna nueva.
- **Decisiones técnicas:** `kind`/`architecture` siguen del clasificador antiguo (lo exige `app-modelos.test.ts`) y lo universal va en campos nuevos; hash automático solo ≤512 MiB, el resto bajo demanda; tercer tipo de evidencia «metadatos de cabecera»; asistentes LLM usan `kind` `text-encoder` como aproximación (la pantalla usa `clase`, exacta). Revisión del coordinador: todas las rutas nuevas (`/modelos/escanear`, `/escanear/cancelar`, `/hash-candidatos`, raíces en `/configuracion`) exigen administración.
- **Errores encontrados:** GGUF sin tensores quedaba en revisión y bloqueaba «solo manual». **Soluciones aplicadas:** `requiereRevision` no usa la pista débil nueva.
- **Pruebas:** batería conjunta tras integrar P3+P5+P8: `test/lab` → 860/860, `npm test` → 388/388 (con `tsc`); coordinador por archivo: `*modelos*` + `seguridad-*` + `importador*` + `app-sistema*` → 103/103.
- **Limitaciones:** todas las firmas `verificado:false` (sin archivos reales). Solo por nombre (débil): Krea, Qwen Image Edit, InfiniteTalk, SCAIL, MiniMax H3, LightX2V, SeedVR2, RelayVSR, SwiftVR, RIFE, FILM, audio, mmproj. VACE y Animate por tensores escritos de memoria. Escaneo síncrono en el POST (cancelable desde otra pestaña), sin refresco automático. Sin Windows real (junctions, D:\).
- **Estado real:** verificado mediante simulación (cabeceras sintéticas y carpetas temporales); pendiente de validar con modelos reales en el PC.
- **Commit:** ver `git log --grep "Biblioteca universal de modelos"`.
- **Siguiente tarea exacta:** Prioridad 4 en la nube: aplicar `ctx.estrategia`/`ctx.intento` en `lib/lab/app/ejecutores/comfy.ts` y conectar `ejecutarCanalizacion` con ejecutores reales (ComfyUI, ffmpeg, cliente LightX2V) ejecutando las etapas de `etapas.json` con manifiesto (`lib/lab/etapas/manifiesto.ts`) y reanudación. En el PC: escanear D:\ y verificar firmas con archivos reales (empezar por VACE y Animate).

### T9 · 2026-12-04 · Evaluación de calidad con reintentos selectivos (Prioridad 6)
- **Objetivo:** decisión de calidad explicada (aceptar / reintentar solo el tramo o etapa / revisión del usuario), intentos registrados y mejor intento, sin inventar puntuaciones ni bajar la calidad.
- **Archivos creados:** `lib/lab/calidad/decision.ts`, `test/lab/calidad-reintentos-decision.test.ts` (8), `test/lab/calidad-reintentos-pantalla.test.ts` (1). **Archivos modificados:** `lib/lab/app/ejecutores/calidad.ts`, `lib/lab/app/paginas/cola.ts` (tarjeta `data-calidad`), `docs/lab/arquitectura/CONEXIONES.md`.
- **Funciones y responsabilidades:** `criteriosDeInforme` (evidencia `medido-ffmpeg` o `no-evaluado` con puntuación `null` para caras, extremidades, identidad, sincronía labial y personajes), `decisionDeCalidad` (envuelve `decidirReintento`/`mejorIntento` sin cambiar su política), `planDeReintento` (tramos, semilla, estrategia, `mantenerCalidadPedida: true`), `informeCalidadVideo` (intentos, límite por defecto 2, gancho `reintentar` inyectable, `estadoReintento`), `vistaCalidad`/`cargarVistaCalidad` (lectura acotada).
- **Conexiones entre módulos:** `ejecutores/calidad.ts` → `calidad/decision.ts` → `calidad/reintentos.ts`; `paginas/cola.ts` → `cargarVistaCalidad` (solo trabajos propios).
- **Dependencias:** ninguna nueva.
- **Decisiones técnicas:** sin motor, «Reintento propuesto, pendiente de motor» y ningún intento falso; si solo faltan medidas sin defecto localizado → revisión del usuario (no reintentar a ciegas); el informe ajeno no se muestra ni a la administración; rutas del servidor limpiadas en todo el JSON.
- **Errores encontrados:** el agente sobrescribió por error `test/lab/calidad-reintentos.test.ts` existente. **Soluciones aplicadas:** restaurado desde HEAD (comprobado por el coordinador: sin diferencias) y pruebas nuevas en archivos `-decision` y `-pantalla`.
- **Pruebas:** agente: `test/lab` → 878/878 (con el trabajo de P4 en curso en el árbol), `npm test` → 388/388 con `tsc`; coordinador: `calidad*` + `cola*` + `app-video*` + `seguridad-*` → 71/71.
- **Limitaciones:** el gancho `reintentar` solo probado con un doble; umbrales sin calibrar con vídeo generado real; tarjeta sin navegador real ni CSS propio.
- **Estado real:** verificado realmente con ffmpeg (detección y plan por tramo) · regeneración por motor **pendiente** (GPU).
- **Commit:** ver `git log --grep "reintentos selectivos"`.
- **Siguiente tarea exacta:** cuando se integre P4 (`comfy.ts`, `etapas/`), pasar `reintentar` desde `ejecutores/video.ts` (crear-video) y plantillas: regenerar solo `plan.tramos` con `plan.semilla`/`plan.estrategia`, sustituir el tramo en `salida.mp4` y repetir el informe; calibrar `UMBRALES_INICIALES` con GPU.

### T10 · 2026-12-04 · Canalización multimotor real: estrategia de memoria, adaptadores y etapas ejecutables (Prioridad 4)
- **Objetivo:** aplicar `ContextoEjecucion.estrategia` en ComfyUI, dar ejecutores reales a `ejecutarCanalizacion` y ejecutar de verdad las etapas de GENJUTSU con manifiesto, reanudación y cancelación, sin simular lo que necesita GPU.
- **Archivos creados:** `lib/lab/etapas/{ejecutar,manejadores-ffmpeg}.ts`, `lib/lab/motores/adaptadores/{comun,ffmpeg,comfyui,lightx2v,index}.ts`, `test/lab/comfy-estrategia.test.ts` (9), `test/lab/canalizacion-real.test.ts` (12), `test/lab/etapas-ejecutar.test.ts` (12). **Archivos modificados:** `lib/lab/app/ejecutores/comfy.ts`, `lib/lab/app/ejecutores/genjutsu-etapas.ts`, `lib/lab/app/servicios.ts` (solo `guardarProgreso`), `lib/lab/motores/canalizacion.ts`, `docs/lab/arquitectura/CONEXIONES.md`.
- **Funciones y responsabilidades:** `aplicarEstrategia` (VAEDecode/Encode → Tiled solo si el nodo existe en `/object_info` y sus entradas obligatorias tienen valor por defecto; lo demás «No aplicado: motivo»), `verificarSinBajarCalidad` (aserción: solo admite el cambio a teselas), `flagsDeArranque` («Requiere reiniciar el motor con …», nunca fingido), `escribirInformeEstrategia` (`estrategia-memoria.json`), `conEstrategia`; `ErrorBloqueado` y estado `bloqueada`; `crearEjecutorFfmpeg`/`crearEjecutorComfyui`/`crearEjecutorMotorComfy`/`crearEjecutorLightX2V`/`crearEjecutoresReales`; `ejecutarEtapas`/`registrarPuntoProgreso`; `manejadoresFfmpegGenjutsu` (etapas 1, 6, 16); `ejecutarEtapasGenjutsu`.
- **Conexiones entre módulos:** `servicios.ts` → recuperación (`guardarProgreso`) → `etapas/ejecutar.ts`; adaptadores → `canalizacion.ts`, `ClienteComfy` de `comfy.ts` (sin duplicar), `lightx2v-cliente.ts` (sin debilitar), `video/ffmpeg.ts`; `genjutsu-etapas.ts` → `etapas/ejecutar.ts`.
- **Dependencias:** ninguna nueva (ffmpeg/ffprobe del sistema).
- **Decisiones técnicas:** etapa sin motor = «bloqueada» y la canalización se detiene (opción `continuarIndependientes`); LightX2V no sustituye a ComfyUI (decide el selector; bloquea si `/health` falla); no se tocan lote ni precisión del grafo (no son palancas neutras para la calidad); `PerJobLevers` solo tiene `weightsPrecision`, `vaeTiling`, `unloadBetweenStages`.
- **Errores encontrados:** la carpeta de salida de la etapa no existía al dársela a ffmpeg (lo detectó la prueba real). **Soluciones aplicadas:** `ctx.rutaSalida` crea la carpeta.
- **Pruebas:** batería conjunta del coordinador tras integrar P4+P6: `test/lab` → 902/902; `npm test` → 388/388 (incluye `tsc`).
- **Limitaciones:** ComfyUI, LightX2V, RIFE/FILM/SeedVR2 y GPU sin probar de verdad (formas de `/object_info`, flags y nombres de nodo sin verificar); etapas 2–5, 7–15 bloqueadas sin manejador; `video.ts`/`imagen.ts` aún no pasan la estrategia ni llaman a `ejecutarEtapasGenjutsu`; `trabajos.ts` borra la carpeta del trabajo al empezar (impide reanudar tras reinicio); cancelar un ffmpeg largo en curso solo vía la señal de `execFile`.
- **Estado real:** verificado realmente (ffmpeg, manifiesto, reanudación, cancelación, bloqueo) · verificado mediante simulación (ComfyUI/LightX2V falsos en 127.0.0.1) · implementado sin validación real (nodos RIFE/FILM/SeedVR2, flags de arranque, GPU).
- **Commit:** ver `git log --grep "Canalización multimotor real"`.
- **Siguiente tarea exacta:** cableado final (un solo agente, archivos `ejecutores/video.ts`, `ejecutores/imagen.ts`, `nucleo/trabajos.ts`, `paginas/genjutsu*.ts`): pasar `conEstrategia` a `clienteComfy` y añadir `estrategia-memoria.json` a las salidas; sustituir `planEtapasGenjutsu` por `ejecutarEtapasGenjutsu` y mostrar `estado-etapas.json`; no borrar la carpeta del trabajo si existe `manifiesto.json`; pasar el gancho `reintentar` de calidad (T9).

### T11 · 2026-12-04 · Cableado final: estrategia de memoria, etapas de GENJUTSU y reanudación (cierre de T10 y T9)
- **Objetivo:** pasar la estrategia de memoria a ComfyUI desde vídeo e imagen, ejecutar las etapas de GENJUTSU con manifiesto, reanudar tras reinicio sin borrar la carpeta, y decidir el gancho de reintento de calidad.
- **Archivos creados:** `test/lab/cableado-estrategia.test.ts` (3), `test/lab/cableado-etapas.test.ts` (5). **Archivos modificados:** `lib/lab/app/ejecutores/{video,imagen,genjutsu-etapas}.ts`, `lib/lab/app/nucleo/trabajos.ts`, `lib/lab/app/paginas/cola.ts`, `docs/lab/arquitectura/CONEXIONES.md`, `docs/lab/PLAN_MAESTRO_NUBE.md`.
- **Funciones y responsabilidades:** `recolectorEstrategia` (`conEstrategia` + `estrategia-memoria.json` solo si intento > 1 o estrategia no nativa; usado en `crear-video`, plantillas, `crear-imagen`, `editar-imagen-ia`); `prepararCarpetaTrabajo` (sin manifiesto válido → limpia; con manifiesto del mismo trabajo y dueño → conserva solo lo respaldado, quita enlaces sin seguirlos); `vistaEstadoEtapas`/`cargarVistaEtapas` (recuentos y primer motivo de bloqueo, rutas sustituidas por «…»); tarjeta `data-etapas` en la cola.
- **Conexiones entre módulos:** `video.ts`/`imagen.ts` → `comfy.ts`; `video.ts` (GENJUTSU) → `genjutsu-etapas.ts` → `etapas/ejecutar.ts` + `manejadores-ffmpeg.ts`; `nucleo/trabajos.ts` → `etapas/manifiesto.ts`; `paginas/cola.ts` → `cargarVistaEtapas`.
- **Dependencias:** ninguna nueva.
- **Decisiones técnicas:** «Reintentar» también reanuda si hay manifiesto (sin manifiesto empieza limpio); las etapas son información adicional (bloqueo no hace fallar GENJUTSU; la cancelación sí se propaga); gancho `reintentar` de calidad **no** se pasa: las plantillas renderizan el clip entero (faltan entradas de tramo + empalme) y `crear-video` encadena fragmentos por último fotograma (falta mapear tramos→fragmentos, regenerar con `plan.semilla`, rehacer continuidad posterior y repetir unión e informe).
- **Errores encontrados:** `disponible()` de GENJUTSU dejaba la prueba en «pendiente de validación»; «video-referencia» sin referencias no es planificable. **Soluciones aplicadas:** doble de `disponible` en la prueba; la prueba usa una referencia.
- **Pruebas:** batería del coordinador: `test/lab` → 910/910; `npm test` → 388/388 (incluye `tsc`); las 57 pruebas existentes afectadas pasaron sin tocarlas.
- **Limitaciones:** etapa 16 bloqueada por depender de `union` (13); etapas 2–5, 7–15 sin manejador; el reintento tras OOM repite ComfyUI entero; `manifiesto.json` figura entre las salidas descargables del dueño (rutas relativas); sin GPU, ComfyUI real, Windows ni navegador real.
- **Estado real:** verificado realmente (ffmpeg, manifiesto, reanudación tras reinicio, limpieza con enlaces, tarjeta por HTML) · verificado mediante simulación (ComfyUI falso) · pendiente (manejadores con GPU, regeneración por tramo).
- **Commit:** ver `git log --grep "Cableado final"`.
- **Siguiente tarea exacta:** en la nube, Prioridad 7 (herramientas de imagen/vídeo y asistente local en español: contrato con Ollama `qwen3.5:9b`, `keep_alive: 0` antes de trabajos pesados, cliente con servidor falso) y Prioridad 10 (capturas regeneradas con `NX_CAPTURAS=1`, revisión de las 17 pantallas, ejecutor `motion-flujo`, limpiar `flujos-motion` al borrar usuario). En el PC con GPU: manejador de `union` (13) con `continuidad/union.ts`, resto de etapas y `reintentar` por fragmento.

### T12 · 2026-12-04 · Asistente local con Ollama, funciones y liberación de memoria (Prioridad 7)
- **Objetivo:** cliente Ollama solo loopback con modelo configurable (por defecto `qwen3.5:9b`), funciones de asistencia que solo proponen, y descarga del modelo (`keep_alive: 0`) antes de un trabajo pesado.
- **Archivos creados:** `lib/lab/asistente/{ollama,funciones}.ts`, `test/lab/asistente-ollama.test.ts` (11), `test/lab/asistente-funciones.test.ts` (4). **Archivos modificados:** `lib/lab/app/servicios.ts` (solo el gancho), `docs/lab/arquitectura/CONEXIONES.md`.
- **Funciones y responsabilidades:** `crearClienteOllama` (`generar` con streaming NDJSON, `completar`, `disponibilidad`, `descargarModelo`; 180 s, cancelable, tope 200 000 caracteres, `redirect: "error"`), `adaptarComoModeloLocal`, `crearLiberadorOllama`, `modeloEfectivo`; `mejorarPrompt`, `traducirPrompt`, `explicarError`, `explicarInforme`, `proponerParametros` (JSON → lista blanca → sin claves peligrosas ni rutas → validador real inyectado; si falla, `aplicable: false`), `limpiarSalida`.
- **Conexiones entre módulos:** `servicios.ts` → `asistente/ollama.ts` (import dinámico) → `prompts/adaptador.ts`; `crearAsistente` ← `adaptarComoModeloLocal` (conversaciones por usuario existentes).
- **Dependencias:** ninguna nueva.
- **Decisiones técnicas:** API nativa de Ollama (en `/v1` no se transmite `keep_alive`); errores con prefijo «Asistente no disponible», nunca respuesta simulada; descarga solo si el chat usa el puerto 11434 (llama.cpp/LM Studio no descargan por API); liberación antes de cualquier pesado, no solo al cambiar de motor.
- **Errores encontrados:** prueba de fragmentos corruptos colgada; caso de 1000 px que sí es múltiplo de 8. **Soluciones aplicadas:** ambas en la prueba (cierre de respuesta; 1001 px).
- **Pruebas:** agente: `test/lab` → 936/936, `npm test` → 388/388, `tsc` limpio; coordinador: `asistente-*` + `cola-arbitro` + `prompts*` + `app-prompts*` → 70/70. Todas simuladas (Ollama falso en 127.0.0.1).
- **Limitaciones:** sin Ollama real ni GPU; `qwen3.5:9b` y `think:false` sin verificar; funciones sin pantalla; `llmUrl` por defecto es 8080, así que la descarga automática no actúa hasta configurar `http://127.0.0.1:11434`.
- **Estado real:** verificado mediante simulación · implementado sin validación real (Ollama, modelo, calidad del español) · pendiente (interfaz).
- **Commit:** ver `git log --grep "Asistente local con Ollama"`.
- **Siguiente tarea exacta:** botones «Mejorar», «Traducir», «Explicar error/informe» y «Proponer parámetros» (solo si `aplicable`) en `lib/lab/app/paginas/prompts.ts`; selector «Ollama» en Sistema que fije `llmUrl=http://127.0.0.1:11434` y muestre `disponibilidad()`. En el PC: `ollama pull qwen3.5:9b` y medir VRAM antes/después de `keep_alive: 0`.

### T13 · 2026-12-04 · Ejecutor `motion-flujo`, baja de usuario y revisión de pantallas (Prioridades 9 y 10)
- **Objetivo:** ejecutar los nodos «listo» de un flujo de Automatización, limpiar los datos de Motion al eliminar un usuario y revisar las pantallas en Chromium real, regenerando capturas.
- **Archivos creados:** `lib/lab/motion/flujos/ejecucion.ts`, `lib/lab/app/ejecutores/{motion-flujo,motion-limpieza}.ts`, `test/lab/motion-flujo-ejecutor.test.ts` (8), `test/lab/eliminar-usuario-motion.test.ts` (4), capturas nuevas `motion-{publicidad,creativa,automatizacion,flujo}-{1440,820,390}.jpg`. **Archivos modificados:** `lib/lab/motion/flujos/index.ts`, `lib/lab/app/ejecutores/index.ts`, `lib/lab/app/paginas/{motion-automatizacion,modelos}.ts`, `lib/lab/app/servicios.ts` (limpieza en `eliminarUsuario`), `lib/lab/app/estatico/{nexus-app,video}.css`, `test/lab/app-navegador.test.ts` (solo añadido), `docs/lab/app/capturas/*`, mapas y `CONEXIONES.md`.
- **Funciones y responsabilidades:** `traducirFlujo` (pura: nodos listos → un render + metadatos; informe por nodo `ejecutado`/`contexto`/`bloqueado`/`omitido`), `parsearGuionHistoria`/`parsearPersonajes`/`parsearGuionPublicidad`, `ejecutoresMotionFlujo` (exige dueño, delega en el ejecutor `motion-*`; salidas `motion.mp4`, `poster.png`, `voces.json`, `metadatos.json`, `informe-flujo.json`), ruta `POST /motion-graphics/automatizacion/flujo/:id/ejecutar`, `limpiarMotionDeUsuario`.
- **Conexiones entre módulos:** pantalla → `trabajos.encolar("motion-flujo")` → tabla `flujos-motion` + `motion/flujos/` + ejecutor `motion-*` → ffmpeg; `Servicios.eliminarUsuario` → `motion-limpieza.ts`.
- **Dependencias:** ninguna nueva.
- **Decisiones técnicas:** un render por flujo delegando en el ejecutor existente (sin duplicar render); nodos bloqueados nunca simulados y sin salida de publicación (`publica: false`); tipo LIGERO (ffmpeg en CPU, como `motion-*`); Publicidad sin marca/producto/precio/cta falla listando lo que falta. **Revisión del coordinador:** el agente enganchó la limpieza en la ruta de `sistema.ts` (no podía tocar `servicios.ts`); se movió a `Servicios.eliminarUsuario` para que cualquier baja limpie, con prueba nueva de baja directa.
- **Errores encontrados:** UI: clase inexistente `nx-formulario`; botones principales como secundarios; avisos con prefijo engañoso «Pendiente de validación»; casillas de aprobación descolocadas en «Editar video»; filtro de Modelos desalineado; caption de tablas centrado y cortado. Pruebas: altura del borrador (960 px) y 303 en vez de 404 para flujo ajeno. **Soluciones aplicadas:** CSS/HTML mínimos; aserciones ajustadas a la conducta real comprobando que no se encola nada.
- **Pruebas:** batería del coordinador: `test/lab` → 937/937; `npm test` → 388/388 (incluye `tsc`); prueba de navegador real (Chromium) en 1440/820/390 como administración e invitada: consola sin errores, un `<h1>`, etiquetas, contraste AA, sin desbordamiento, foco visible.
- **Limitaciones:** la pantalla no edita parámetros de nodo; `motion-biblioteca/<id>` aún no se escribe desde la app; sin TTS ni Windows; capturas con Chromium en inglés (control de archivo «Choose File»).
- **Estado real:** verificado realmente (ffmpeg, disco, servidor y Chromium reales, sin GPU); nodos de IA/voz/3D bloqueados.
- **Commit:** ver `git log --grep "motion-flujo"`.
- **Siguiente tarea exacta:** pantalla Prompts con las funciones del asistente (T12) y selector «Ollama» en Sistema; edición de parámetros de nodo en Automatización; después, cierre de fase: revisión independiente (agente `revisor`) de todo lo integrado hoy (T6–T13) antes de declarar la fase lista para el PC.

### T14 · 2026-12-04 · Revisión independiente de lo integrado hoy (T6–T13)
- **Objetivo:** revisar `git diff 6adafed..HEAD -- lib/ test/` (aislamiento entre usuarios, rutas, red, concurrencia, argumentos de ffmpeg, afirmaciones de las fichas, regresiones de `docs/SEGURIDAD.md`).
- **Archivos creados:** ninguno en el repositorio (guion de reproducción solo en el espacio temporal de la sesión). **Archivos modificados:** este registro.
- **Funciones y responsabilidades:** revisión de solo lectura por el agente `revisor` (opus).
- **Conexiones entre módulos:** sin cambios.
- **Dependencias:** ninguna.
- **Decisiones técnicas:** hallazgos separados en confirmados y plausibles; las correcciones se delegan a un agente distinto del revisor.
- **Errores encontrados:** ninguno crítico ni alto; sin fugas entre usuarios, traversal, inyección en filtros de ffmpeg ni regresiones de la auditoría. Confirmados: **M1** la liberación de ComfyUI al cambiar de motor nunca se dispara en la cola (falta `motorDe`; la prueba de T7 llamaba al árbitro a mano, así que T7 sobrestimaba «conectado»; inocuo hoy porque todos los pesados son ComfyUI); **M2** errores de las etapas GENJUTSU silenciados; **B1** cabeceras desfasadas (`etapas/ejecutar.ts`, `motion-limpieza.ts`); **B2** T9 dice «el informe ajeno no se muestra ni a la administración»: es cierto solo para la tarjeta; la administración puede descargar `informe-calidad.json`, `manifiesto.json` y `estado-etapas.json` ajenos por la política de salidas ya existente (no es fuga nueva; queda matizado aquí); **B3** `avisosRecursos` sin límite; **B4** consulta de esquemas no cancelable. Plausibles: **P1** `hashFile` en memoria; **P2** vistas de calidad/etapas sin protección FIFO; **P3** `freeMemory` sigue redirecciones; **P4** carrera en el límite de renders de Automatización; **P5** `ID_SEGURO` del asistente permisivo (sin pantalla aún); **P6** la prueba de navegador modifica la lista exportada. **Soluciones aplicadas:** encargadas en T15 (M1, M2, B1, B3, B4, P1, P2, P3, P6); P4 y P5 quedan para cuando se liberen los archivos de la pantalla de Automatización y del asistente.
- **Pruebas:** las 15 suites nuevas de `test/lab` → 112/112 sin omisiones (ffmpeg real); reproducción de M1 → `llamadas liberarMotor: 0`.
- **Limitaciones:** sin GPU, ComfyUI, Ollama ni Windows reales; P1–P6 no reproducidos.
- **Estado real:** verificado realmente (pruebas y guion ejecutados) para M1; el resto, por lectura del código.
- **Commit:** ver `git log --grep "Revisión independiente"`.
- **Siguiente tarea exacta:** T15: corregir M1, M2, B1, B3, B4, P1, P2, P3 y P6 con pruebas; después P4 y P5.

### T16 · 2026-12-04 · Pantalla del asistente, selector de servidor y edición de nodos (Prioridades 7 y 9) + motor sin cuelgues
- **Objetivo:** exponer en la interfaz las funciones del asistente local (T12), elegir el servidor del asistente en Configuración, editar los parámetros de los nodos de Automatización y evitar que un servidor de chat colgado bloquee la app.
- **Archivos creados:** `lib/lab/motion/flujos/edicion.ts`, `test/lab/prompts-asistente-pantalla.test.ts` (10), `test/lab/sistema-asistente.test.ts` (3), `test/lab/motion-flujo-edicion.test.ts` (6), `test/lab/motor-llm-colgado.test.ts` (1). **Archivos modificados:** `lib/lab/app/paginas/{prompts,sistema,motion-automatizacion,imagen,video}.ts`, `lib/lab/asistente/ollama.ts` (`AJUSTES_OLLAMA`, `esUrlOllama`), `lib/lab/motion/flujos/index.ts`, `lib/lab/app/estatico/prompts.css`, `lib/lab/app/nucleo/motor.ts`, `docs/lab/arquitectura/CONEXIONES.md`.
- **Funciones y responsabilidades:** `modeloAsistente` (Ollama nativo si el puerto es 11434; si no, OpenAI-compatible; ambos como `ModeloTexto`), `accionAsistente` (una petición por usuario, 120 s, cancelable al cerrar la página, «Asistente no disponible: …» con 503), `trabajoPropio` (ni la administración lee trabajos ajenos), `vistaPropuesta` (sin botón si no es aplicable), `prellenadoCrearImagen`/`prellenadoCrearVideo` (revalidan en destino), `tarjetaAsistente`/`estadoAsistente`, `camposEditables`/`aplicarEdicion`/`nodoEditable`, `panelEdicion`, `informeUltimo`; `comprobarLlm` con tiempo máximo en el listado de modelos.
- **Conexiones entre módulos:** ver filas `lib/lab/asistente/` y `lib/lab/motion/flujos/` de `CONEXIONES.md`.
- **Dependencias:** ninguna nueva.
- **Decisiones técnicas:** prellenado por URL revalidado en el destino (sin estado global); texto del modelo siempre escapado; `AJUSTES_OLLAMA` permite probar con un Ollama falso en otro puerto (en producción, 11434).
- **Errores encontrados:** el agente detectó que `nucleo/motor.ts` (`comprobarLlm` → `listLocalModels` sin tiempo máximo) colgaba `estado()` y, con él, toda petición autenticada si el servidor de chat aceptaba y no respondía. **Soluciones aplicadas:** el coordinador pasó `AbortSignal.timeout(2500)` al listado; prueba nueva que se cuelga sin la corrección (comprobado retirándola) y pasa con ella.
- **Pruebas:** agente: `test/lab` → 968/968, `npm test` → 388/388, `tsc` limpio; Chromium real en 1366 y 390 sin desbordes ni errores de consola. Coordinador: las 3 suites nuevas + `app-prompts*`, `app-imagen*`, `app-video*`, `motion*` → 99/99; `motor-llm-colgado` → 1/1.
- **Limitaciones:** sin Ollama real ni GPU (calidad del español y formato JSON sin verificar); edición concurrente de un flujo: gana la última escritura; el prompt viaja en la URL (tope 2000); los errores de validación del asistente vuelven por aviso y se pierde lo escrito.
- **Estado real:** verificado realmente (servidor HTTP, disco, Chromium) · verificado mediante simulación (Ollama/OpenAI falsos) · pendiente (Ollama real).
- **Commit:** ver `git log --grep "Pantalla del asistente"`.
- **Siguiente tarea exacta:** integrar T15 (correcciones de la revisión, en curso); después P4 y P5 de T14 en `paginas/motion-automatizacion.ts` y `asistente/funciones.ts`.

### T15 · 2026-12-04 · Corrección de los hallazgos de la revisión independiente (T14)
- **Objetivo:** corregir M1, M2, B1, B3, B4, P1–P6 de T14 con pruebas que fallen sin la corrección.
- **Archivos creados:** `test/lab/cola-motor-liberacion.test.ts` (3), `test/lab/revision-hallazgos.test.ts` (9), `test/lab/revision-hallazgos-2.test.ts` (2). **Archivos modificados:** `lib/lab/app/servicios.ts`, `lib/lab/app/ejecutores/{video,genjutsu-etapas,calidad,comfy,motion-limpieza}.ts`, `lib/lab/etapas/{ejecutar,manifiesto}.ts`, `lib/lab/app/paginas/{cola,motion-automatizacion}.ts`, `lib/lab/asistente/funciones.ts`, `test/lab/app-navegador.test.ts` (solo P6), `docs/lab/arquitectura/CONEXIONES.md`.
- **Funciones y responsabilidades:** M1 `MOTOR_POR_TIPO`/`motorPorDefecto`/opción `motorDe`; M2 `registrarErrorEtapas`/`mensajeSinRutas`, `VistaEtapas.error` (tarjeta con `data-etapas="error"` y el mensaje aparte, no como «etapa bloqueada»); B1 cabeceras; B3 `MAX_AVISOS_RECURSOS` = 50; B4 `objectInfo` con señal y `AbortSignal.any`; P1 `hashFile` por streaming; P2 vistas con `abrirArchivoRegular`; P3 `liberarComfy` (loopback, `redirect: "error"`; `lib/engine/` intacto); P4 cerrojo por dueño `enSerie` en «Ejecutar flujo»; P5 `ID_SEGURO` sin «..» ni «letra:» inicial (admite «16:9»); P6 copia local de `PANTALLAS`.
- **Conexiones entre módulos:** cola → `motorDe` → árbitro → `liberarComfy`; `ejecutarPlantilla` → `registrarErrorEtapas` → `cargarVistaEtapas` → tarjeta; `manifiesto.hashFile` → `modelos/hash.ts` → `importador/rutas.ts` (dependencia interna nueva).
- **Dependencias:** ninguna externa nueva.
- **Decisiones técnicas:** tabla tipo→motor explícita y exportada; `lib/engine/` (app original) no se toca; P5: prohibir todo «:» rompía el aspecto «16:9» (lo detectó la batería completa), así que solo se prohíbe «letra:» al principio.
- **Errores encontrados:** la primera versión de P5 rompía `prompts-asistente-pantalla` (aspecto «16:9»); `motion-flujo-ejecutor` y `app-motion` fallaron una vez por tiempo bajo carga y pasan solas y en la repetición. **Soluciones aplicadas:** regla P5 ajustada con prueba de «16:9»; sin cambios en las pruebas lentas.
- **Pruebas:** coordinador: `test/lab` → 971/971; `npm test` → 388/388 (incluye `tsc`). P4 comprobada sin el cerrojo: falla (`activos=14 > máximo 8`); con él pasa.
- **Limitaciones:** sin ComfyUI real, GPU ni LightX2V; dos pruebas REAL con ffmpeg pueden agotar el tiempo bajo carga alta; el cerrojo de P4 es por proceso (suficiente: un solo servidor del laboratorio).
- **Estado real:** verificado mediante simulación (más ffmpeg, disco y FIFO reales).
- **Commit:** ver `git log --grep "hallazgos de la revisión"`.
- **Siguiente tarea exacta:** cierre de la fase de la nube: actualizar `docs/continuidad/RELEVO.md` (estado global) y `docs/lab/PLAN_MAESTRO_NUBE.md` con el resumen T6–T16 y la lista exacta de validaciones que solo pueden hacerse en el PC (GPU, ComfyUI, LightX2V, Ollama, D:\, Windows); después, lo que indique el usuario.

### T17 · 2026-12-04 · «Reintentar» frente a «Reiniciar desde cero» e invalidación selectiva de etapas (encargo final de la nube, punto 1)
- **Objetivo:** conservar «Reintentar» desde la última etapa válida, añadir «Reiniciar desde cero» y, si cambia una etapa anterior, invalidar solo sus dependientes con el motivo registrado.
- **Archivos creados:** `test/lab/reintentos-reiniciar.test.ts` (5), `test/lab/etapas-invalidacion.test.ts` (7). **Archivos modificados:** `lib/lab/app/nucleo/trabajos.ts` (`reiniciar`), `lib/lab/app/paginas/cola.ts` (botón y `POST /cola/:id/reiniciar`), `lib/lab/etapas/reanudar.ts` (`StageDecision.origin`, motivo con la raíz), `lib/lab/etapas/ejecutar.ts` (`InformeEtapa.invalidacion`), `docs/lab/arquitectura/CONEXIONES.md`.
- **Funciones y responsabilidades:** `reiniciar(actor, id)` (mismos permisos que `reintentar`: dueño o administración; estados fallido, cancelado, pendiente-validacion; borra la carpeta sin seguir enlaces y reencola con contadores a cero); `planResume` ya comparaba `paramsHash`, dependencias, sha256 y versión del motor: se añade `origin` transitivo y el motivo legible; `estado-etapas.json` guarda `invalidacion {motivo, origen}`.
- **Conexiones entre módulos:** cola → `trabajos.reiniciar` → limpieza + reencolado → `prepararCarpetaTrabajo` (sin manifiesto, empieza limpio); `reanudar.ts` → `ejecutar.ts` → `estado-etapas.json`.
- **Dependencias:** ninguna nueva.
- **Decisiones técnicas:** «Reiniciar» no se ofrece en «completado» (sus salidas pueden estar en «Mis generaciones»; para cambiarlo se lanza un trabajo nuevo); la administración puede reiniciar trabajos ajenos como ya podía reintentarlos; botón con confirmación y estilo de peligro.
- **Errores encontrados:** aserción de 404 donde la app responde 303; tipo `null`/`undefined` del almacén en pruebas. **Soluciones aplicadas:** aserciones ajustadas comprobando que no se borra ni ejecuta nada.
- **Pruebas:** agente: `npm test` 388/388, `tsc` limpio, suites nuevas 12/12 (ffmpeg real en etapas 1 y 6); batería completa con otros agentes trabajando a la vez: fallos solo de áreas ajenas en curso (pasan aisladas). Coordinador: `reintentos-reiniciar`, `etapas*`, `cableado-*`, `cola*`, `revision-hallazgos*` → 73/73.
- **Limitaciones:** la tarjeta de la cola aún no muestra el motivo de invalidación; `engineVersion` solo invalida si el ejecutor lo pasa (hoy no lo pasa); etapas 2–5 y 7–15 sin manejador (GPU).
- **Estado real:** verificado en la nube (ffmpeg, disco y servidor HTTP reales; manejadores de etapas simulados) · requiere GPU/ComfyUI: comprobar que «Reintentar» con parámetros editados repite solo lo debido en etapas con motor real.
- **Commit:** ver `git log --grep "Reiniciar desde cero"`.
- **Siguiente tarea exacta:** mostrar `invalidacion` en la tarjeta de etapas; pasar `engineVersion` real desde `ejecutores/video.ts`; en el PC, manejadores de las etapas con GPU.

### T18 · 2026-12-04 · Almacenamiento multidisco: ubicaciones, desconexión y biblioteca compartida (encargo final de la nube, punto 2)
- **Objetivo:** varias carpetas y unidades (interna, SSD externo, en evaluación) con identidad persistente aunque Windows cambie la letra, conexión/desconexión, estados de modelo, sin descargas duplicadas, continuidad con copias internas, recuperación ante desconexiones, biblioteca compartida con ComfyUI y Forge Neo sin enlaces simbólicos, conservación de LoRA y bases, configuración desde «Modelos y LoRA». Distribución provisional del usuario (solo ejemplo): interno 115,01 GiB, SSD externo 233,65 GiB, en evaluación 44,50 GiB.
- **Archivos creados:** `lib/lab/modelos/{ubicaciones,volumenes,estado-modelo,descargas,desconexion,compartir-motores,lora-base,servicio}.ts`, `test/lab/multidisco.test.ts` (17), `test/lab/multidisco-app.test.ts` (6). **Archivos modificados:** `lib/lab/modelos/raices.ts` (`io` inyectable), `lib/lab/modelos/inventario.ts` (enlaces solo dentro de la misma ubicación; `POLITICA_CONSERVACION`), `lib/lab/app/paginas/{modelos,sistema}.ts`, `lib/lab/app/servicios.ts`, `lib/lab/app/ejecutores/comfy.ts`, `lib/lab/app/nucleo/trabajos.ts` (la cola pasa el trabajo a `disponible(t)`), `docs/lab/arquitectura/CONEXIONES.md`.
- **Funciones y responsabilidades:** `crearGestorUbicaciones` (registrar, `crearMarcador`, editar, quitar del registro sin borrar archivos, `reasociar`, `comprobar`, `sondear`, `espacio`); `obtenerIdVolumen`; `crearVigilante`; `estadoDeRegistro`/`verificarModelo`/`resolverModelo`; `comprobarAntesDeDescargar`/`crearBloqueoDescargas`/`protegerDescarga`; `codigoDeDisco`/`clasificarFalloDeModelo`/`conGuardiaDeModelos`/`ErrorUbicacionDesconectada`; `planCompartir`/`generarYamlComfy`/`generarArgumentosForge`/`escribirExtraModelPaths`; `vistaLoraBase`; `crearServicioModelos`.
- **Conexiones entre módulos:** ver fila `modelos/*` de `CONEXIONES.md`.
- **Dependencias:** ninguna nueva.
- **Decisiones técnicas:** rutas de modelos como `ubicacionId` + `rutaRelativa`; disco fuera = inventario «faltante + desconectado» reversible, sin tocar archivos ni uso; YAML sin fecha (idempotente) con escalares entre comillas y escapado de `\` y `"`; ubicaciones «en evaluación» no se exponen a los motores por defecto; argumentos de Forge Neo comprobados leyendo `modules/cmd_args.py` de la rama `neo` (ControlNet, `diffusion_models` y CLIP visión «sin verificar»). **Revisión del coordinador:** la guardia deducía el trabajo como cabeza de la cola; ahora `nucleo/trabajos.ts` pasa el trabajo exacto a `disponible(t)`.
- **Errores encontrados:** el sondeo con caché de 3 s no veía una desconexión inmediata; un YAML con fecha nunca daba «sin cambios». **Soluciones aplicadas:** volver a sondear antes de usar un modelo; YAML sin fecha.
- **Pruebas:** agente: multidisco 23/23, `test/lab` 1006/1006, `npm test` 388/388; coordinador tras el cambio de `disponible(t)`: `multidisco*`, `*modelos*`, `cola*`, `reintentos-reiniciar`, `sistema`, `seguridad-*`, `comfy-estrategia`, `cableado-*` → 138/138, `tsc` limpio.
- **Limitaciones:** el gancho de `comfy.ts` es global al proceso; sin gestor de descargas con red (solo el punto de enchufe); no se detectan carpetas movidas dentro del mismo disco; espacio por `statfs`; sin refresco automático de la pantalla; salida real de `vol` no probada.
- **Estado real:** verificado en la nube (carpetas temporales reales, Windows simulado con funciones inyectadas, cola real) · requiere Windows: `vol`/PowerShell reales, SSD extraíble, cambio real de letra, junctions · requiere ComfyUI/Forge Neo: lectura real de `extra_model_paths.yaml` y argumentos · requiere modelos: estados con archivos reales de varios GB.
- **Commit:** ver `git log --grep "multidisco"`.
- **Siguiente tarea exacta:** en el PC, seguir los pasos de multidisco de `docs/lab/integracion/INTEGRACION_CODEX.md` (registrar D:\ y el SSD, escanear, desconectar, generar `extra_model_paths.yaml`, reiniciar ComfyUI); en código, conectar `protegerDescarga` cuando exista el gestor de descargas.

### T19 · 2026-12-04 · Pruebas ffmpeg inestables bajo carga: causa raíz y corrección (encargo final de la nube, punto 3)
- **Objetivo:** investigar las dos pruebas REAL que agotaban el tiempo bajo carga alta (`app-motion` «reinicio a mitad», `motion-flujo-ejecutor` «Ejecutar flujo») y corregir la inestabilidad sin ocultar errores ni reducir cobertura.
- **Archivos creados:** `test/lab/ayudantes/esperar.ts` (`esperarCondicion`), `test/lab/trabajos-detener-escrituras.test.ts` (1). **Archivos modificados:** `test/lab/app-motion.test.ts`, `test/lab/motion-flujo-ejecutor.test.ts`, `lib/lab/app/nucleo/trabajos.ts` (`enVuelo`, `detener()`).
- **Causa raíz (reproducida con 12–14 ffmpeg 1080p en paralelo, 4 núcleos):** (1) el ejecutor escribe el progreso sin esperar (`void actualizar(...)`) y `detener()` no esperaba esas escrituras; una escritura atrasada de la instancia parada aterrizaba después de que la prueba reescribiera la tabla, restauraba el render de 60 s a 1080p y la reanudación superaba 120 s (1 de ~20 ejecuciones). **Era un defecto real de la cola**, no solo de la prueba. (2) La cola marca «completado» y después `alCompletar` rellena `elementoId`; la prueba lo leía de inmediato (2 de 12 fallos) o tras un `setTimeout` fijo de 200 ms. (3) Cancelar tras 800 ms fijos (podía cancelar antes de arrancar ffmpeg) y comprobar su muerte con 3 s de margen.
- **Funciones y responsabilidades:** `enVuelo(p)` registra cada escritura de progreso sin esperar; `detener()` las vacía antes de volver (lo que esté «ejecutando» sigue así en disco: parar no cancela). `esperarCondicion(descripcion, leer, ms, intervalo)` espera por condición con mensaje claro si se agota.
- **Conexiones entre módulos:** `nucleo/trabajos.ts` → `nucleo/almacen.ts` (cola de escrituras serializada); `alCompletar` → `elementoId`.
- **Dependencias:** ninguna nueva.
- **Decisiones técnicas:** esperar por condición, no por tiempo; no subir límites, no quitar aserciones, no marcar `skip`, no acortar los vídeos ni limitar hilos de ffmpeg; el render de 60 s se mantiene en la fase que se interrumpe (es lo que da el «reinicio a mitad» real).
- **Errores encontrados / soluciones:** los tres anteriores; además el coordinador corrigió el defecto de `detener()` en el código (el agente lo había esquivado en la prueba) con una prueba que **falla sin la corrección** («al volver detener() no queda ninguna escritura de progreso en vuelo») y pasa con ella.
- **Pruebas:** agente bajo carga: reinicio 0 fallos en 22 ejecuciones (antes 1/20), «Ejecutar flujo» 0 fallos (antes 2/12); `app-motion` completo bajo carga 47,6 s → 21,5 s. Coordinador: `test/lab` ×3 seguidas → 1007/1007 las tres; `npm test` 388/388 (incluye `tsc`).
- **Limitaciones:** cargas por encima de 14 ffmpeg no medidas; el agente vio tres fallos rápidos puntuales del reinicio, justo tras su primer cambio, sin capturar el mensaje; no se repitieron en 28 ejecuciones posteriores. La causa no está comprobada (lo más probable: archivos de otros agentes a medio editar).
- **Estado real:** verificado realmente en la nube (ffmpeg, disco y servidor HTTP reales).
- **Commit:** ver `git log --grep "pruebas ffmpeg"`.
- **Siguiente tarea exacta:** ninguna en la nube; integración en el PC según `docs/lab/PLAN_MAESTRO_NUBE.md` → «Verificado en la nube frente a lo que requiere el PC» y `docs/lab/integracion/INTEGRACION_CODEX.md`.

### T20 · 2026-12-04 · Instalador, actualización, reparación y recuperación (cierre definitivo, punto 1)
- **Objetivo:** revisar contra el código que instalar, actualizar, reparar, desinstalar y restaurar no pierden modelos, LoRA, personajes, proyectos ni configuración.
- **Archivos creados:** `docs/lab/cierre/INSTALADOR_Y_RECUPERACION.md` (hallazgos H1–H10, matriz de 10 escenarios con archivo:línea y pasos PowerShell). **Modificados:** `electron/seguridad.ts` (`decidirCarpetaDatos`, `carpetaDentroDeInstalacion`), `electron/datos.ts`, `test/electron-seguridad.test.ts` (+2).
- **Decisiones técnicas:** H1 (alta): si la carpeta de datos guardada no está disponible (D: desconectado), se usa la de por defecto solo en ese arranque, sin reescribir `config.json` ni el registro, con aviso en `logs\app-avisos.log` (antes se perdía el puntero y la app arrancaba vacía). H2 (alta, parte de Configuración): se rechaza elegir la carpeta de datos dentro de la carpeta de instalación (la borraría el desinstalador). El resto requiere Windows y queda como propuesta.
- **Pendientes (Windows):** H2 en NSIS (`NxDataPageLeave`); H3 (alta): desinstalar con «Sí» borra `models\` con la misma confirmación que los datos (`build/installer.nsh:176-184`): pedir confirmación aparte con «No» por defecto; H4 (alta): sin copia previa de `db\` antes de actualizar ni migraciones; H5: sin modo seguro/restaurar al fallar el arranque; H6: verificación de editor solo con certificado; H7: corte durante la instalación NSIS; H8: portable e instalada comparten configuración; H9: `windows.yml` no prueba actualización N→N+1 ni reparación; H10 aceptable.
- **Pruebas:** agente: `npm test` 390/390 (incluye `tsc`); coordinador: `electron-seguridad` 10/10, `tsc` limpio.
- **Limitaciones:** falta el diálogo visible al usuario para H1 (`main.ts` no se tocó); nada de NSIS, electron-updater ni junctions ejecutado.
- **Estado real:** H1 y H2 verificados mediante simulación; el resto implementado sin validación real o bloqueado por falta de Windows.
- **Commit:** ver `git log --grep "T20"`.
- **Siguiente tarea exacta:** en el PC: copias automáticas de `db\` a `respaldos\` antes de actualizar, diálogo de arranque (restaurar, abrir logs, abrir carpeta), propuesta NSIS de H2/H3 y escenarios E1–E10 de la matriz.

### T21 · 2026-12-04 · Auditoría de pantallas, botones y menús (cierre definitivo, punto 3)
- **Objetivo:** detectar controles decorativos, conexiones incompletas y funciones simuladas en todas las pantallas (laboratorio y aplicación Next.js).
- **Archivos creados:** `test/lab/controles-conectados.test.ts` (4), `docs/lab/cierre/AUDITORIA_PANTALLAS.md` (tabla por pantalla y «Correcciones necesarias»).
- **Funciones:** la prueba arranca la app real en 127.0.0.1, recorre el menú como administración e invitado, extrae cada `form`/`a`/`data-turno`, ejercita cada destino (GET y POST con CSRF), comprueba las llamadas `/api/` del JS estático y las 180 rutas registradas con ids falsos; criterio: ningún 404/405/500.
- **Resultado:** administración 34 pantallas, 1593 controles, 97 destinos únicos; invitado 28 pantallas, 1276 controles, 80 destinos; **0 destinos rotos, 0 controles decorativos**; los 11 tipos de trabajo encolados tienen ejecutor. Next.js (análisis estático): los `href` y las 44 rutas `/api` citadas existen; rama «Próximamente» de `components/openjutsu.tsx:759` inalcanzable (código muerto, no roto).
- **Bloqueado sin motor (la acción encola y queda «pendiente de validación» con motivo):** crear imagen (`ejecutores/imagen.ts`), crear vídeo y regiones con IA (`ejecutores/video.ts`), ComfyUI (`ejecutores/comfy.ts`), GENJUTSU prueba/render, asistente de prompts sin LLM local. **Simulado:** voz de Motion Graphics («pendiente-de-tts»). **Pendiente:** reintentos de calidad propuestos (motor), máscaras animadas; PuLID/InstantID/Redux/ControlNet se muestran «no disponible» con motivo, no se fingen.
- **Pruebas:** coordinador: `controles-conectados` 4/4.
- **Limitaciones:** base casi vacía (pantallas con estado verificadas solo por enrutado); POST con cuerpo vacío prueba el enrutado, no la lógica; Next.js no arrancado.
- **Estado real:** verificado realmente en la nube (enrutado y conexiones); generación verificada solo hasta el bloqueo honesto por falta de motor.
- **Commit:** ver `git log --grep "T21"`.
- **Siguiente tarea exacta:** en el PC, validar los ejecutores bloqueados con ComfyUI/GPU y portar a Next las pantallas exclusivas del laboratorio (ver `INVENTARIO_INTEGRACION.md`).

### T22 · 2026-12-04 · Cobertura del plan maestro (cierre definitivo, punto 7)
- **Objetivo:** comprobar que cada función del plan está implementada o marcada como pendiente de validación local.
- **Archivos creados:** `docs/lab/cierre/COBERTURA_PLAN.md` (~90 funciones: estado, código, prueba, qué falta y dónde). **Modificados por el coordinador:** `docs/lab/PLAN_MAESTRO_NUBE.md`, `docs/lab/MAPA_TRABAJO_NUBE.md`, `docs/continuidad/RELEVO.md` (discrepancias corregidas).
- **Resultado:** no implementadas (8): regeneración real por tramo, esqueletos ave/serpentiforme/otro, etapa 13 «unión» sin conectar, lienzo visual de nodos, Remotion, gestor de descargas con red, carpetas vigiladas, explorador de recursos en línea. «Versiones de vídeo» sí existe (corrección del coordinador). Discrepancias D1–D9: D2–D7 resueltas en documentos; D1, D8, D9 son decisiones del usuario.
- **Pruebas:** informe por Glob/Grep sin ejecutar pruebas (cifras de las fichas).
- **Estado real:** verificado por lectura de código; no cambia ningún estado a «verificado» sin ejecución.
- **Commit:** ver `git log --grep "T22"`.
- **Siguiente tarea exacta:** incorporar las listas en la guía definitiva de Codex.

### T23 · 2026-12-04 · Inventario de integración laboratorio ↔ programa original (cierre definitivo, punto 2)
- **Objetivo:** inventario mecánico y reproducible de dependencias, duplicados, conflictos y conexiones pendientes para que Codex integre por fases.
- **Archivos creados:** `docs/lab/cierre/INVENTARIO_INTEGRACION.md` (comandos reproducibles, 9 fases 0–8 con archivos, prueba y criterio de aceptación). Sin cambios de código.
- **Resultado:** el original no importa nada de `lib/lab`; `lib/lab` solo importa 3 tipos (`Region` de `lib/contracts.ts`); sin dependencias npm nuevas ni variables de entorno propias; puertos sin choque (4600 laboratorio). **Conflictos:** 14 de 17 rutas de página coinciden (montar el laboratorio bajo `/lab` [propuesta]); el árbitro común `Symbol.for("nexusjutsu.arbitro")` no lo lee `lib/queue` (riesgo de dos trabajos pesados a la vez hasta integrarlo); `crearServicios` no admite inyectar almacén ni sesiones [propuesta: añadir]; `npm test` no ejecuta `test/lab` (sí CI) [propuesta: `test:lab`]; `next build` con importaciones `.ts` sin comprobar. **Texto obsoleto:** `lib/lab/app/paginas/modelos.ts:640` y `lib/lab/modelos/descargas.ts:7` dicen que no hay gestor de descargas: el original tiene `lib/models/downloader.ts` (`DownloadManager`) donde enchufar `protegerDescarga`.
- **Pruebas:** agente: `tsc` limpio, `test/*.test.ts` 390/390, `test/lab` 1007/1007 (con trabajo de otros agentes en curso).
- **Limitaciones:** análisis estático; `next build`, Electron y la base de Codex (sus «613» pruebas) sin ver.
- **Estado real:** verificado por análisis del código; integración pendiente en el PC.
- **Commit:** ver `git log --grep "T23"`.
- **Siguiente tarea exacta:** Codex anota su línea base y ejecuta la fase 1 del inventario.

### T24 · 2026-12-04 · Selección automática de modelos, LoRA, workflows y motores sin degradar (cierre definitivo, punto 5)
- **Objetivo:** que ComfyUI y LightX2V se elijan por compatibilidad, calidad y rendimiento sin bajar la calidad en silencio.
- **Archivos creados:** `test/lab/seleccion-sin-degradar.test.ts` (11), `docs/lab/cierre/SELECCION_AUTOMATICA.md` (criterios con archivo:línea). **Modificados:** `lib/lab/motores/selector.ts`, `lib/lab/seleccion/planificador.ts`.
- **Defectos corregidos (6 de 11 pruebas nuevas fallaban con el código anterior):** (1) si bf16 no cabía ahora, `elegirMotor` elegía fp8 o «pocos pasos» sin preguntar: el umbral es ahora el techo alcanzable del equipo y lo inferior pasa a `propuesta-confirmacion` (solo `aceptaMenorCalidad` lo acepta); (2) el historial ganaba a la calidad: orden calidad → estabilidad → validación → duración medida → velocidad declarada; (3) `lightvae`, `lighttae` y `cuantizacion` no restaban calidad (ahora 2, 2 y 3, ESTIMADAS); (4) la duración medida desempata solo si todos los candidatos la tienen; (5) la descarga parcial restaba calidad en el planificador (ahora solo desempata); (6) un LoRA fijado desactivado o incompatible se aplicaba (ahora bloquea, con motivo); (7) el descarte de un workflow probado va a `avisos`.
- **Pruebas:** agente: `seleccion-sin-degradar` 11/11, `tsc` limpio, `test/lab` 1021/1022 (el fallo es de `multidisco`, en corrección por otro agente). Coordinador: `motores-*`, `seleccion-*`, `canalizacion*` → 78/78.
- **Pendiente detectado fuera de alcance:** `lib/lab/recursos/perfiles.ts:64,84-89,128-135`: el perfil «automático» escala a equilibrado/económico y activa fp8/int8 sin decisión del usuario (degradación). Se corrige en el bloque siguiente. Un motor con `modelos: []` acepta cualquier modelo (ninguno generativo del catálogo lo hace hoy): decisión pendiente.
- **Estado real:** verificado mediante simulación (sin GPU, ComfyUI ni LightX2V reales).
- **Commit:** ver `git log --grep "T24"`.
- **Siguiente tarea exacta:** limitar el perfil automático en `perfiles.ts`.

### T25 · 2026-12-04 · Sistema automatizado de pruebas locales para el PC (cierre definitivo, punto 4)
- **Objetivo:** un comando en el PC (Windows 11, RTX 5070 Ti 16 GB, 32 GB de RAM ampliable a 64 GB) que pruebe todo y dé un informe honesto.
- **Archivos creados:** `lib/lab/pruebas-pc/{nucleo,fases}.ts`, `scripts/pruebas-pc/{ejecutar.mjs,Ejecutar-PruebasPC.ps1}`, `test/lab/pruebas-pc.test.ts` (21), `docs/lab/cierre/PRUEBAS_LOCALES_PC.md`.
- **Uso:** `powershell -ExecutionPolicy Bypass -File scripts\pruebas-pc\Ejecutar-PruebasPC.ps1` (rápido: `-Fases entorno,gpu,motores,benchmark`; `-Comparar <informe.json>` antes/después de 64 GB). Informes en `%LOCALAPPDATA%\Nexusjutsu\informes-pc\<fecha>` (rechaza carpetas del repo y de modelos).
- **Fases:** entorno, unitarias (`npm test`), lab, build, gpu (nvidia-smi solo lectura), motores (sondeos solo loopback; nunca descarga), benchmark (plan; ejecución solo con `-EjecutarBenchmark`). Estados `correcto | fallo | pendiente | bloqueado | omitido`; nunca «correcto» sin ejecutar; código 1 si hay fallo, 2 si argumentos inválidos.
- **Pruebas:** agente y coordinador: `pruebas-pc` 21/21; ejecución real de `entorno,gpu,motores,benchmark` en el contenedor: veredicto «incompleto», GPU «bloqueado», motores «pendiente».
- **Limitaciones:** salidas reales de nvidia-smi y PowerShell sin verificar; nombres de nodo RIFE/FILM/SeedVR2 sin contrastar; benchmark real bloqueado (no hay ejecutor en el repo); la fase gpu mide antes/después, no el pico.
- **Estado real:** verificado mediante simulación (más ejecución real parcial en Linux); pendiente de Windows y GPU.
- **Commit:** ver `git log --grep "T25"`.
- **Siguiente tarea exacta:** en el PC, primera ejecución rápida y después la completa; guardar el informe de 32 GB para comparar tras ampliar a 64 GB.

### T26 · 2026-12-04 · Perfil de memoria «automático» sin bajar la precisión (cierre definitivo, punto 5)
- **Objetivo:** que el perfil automático nunca pase a fp8/int8 ni a fp8 del codificador de texto sin decisión explícita del usuario.
- **Archivos creados:** `test/lab/seleccion-perfil-automatico.test.ts` (5). **Modificados:** `lib/lab/recursos/perfiles.ts` (`conservaCalidad`, `ResolveOptions.precisionAceptada`; en automático solo palancas de ejecución: tiling, descarga a RAM, caché; si no cabe, `fits:false` con `suggestedProfile` y motivo; nota veraz sobre la precisión), `lib/lab/recursos/admision.ts` (coordinador: pasa `precisionAceptada` a `resolveProfile` y ofrece la opción «bajar precisión» con confirmación), `test/lab/recursos-admision.test.ts` (+1 prueba nueva; ninguna existente cambiada), `docs/lab/cierre/SELECCION_AUTOMATICA.md` §5.
- **Errores encontrados:** el automático escalaba a «equilibrado»/«económico» (fp8/int8) y la nota afirmaba que la precisión no cambiaba. **Soluciones aplicadas:** filtro de estrategias y sugerencia con confirmación; un perfil elegido a mano se respeta tal cual.
- **Pruebas:** nuevas 5/5 (4 fallan sin la corrección); la prueba de admisión en automático falla sin el cambio de `admision.ts` (14/15) y pasa con él (15/15); archivos de recursos y selección 102/102.
- **Estado real:** verificado mediante simulación (cifras de memoria ESTIMADAS; sin GPU).
- **Commit:** ver `git log --grep "T26"`.
- **Siguiente tarea exacta:** en el PC, comprobar con la RTX 5070 Ti qué trabajos caben en automático sin bajar la precisión.

### T27 · 2026-12-04 · Revisión de seguridad del código T16–T19 y correcciones (cierre definitivo, punto 6)
- **Objetivo:** revisar seguridad multiusuario, privacidad, multidisco y acceso remoto del código nuevo desde T15 (sin repetir T3/T14) y corregir lo encontrado.
- **Archivos creados:** `test/lab/seguridad-multidisco-2.test.ts` (13). **Modificados:** `lib/lab/modelos/{desconexion,servicio,ubicaciones,compartir-motores,volumenes}.ts`, `lib/lab/app/servicios.ts`, `lib/lab/app/paginas/motion-automatizacion.ts`, `lib/lab/app/nucleo/trabajos.ts`, `test/lab/multidisco.test.ts` (la prueba «guardia de modelos» afirmaba justo la fuga M1: ahora comprueba que sin trabajo no se revela nada y que con el trabajo sí da el motivo; no se debilita), `docs/SEGURIDAD.md`.
- **Hallazgos y correcciones:** M1 (media, reproducido por HTTP): un invitado veía el disco y el modelo del trabajo de otro en `/cola`, `/recursos` y Motion (y el tipo salía «no disponible» para todos) → `disponible()` sin trabajo no consulta nada; `trabajoEnTurno` eliminado. B1 ubicaciones anidadas rechazadas y aviso de rechazados en carpetas compartidas; B2 `crearMarcador` confirma el volumen; B3 lectura del marcador endurecida; B4 reasociación exige el volumen; B5 informe de Motion con `abrirArchivoRegular`; B6 «Reiniciar» rechaza con el trabajo en marcha y relee el estado; rechazo de `realpath` UNC al registrar/reasociar; coordinador: `cmd.exe`/`powershell.exe` por ruta absoluta de System32 (`rutaProgramaSistema`). Acceso remoto sin cambios: todo en loopback, sin Funnel.
- **Decisiones técnicas:** `frescuraMs` sigue en 0 (siempre se sondea antes de lanzar un trabajo; ya no hay coste por cada GET).
- **Pruebas:** 12 de 13 nuevas fallan sin la corrección (B3 no: carrera no determinista); multidisco 36/36; coordinador: `test/lab` 1062/1062 y `npm test` 390/390.
- **Limitaciones:** Windows y Tailscale reales sin probar (junctions, UNC, `vol`, escucha de motores); X3 pendiente (bajo).
- **Estado real:** verificado mediante simulación (servidor HTTP y disco reales en Linux).
- **Commit:** ver `git log --grep "T27"`.
- **Siguiente tarea exacta:** ninguna en la nube; en el PC, pasos 8 y 12 de `docs/lab/cierre/GUIA_DEFINITIVA_CODEX.md`.

### T28 · 2026-12-04 · Buscador de recursos y modelos en internet (funciones pendientes, punto 7)
- **Objetivo:** buscar en Hugging Face, Civitai y el Registro de ComfyUI (extensible) respetando licencias, privacidad y autorización de descargas.
- **Archivos creados:** `lib/lab/buscador/{tipos,licencia,base,analizadores,cliente,servicio,index}.ts`, `lib/lab/app/estatico/buscador.{js,css}`, `test/lab/buscador-{analizadores,servicio,http}.test.ts` (36). **Modificado:** `lib/lab/app/paginas/buscador.ts` (pantalla `/buscar-recursos`, solo administración).
- **Funciones:** `crearBuscador(deps)` → `listarProveedores`, `configurarProveedor`, `buscar`, `prepararSolicitud`, `confirmarSolicitud`; `clasificarLicencia`, `interpretarBase`, analizadores por proveedor, `validarConsulta`.
- **Decisiones técnicas:** proveedores apagados por defecto; activar exige aceptar «mis búsquedas se envían a X»; solo se envían consulta y filtros (y el token solo si la administración lo configuró, guardado con modo 0600 y nunca mostrado); consultas con rutas del equipo rechazadas; solo https a hosts fijos, `redirect:"error"`, 10 s, 2 MB, caché 10 min, 10 peticiones/min; licencias permisiva/no comercial/restringida/desconocida (nunca se supone permisiva) con exclusión por país (`acceso/licencias.ts`); pickle nunca se solicita; búsqueda por POST; la solicitud se toma de resultados guardados en el servidor (no de URLs del cliente), un solo uso, caduca a los 15 min; casilla obligatoria para licencias restringidas/desconocidas y nodos (código ejecutable).
- **Pruebas:** coordinador: `buscador-*` + `controles-conectados` 40/40.
- **Limitaciones:** formatos de las tres API SUPUESTOS (sin llamadas reales); Hugging Face sin tamaño/hash en el listado; la tabla de exclusiones regionales sin verificar contra textos oficiales; conexión a `servicios.ts`, al gestor de descargas y al menú pendiente de la integración del bloque.
- **Estado real:** verificado mediante simulación; búsqueda real en internet sin validación real.
- **Commit:** ver `git log --grep "T28"`.
- **Siguiente tarea exacta:** conectar con el gestor de descargas y el menú; en el PC, ajustar los analizadores con respuestas reales.

### T29 · 2026-12-04 · Soporte anatómico para aves, serpientes y otras estructuras (funciones pendientes, punto 8)
- **Objetivo:** soportar ave, serpentiforme y «otro» sin aplicar nunca el esqueleto humano de forma implícita.
- **Archivos creados:** `lib/lab/genjutsu/anatomia/{topologias,transferencia,plan-etapas,formulario}.ts`, `test/lab/anatomia-{topologias,transferencia,pantalla}.test.ts` (19). **Modificados:** `lib/lab/genjutsu/esqueletos.ts` (modo «flujo», destino `sin_esqueleto`), `lib/lab/app/paginas/genjutsu.ts` (editor de correspondencias validado en el servidor), `lib/lab/app/estatico/genjutsu.css`; pruebas existentes ajustadas (no borradas): `genjutsu-esqueletos`, `genjutsu-etapas`, `app-genjutsu-etapas` afirmaban «ave/serpentiforme/otro → error», que era la conducta que el usuario pidió cambiar; ahora comprueban plan «flujo» sin esqueleto humano (cuadrúpedo→humano sigue siendo error).
- **Funciones:** `ANATOMIA_AVE` (22 puntos, 21 huesos, 8 simetrías, límites articulares), `cadenaSerpentiforme`/`remuestrearCadena`/`puntosParaLongitud`, `definicionOtro`/`validarGrafoPartes`, `validarMapeoExplicito`, `planearTransferenciaAnatomica` (exacta, adaptada, explícita, remuestreada, flujo), `planDeEtapasPorAnatomia`, `mapeoDeFormulario`.
- **Decisiones técnicas:** sin mapeo, ave/serpentiforme/otro usan máscaras + flujo (no error); humano↔ave/serpiente solo con mapeo explícito validado (puntos sin pareja libres o fijos, nunca inventados); detectores declarados «pendiente de modelo» sin nombres inventados; límites articulares de diseño, no medidos.
- **Pruebas:** coordinador: `anatomia-*`, `genjutsu-*`, `app-genjutsu*` → 75/75.
- **Limitaciones:** falta cablear `genjutsu/etapas.ts` (detector en `params.extraccion_pose`) y `ejecutores/genjutsu-etapas.ts` (leer `mapeos`); sin detectores reales.
- **Estado real:** verificado mediante simulación y HTTP real; transferencia con modelos sin validación real (GPU).
- **Commit:** ver `git log --grep "T29"`.
- **Siguiente tarea exacta:** cablear `etapas.ts` y `genjutsu-etapas.ts` cuando termine el agente de unión/regeneración; en el PC, elegir y verificar detectores de aves y de cuerpos alargados.

### T30 · 2026-12-04 · Remotion como complemento de FFmpeg en Motion Graphics (funciones pendientes, punto 5)
- **Objetivo:** usar Remotion y ffmpeg de forma complementaria según la operación (decisión del usuario), sin degradar la calidad en silencio.
- **Archivos creados:** `remotion/` (proyecto aislado: `package.json`, `package-lock.json`, `tsconfig.json`, `README.md` con la licencia, `src/{index.ts,Raiz.tsx,TituloTipografico.tsx,TarjetaPublicitaria.tsx,Fondo.tsx,tipos.ts}`), `lib/lab/motion/remotion/{enrutador,props,adaptador,index}.ts`, `test/lab/remotion-{enrutador,adaptador,ejecutor,render-real,pantalla}.test.ts` (36). **Modificados:** `lib/lab/app/ejecutores/motion.ts`, `lib/lab/app/paginas/motion.ts`, `.gitignore` (`remotion/node_modules` y salidas).
- **Funciones:** `decidirMotor`, `motorDeHerramienta`, `detectarRemotion`, `renderizarConRemotion` (subproceso sin shell, props JSON validadas, intermedio ProRes 422 HQ, progreso, cancelación del grupo de procesos, tiempo máximo), encode final con ffmpeg (libx264 CRF 16, AAC, faststart); composiciones `TituloTipografico` y `TarjetaPublicitaria`.
- **Dependencias:** solo en `remotion/` (no en el `package.json` raíz): remotion y @remotion/cli 4.0.548, react 18.3.1 (MIT), 281 MB en `node_modules` (ignorado). **Licencia de Remotion** (citada de su `LICENSE.md`): gratis para particulares, organizaciones con ánimo de lucro de hasta 3 empleados, sin ánimo de lucro y evaluación; el resto necesita licencia de empresa.
- **Decisiones técnicas:** ffmpeg por defecto (los parámetros existentes no cambian); Remotion a elección; sin Remotion las operaciones de Remotion quedan «no disponible», nunca se cambian por ffmpeg; Chromium local, sin descargar Chrome Headless Shell.
- **Pruebas:** agente: render REAL en el contenedor (270x480 1,5 s y ejecutor de Publicidad 540x960 de punta a punta en 20,8 s, póster revisado), 36/36 nuevas; sin `node_modules` las 3 de render real quedan omitidas con motivo. Coordinador: `remotion-*`, `app-motion`, `motion-herramientas*` en verde.
- **Limitaciones:** Windows/macOS sin validar (Chrome/Edge, terminar procesos); sin 1080p real con Remotion; con Remotion no hay logotipo ni tarjeta final; distribución de `remotion/` en Electron por decidir.
- **Estado real:** verificado realmente en Linux; Windows sin validación real.
- **Commit:** ver `git log --grep "T30"`.
- **Siguiente tarea exacta:** en el PC, `cd remotion && npm install` y render con Chrome/Edge; decidir cómo se distribuye `remotion/` con el instalador.

### T31 · 2026-12-04 · Desinstalación que conserva los datos, `D:\descargas_nexusjutsu` y verificación real del multidisco
- **Objetivo:** que desinstalar conserve por defecto modelos, LoRA, proyectos y datos personales (decisión del usuario), con borrado solo por confirmación independiente y explícita; rechazar en el instalador datos dentro de la carpeta de instalación (H2); añadir `D:\descargas_nexusjutsu` a las carpetas conocidas; comprobar que el multidisco está implementado y probado, no solo documentado.
- **Archivos creados:** `test/electron-desinstalacion.test.ts` (12), `test/lab/carpetas-conocidas-descargas.test.ts` (3), `test/lab/multidisco-e2e.test.ts` (13 subpruebas), `docs/lab/cierre/MULTIDISCO_VERIFICACION.md`. **Modificados:** `build/installer.nsh`, `lib/lab/modelos/carpetas-conocidas.ts`, `docs/lab/cierre/INSTALADOR_Y_RECUPERACION.md`.
- **Funciones:** `NxDentroDeInstalacion` (H2, en `NxDataPageLeave` y `customInstall`); `NxBorrarSeguro` (borra sin seguir enlaces; único `RMDir /r`); `customUnInstall` con dos categorías (datos personales y proyectos / modelos y LoRA), cada una con pregunta y segunda confirmación con «No» por defecto y las rutas; silenciosa y actualización nunca borran; `plantillasCarpetas` con `origen:"descargas"` solo en Windows.
- **Multidisco (verificación real):** prueba de extremo a extremo por HTTP con la app real y carpetas reales: alta de dos ubicaciones, escaneo, YAML de ComfyUI y argumentos de Forge Neo, duplicados, desconexión del «SSD» y uso de la copia interna idéntica, pendiente visible solo para su dueña, reconexión con otra ruta por marcador, desconexión a mitad de trabajo, estados pendiente/dañado, 0 enlaces simbólicos; 3 ejecuciones seguidas sin fallos. Matriz R1–R11 en `MULTIDISCO_VERIFICACION.md`.
- **Defectos encontrados fuera de alcance:** D1 (media) `paginas/modelos.ts` ruta `verificar`: un archivo cambiado quedaba «disponible» con el hash antiguo; D2 las carpetas conocidas no se proponen en ninguna pantalla; D3 confirmar que el gestor de descargas usa el mismo bloqueo. Se corrigen al integrar el gestor de descargas.
- **Pruebas:** coordinador: desinstalación + carpetas conocidas + multidisco-e2e en verde; agente: `npm test` 402/402.
- **Limitaciones:** NSIS no compilado ni ejecutado (pruebas por análisis del guion y un intérprete mínimo de `NxDentroDeInstalacion`); `vol`/PowerShell, SSD físico, cambio real de letra, junctions y lectura real del YAML por ComfyUI/Forge Neo requieren Windows.
- **Estado real:** multidisco verificado en la nube (HTTP, disco y cola reales); desinstalador implementado sin validación real (Windows).
- **Commit:** ver `git log --grep "T31"`.
- **Siguiente tarea exacta:** D1 y D2 al integrar el gestor de descargas; en Windows, compilar el instalador y probar E1, E5 y E6 con datos ficticios y una junction.

### T32 · 2026-12-04 · Gestor de descarga de modelos (progreso, pausa/reanudación, SHA-256, dependencias, duplicados)
- **Objetivo:** gestor de descargas del laboratorio con progreso medido, pausa y reanudación, cancelación, concurrencia, persistencia, verificación SHA-256 con cuarentena, dependencias y prevención de duplicados, solo administración y con consentimiento por descarga.
- **Archivos:** nuevo `lib/lab/modelos/gestor-descargas.ts`; modificados `lib/lab/modelos/descargas.ts` (tipos `PedidoDescarga`, `ResultadoSolicitud`, `SolicitarDescarga`), `lib/lab/app/paginas/modelos.ts` (`/modelos/descargas`, API y acciones), `lib/lab/app/estatico/modelos.{js,css}`; pruebas `test/lab/descargas-gestor.test.ts` (19) y `descargas-pantalla.test.ts` (2).
- **Funciones:** `crearGestorDescargas` (`solicitarDescarga`, `confirmar`, `pausar`, `reanudar`, `cancelar`, `olvidar`, `verificarContra`, `listar`…), `gestorDescargas(s)`, `configurarDescargas(s, o)`, `hostPermitido`, `formatearBytes`.
- **Decisiones:** gestor nuevo sin tocar `lib/models/downloader.ts` (las 390 originales intactas; fusión a decidir en el PC); pedir ≠ descargar (consentimiento aparte); bloqueo de descarga durante toda su vida (resuelve D3); pickle rechazado por defecto; ETA solo con velocidad medida; tras reinicio queda «pausada»; solo HTTPS a hosts permitidos con revalidación de redirecciones; URL sin query en la interfaz.
- **Pruebas:** coordinador: 95/95 junto a editor, carpetas, motion-flujo y modelos; agente: 19+2 contra servidor HTTP local (3 pasadas seguidas), `npm test` 402/402.
- **Limitaciones:** sin Hugging Face real, archivos multi-GB, Windows ni discos físicos; sin token HF (repos condicionados fallan con mensaje); el archivo terminado no se registra solo en «recursos» (`alTerminar` sin cablear; lo cataloga el escaneo); sin pantalla de cuarentena.
- **Estado real:** verificado realmente contra servidor local; sin validación real con red externa.
- **Commit:** ver `git log --grep "T32"`.
- **Siguiente tarea exacta:** conectar el buscador (hecho en la integración T36); en el PC, descargar un modelo pequeño real y decidir la fusión con `DownloadManager`.

### T33 · 2026-12-04 · Editor visual de nodos funcional (Motion Graphics · Automatización)
- **Objetivo:** lienzo para añadir, mover, borrar y conectar nodos con puertos tipados, validar en el servidor, guardar con versión, deshacer, ejecutar y ver estados por nodo; sin JS sigue la lista.
- **Archivos:** nuevos `lib/lab/motion/flujos/editor.ts`, `lib/lab/app/estatico/nodos.{js,css}`, `test/lab/editor-nodos-{validador,http,navegador}.test.ts`, `docs/lab/app/capturas/editor-nodos.jpg`; modificados `lib/lab/motion/flujos/index.ts`, `lib/lab/app/paginas/motion-automatizacion.ts`, `lib/lab/app/ejecutores/motion-flujo.ts` (tipo `version`).
- **Funciones:** `catalogoEditor`, `compatibilidadPuertos`, `validarGrafoEditor` (todos los problemas a la vez; `error` / `incompleto`), `estadosEditor`; rutas `POST /motion-graphics/automatizacion/vacio`, `GET /api/motion/flujos/:id/estado`, `POST /api/motion/flujos/:id/{grafo,ejecutar}`; `encolarFlujo`, `leerInformeDe`.
- **Seguridad:** `filaPropia` (ajeno 404, también administración), CSRF por cabecera, 413 por tamaño, 409 por versión, JSON incrustado escapado y sin textos de trabajos, claves `__proto__` rechazadas.
- **Pruebas:** 10 validador + 5 HTTP + 1 navegador real (Chromium, ffmpeg real); flujos existentes intactos (33/33).
- **Limitaciones:** sin pinch-zoom ni arrastre táctil probado; sin rehacer; sin lector de pantalla real; cerrojo solo en proceso; estado por nodo de un trabajo fallido es global.
- **Estado real:** verificado realmente en Chromium con ffmpeg real; Windows sin probar.
- **Commit:** ver `git log --grep "T33"`.
- **Siguiente tarea exacta:** gestos táctiles, rehacer y estado por nodo propio del ejecutor.

### T34 · 2026-12-04 · Carpetas vigiladas para automatizaciones locales
- **Objetivo:** que lo que cae en una carpeta (con la app abierta o cerrada) lance un flujo o trabajo por archivo, con reglas por dueño, sin duplicados y sin borrar nada.
- **Archivos:** nuevos `lib/lab/automatizacion/{reglas,ficheros,permisos,vigilante,servicio}.ts`, `lib/lab/app/estatico/carpetas.{css,js}`, `test/lab/carpetas-vigiladas{,-pantalla}.test.ts` (13+2); modificados `lib/lab/app/paginas/carpetas-vigiladas.ts`, `lib/lab/motion/flujos/carpetas.ts` (5 extensiones), `lib/lab/app/servicios.ts` (`s.carpetas`, arranque, parada, baja de usuario).
- **Funciones:** `leerValoresRegla`, `motivoIgnorado`, `copiarConHash`, `moverSinSobrescribir`, `resolverCarpeta`, `areaDeUsuario`, `crearVigilante`, `crearServicioCarpetas`.
- **Decisiones:** sondeo como garantía y `fs.watch` como acelerador; no recursivo; copia de la entrada con sha256; administración vigila cualquier carpeta válida, invitado solo raíces permitidas o su área (por ruta real); mismo contenido nunca dos veces por regla; mover a procesados/errores sin sobrescribir.
- **Pruebas:** 15 con disco real (10 pasadas seguidas sin fallo); carrera real al eliminar regla durante una pasada corregida.
- **Limitaciones:** Windows (red, extraíbles, uniones, bloqueos) sin verificar; límite por minuto en memoria; el ejecutor `motion-flujo` no consumía `parametros.entrada` (se conecta en la integración T36).
- **Estado real:** verificado realmente en Linux; Windows sin validación real.
- **Commit:** ver `git log --grep "T34"`.
- **Siguiente tarea exacta:** menú y consumo de la entrada en `motion-flujo` (T36); en el PC, probar con disco externo.

### T35 · 2026-12-04 · Regeneración selectiva de fragmentos, etapa 13 «unión» real y «Crear video» con 5 a 12 escenas
- **Objetivo:** regenerar solo los fragmentos elegidos conservando los aprobados; unión real con continuidad, audio, fps, duración y transiciones; formulario con 5 escenas por defecto ampliable a 12 (decisión del usuario).
- **Archivos:** nuevos `lib/lab/continuidad/{union-completa,regeneracion}.ts`, `test/lab/{union-completa,union-etapa13,regeneracion-fragmentos,crear-video-escenas}.test.ts`; modificados `lib/lab/continuidad/union.ts` (`fundido-negro`, `settb=AVTB`), `lib/lab/etapas/manejadores-ffmpeg.ts` (manejador `union`), `lib/lab/app/ejecutores/{calidad,video}.ts` (ejecutor `regenerar-fragmentos`), `lib/lab/app/paginas/{video,cola}.ts`, `lib/lab/app/estatico/{video.js,video.css,cola.css}`, `test/lab/app-video.test.ts` (+3 casos), `test/lab/prompts-asistente-pantalla.test.ts` (una aserción adaptada del `<textarea name="escenas">` a las casillas `name="escena"`: misma comprobación, no se debilita).
- **Funciones:** `unirFragmentos`, `medirSalida`; `crearManifiestoFragmentos`, `marcarFragmentos`, `solicitarCambios`, `regenerarFragmentos`, `planDeInvalidacion`, `marcarPorPropuesta`, `bloquearFragmentos`, `liberarRegeneraciones`, `unirDesdeManifiestoCon`; `validarRegenerar`, `escenasDeForm`, `MAX_ESCENAS = 12`.
- **Decisiones:** un aprobado nunca se regenera y su sha256 se comprueba antes y después; cada versión `<id>.v<n>.mp4` conserva la anterior; fps por defecto el mayor (nunca baja en silencio); interpolar solo si el usuario lo elige; sin audio no se inventa pista; «Aceptar propuesta» solo marca; sin motor → «bloqueado», nada se encola; escenas opcionales 0–12.
- **Pruebas:** coordinador: 53/53 (unión, regeneración, escenas, app-video, prompts, etapas, cola); agente: 14 con ffmpeg real (fps 24/30/25 + xfade → 105 fotogramas exactos, desfase de audio ≤ 1 fotograma; regenerar 1 de 3 sin cambiar los sha256 de los otros 2), 402/402 originales.
- **Limitaciones:** generador real con ComfyUI sin validar; el manejador de la etapa 10/11 que escriba `fragmentos.json` no existe (bloqueado por GPU); la costura entre un regenerado y el siguiente aprobado se mide, no se corrige; `bytes` de `salida.mp4` desactualizados tras regenerar.
- **Estado real:** unión, regeneración con generador sintético, escenas y panel verificados realmente; generación real bloqueada (GPU).
- **Commit:** ver `git log --grep "T35"`.
- **Siguiente tarea exacta:** en el PC con GPU, manejadores de las etapas 10/11 y regeneración con ComfyUI real.

### T36 · 2026-12-04 · Anatomía cableada en las etapas de GENJUTSU y defectos D1/D2 de «Modelos y LoRA»
- **Objetivo:** que las anatomías de T29 lleguen al plan de etapas real, y corregir D1 (hash antiguo tras cambiar el archivo) y D2 (carpetas conocidas no propuestas) encontrados en T31.
- **Archivos modificados:** `lib/lab/genjutsu/etapas.ts` (`AsignacionPlan.mapeo`, `extraccion_pose.detectores` para ave/serpentiforme/otro), `lib/lab/app/ejecutores/genjutsu-etapas.ts` (lee `q.mapeos[identidad]` con `Object.hasOwn`, valida con `validarMapeoExplicito`), `lib/lab/app/paginas/modelos.ts` (D1 en `verificar`; D2: tarjeta «Carpetas conocidas encontradas» y `POST /modelos/ubicaciones/conocida`, solo administración, recibe solo el id de plantilla). **Creados:** `test/lab/anatomia-etapas-cableado.test.ts` (5), `test/lab/modelos-defectos-d1-d2.test.ts` (3).
- **Decisiones:** sin mapeo, ave/serpentiforme/otro siguen en modo «flujo» (máscaras + flujo, sin esqueleto) como exigen las pruebas y la pantalla de T29; con mapeo válido, modo «explicita»; mapeo inválido, malformado o para una anatomía que no lo admite → error claro; nunca esqueleto humano por defecto. Humanoide y cuadrúpedo no cambian sus claves de idempotencia. D1: tamaño o fecha cambiados → `sha256Calculado` a null y `lanzarHash`. D2: alta por la misma validación de `ubicaciones.registrar`; nunca se acepta una ruta del cliente.
- **Pruebas:** coordinador: cableado + D1/D2 + genjutsu-etapas + app-genjutsu-etapas + app-modelos en verde (ver abajo); agente: regresión 80/80 (genjutsu, anatomía) y 123/123 (modelos, descargas, multidisco, seguridad), `tsc` limpio. D1 reproducido antes con prueba que fallaba.
- **Limitaciones:** ningún detector de anatomía ejecutado (GPU); D2 probado en Linux con plataforma inyectada; «ya registrada» compara rutas normalizadas, no `realpath`.
- **Estado real:** verificado mediante simulación (plan de etapas) y verificado realmente por HTTP (D1/D2); detectores bloqueados (GPU).
- **Commit:** ver `git log --grep "T36"`.
- **Siguiente tarea exacta:** en el PC, detectores reales de pose para ave y serpiente.

### T37 · 2026-12-04 · Integración: buscador → gestor de descargas, menú y entrada de carpetas vigiladas en `motion-flujo`
- **Objetivo:** unir las piezas de T28, T32 y T34 en la aplicación del laboratorio.
- **Archivos modificados:** `lib/lab/app/servicios.ts` (`s.buscador` con config `<datos>/buscador.json`, biblioteca desde la tabla `recursos` compartida, `solicitarDescarga` perezoso hacia `gestorDescargas(s)` sin ciclo de importación, `adaptarPedidoBuscador`), `lib/lab/buscador/{tipos,servicio}.ts` (`solicitante` opcional, retrocompatible), `lib/lab/app/paginas/buscador.ts` (pasa el usuario de la sesión), `lib/lab/interfaz/menu.ts` («Buscar recursos» solo administración y «Carpetas vigiladas» en Sistema), `lib/lab/app/ejecutores/motion-flujo.ts` (`normalizarParametrosFlujo` conserva y valida `entrada`; va a `informe-flujo.json`), `lib/lab/app/iniciar.ts` (`cerrar` usa `s.detener()`). **Creado:** `test/lab/integracion-funciones.test.ts` (3).
- **Decisiones:** el adaptador traduce clases (checkpoint/difusión → `modelo-base`, text-encoder → `codificador-texto`; nodos, audio y workflows rechazados con mensaje); descarta el `destino` lógico (el gestor elige ubicación) y las `dependencias` por nombre (el gestor espera ids de catálogo); si el gestor rechaza, la solicitud del buscador no queda consumida. `entrada` exige `sha256` hex e ids `[\w-]` (rechaza `/etc/passwd`, `..`, `C:\x`).
- **Pruebas:** agente: 136 de las suites afectadas y 1251/1251 `test/lab`, `tsc` limpio, ninguna prueba existente adaptada; coordinador: integración + buscador + menú en verde. Solicitud desde el buscador → «esperando consentimiento» sin ningún GET de descarga (solo HEAD para el tamaño).
- **Limitaciones:** ningún nodo de flujo consume aún el archivo de `entrada` (solo existe el nodo «Música»; no se reasignó para no cambiar lo que hace el flujo); las dependencias del buscador no llegan al gestor; proveedores y descargas simulados con `fetch`.
- **Estado real:** verificado realmente con servidor HTTP y proveedores simulados; sin validación contra internet.
- **Commit:** ver `git log --grep "T37"`.
- **Siguiente tarea exacta:** nodos de entrada de imagen/vídeo/audio que consuman `entrada`; resolver dependencias del buscador a ids de catálogo; validación real en el PC.

### T38 · 2026-12-04 · Contratos de API del buscador contrastados con fuentes oficiales
- **Objetivo:** verificar los formatos de Hugging Face, Civitai y Registro de ComfyUI con documentación oficial; no inventar formatos; preparar pruebas y lista exacta para Codex.
- **Acceso:** los dominios de las API y de su documentación (`huggingface.co`, `civitai.com`, `developer.civitai.com`, `api.comfy.org`, `docs.comfy.org`) **no eran accesibles** desde la nube; sí GitHub. Se leyeron fuentes publicadas por los proveedores: `civitai/civitai` (esquema y endpoint v1/models), `huggingface/huggingface_hub` y `huggingface.js` (listado y modelo), `huggingface/hub-docs` (`api.md`) y `Comfy-Org/registry-backend` (`openapi.yml`). Ninguna petición a las API reales.
- **Archivos:** modificados `lib/lab/buscador/analizadores.ts`, `test/lab/buscador-servicio.test.ts` (solo se añade `cardData` a la lista blanca de parámetros: es una marca de petición, no un dato del usuario); nuevos `lib/lab/buscador/contratos.ts` (`comprobarContrato`), `test/lab/buscador-contratos.test.ts` (9), `test/lab/buscador-vivo.test.ts` (3, omitidas salvo `NX_BUSCADOR_VIVO=1`, solo GET anónimos), `test/lab/fixtures/buscador/` (4 JSON «según documentación» + LEEME), `docs/lab/cierre/BUSCADOR_CONTRATOS_API.md`.
- **Correcciones:** HF: tamaño y SHA-256 solo con `?blobs=true` (hoy desconocidos, nunca inventados), `cardData.license` puede ser lista, `cardData=true`. Civitai: `limit` ≤ 100, `query` sin `page`, el campo de licencia supuesto no existe (licencia desconocida → confirmación; `allowCommercialUse` como matiz), tipos `TextEncoder`/`CLIPVision`/`ComfyWorkflows`. Registro: `license` es la ruta del fichero LICENSE; nodos `NodeStatusBanned`/`NodeStatusDeleted` omitidos.
- **Pruebas:** buscador-* + integración en verde (coordinador); `tsc` limpio.
- **Estado real:** verificado contra código/especificaciones oficiales publicados; **sin verificación con respuesta real**.
- **Decisión abierta:** hacer o no la segunda petición `?blobs=true` a HF para tener tamaño y hash antes de descargar.
- **Commit:** ver `git log --grep "T38"`.
- **Siguiente tarea exacta:** en el PC, `NX_BUSCADOR_VIVO=1 node --test --experimental-strip-types test/lab/buscador-vivo.test.ts` y las 9 comprobaciones de `BUSCADOR_CONTRATOS_API.md`.

### T39 · 2026-12-04 · Carpetas vigiladas: el archivo detectado como entrada real de nodos y trabajos
- **Objetivo (decisión del usuario):** que el archivo detectado se use de verdad para editar vídeos, imágenes, audio y automatizaciones, y que nunca se procese mientras se copia o descarga.
- **Archivos:** nuevo `lib/lab/automatizacion/entradas.ts` (`normalizarEntradaCarpeta`, `resolverRutaEntrada`, `admiteEntrada`…), `test/lab/carpetas-entrada-nodos.test.ts` (9); modificados `lib/lab/automatizacion/{ficheros,vigilante,servicio}.ts`, `lib/lab/motion/flujos/{tipos,ejecucion}.ts`, `lib/lab/app/ejecutores/{motion-flujo,video}.ts`, `lib/lab/app/paginas/carpetas-vigiladas.ts`; recuento del catálogo 20 → 23 en `motion-flujos`, `editor-nodos-validador` y `editor-nodos-http` (el catálogo creció a propósito; misma aserción).
- **Funciones:** nodos `entrada-video` (reencuadre 9:16/1:1/16:9 y recorte), `entrada-imagen` (reencuadre) y `entrada-audio` (recorte) ejecutados con ffmpeg sobre el archivo detectado; `traducirFlujo` informa `entradasEsperadas`/`usosEntrada`/`problemasEntrada`; `informe-flujo.json` con `entradaUsada` (sha256 y duraciones de entrada y salida); `editar-video` acepta `entrada` como origen; la pantalla solo ofrece tipos de trabajo que usan archivo y el servidor rechaza los que no.
- **Seguridad:** `resolverRutaEntrada` solo dentro de `entradas/<dueño>/` con realpath, sin enlaces, archivo regular, tamaño y sha256 registrados; ids validados; lo ajeno «no encontrado».
- **Vigilante endurecido:** espera mientras haya compañeros temporales (`.part`, `.crdownload`, `.download`, `.partial`, `.!ut`, `.tmp`, `.aria2`, `.!qb`, `.opdownload`, `~$`); apertura exclusiva (EBUSY en Windows = aún se escribe); ffprobe en vídeo/audio (tras 3 fallos, error con motivo y a `errores/`).
- **Pruebas:** coordinador: 63/63 (entrada-nodos, carpetas, motion-flujos, ejecutor, app-video, validador); agente: vídeo 3 s recortado a ≈2 s y 9:16, imagen 320×240 → 240×240, audio 4 s → 2 s, `editar-video` cortar → ≈1 s, mp4 escrito en 8 trozos no se encola hasta completarse, `.crdownload` renombrado se procesa, mp4 truncado → error tras reintentos.
- **Limitaciones:** Windows (bloqueos, discos de red) sin probar; `editar-imagen`, `editar-video-ia` y `genjutsu` no aceptan aún la entrada; no hay ejecutor de edición de audio (el audio se usa vía flujo); reencuadre centrado sin seguimiento; sha256 recalculado en cada trabajo.
- **Estado real:** verificado realmente en Linux con disco, ffmpeg y ffprobe reales; Windows sin validación real.
- **Commit:** ver `git log --grep "T39"`.
- **Siguiente tarea exacta:** en el PC, carpeta en disco externo y de red con archivos grandes; decidir si `editar-imagen`/IA aceptan la entrada.

### T40 · 2026-12-04 · GENJUTSU: manejadores de las etapas 10 «fragmentos» y 11 «continuidad»; avisos del modo de máscaras y movimiento
- **Objetivo:** preparar las etapas 10 y 11 (contratos, conexión con motores, entradas, salidas, errores, recuperación) sin GPU; informar claramente de las limitaciones del modo de máscaras y movimiento (decisión del usuario).
- **Archivos:** nuevos `lib/lab/etapas/{fragmentos-contrato,manejadores-fragmentos}.ts`, `lib/lab/motores/adaptadores/fragmentos.ts` (`motorFragmentosDesdeEjecutor` para ComfyUI/LightX2V), `lib/lab/genjutsu/anatomia/avisos.ts`, `test/lab/etapas-10-11.test.ts` (9), `test/lab/anatomia-avisos.test.ts` (2); modificados `lib/lab/etapas/ejecutar.ts` (`ctx.conservar`: archivos parciales anotados con sha256 que sobreviven a fallo, bloqueo o cancelación), `lib/lab/etapas/manejadores-ffmpeg.ts` (cabecera), `lib/lab/genjutsu/etapas.ts` (`avisosAnatomia`), `lib/lab/motores/adaptadores/index.ts`, `lib/lab/app/ejecutores/genjutsu-etapas.ts` (`deps.motorFragmentos`, `aviso-anatomia.json`), `lib/lab/app/paginas/genjutsu.ts`, `lib/lab/app/estatico/genjutsu.{js,css}`.
- **Etapa 10:** `planLongVideo` (regla 4k+1, solape solo si la escena continúa); último fotograma del anterior y fotogramas de solape extraídos con ffmpeg y pasados al motor; cada fragmento validado con ffprobe (fotogramas, fps y tamaño exactos) y escrito `.tmp` → renombrado; `fragmentos.json` v1 compatible con la 13; reanudación por fragmento si coinciden el hash de parámetros y el sha256 real; sin motor o con bloqueo → «bloqueada» con motivo, sin archivos.
- **Etapa 11:** costuras (SSIM y salto de luma), plan de color, recortes y fotogramas esperados → `continuidad.json` y `referencias_cont.png`; no modifica fragmentos (la 13 aplica).
- **Avisos:** ave/serpentiforme sin mapeo válido y «otro» → aviso en español (qué se controla, qué no, calidad esperada sin validar, alternativa; «otros ajustes de menor calidad: ninguno») en la pantalla, `etapas.json` y `aviso-anatomia.json`; nunca esqueleto humano.
- **Pruebas:** coordinador: 69/69 (etapas 10-11, anatomía, genjutsu-etapas, app-genjutsu-etapas, union-etapa13, etapas-ejecutar); agente: 168/168 en la batería de GENJUTSU. Pipeline 10 → 11 → 13 → 16 completo con motor falso y ffmpeg real; la 11 predice exactamente los fotogramas medidos por la 13.
- **Estado real:** ffmpeg, manifiesto y HTTP verificados realmente; el motor de vídeo está simulado. **Pendiente para Codex (GPU):** plantilla ComfyUI `fragmento` y/o tarea LightX2V `fragmento` que lean `artefactos.parametros`, `movimiento`, `imagen_inicial`, `ultimo_fotograma_anterior`; instanciar el motor real y pasarlo como `motorFragmentos` desde `video.ts`; manejadores reales 2–9; medir fotogramas exactos y umbrales de costura con Wan; validar la calidad real del modo flujo.
- **Commit:** ver `git log --grep "T40"`.

### T41 · 2026-12-04 · Editor visual de nodos: rehacer, gestos táctiles, selección múltiple, duplicar, autoguardado y adaptación
- **Archivos:** `lib/lab/app/estatico/nodos.{js,css}`, nuevo `test/lab/editor-nodos-gestos.test.ts`, capturas `docs/lab/app/capturas/editor-nodos-{pc,tablet,telefono}.jpg`; `test/lab/editor-nodos-navegador.test.ts` con 2 ajustes que no rebajan nada (apaga el autoguardado en la prueba del guardado manual, que tiene la suya; abre la paleta, ahora hoja inferior en teléfono). Servidor sin cambios.
- **Funciones:** rehacer (Ctrl+Y / Ctrl+Shift+Z); pellizco con dos punteros centrado en el punto medio y desplazamiento con un dedo (`touch-action: none` solo en el lienzo); selección múltiple (Mayús/Ctrl+clic, rectángulo, modo «Seleccionar» táctil) con mover, borrar y duplicar en grupo; duplicar (Ctrl+D) con ids nuevos y conexiones internas sin ocupar entradas; autoguardado a los 2 s solo sin errores duros (409 detiene y avisa, 422 conserva el borrador, sin bucles), indicador de estado, borrador local por flujo y versión con restaurar/descartar explícito, desactivable; panel plegable y hojas inferiores bajo 720 px, objetivos ≥ 44 px.
- **Pruebas:** coordinador y agente: editor-nodos-* + motion-flujo-edicion + motion-flujos-pantalla en verde (26/26 del agente). Chromium real en 1366×768, 1024×768 táctil y 390×844.
- **Estado real:** verificado en Chromium; gestos táctiles verificados mediante simulación (CDP sintético, sin dispositivo físico); Safari/Firefox sin probar.
- **Commit:** ver `git log --grep "T41"`.

### T42 · 2026-12-04 · Gestor de descargas único para toda la aplicación
- **Objetivo (decisión del usuario):** un único gestor centralizado que reúna `DownloadManager` (original) y el gestor del laboratorio sin duplicar descargas, colas, registros, archivos ni recursos.
- **Archivos:** nuevos `lib/descargas/nucleo.ts` (motor único), `lib/descargas/global.ts` (singleton `globalThis[Symbol.for("nexusjutsu.descargas")]`, estado en `<dataDir>/db/descargas.json`, límite 2 o `NEXUSJUTSU_DESCARGAS_CONCURRENTES`), `test/descargas-unificado.test.ts` (7); modificados `lib/models/{downloader,context,env,state}.ts`, `lib/lab/modelos/gestor-descargas.ts`, `lib/lab/app/paginas/modelos.ts`, `MAPA_PROYECTO.md`. Rutas `app/api/**` sin cambios.
- **Diseño:** una cola FIFO, un límite de concurrencia, reservas por destino/URL/SHA-256 (el mismo destino = una sola transferencia; el catálogo se une a la del laboratorio o la respeta si espera consentimiento), un almacén persistente con secciones `modelos` y `laboratorio` (escritura atómica con fusión; migra `downloads.json` y `descargas-modelos.json`), Range/If-Range, SHA-256 en streaming, cuarentena, espacio, reintentos, cerrojo `<destino>.lock` entre procesos, token de Hugging Face solo a sus hosts en cada salto (nunca en HEAD, vistas, errores ni estado). `DownloadManager` y el gestor del laboratorio son fachadas que conservan API y mensajes. Nunca se sobrescribe un archivo final (enlace duro que falla si existe); **los LoRA se conservan** (`repair` no borra ni sustituye nada en `loras`; un LoRA con hash distinto se marca, no se mueve). `alTerminar` lanza el escaneo de la biblioteca (archivo registrado en «recursos»).
- **Pruebas:** agente: `npm test` 409/409 (402 + 7), laboratorio de descargas/modelos/multidisco/buscador 146 sin fallos, `npm run build` OK; la prueba FIFO existente pasada 15 veces sin fallo tras corregir el diseño (no se modificó). Misma descarga por las dos vías → 1 GET y 1 archivo; límite 2 respetado con 4 descargas mixtas; reanudación con un solo registro; token ausente de vistas y errores.
- **Limitaciones:** sin Hugging Face real ni Windows (enlace duro y `process.kill(pid,0)` sin probar en Windows); si la app Next y el laboratorio son procesos distintos, cola y límite son por proceso (entre procesos protegen el cerrojo y la fusión del almacén); límite de producción del catálogo pasa de 1 a 2.
- **Estado real:** verificado realmente con servidor HTTP local; sin validación con red externa.
- **Commit:** ver `git log --grep "T42"`.
- **Siguiente tarea exacta:** en el PC, descargar un modelo pequeño del catálogo y el mismo desde el buscador a la vez y comprobar una sola transferencia.

### T43 · 2026-12-04 · Asistente IA completo: adjuntos múltiples y análisis local (mismo asistente para chat completo y flotante)
- **Objetivo:** encargo «Asistente IA completo y flotante»: conservar el chat completo y todas sus funciones, adjuntos de todos los formatos, análisis solo con herramientas locales detectadas, contexto de Nexusjutsu, confirmación antes de modificar nada, privacidad y coordinación de recursos.
- **Archivos:** nuevos `lib/lab/asistente/{formatos,adjuntos}.ts`, `lib/lab/asistente/analisis/{zip,herramientas,vision,medios,documentos,texto,arbitro,index,tipos}.ts`, `lib/lab/app/paginas/{asistente-api,asistente-comun}.ts`, `test/lab/{asistente-adjuntos,asistente-api}.test.ts` (13 + 9), `test/lab/asistente-ayudas.ts`; modificados `lib/lab/app/paginas/{prompts,index}.ts`, `lib/lab/prompts/{asistente,conversaciones,seguridad}.ts`, `lib/lab/app/estatico/prompts.{js,css}`, `docs/lab/asistente/CONTRATO_CHAT.md` (ampliaciones), `test/lab/app-prompts.test.ts` (la prueba de cancelar comprobaba que cerrar la conexión cancelaba el turno; ahora el turno sobrevive a la desconexión por decisión de diseño y se cancela con `POST /api/prompts/:id/cancelar`: misma comprobación —mensaje «incompleto» y corte visto por el modelo— por la nueva vía). El coordinador sustituyó en `asistente-adjuntos.test.ts` una espera fija de 300 ms por `esperarCondicion` (fallaba bajo carga; misma aserción).
- **Capacidades y con qué se probaron:** firma/extensión/límites (real; `.png` con `.exe` → 415); ZIP en memoria con `inflateRaw` acotado, `../` y bomba de 120 MB rechazados (real); imagen y fotogramas con visión de Ollama solo si un modelo tiene capacidad `vision` (Ollama falso; sin visión → «no-disponible», nada inventado); vídeo con ffprobe y escenas de ffmpeg (real); audio con ffprobe (real) y transcripción solo con `whisper-cli`/`whisper` (simulado); PDF con `pdftotext` (real); docx/xlsx desde el ZIP (real); `.doc`/`.xls` → no-disponible; workflows de ComfyUI con dependencias y modelos/LoRA faltantes (esquema de prueba); árbitro real: con generación activa el análisis espera sin cargar modelo y nunca interrumpe; aislamiento por usuario (otro usuario y administración → 404); borrar usuario o conversación borra adjuntos. Herramienta de solo lectura `trabajosRecientes` para interpretar errores. Lo que modifica algo sigue pasando por borrador con confirmación.
- **Pruebas:** coordinador: asistente-*, app-prompts, prompts-*, chat flotante, app-navegador, app-nucleo, app-plantillas: 84 en verde tras la corrección (13/13 tres veces seguidas); agente: 153/153.
- **Pendiente en el PC:** modelo de visión real de Ollama (`/api/show` y `/api/chat` leídos de la documentación), `whisper-cli` con modelo ggml (`NEXUS_WHISPER_MODELO`), `pdftotext` y ffmpeg en Windows, análisis junto a una generación real de ComfyUI, varias imágenes por petición; prueba de navegador del chat completo con adjuntos.
- **Estado real:** verificado realmente con HTTP y herramientas reales donde existen; visión y transcripción verificadas solo mediante simulación.
- **Commit:** ver `git log --grep "T43"`.

### T44 · 2026-12-04 · Chat flotante del asistente en todas las pantallas
- **Archivos:** nuevos `lib/lab/app/estatico/chat-flotante.{js,css}`, `test/lab/chat-flotante-navegador.test.ts`, capturas `docs/lab/app/capturas/chat-flotante-{pc,telefono}.jpg`; `lib/lab/app/nucleo/plantilla.ts` (solo con sesión: CSS, JS y `<aside id="nx-chat" data-usuario data-activa data-titulo>`; no en `/entrar`).
- **Funciones:** burbuja con indicador de respuesta y contador de nuevos; ampliar, minimizar (también Escape), cerrar y redimensionar con límites recordados; «Abrir en pantalla completa» a la misma conversación; selector y «Nueva conversación»; estado por usuario entre páginas (conversación, borrador, adjuntos) y recuperación de respuestas en curso por sondeo sin duplicar el turno (el turno ahora sigue en el servidor al navegar, T43); envío SSE con `textContent`; borradores solo enlazados al chat completo para confirmar; adjuntos múltiples (selector, arrastrar, pegar, progreso de subida y de análisis, retirar); `contexto` con pantalla y ruta; aviso si el asistente no está disponible; teléfono a pantalla completa con safe-area y objetivos ≥ 44 px. Mismo motor, historial y conversaciones que el chat completo, que conserva su entrada en el menú.
- **Pruebas:** Chromium real con servidor real y Ollama falso: 1/1 (6 pantallas, streaming, navegación con respuesta en curso → una sola llamada al modelo, adjuntos, teléfono y tablet sin desbordamiento, cero errores de consola) y `app-navegador` en verde con el chat insertado en todas las pantallas.
- **Limitaciones:** sin modelo real ni dispositivo físico; Safari/Firefox sin probar; el flotante no tiene botón «Detener» (se detiene desde el chat completo); dos pestañas comparten estado sin sincronización en vivo.
- **Estado real:** verificado realmente en Chromium; con modelos reales pendiente (PC).
- **Commit:** ver `git log --grep "T44"`.

### T45 · 2026-12-04 · Intermitencia de `descargas-gestor` tras la unificación: causa real en la prueba
- **Síntoma:** batería completa 1303/1307 con 1 fallo intermitente («progreso medido…»); al repetir, también «persistencia tras reinicio…». Reproducido: 4 fallos en 15 ejecuciones.
- **Causa raíz:** el núcleo marca «completada» en memoria, después guarda en disco y después llama a `alTerminar`; dos pruebas comprobaban el aviso y el estado en disco justo al ver «completada» en memoria. El código de descargas es correcto (cada prueba tiene su carpeta y su gestor; sin estado compartido).
- **Corrección:** `test/lab/descargas-gestor.test.ts` espera por condición (`esperarCondicion`) a que llegue el aviso y a que un gestor nuevo lea «completada» desde disco; mismas aserciones.
- **Pruebas:** 0 fallos en 15/15 seguidas y en 5/5 con 4 procesos de CPU al 100 %; `descargas-unificado` + `models-downloader` 24/24 tres veces.
- **Riesgo menor documentado:** durante milisegundos «completada» es visible antes de persistirse; si el proceso muriese justo entonces, al reiniciar se reanudaría con Range sin pérdida.
- **Commit:** ver `git log --grep "T45"`.

### T46 · 2026-12-04 · Gestor global de recursos: registro de motores, carga bajo demanda e inactividad
- **Objetivo (prioritario para el usuario):** ampliar el árbitro existente para coordinar todos los motores sin crear otro sistema.
- **Archivos:** nuevos `lib/lab/recursos/{motores,inactividad,vigilancia}.ts` (`GestorRecursos extends Arbitro`), `lib/lab/motores/registro-gestor.ts`, `test/lab/gestor-recursos.test.ts` (17), `test/lab/gestor-recursos-app.test.ts` (7), `docs/lab/recursos/CONTRATO_GESTOR.md`; modificados `lib/lab/recursos/arbitro.ts` (`tipo`, `fijarMaxPesados`, `colaEspera`, `concesionesActivas`, `antesDePesado`, `bloquearPesados`), `lib/lab/app/nucleo/trabajos.ts`, `lib/lab/app/servicios.ts` (`s.gestorRecursos`, vigilancia en `arrancar()`/`detener()`), `docs/lab/MAPA_TRABAJO_NUBE.md`, `docs/lab/arquitectura/CONEXIONES.md`.
- **Funciones:** cada motor (id, clase pesado-gpu/ligero-gpu/cpu, memoria estimada, `cargar`, `liberar` = sacar de RAM/VRAM o cerrar el motor gestionado, **nunca borrar archivos**, `ocupado`, inactividad propia); carga solo al conceder; reutilización si sigue cargado; liberación por inactividad (3 min por defecto, global y por motor, persistida en `ajustes`/`gestor-recursos`), al empezar un pesado y manual; nunca con operación activa; un pesado a la vez por defecto (hasta 4 configurable); externos por `nvidia-smi --query-compute-apps` sin cerrarlos (`null` sin dato); márgenes RAM/VRAM; vigilancia con latido y tope por operación → «bloqueado», parada amable solo del motor propio, trabajo recuperable; OOM pasa por `gestor.liberar("comfyui")`; `disponibilidadPara(tipo)` para el asistente; `bloquearPesados(motivo)` para la temperatura.
- **Pruebas:** coordinador: 138/138 junto a T47 (gestor, sensores, perfiles, limpieza, panel, recursos-*, cola-*, app-sistema, controles-conectados); agente: `npm test` 409/409; ejemplo del usuario asistente → imagen → vídeo → liberación progresiva verificado con motores falsos; navegar 11 pantallas con el servidor real → 0 cargas.
- **Cambios de conducta:** ComfyUI se libera también por inactividad (POST /free a los 3 min); visión, embeddings, Whisper y Remotion aún no se registran como motores propios (pendiente).
- **Estado real:** verificado mediante simulación (motores falsos) y servidor real; **requiere Windows/GPU:** nvidia-smi real, cierre real de ComfyUI/LightX2V (el `descargar()` de LightX2V no hace nada hoy), memoria realmente liberada, cifras estimadas por motor.
- **Commit:** ver `git log --grep "T46"`.

### T47 · 2026-12-04 · Supervisión de temperatura y recursos, perfil del hardware, panel /recursos y limpieza segura
- **Archivos:** nuevos `lib/lab/recursos/{sensores,historial-rendimiento}.ts`, `lib/lab/mantenimiento/limpieza.ts`, `lib/lab/app/paginas/recursos-panel.ts`, `lib/lab/app/estatico/recursos.{css,js}`, `test/lab/{sensores,perfiles-hardware,limpieza,panel-recursos,panel-recursos-navegador}.test.ts`; modificados `lib/lab/recursos/perfiles.ts` (`perfilHardware`, `resolverConPerfilHardware`, `proyeccionAmpliacion`, `reservaSistemaMB`) y `lib/lab/app/paginas/sistema.ts`.
- **Supervisión:** GPU (nvidia-smi: temperatura, uso, VRAM, potencia, procesos), CPU (hwmon/thermal_zone en Linux; Windows «sin sensor»), RAM, carga, espacio por ubicación, errores de memoria y motores bloqueados; cada medida con `fuente` o `null`. Umbrales por validar: aviso 83 °C, bloqueo de pesados nuevos 88 °C, reanudar < 80 °C; sin tocar BIOS, voltajes ni relojes.
- **Perfil adaptativo (desde lo detectado):** 32 GB → reserva Windows 6 GB, ≈25 GB para modelos, offloading ≤ 18,8 GB, caché ≈3,1 GB; 64 GB → ≈54,3 GB, offloading ≤ 40,7 GB, caché ≈6,8 GB; sin `precisionAceptada` nunca cuantiza.
- **Panel `/recursos` (reutilizado):** motores con RAM/VRAM, último uso y liberación prevista, cola con tiempo estimado (mediana del historial), reservas, temperaturas, historial con gráficas, perfil; «Liberar» y «Liberar todo lo inactivo» solo administración + CSRF y solo para motores cargados sin trabajos; inactividad global y por motor en `/configuracion`.
- **Limpieza:** desactivada por defecto, antigüedad mínima 24 h, vista previa con tamaños y confirmación por huella; solo temporales, cachés, trabajos fallidos/cancelados y `.part` huérfanos; lee el almacén único de descargas (y los antiguos) y respeta `.lock`; nunca borra modelos, LoRA, personajes, proyectos, generaciones aprobadas, archivos personales, memoria ni adjuntos; no sigue enlaces; omite ubicaciones desconectadas.
- **Pruebas:** 138/138 (ver T46); Chromium a 1440 y 390×844 sin desbordamiento; sin JS se ve el estado.
- **Estado real:** verificado mediante simulación (nvidia-smi y gestor) y con árbol real en Linux; **requiere el PC:** sensores reales del 7800X3D y la RTX 5070 Ti, temperatura de CPU en Windows, umbrales y cifras del perfil, OneDrive/antivirus/SSD externo real.
- **Commit:** ver `git log --grep "T47"`.

### T48 · 2026-12-04 · Estilo «Doodle 2D» dentro de Historias animadas (SVG + ffmpeg/librsvg o Remotion)
- **Objetivo:** estilo de dibujo plano 2D dentro de «Historias animadas» (no es un módulo nuevo; mismo trabajo `motion-historias`).
- **Archivos:** nuevos `lib/lab/motion/herramientas/{doodle,doodle-dibujo}.ts`, `remotion/src/HistoriaDoodle.tsx`, `test/lab/motion-doodle.test.ts` (13), `docs/lab/motion/doodle-muestra.png`, capturas `docs/lab/app/capturas/motion-doodle-{pc,telefono}.jpg`; modificados `lib/lab/motion/herramientas/index.ts`, `lib/lab/motion/remotion/{props,enrutador}.ts` (`motorDoodle`), `remotion/src/{Raiz,tipos}.tsx/ts`, `remotion/README.md`, `lib/lab/app/ejecutores/motion.ts` (`estilo: "doodle"`), `lib/lab/app/paginas/motion.ts`, `lib/lab/app/estatico/motion.{js,css}`.
- **Funciones:** un único SVG por fotograma (mismo dibujo en ffmpeg y Remotion); personaje paramétrico (5 peinados, 3 accesorios, 4 pieles, 5 colores de pelo, 9 expresiones, parpadeo y boca al hablar); acciones (entrar, saltar, caminar, saludar, temblar, quieto) y efectos (corazón, sudor, exclamación, interrogación, ira); 6 fondos; rótulo y globos (habla/piensa/grita) con texto progresivo; plantillas humor/romance/cotidiano de 5 escenas (1–12); guion `Ana (alegre, saltar, izquierda, corazon): texto`; «Ver fotograma» con el SVG real. Motor `auto` → Remotion si existe, si no ffmpeg declarándolo; `remotion` sin Remotion falla con motivo; ffmpeg sin librsvg falla con motivo. Textos escapados, colores en lista blanca, límites de longitud y número.
- **Pruebas:** coordinador: `motion-*`, `remotion-*`, `app-motion`, `eliminar-usuario-motion` 106/106; agente: `motion-doodle` 13/13 con render real (540×960 y 960×540, 12 fps, audio, ~31 s por plantilla, fotogramas no vacíos medidos) y Remotion real; `tsc` sin errores.
- **Estado real:** verificado realmente en Linux (render medido). **Pendiente:** validación artística del usuario; Windows (ffmpeg «full» con librsvg o Remotion); 1080p; voces (TTS pendiente como el resto de Historias).
- **Commit:** ver `git log --grep "T48"`.

### T49 · 2026-12-04 · Asistente que mejora con el uso: memoria por usuario, experiencias medidas, RAG local, herramientas/skills y espera de recursos
- **Objetivo:** que el asistente (Qwen 3.5 9B por defecto, `qwen3.5:9b`) aprenda del uso **sin reentrenar ni tocar pesos**, y no compita por la GPU.
- **Archivos:** nuevos `lib/lab/asistente/{memoria/memoria,experiencias/experiencias,conocimiento/{texto,fragmentar,embeddings,indice},skills,recomendar,recursos-gpu,analisis/leer}.ts`, `lib/lab/app/paginas/asistente-memoria.ts`, `docs/lab/asistente/ARQUITECTURA_MEMORIA.md`, pruebas `test/lab/asistente-{memoria(6),experiencias(4),conocimiento(7),herramientas(10),espera-navegador(1, Chromium)}.test.ts` + `asistente-ayudas-memoria.ts`; modificados `lib/lab/asistente/{ollama,analisis/texto,analisis/medios}.ts`, `lib/lab/prompts/{seguridad,asistente}.ts`, `lib/lab/app/paginas/{prompts,asistente-api,asistente-comun}.ts`, `lib/lab/app/estatico/{prompts.js,prompts.css,chat-flotante.js}`, `CONTRATO_CHAT.md`, `CONEXIONES.md`, `MAPA_TRABAJO_NUBE.md`. Coordinador: `lib/lab/app/servicios.ts` (la baja de usuario borra memoria y experiencias directamente; se retira el envoltorio provisional) y `lib/lab/recursos/motores.ts` (antes de un pesado se libera primero lo preventivo —el asistente— y luego los demás pesados: restablece el orden histórico que esperaba `asistente-ollama` nº 9).
- **Funciones:** memoria por usuario (tipo, origen, `confirmado`/`supuesto`, activa/desactivada, fechas) visible, editable, borrable y desactivable en `/creacion-prompts/memoria` y `/api/asistente/memoria/*` (lo ajeno → 404 también para administración); el asistente solo **propone** recuerdos (supuestos y desactivados, máx. 20 pendientes) y nunca si hay adjuntos en el turno o el historial; experiencias medidas por trabajo terminado (motor, modelo/LoRA, parámetros, duración, error, calidad, solución medida; consumo «No medido»); conocimiento sobre los documentos del repo con BM25 en español + embeddings de Ollama **solo si ya están instalados** (fusión RRF; nunca descarga), reindexado incremental por hash; herramientas `buscarConocimiento`, `buscarMemoria`, `experienciasSimilares`, `recomendarModelos`, `consultarSkill`, `proponerRecuerdo` (esquemas estrictos) y 7 skills; adjuntos y fragmentos recuperados = dato no confiable (prueba de inyección: borrador solo pendiente, herramientas rechazadas, memoria y cola vacías); antes de cada turno `disponibilidadPara` del gestor: responde sin GPU (`num_gpu: 0`), espera hasta 45 s mostrando «Esperando recursos…» (SSE `esperando-recursos`) o termina con `recursos-ocupados`; nunca interrumpe una generación. Archivos grandes por trozos (CSV ~20 MB probado). Almacén JSON atómico (no `node:sqlite`, experimental en Node 22; justificado en ARQUITECTURA_MEMORIA.md).
- **Pruebas:** coordinador: `asistente-*`, `prompts*`, `app-prompts*`, `chat-flotante-navegador`, `sistema-asistente*`, `eliminar-usuario*` 125/126 en una pasada conjunta (1 fallo puntual en `asistente-experiencias` «fallido → reintento», no reproducido en 11 ejecuciones más, 8 de ellas en paralelo; queda vigilado); `asistente-ollama` + `gestor-recursos*` 35/35; `tsc` limpio. RAG real con los documentos del repo (solo BM25): 46 archivos, ~890 fragmentos, ~73 ms indexado completo, ~14 ms sin cambios.
- **Estado real:** verificado mediante simulación (Ollama falso; HTTP, disco y Chromium reales). **Requiere el PC:** embeddings reales (BGE-M3/nomic) frente a BM25, tool calling real de Qwen 3.5 9B, modelo ligero en CPU (latencia/calidad), visión y Whisper reales, espera con ComfyUI generando, VRAM real de embeddings (BGE-M3 ≈1,1–1,2 GB fp16, estimado). Reranker solo evaluado (no usado). Lista para Codex: ARQUITECTURA_MEMORIA.md §10.
- **Commit:** ver `git log --grep "T49"`.

### T50 · 2026-12-04 · Demostración visual, auditoría del estado real, chat flotante sin falso 404 y batería completa
- **Objetivo:** puntos 17, 18 y 20 del encargo: demostración navegable, auditoría clasificada y documentación al día.
- **Archivos:** nuevos `scripts/demo/recorrido.ts` (recorrido reproducible en Chromium real con datos ficticios temporales, solo 127.0.0.1), `docs/lab/demo/{DEMO.md,indice.json,recorrido.mp4,capturas/*.jpg}` (39 capturas: 32 PC 1440×900, 7 teléfono 390×844; vídeo de ~65 s; 5,6 MB en total), `docs/lab/cierre/AUDITORIA_ESTADO_REAL.md`; modificados `lib/lab/app/estatico/chat-flotante.js` (las subpantallas `/creacion-prompts/{memoria,herramientas}` ya no se guardan como conversación activa: provocaban un 404 en la pantalla siguiente), `GUIA_DEFINITIVA_CODEX.md` (pasos 30–35), `COBERTURA_PLAN.md`, `PLAN_MAESTRO_NUBE.md`, `REGLAS_AGENTES.md` (reglas 26–29), `MAPA_TRABAJO_NUBE.md`, `MAPA_PROYECTO.md`, `RELEVO.md`.
- **Demostración:** 30 pantallas + chat flotante abierto/minimizado; todas HTTP 200, 0 desbordamientos, 0 errores de consola en la ejecución final. Lo que no hay en la nube se muestra con su estado real: asistente «no disponible» sin modelo, ComfyUI/GPU «Pendiente», sin lectura de GPU. Datos sembrados: conversación, flujo de 12 nodos, una animación creativa renderizada de verdad con ffmpeg y una regla de carpeta vigilada. Diagrama Mermaid de motores y generación leído del código en `DEMO.md`.
- **Auditoría:** GENJUTSU tiene 16 etapas. En la app solo corren de verdad la 1 y la 6. La 11, la 13 y la 16 son reales en prueba, pero en la app quedan bloqueadas en cadena porque `video.ts` no pasa `motorFragmentos` a la 10. Las etapas 2–5, 7–9 y 12 no tienen manejador; la 14 y la 15 tienen un adaptador sin conectar. Ninguna ejecución de extremo a extremo.
- **Pruebas:** batería completa: `test/lab` **1393/1396** (3 omitidas: buscador en vivo), `npm test` **409/409** (incluye `tsc`), `npm run build` correcto. Tras la corrección del flotante: `chat-flotante-navegador` y `asistente-espera-navegador` 2/2.
- **Estado real:** pantallas y demo verificadas realmente en Linux (Chromium); motores de IA, GPU y Windows pendientes (guía Codex, pasos 26–35).
- **Commit:** ver `git log --grep "T50"`.
- **Siguiente tarea exacta:** en el PC (Codex), `GUIA_DEFINITIVA_CODEX.md` desde el paso 1; las nuevas validaciones son los pasos 30–35.

### T51 · 2026-12-04 · Modelos de imagen por arquitectura, componentes separados, validador de grafos y catálogo de motores/nodos
- **Objetivo:** encargo «Cierre definitivo…», punto 7. Usar Z-Image, FLUX.1, FLUX.2 Klein, Qwen-Image/Edit, SDXL y SD1.5 sin conectar nada a mano y sin mezclar arquitecturas.
- **Archivos nuevos:**
  - `lib/lab/modelos/firmas-familias.ts`: familias reconocidas por claves y formas de tensores, según ComfyUI `d57b9d0` y el mapa GGUF de ComfyUI-GGUF `6ea2651`.
  - `lib/lab/workflows/plantillas-imagen.ts`: grafo por arquitectura con cargadores separados.
  - `lib/lab/seleccion/componentes-imagen.ts`: text encoder y VAE desde la biblioteca multicarpeta; compatibilidad LoRA↔base.
  - `lib/lab/motores/validar-workflow.ts`: `validarGrafoAntesDeEnviar` contra `/object_info`.
  - `test/lab/fixtures/object-info/comfyui-d57b9d0-imagen.json`.
  - Pruebas `imagen-arquitecturas` (28), `firmas-familias`, `validar-workflow` y `lightx2v-api`.
  - `docs/lab/motores/CATALOGO_MOTORES_NODOS.md`.
- **Archivos modificados:**
  - `lib/lab/edicion/imagen-arquitectura.ts` (aditivo: zimage, flux2, qwen-image, qwen-image-edit).
  - `lib/lab/app/ejecutores/imagen.ts`: el grafo sd15/sdxl queda idéntico, con prueba de regresión.
  - `lib/lab/workflows/validar.ts`.
  - `lib/lab/motores/lightx2v-cliente.ts`: rutas y flags contrastados con ModelTC/LightX2V `0e5e721`.
- **Reglas:**
  - Si falta el encoder: bloqueada con «falta el text encoder X»; nunca se sustituye por otro de otra familia.
  - LoRA de otra arquitectura: rechazada; el archivo nunca se modifica.
  - Sin plantilla verificada: bloqueada con «arquitectura sin plantilla verificada». Afecta a la edición de Klein, al inpaint con las arquitecturas nuevas, a FLUX.2 en GGUF y a SD3.
- **Pruebas:**
  - Agente: 257/257 en las suites afectadas.
  - Coordinador: 59/59 (nuevas + `app-imagen*`).
- **Estado real:** verificado mediante simulación con un `/object_info` falso hecho a partir de los `INPUT_TYPES` reales.
- **Requiere el PC:**
  - `/object_info` real de su ComfyUI.
  - Una generación por arquitectura.
  - Pasos de Klein destilado y FLUX.1 schnell, y resoluciones de Qwen-Image.
  - LightX2V real.
  - Pasos 1–8 de la sección «PC» del catálogo.
- **Commit:** ver `git log --grep "T51"`.

### T52 · 2026-12-04 · Secuencia cinematográfica: «Unir imágenes y crear video» (montaje real con ffmpeg o Remotion)
- **Archivos nuevos:**
  - `lib/lab/secuencia/montaje/{tipos,plan,ritmo,movimiento,ffmpeg}.ts`
  - `lib/lab/app/ejecutores/secuencia-montaje.ts`: trabajo `secuencia-video`.
  - `remotion/src/SecuenciaFotos.tsx`
  - `test/lab/secuencia-montaje.test.ts` (22 pruebas)
  - `docs/lab/secuencia/MONTAJE.md`
- **Archivos modificados (solo añadidos):**
  - `lib/lab/motion/remotion/{enrutador,props}.ts`: `motorSecuencia` y las props de `SecuenciaFotos`.
  - `remotion/src/{Raiz.tsx,tipos.ts}` y `remotion/README.md`.
- **API:** `validarPlanMontaje` / `exigirPlanMontaje` (estrictos) y `ejecutoresSecuenciaMontaje(c, deps?)`. La documentación está en `MONTAJE.md`.
- **Funciones:**
  - Duración por escena, general o total (reparto proporcional), con fotogramas enteros.
  - Transiciones: corte, fundido y fundido a negro.
  - Movimiento: zoom, paneo horizontal y vertical, y «parallax», que es un zoom diferencial declarado porque no hay capa de primer plano.
  - Color uniforme medido.
  - Audio subido con recorte, volumen y fundidos; cortes al ritmo detectado (tempo `null` si no lo hay).
  - Narración como archivo subido; no hay TTS y queda declarado.
  - Subtítulos con libass; si falta, el trabajo falla con el motivo.
  - Vista previa a 360p, resoluciones 720p/1080p/4K, aspectos 16:9, 9:16 y 1:1, y 24/25/30/60 fps.
  - Motor: con `auto`, Remotion si está y, si no, ffmpeg declarado; con `remotion`, si falta, falla con el motivo.
  - Cancelable. Las secuencias ajenas no se encuentran.
- **Pruebas:** `node --test --experimental-strip-types test/lab/secuencia-montaje.test.ts` → 22/22 (todas reales: ffmpeg 6.1.1 y Remotion/Chromium):
  - Agente: 22/22 más 89 relacionadas.
  - Medido:
    - duración ±0,1 s;
    - fundidos por luminancia;
    - audio 0,50±0,06 con volumen 0,5;
    - 120 BPM detectados ±1,5, con cortes en múltiplos de 0,5 s ±1 fotograma;
    - desviación de luminancia < 40 % con color uniforme;
    - render de 7 escenas: 720p en 5,2 s, 1080p en 11,3 s y 4K en 37,2 s (CPU).
- **Estado real:** verificado realmente en Linux.
- **Requiere Windows:** ffmpeg «full» (libass, fontconfig, librsvg), fuentes, 4K, rutas con tildes y Remotion con Chrome o Edge.
- **Registro en la cola:** lo hace el bloque S1.
- **Commit:** ver `git log --grep "T52"`.

### T53 · 2026-12-04 · Biblioteca multidisco sin copiar, motor reanudable de auditoría de modelos, clasificación, NO_UTIL_NEXUSJUTSU y consolidación
- **Objetivo:** encargo «Cierre definitivo…», puntos 8–12. Auditar todos los modelos desde sus ubicaciones originales (`D:\lora`, `Downloads\Nexusjutsu`, `Downloads`, `C:\Forge-Neo`…) sin copiarlos y sin borrar nunca nada.
- **Archivos nuevos:**
  - módulo `lib/lab/auditoria-modelos/` (30 archivos);
  - 18 casos en `lib/lab/auditoria-modelos/casos/*.json`;
  - CLI `scripts/auditoria/modelos.mjs`;
  - pruebas `test/lab/auditoria-modelos{,-motor,-no-util}.test.ts` y el ayudante `test/lab/auditoria-modelos-ayuda.ts`;
  - documentación `docs/lab/auditoria/AUDITORIA_MODELOS.md`.
- **Archivos modificados (aditivo):** `lib/lab/modelos/inventario.ts` (`CARPETAS_EXCLUIDAS_DEL_ESCANEO`) y `lib/lab/importador/escanear.ts` (`IGNORAR_DIRS`). Así `NO_UTIL_NEXUSJUTSU` queda fuera de toda detección de modelos.
- **Funciones:**
  - **Inventario de varias ubicaciones** con detección de:
    - incompletos (safetensors con tamaño distinto del declarado en la cabecera, GGUF truncado, `.part`), dañados e inseguros (pickle);
    - duplicados por etapas (tamaño → hash parcial → SHA-256) con caché por ruta, tamaño y fecha;
    - dependencias LoRA→base y base→VAE/encoder;
    - unidades desconectadas y cambios de ubicación por hash, sin volver a descargar.
  - **`extra_model_paths.yaml`** con varias raíces y argumentos para Forge Neo.
  - **Motor de pruebas reanudable** (`resultados.jsonl` + `indice.json`):
    - un fallo no detiene el resto;
    - invalidación por huella (modelo + workflow + versión del motor + configuración);
    - fase rápida y, si aporta, fase de calidad;
    - métricas medidas (tiempos, RAM/VRAM máximas, temperatura), con `null` si no hay sensor;
    - evidencias guardadas y evaluación visual separada de las métricas.
  - **Clasificación en 9 categorías.** «Incompatible» solo después de probar las optimizaciones para 16 GB de VRAM y 32 GB de RAM. Los LoRA de imagen y sus bases siempre se protegen; el tamaño nunca descarta un modelo.
  - **NO_UTIL_NEXUSJUTSU** con subcarpetas 01–05, siempre en la misma unidad que el archivo:
    - mueve con rename; un cambio de unidad cuenta como fallo, nunca se convierte en copia;
    - no mueve nada que tenga dependencias activas;
    - el manifiesto se escribe antes de mover;
    - genera scripts de restauración `.mjs` y `.ps1`.
  - **Consolidación** con control de espacio y SHA-256 antes y después; el original se aparta sin borrarlo y lo que no cabe se queda donde está.
- **Endpoints usados:** ComfyUI y Ollama, verificados en su código oficial.
- **Pruebas:**
  - Agente: 44/44 (tres veces) y 142/142 relacionadas.
  - Coordinador: `auditoria-modelos*` + `importador*`, cifras en la salida del commit.
- **Estado real:** verificado realmente con árboles reales en Linux, incluida la reanudación tras SIGKILL y la restauración idéntica byte a byte. ComfyUI, Ollama y GPU son simulados.
- **Requiere Windows:** pasos 1–7 de `AUDITORIA_MODELOS.md`, incluido `restaurar.ps1`, que no se ejecutó.
- **Limitación:** de ComfyUI solo traen workflow incluido texto→imagen, imagen→imagen y LoRA. El resto se completa en el bloque del ejecutor único.
- **Commit:** ver `git log --grep "T53"`.

### T54 · 2026-12-04 · Secuencia cinematográfica: módulo propio con guía visual, editor de escenas, generación secuencial, «Mejorar secuencia a Ultra» y conexión al montaje
- **Archivos nuevos:**
  - `lib/lab/secuencia/{tipos,almacen,escenas,guia,referencias,mejora,planificar,flujo,puente-montaje}.ts`
  - `lib/lab/app/ejecutores/secuencia.ts` (trabajos `secuencia-imagenes` y `secuencia-mejora`; `secuencia-video` vía T52)
  - `lib/lab/app/paginas/secuencia.ts` y `lib/lab/app/estatico/secuencia.{js,css}`
  - `docs/lab/secuencia/ARQUITECTURA_SECUENCIA.md`
  - pruebas `test/lab/secuencia-{almacen,ejecutores,app}.test.ts` y el ayudante `test/lab/ayudantes/secuencia-fake.ts`
  - capturas `docs/lab/app/capturas/secuencia-*.jpg`
  - del coordinador: `test/lab/eliminar-usuario-secuencias.test.ts`
- **Archivos modificados:**
  - `lib/lab/app/ejecutores/index.ts`, `lib/lab/app/paginas/index.ts`, `lib/lab/app/nucleo/recursos.ts`
  - `lib/lab/interfaz/menu.ts`: entrada entre «Crear imagen» y «Crear video»
  - `lib/lab/app/servicios.ts`: motor por tipo y, por parte del coordinador, la baja de usuario («borrar» elimina sus secuencias; «reasignar» las pasa a la administración sin sobrescribir ninguna existente)
  - `test/lab/app-navegador.test.ts`: la pantalla nueva entra en el recorrido de accesibilidad
- **Funciones:**
  - **Entrada:** ruta propia `/secuencia-cinematografica`; menú en el orden pedido, comprobado por una prueba.
  - **Crear una secuencia:** de 1 a 24 escenas (7 por defecto) con:
    - personajes de la biblioteca;
    - referencias subidas con su rol (personaje, estilo o ambiente);
    - imágenes existentes transformadas al estilo común (img2img);
    - opción de continuar una secuencia anterior.
  - **Guía visual:** 12 bloqueos, LoRA, paleta, iluminación, dirección y semilla derivada por escena.
    - Las referencias usan IP-Adapter solo si existe en el ComfyUI conectado.
    - Lo que no se aplica (Redux, PuLID, InstantID, ControlNet) se declara.
  - **Planificación:** con el asistente local si responde y, si no, por reglas; la fuente se indica siempre.
  - **Editor completo de escenas.** Las aprobadas nunca cambian; se comprueba por sha256.
  - **Generación:** una escena a la vez; cada imagen se guarda al terminar; se puede pausar, reanudar y recuperar tras un corte.
  - **Mejora a Medio o Ultra:** reutiliza los perfiles existentes y conserva la versión original.
  - **Montaje:** la sección «Unir imágenes y crear video» encola `secuencia-video` (T52).
  - **«Animar escena»:** oculto con su motivo, porque «Crear video» no admite todavía una imagen inicial subida.
  - **Mis proyectos:** cada secuencia crea un elemento de proyecto.
- **Pruebas:**
  - Agente: `secuencia-*` 45/45 (23 suyas) y 113/113 relacionadas.
  - Coordinador:
    - `secuencia-*`, `eliminar-usuario*`, menú, `controles-conectados`, `app-navegador`, `app-imagen*`: 72/72;
    - baja de usuario con secuencias: 2/2;
    - `tsc` limpio.
- **Estado real:**
  - Verificado realmente: almacén, aislamiento, HTTP con CSRF, menú y Chromium a 1440, 1024 y 390 px.
  - Verificado mediante simulación (ComfyUI falso): grafos, reanudación, calidad y escenas aprobadas intactas.
  - **Requiere el PC:**
    - ComfyUI real con IP-Adapter y escaladores;
    - calidad visual de los denoise de mejora (Medio 0,25; Ultra 0,30 y 0,20), que son estimados;
    - asistente real.
- **Pendiente:**
  - nodos de secuencia en el editor de Motion (no añadidos para no romper sus 23 plantillas; la página muestra su flujo de 11 etapas);
  - «Animar escena».
- **Commit:** ver `git log --grep "T54"`.

### T55 · 2026-12-04 · Asistente conectado: planificar secuencias, reranker, explicar errores, motores del asistente en el gestor, «Detener» flotante, perfil 32 GB y diagnóstico de dependencias
- **Archivos nuevos:**
  - `lib/lab/prompts/{destinos,secuencia-plan}.ts`
  - `lib/lab/asistente/{explicar-error,diagnostico,uso-motores}.ts` y `lib/lab/asistente/conocimiento/reranker.ts`
  - `lib/lab/motores/registro-asistente.ts`
  - `docs/lab/asistente/MOTORES_ASISTENTE.md`
  - pruebas `test/lab/{asistente-secuencia(8),asistente-reranker(5),registro-asistente(7),asistente-diagnostico(6),chat-flotante-detener(1, Chromium)}.test.ts`
- **Archivos modificados:**
  - `lib/lab/prompts/{borradores,seguridad,asistente}.ts`
  - `lib/lab/app/paginas/{prompts,asistente-comun,asistente-api,recursos-panel}.ts` y `chat-flotante.js`
  - `lib/lab/asistente/{skills,analisis/*,conocimiento/{embeddings,indice}}.ts`
  - `lib/lab/recursos/perfiles.ts`
  - `CONTRATO_CHAT.md`
  - del coordinador: `lib/lab/app/servicios.ts` (`registrarMotoresAsistente`) y `lib/lab/app/paginas/secuencia.ts` (`crearDesdeAsistente`)
- **Funciones:**
  - **`planificarSecuencia`:** propone guía y prompts por escena como borrador con confirmación.
    - Al confirmar se crea la secuencia real, se revalida paleta, bloqueos y semilla, y se abre su editor.
    - Los personajes no se importan del plan: los elige el usuario de su biblioteca.
  - **Destinos con modo «encolar» o «abrir»:** nuevos `motion-historias` y `secuencia-cinematografica`.
    - Corregido: los borradores de crear-imagen y crear-video los rechazaba la validación real.
  - **Reranker opcional:** coseno de embeddings de Ollama sobre el top-k; Ollama no tiene endpoint de reranking (verificado en su código). Si no hay modelo, se declara «sin reranker».
  - **`explicarError`:** fuentes citadas y certeza medida, documentada o supuesta.
  - **Motores del asistente en el gestor:**
    - `vision` pesado-gpu, `embeddings` ligero-gpu, `whisper` cpu o ligero-gpu (con `-ng`, verificado), `remotion` cpu; memoria estimada.
    - Siguen la inactividad global configurada. El coordinador quitó los tiempos propios que contradecían el ajuste del usuario.
  - **Botón «Detener»** en el chat flotante.
  - **Perfil de 32 GB definitivos:** no se planifica ninguna ampliación.
  - **`GET /api/asistente/estado`:** `dependencias[]` con los comandos de Windows como texto, sin ejecutarlos.
- **Pruebas:**
  - Agente: 166/166 relacionadas.
  - Coordinador: asistente, prompts, secuencia-app, registro, chat-flotante, perfiles, panel, sensores, gestor y sistema en verde tras integrar.
  - Ajustes legítimos de pruebas:
    - `gestor-recursos-app`: los motores registrados son ahora 6; se comprueba además que los del asistente siguen la inactividad global y no se cargan solos.
    - `asistente-secuencia` nº 5: ahora la confirmación crea la secuencia real.
- **Estado real:** verificado mediante simulación (Ollama, whisper y ComfyUI falsos). Gestor, cola, HTTP y Chromium reales.
- **Requiere el PC:** Ollama real (`keep_alive:0`, `/api/embed` con bge-m3), whisper-cli con y sin GPU, VRAM real de los 4 motores.
- **Bloqueado:** los nombres de los binarios de whisper.cpp para Windows (no se pudo acceder a sus releases).
- **Commit:** ver `git log --grep "T55"`.

### T56 · 2026-12-04 · GENJUTSU Control completo: las 16 etapas con manejador, plantillas ComfyUI verificadas y etapa 10 conectada en la app
- **Objetivo:** prioridad 1 del encargo «Cierre definitivo…». Cerrar las brechas de `AUDITORIA_ESTADO_REAL.md` §1.
- **Archivos nuevos:**
  - `lib/lab/etapas/{comfy-ejecucion,manejadores-comfy,manejadores-instrucciones}.ts`
  - `lib/lab/motores/adaptadores/fragmento-comfy.ts`
  - `lib/lab/genjutsu/{control-pose,poses}.ts`
  - `lib/lab/genjutsu/workflows/`: `index.ts`, `nodos.ts`, `manifiesto.json` y 9 plantillas
  - pruebas `test/lab/genjutsu-etapas-gpu.test.ts` (10) y `test/lab/pc/genjutsu-real.test.ts` (11, solo con `NX_COMFY_URL`)
  - `docs/lab/genjutsu/ETAPAS_IMPLEMENTACION.md`
- **Archivos modificados:**
  - `lib/lab/app/ejecutores/{comfy,video,genjutsu-etapas}.ts`
  - `lib/lab/genjutsu/etapas.ts`: parámetro `cuadrupedos` en la etapa 3.
  - `lib/lab/motores/adaptadores/comfyui.ts`: nombres verificados de RIFE, FILM y SeedVR2.
  - Del coordinador: `test/lab/cola-motor-liberacion.test.ts`, porque la tabla de motores incluye ahora los tipos de Secuencia (montaje = ffmpeg); el resto sigue siendo ComfyUI.
- **Funciones por etapa:**
  - **En ComfyUI:** etapas 2, 3, 4, 10, 12, 14 y 15. Cada una usa una plantilla versionada que se valida contra el `/object_info` real antes de enviarla.
    - Si falta un nodo o un modelo, o no hay ComfyUI, la etapa queda bloqueada con el motivo exacto. Nada se simula.
    - **2 seguimiento:** SAM2, uno por personaje.
    - **3 pose:** según la anatomía del destino. Humano → DWPose; cuadrúpedo → esqueleto AP-10K (y AnimalPose si el origen es animal); ave, serpentiforme u otro → máscaras y flujo. Nunca un esqueleto humano a un animal.
    - **4 profundidad:** DepthAnything V2. La cámara no se estima porque no hay nodo verificado, y queda declarado.
    - **10 fragmentos:** Wan 2.1 VACE mediante `motorFragmentosDesdeEjecutor`, con continuidad de hasta 4 fotogramas.
    - **12 sincronía labial:** LatentSync.
    - **14 interpolación:** RIFE, solo con multiplicador entero (informado).
    - **15 restauración:** SeedVR2.
  - **En CPU con ffmpeg real (deterministas y reanudables):** 5 máscaras, 8 preparación y 9 vídeo de control para VACE (original fuera de la máscara; esqueleto o flujo dentro).
  - **7 instrucciones:** texto determinista que funciona sin asistente.
  - **En la app:** `video.ts` pasa `comfy` y `motorFragmentos`. La petición acepta `topologiaOrigen`, `puntos`, `interpolar`, `restaurar` y `fpsInterpolado`.
- **Pruebas:**
  - Agente: 10/10 nuevas y 235/235 relacionadas.
  - Batería `test/lab` del agente: 1565/1569. Hubo 1 fallo ajeno, ya corregido por el coordinador.
  - Coordinador: `cola-motor-liberacion`, `genjutsu-etapas-gpu`, `etapas-10-11` y `cableado-etapas` 27/27.
- **Estado real:**
  - **Verificado realmente:** ffmpeg, composición del control (PSNR > 30 fuera de la máscara), cliente y validador, seguimiento, asignación de poses, app de extremo a extremo 1→16 y reanudación.
  - **Mediante simulación:** SAM2, DWPose, AnimalPose, UniMatch, DepthAnything, Wan VACE, LatentSync, RIFE y SeedVR2, con un ComfyUI falso que aplica el esquema leído del código oficial.
- **Requiere el PC:** `ETAPAS_IMPLEMENTACION.md` §5 y `test/lab/pc/genjutsu-real.test.ts`.
- **Límites:**
  - humano→cuadrúpedo «adaptado» (sin reorientar ejes);
  - la profundidad no se usa en VACE v1;
  - un prompt único para todos los fragmentos;
  - referencias en cuadrícula (máximo 6);
  - sin InfiniteTalk.
- **Pendiente en la interfaz:** captura de `puntos` e interruptores para interpolar y restaurar en la pantalla de GENJUTSU.
- **Commit:** ver `git log --grep "T56"`.

### T57 · 2026-12-04 · Ejecutor único de auditoría local para Codex (Bloque R): 17 fases reanudables
- **Objetivo:** un solo comando (`scripts\auditoria\Auditar-Nexusjutsu.ps1` o `npm run auditar`) que ejecuta 17 fases seleccionables y reanudables, con estado persistente, paradas críticas seguras e informe. Codex solo ejecuta y corrige incompatibilidades (ahorro de créditos).
- **Archivos creados:** `scripts/auditoria/{Auditar-Nexusjutsu.ps1,auditar.mjs,generar-workflows.mjs}` · `lib/lab/pruebas-pc/{orquestador,fases-auditoria}.ts` · `lib/lab/auditoria-modelos/generar-casos.ts` + 8 `casos/*.json` (zimage, flux1, flux2, qwen-image, sdxl, sd15, qwen-image-edit, seedvr2) · `test/lab/auditoria-ejecutor.test.ts` · `test/lab/pc/{ayudantes-pc,servicios-falsos}.ts` y `{asistente,imagen-arquitecturas,genjutsu-workflows,secuencia,video,motion,recursos,recuperacion,interfaz}-real.test.ts` · `docs/lab/cierre/{INICIO_RAPIDO_CODEX,INDICE_PROYECTO}.md`.
- **Archivos modificados:** `lib/lab/pruebas-pc/fases.ts` (`EjecutarCmd` con `env`/`eco`; `FetchPC` con método/cabeceras/cuerpo; `faseMotores` dividida en `motorComfy`/`motorLightx2v`/`motorOllama`, mismo comportamiento) · `package.json` (script `auditar`) · `docs/lab/arquitectura/CONEXIONES.md` (3 filas).
- **Funciones y responsabilidades:**
  - `supervisar()`: cerrojo con PID, `progreso.json`, un hijo `--hijo N` por fase e informe.
  - `ejecutarFaseHijo()`: casos con huella sha256, reanudación, archivo PAUSA y paradas críticas.
  - `crearFasesAud()`: define las 17 fases.
  - `generarWorkflows()`: genera `<id>.api.json` por arquitectura.
- **Conexiones:** ps1 → `auditar.mjs` → orquestador → `pruebas-pc/{fases,nucleo}`, `auditoria-modelos/cli` (nunca `--aplicar`), `recursos/sensores` (umbral 88 °C), `test/lab/pc/*`, `scripts/demo/recorrido.ts`.
- **Decisiones técnicas:**
  - Un proceso hijo por fase, para aislamiento y log propio.
  - La huella combina caso, URLs, opciones y git; si cambia, se invalida el resultado.
  - Parada crítica por temperatura, disco, OOM o motor perdido (código 3).
  - La fase 16 solo prepara `COMANDOS_PENDIENTES.txt`, no aplica nada.
  - Códigos de salida: 0 correcto · 1 fallos · 2 argumentos · 3 parada crítica · 4 ya hay otra ejecución.
- **Errores encontrados:** un `node --test` anidado hereda `NODE_TEST_CONTEXT` y cambia de formato. **Solución:** la prueba limpia esa variable (en el PC no ocurre).
- **Pruebas (coordinador):** `auditoria-ejecutor` + `pruebas-pc` + `auditoria-modelos*` → 75/76, 1 omitida (`pwsh`, no existe en Linux). Agente: `test/lab/pc/*` + relacionadas → 73 pasan, 0 fallan, 36 omitidas (sin motores reales). `tsc` limpio.
- **Limitaciones:**
  - Windows, PowerShell, GPU y motores reales sin probar.
  - Nombres de codificadores/VAE por arquitectura, a confirmar en el PC.
  - `casoAplica` no filtra por variante.
- **Estado real:** verificado mediante simulación (supervisor, reanudación, cerrojo y señales reales en Linux; motores falsos). Pendiente de Windows y de GPU.
- **Commit:** «Ejecutor único de auditoría local… (T57)».
- **Siguiente tarea exacta:** en el PC, `scripts\auditoria\Auditar-Nexusjutsu.ps1 -Fases 1,2,3,4`; después las demás fases. En la nube: integrar U1 y U2.

### T58 · 2026-12-04 · GENJUTSU: puntos por personaje, topología, interpolar/restaurar y estado de etapas en pantalla; «Animar escena» en Secuencia (Bloque U1)
- **Objetivo:**
  - Que la pantalla de GENJUTSU envíe lo que el ejecutor ya acepta: `topologiaOrigen`, `puntos`, `interpolar`/`fpsInterpolado` y `restaurar`.
  - Que muestre el estado de las etapas.
  - Habilitar «Animar escena» (imagen → vídeo) desde Secuencia cinematográfica.
- **Archivos creados:** `lib/lab/workflows/plantillas-video.ts` · `test/lab/genjutsu-pantalla-puntos.test.ts` · `test/lab/secuencia-animar.test.ts`.
- **Archivos modificados:** `lib/lab/app/paginas/{genjutsu,secuencia}.ts` · `lib/lab/app/estatico/genjutsu.{js,css}` · `lib/lab/app/ejecutores/video.ts` (solo la entrada `imagenInicial` de `crear-video`) · `docs/lab/secuencia/ARQUITECTURA_SECUENCIA.md` y `docs/lab/genjutsu/ETAPAS_IMPLEMENTACION.md` (secciones añadidas) · `docs/lab/arquitectura/CONEXIONES.md` (2 filas).
- **Funciones y responsabilidades:**
  - **Opciones de GENJUTSU** (`POST /genjutsu-control/:id/opciones` → `Flujo.opciones`):
    - El fotograma 0 se extrae con ffmpeg real y solo lo ve su dueño.
    - Con JS, un clic sobre el fotograma marca el punto; sin JS, se escriben X/Y en %.
    - Validación en servidor: rango, personaje existente, topología con transferencia posible (`planearTransferencia`) y fps de interpolación mayor que el del vídeo y ≤ 240.
    - Tarjeta «Etapas de GENJUTSU»: lee `estado-etapas.json` y muestra el motivo legible, sin rutas internas.
  - **`crear-video` con `imagenInicial`** (`{tipo:"subida",id}` o `{tipo:"secuencia",secuenciaId,escenaId,version}`):
    - La imagen se resuelve con el dueño del trabajo y su sha256.
    - Lo ajeno falla con «no existe o no es tuya».
    - El primer fragmento usa `WanImageToVideo`, validado contra `/object_info` antes de enviar.
    - El manifiesto conserva la imagen, de modo que regenerar no cae en silencio a texto→vídeo.
    - Sin `imagenInicial`, el comportamiento es idéntico al anterior (comprobado con `deepEqual`).
  - **«Animar escena»** por escena (`POST /secuencia-cinematografica/:id/escena/:eid/animar`): prompt de movimiento, 1–10 s y calidad.
- **Nodos verificados** (comfyanonymous/ComfyUI · master): `WanImageToVideo` (`comfy_extras/nodes_wan.py`) y `CreateVideo`/`SaveVideo` (`comfy_extras/nodes_video.py`).
  - En `SaveVideo`, `format` es un DynamicCombo con `codec` anidado, y además hay un `codec` oculto opcional de compatibilidad (el coordinador lo comprobó en el código).
  - La plantilla nueva usa `format.codec`; el `grafoFragmento` existente usa `codec` suelto. Hay que confirmar en el PC cuál acepta el ComfyUI instalado.
- **Decisión:** con varios personajes y puntos incompletos se avisa, pero no se bloquea el encolado (la etapa 2 quedará bloqueada con su motivo). Así se conserva el comportamiento que comprueba `app-genjutsu.test.ts`.
- **Pruebas:**
  - Coordinador: `node --test --experimental-strip-types test/lab/{genjutsu-pantalla-puntos,secuencia-animar,app-genjutsu*,secuencia-*,app-video*,controles-conectados}.test.ts` → 91/91.
  - Agente: relacionadas 162/162 y regresión 57/57.
  - Chromium real con JS y sin JS.
- **Estado real:** verificado realmente: HTTP, ffmpeg, Chromium, aislamiento y sha256. Verificado mediante simulación: ComfyUI (servidor HTTP falso). Pendiente de GPU: Wan I2V real, SAM 2 con puntos reales, RIFE y SeedVR2.
- **Commit:** «GENJUTSU: puntos, topología… (T58)».
- **Siguiente tarea exacta:** integrar U2 (nodos de secuencia en el editor). En el PC: `test/lab/pc/video-real.test.ts` con ComfyUI real y comprobar `format.codec` frente a `codec`.

### T59 · 2026-12-04 · Nodos «Secuencia cinematográfica» en el editor visual, plantillas versionadas y enlace desde la biblioteca de workflows (Bloque U2)
- **Objetivo:** añadir al editor visual (Motion) los nodos y workflows del punto 6.5: planificación, prompts por escena, referencias, paleta, generación secuencial, evaluación, regeneración selectiva, mejora, montaje y exportación. Deben poder editarse, guardarse, reutilizarse, exportarse y versionarse.
- **Archivos creados:** `lib/lab/motion/flujos/{tipos-secuencia,plantillas-secuencia}.ts` · `lib/lab/secuencia/{nodos,nodos-metricas}.ts` · `test/lab/secuencia-nodos.test.ts` · `docs/lab/secuencia/NODOS_SECUENCIA.md`.
- **Archivos modificados:**
  - `lib/lab/motion/flujos/{tipos,persistencia,editor,index}.ts`
  - `lib/lab/app/paginas/{motion-automatizacion,workflows-lab}.ts`
  - `lib/lab/app/estatico/nodos.{js,css}`
  - `test/lab/{motion-flujos,editor-nodos-validador,editor-nodos-http}.test.ts`: solo el recuento de catálogo, que pasa de 23 a 38 (23 Motion + 15 Secuencia). Se añaden comprobaciones por categoría y de ids únicos; no se debilita ninguna aserción.
  - `docs/lab/arquitectura/CONEXIONES.md` (3 filas)
- **Funciones y responsabilidades:**
  - **Nodos.** 15 nodos `sq-*`: crear, abrir, continuar, planificar, prompt-escena, guía+bloqueos, paleta, referencias, generar, evaluar, regenerar, mejorar, ordenar, montaje y exportar. Puertos nuevos: `secuencia` y `evaluacion`.
  - **Ejecución.** `ejecutarFlujoSecuencia` recorre el flujo en orden topológico y encola los trabajos reales (`secuencia-imagenes`, `secuencia-mejora`, `secuencia-video`) a nombre del dueño. Es reanudable y no repite lo ya hecho. Si falta un motor, el paso queda «pendiente de motor» y la ejecución «pausada».
  - **Evaluar.** Mide píxeles decodificados con ffmpeg: nitidez, exposición, ΔE entre escenas y desvío de la paleta. No juzga rostros ni la narrativa.
  - **Plantillas con versión.** `secuencia-completa` v1 y `continuar-secuencia` v1.
  - **Exportar e importar.** JSON `nexusjutsu-flujo` v1 con validación estricta (rechaza `__proto__`, versión futura, etc.), historial de instantáneas y restauración.
  - **Biblioteca de workflows.** La de ComfyUI no admite tareas de Nexusjutsu, así que `/workflows` enlaza a estos flujos con una tarjeta (`NODOS_SECUENCIA.md` §7).
- **Seguridad:** solo secuencias propias (la ajena da «Secuencia no encontrada»), CSRF, confirmación antes de ejecutar y máximo 3 ejecuciones por flujo y usuario.
- **Pruebas:**
  - Coordinador: `npx tsc --noEmit` limpio.
  - Agente: `secuencia-nodos` 9/9 (flujo completo de 7 escenas; 1 rechazada por medidas reales; 13 llamadas a ComfyUI falso; montaje con ffmpeg real medido con ffprobe: 720p, 24 fps; Chromium a 1440 y 390 px sin desbordamiento).
  - Agente, relacionadas: `motion-*` 57/57 · `editor-nodos-*` 17/17 · `workflows*` 35/35 · `app-workflows*` 5/5 · `secuencia-*` 45/45.
  - La batería completa del coordinador va en la ficha siguiente.
- **Limitaciones:**
  - Umbrales de evaluación estimados y sin calibrar (nitidez 5, exposición 25–230, salto 60 ΔE, desvío 70 ΔE).
  - Reinicio real del servidor no probado (se simuló una fila huérfana).
  - `chatLocal` está duplicado en `motion-automatizacion.ts`.
  - El comentario de `lib/lab/secuencia/flujo.ts` («no se añaden tipos a `tipos.ts`») quedó desactualizado.
- **Estado real:** verificado mediante simulación (ComfyUI falso) con ffmpeg, HTTP y Chromium reales. Pendiente de GPU: calidad Ultra real y calibración de umbrales.
- **Commit:** «Nodos de Secuencia cinematográfica en el editor visual… (T59)».
- **Siguiente tarea exacta:** batería completa (`test/lab`, `npm test`, build), auditoría de la interfaz, demo, revisión independiente y documentación final.

### T60 · 2026-12-04 · Batería completa, revisión independiente de T51–T59 y correcciones (bloques F1 y F2)
- **Objetivo:** pasar la batería completa tras T51–T59, hacer una revisión independiente de solo lectura (agente revisor) y corregir todos sus hallazgos.
- **Batería previa a las correcciones** (coordinador, HEAD de T59):
  - `node --test --experimental-strip-types test/lab/*.test.ts` → 1597/1601 (4 omitidas: 3 del buscador en vivo y 1 de `pwsh`).
  - `npm test` → 409/409 más `tsc`.
  - `npm run build` → 0.
- **Revisión independiente:** 0 hallazgos críticos. Sin rutas que borren modelos, sin acceso ajeno, sin path traversal, sin inyección de comandos y nada fuera de 127.0.0.1. 13 hallazgos medios y bajos; todos corregidos.
- **F1 · auditoría de modelos y ejecutor**
  - **Archivos:** `lib/lab/auditoria-modelos/{consolidar,no-util,restaurar,manifiesto,cli}.ts`, `lib/lab/pruebas-pc/{orquestador,fases-auditoria}.ts`, `test/lab/auditoria-modelos-seguridad.test.ts` (nuevo, 15 pruebas; 11 fallaban antes de corregir) y `test/lab/auditoria-modelos-no-util.test.ts`. En esta última, la prueba «copia verificada» se reescribió para el comportamiento nuevo y `crearArbol` envejece el archivo incompleto 2 h. También documentación.
  - **Consolidar ya no aparta el original por defecto.** `--apartar-originales` exige una segunda confirmación y excluye SIEMPRE los LoRA y los modelos con referencias activas, conforme a la orden del usuario de conservar todos los LoRA, también los duplicados.
  - **Idempotencia por SHA-256 y estado «moviendo»** en el manifiesto antes de mover. Se reconcilia con el disco al restaurar y en los scripts autónomos. Nuevo estado `restaurado-hash-distinto`.
  - **Descargas en curso.** Un archivo «Incompleto» modificado hace menos de 30 min, o con temporales de descarga (`.part`, `.crdownload`, `.aria2`…), no se mueve.
  - **Mover sin sobrescribir** con `link` atómico y `unlink` tras comprobar inode y tamaño; donde no hay enlaces (FAT/exFAT) se usa `rename` como riesgo aceptado.
  - **Cerrojo huérfano del ejecutor** reemplazado de forma atómica (guardia `wx`), probado con dos procesos reales en 10 rondas, repetido 3 veces.
  - Quitadas las etiquetas obsoletas «T55+ en curso».
- **F2 · Secuencia cinematográfica y flujos de nodos**
  - **Archivos:** `lib/lab/secuencia/{almacen,referencias,flujo}.ts`, `lib/lab/app/ejecutores/secuencia.ts`, `lib/lab/app/paginas/{secuencia,motion-automatizacion}.ts` y `lib/lab/app/estatico/nodos.js`. Se añaden 8 pruebas en `secuencia-{almacen,ejecutores,nodos,app}` (sin cambiar las existentes) y `docs/lab/secuencia/CORRECCIONES_F2.md`.
  - **Reanudar con calidad Medio/Ultra** ejecuta solo la mejora que faltaba, sin regenerar la base ni duplicar versiones. El fallo era más amplio de lo descrito: también en una reanudación normal la escena quedaba en Normal en silencio.
  - **Editar el grafo o un nodo con la ejecución viva** se rechaza (409 o aviso) y el editor conserva el borrador.
  - **`secuencia.json` dañado** da «Secuencia dañada»: nunca se reescribe y el dueño puede borrarlo de forma expresa. Para otros usuarios sigue siendo 404.
  - Limpieza del mapa de cerrojos.
  - **Referencia de personaje borrada:** con bloqueo de identidad (el valor por defecto) la escena queda bloqueada con su motivo; sin bloqueo, el aviso se muestra en la escena.
  - `chatLocal` ya no está duplicado.
- **Pruebas:**
  - Coordinador: `node --test --experimental-strip-types test/lab/auditoria-*.test.ts test/lab/pruebas-pc.test.ts` → 88/89 (1 omitida: `pwsh`).
  - `npx tsc --noEmit` limpio.
  - F2: `secuencia-*`, `editor-nodos-*`, `motion-*`, `asistente-secuencia` y `eliminar-usuario-secuencias` dieron 153/153 según el agente; coordinador, misma lista: 153/153. Las pruebas nuevas fallan sin la corrección.
- **Estado real:** verificado realmente en Linux (disco, procesos, HTTP y ffmpeg); ComfyUI simulado. Pendiente de Windows: FAT/exFAT, PowerShell y concurrencia entre procesos de la app.
- **Commit:** «Correcciones de la revisión independiente… (T60)».
- **Siguiente tarea exacta:** auditoría de la interfaz (todas las pantallas y botones), demo actualizada (PC, tablet y móvil), documentación final y batería final.

### T61 · 2026-12-04 · Documentación de cierre del encargo «Cierre definitivo» (bloque D)
- **Objetivo:** dejar mapas, plan, reglas de agentes, cobertura, auditoría del estado real y guía de Codex al día con T51–T60.
- **Archivos modificados:**
  - `MAPA_PROYECTO.md`
  - `docs/lab/{MAPA_TRABAJO_NUBE,PLAN_MAESTRO_NUBE}.md`
  - `docs/continuidad/provisionales/REGLAS_AGENTES.md` (reglas 30–34)
  - `docs/lab/cierre/{COBERTURA_PLAN,GUIA_DEFINITIVA_CODEX,AUDITORIA_ESTADO_REAL}.md`
- **Cambios:**
  - Mapas con los módulos y rutas de T51–T60.
  - Estado de las 8 prioridades del encargo.
  - Lo obsoleto se marca como tal y no se borra.
  - Guía de Codex: recuadro «Empieza aquí: INICIO_RAPIDO_CODEX.md», hardware definitivo de 32 GB y §8 «Qué debe hacer Codex exactamente».
  - Reglas nuevas:
    - no eliminar ningún modelo;
    - conservar todos los LoRA, también los duplicados;
    - consolidar nunca aparta originales por defecto;
    - validar contra `/object_info`;
    - no degradar la calidad al reanudar.
- **Pruebas:** no aplica (solo documentación). Cifras citadas: las de T60 (`test/lab` 1597/1601, `npm test` 409/409, build 0).
- **Estado real:** documentación terminada. La prioridad 7 (auditoría de interfaz, bloque A) sigue en curso.
- **Commit:** «Documentación de cierre… (T61)».
- **Siguiente tarea exacta:** integrar el bloque A (auditoría de interfaz), actualizar la demo, ejecutar la batería final y redactar el informe final.

### T62 · 2026-12-04 · Auditoría automatizada de toda la interfaz (bloque A, punto 15)
- **Objetivo:** recorrer cada pantalla, botón, formulario y conexión de la app del laboratorio con un navegador real, y corregir lo que esté desconectado o sea decorativo.
- **Archivos creados:**
  - `scripts/auditoria/interfaz.ts`: reutilizable. Arranca la app real en 127.0.0.1 con datos temporales y rastrea con Chromium.
  - `test/lab/auditoria-interfaz.test.ts`: 4 casos.
  - `docs/lab/cierre/AUDITORIA_INTERFAZ.md`: informe generado de forma determinista.
- **Archivos modificados:**
  - `lib/lab/app/estatico/nexus-app.css`: `pre.nx-codigo` sin estilo desbordaba `/modelos/ubicaciones` a 820 y 390 px; además se refuerza `.nx-form` con `minmax(0,1fr)`.
  - `test/lab/controles-conectados.test.ts`: caso nuevo que comprueba que los recursos estáticos referenciados existen.
- **Qué comprueba:**
  - Enlaces: ningún 404, 405 o 5xx, ni `href` vacío.
  - Formularios: la ruta y el método existen en el enrutador, y sin CSRF responden 403 o 303.
  - Botones: tienen manejador real (`addEventListener` interceptado) o envían un formulario; los deshabilitados explican el motivo.
  - Endpoints `fetch` de los JS estáticos contrastados con el enrutador.
  - Consola sin errores.
  - Sin desbordamiento horizontal a 1440, 820 y 390 px.
  - Nombre accesible en todos los controles.
  - Acceso: sin sesión se redirige a `/entrar` (API → 401); el invitado recibe 404 en las rutas de administración.
  - Seguridad: cabeceras (CSP sin `unsafe-eval` ni scripts inline, nosniff, no-store) y Host ajeno → 421.
- **Resultado:**
  - 81 pantallas (administración e invitado), 4137 enlaces, 527 formularios, 1183 botones, 1160 campos, 24 endpoints JS y 285 rutas.
  - 0 problemas abiertos. Hubo 2 problemas reales (CSS) y los dos están corregidos.
- **Pruebas:**
  - Coordinador: `node --test --experimental-strip-types test/lab/auditoria-interfaz.test.ts test/lab/controles-conectados.test.ts` → 9/9.
  - Agente: 140/140 relacionadas (`app-*`, `diseno-navegador`, `secuencia-app`, `genjutsu-pantalla-puntos`, `editor-nodos-*`).
  - `tsc` limpio.
- **Limitaciones:**
  - El rastreo no pulsa los botones ni ejecuta sus acciones; comprueba que existan el manejador y la ruta.
  - Las acciones con motor real dependen de la GPU.
  - El contraste y el foco ya los cubre `app-navegador.test.ts`.
- **Estado real:** verificado realmente en Linux con Chromium y HTTP reales.
- **Commit:** «Auditoría automatizada de toda la interfaz… (T62)».
- **Siguiente tarea exacta:** actualizar la demo (PC, tablet y móvil), ejecutar la batería final y redactar el informe final.

### T63 · 2026-12-04 · Demostración visual actualizada en PC, tablet y teléfono (bloque DEMO)
- **Objetivo:** demo del cierre definitivo en tres tamaños con Secuencia cinematográfica, GENJUTSU, editor de nodos, multidisco, recursos y asistente.
- **Archivos:**
  - `scripts/demo/recorrido.ts`: reescrito.
  - `scripts/demo/documento.ts`: nuevo; genera `DEMO.md`. El script ya no borra la carpeta entera, solo lo que él mismo genera.
  - `docs/lab/demo/{DEMO.md,indice.json,recorrido.mp4,capturas/*.jpg}`: regenerados.
- **Datos sembrados con las funciones reales de cada módulo** (ficticios, en una carpeta temporal):
  - Secuencias:
    - «El faro», con 5 escenas: imágenes de ffmpeg, guía con 6 bloqueos y paleta, 2 escenas aprobadas.
    - Una segunda secuencia de 3 escenas, con «Mejorar a Ultra» encolado.
    - «Animar escena» encolada.
    - Montaje REAL de «El faro» con ffmpeg a 720p.
  - GENJUTSU: vídeo y referencia subidos, punto en 42/58, interpolar y restaurar; se capturan las tarjetas de puntos y etapas.
  - Editor de nodos con la plantilla «Secuencia cinematográfica completa».
  - `/modelos/ubicaciones` con dos discos ficticios.
  - `/recursos` con el asistente flotante abierto.
  - `/workflows` con la tarjeta «Flujos de nodos».
- **Pruebas:** `node --experimental-strip-types scripts/demo/recorrido.ts` (medido en `indice.json`):
  - 91 capturas: 46 de PC (1440×900), 26 de tablet (820×1180) y 19 de teléfono (390×844).
  - 0 desbordamientos horizontales y 0 errores de consola; todo responde HTTP 200.
  - Vídeo de PC de 77,8 s (H.264, crf 30).
  - `docs/lab/demo` ocupa 10,72 MB.
  - `tsc` limpio.
  - El coordinador revisó a ojo `secuencia-escenas-pc.jpg`.
- **Limitaciones:**
  - El MP4 no se reprodujo: solo se midió con ffprobe.
  - El agente revisó a ojo 16 de las 91 capturas.
  - Sin ComfyUI/GPU, Ultra, Animar y las etapas de GENJUTSU se muestran como «pendiente de validación».
  - Observación estética en la guía visual en PC: «Relación de aspecto» y «Estilo visual» salen en columnas de ancho desigual.
- **Estado real:** verificado realmente en Linux (Chromium, HTTP y ffmpeg reales). GPU pendiente.
- **Commit:** «Demostración visual actualizada… (T63)».
- **Siguiente tarea exacta:** batería final completa y redacción del informe final.

### T64 · 2026-12-04 · Batería final y cierre del encargo «Cierre definitivo»
- **Objetivo:** verificar todo tras T51–T63 y dejar el relevo para Codex.
- **Pruebas:**
  - `node --test --experimental-strip-types test/lab/*.test.ts` → 1623/1627, 0 fallos (4 omitidas: 3 del buscador en vivo, 1 de `pwsh`).
  - `test/lab/pc/*.test.ts` → 8 correctas, 0 fallos, 36 omitidas (necesitan ComfyUI, Ollama o GPU reales).
  - `npm test` → 409/409, más `tsc`.
  - `npm run build` → 0.
- **Archivos modificados:** `docs/continuidad/RELEVO.md` (§1–3 y bitácora), esta ficha.
- **Estado real:** cierre de la nube terminado. Lo pendiente es solo de Windows/GPU (`GUIA_DEFINITIVA_CODEX.md` §8).
- **Commit:** «Batería final y relevo… (T64)».
- **Siguiente tarea exacta:** en el PC, `scripts\auditoria\Auditar-Nexusjutsu.ps1 -Fases 1,2,3,4`.
