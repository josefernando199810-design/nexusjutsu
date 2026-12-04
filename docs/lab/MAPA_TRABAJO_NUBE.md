# Mapa de trabajo de la nube — sesión 2 (continuación de las fases 5 a 17)

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa (cabecera añadida tras recuperar el ZIP 65766f9; sección T51–T60 añadida) · Tipo: vivo

**Rama local:** `lab/nube-fases-5-17` (reconstruida, sin push) · **Base del incremental:** etiqueta local `base-relevo-32`
**Estado de Codex al empezar:** 614 pruebas originales + 247 del laboratorio, cero fallos; fases 5 y 6 parcialmente integradas; 7 a 17 aisladas.

Leyenda: **Hecho** (con pruebas) · **En curso** · **Pendiente** · **PC** = necesita GPU, Windows, modelos o la base de Codex (se deja preparado para Codex).

| # | Prioridad | Estado | Dónde | Notas |
|---|---|---|---|---|
| 1 | Persistencia atómica de la biblioteca de workflows | **Hecho** | `lib/lab/workflows/biblioteca.ts`, `test/lab/workflows-persistencia.test.ts` | Intenciones + `recuperar()`; corte en cada escritura de 4 operaciones; mutaciones detectadas. Ver [pruebas/F6_PERSISTENCIA_WORKFLOWS.md](pruebas/F6_PERSISTENCIA_WORKFLOWS.md). |
| 2 | Selección automática de modelos, LoRA y workflows | **Hecho** | `lib/lab/seleccion/planificador.ts`, `test/lab/seleccion-planificador.test.ts` | Plan conjunto modelo→LoRA→workflow, explicado; lo probado manda; fijado a mano respetado o bloqueado. 10 pruebas simuladas. |
| 3 | Asistente conversacional local de prompts | **Hecho** (falta modelo real) | `lib/lab/prompts/asistente.ts`, `test/lab/prompts-asistente.test.ts` | Turno completo con eventos, herramientas de solo lectura, borradores preparados sin encolar. 11 pruebas (una por HTTP real contra servidor SSE de prueba). PC: probar con llama.cpp/Ollama/LM Studio reales. |
| 4 | Nuevo diseño visual (componentes aislados + demo en navegador) | **Hecho** (aislado) | `lib/lab/diseno/`, `docs/lab/diseno/demo.html` | Verificado en Chromium: 4 anchos, teclado, contraste AA. Ver [pruebas/F8_DISENO.md](pruebas/F8_DISENO.md). PC: montar en las páginas de Codex. |
| 5 | Crear / Editar imagen | **Hecho** (34 pruebas, 2 con ffmpeg real; calidad con modelo/GPU sin verificar) | `lib/lab/edicion/imagen*.ts` | Planificador de crear/editar imagen sobre los contratos de selección y máscaras. |
| 6 | Crear / Editar vídeo (regiones, prompts, referencias) | **Hecho** (sin GPU) | `lib/lab/edicion/mascaras.ts`, `regiones.ts` | Máscaras rasterizadas (PNG/PGM) leídas y aplicadas con ffmpeg real; prompt/negativo/fuerza/referencias por región; plan por segmentos. |
| 7 | GENJUTSU CONTROL | **Hecho** (detección simulada) | `lib/lab/edicion/genjutsu-control.ts` | Panel, anti-mezcla, máquina de estados con clip de prueba aprobado, consentimiento al probar y al renderizar. PC: detección real de identidades. |
| 8 | Continuidad entre fragmentos | **Hecho** (sin modelos) | `lib/lab/continuidad/` | Medido con ffmpeg real: salto de luma 26,84→3,94 con fundido; PSNR 21,2→42,7 dB al igualar color. PC: con Wan/LTX. |
| 9 | Tres herramientas de Motion Graphics | **Hecho** (13 pruebas, 4 con render real en CPU; Windows/1080p/TTS sin verificar) | `lib/lab/motion/herramientas/` | Historias animadas, Publicidad animada, Animación creativa. |
| 10 | Bibliotecas personales y compartidas | **Hecho** (24 pruebas simuladas; `lib/store` real y rutas API en PC) | `lib/lab/compartir/` | Propiedad, permisos y copias entre usuarios. |
| 11 | Pruebas de seguridad y recuperación | **Hecho** | `test/lab/transversal-*.test.ts` | 60 pruebas adversariales; encontraron **13 fallos reales (1 alto), todos corregidos** con prueba que lo demuestra (mutación detectada). Ver [pruebas/F16_TRANSVERSAL.md](pruebas/F16_TRANSVERSAL.md). |
| 12 | Nexus Worker | **Hecho** (simulado) | `lib/lab/worker/` | Respuestas firmadas, estado persistente, nonces tras reinicio, rotación/revocación, límites. 42/42. PC: dos equipos reales con Tailscale. |

## Recuentos tras «Cierre definitivo del desarrollo» (2026-12-04, T51–T60)
- Batería de T60 (coordinador, HEAD de T59, antes de las correcciones): `test/lab` **1597/1601** (4 omitidas: 3 del buscador en vivo y 1 de `pwsh`); `npm test` **409/409** (incluye `tsc`); `npm run build` correcto. Tras las correcciones de T60 solo se repitieron las suites afectadas (88/89 y 153/153; ver su ficha). Archivos de prueba contados con Grep: 197 en `test/lab/*.test.ts` (más 10 en `test/lab/pc/`, que ese glob no incluye) y 47 en `test/*.test.ts`.
- Los 12 puntos de la tabla siguiente son módulos y rutas nuevos; todas las rutas se comprobaron con Glob. Estado y límites en las fichas T51–T60 de [RELEVO_NUBE.md](RELEVO_NUBE.md) y en [cierre/AUDITORIA_ESTADO_REAL.md](cierre/AUDITORIA_ESTADO_REAL.md).

| Área | Dónde | Ficha | Estado |
| --- | --- | --- | --- |
| Secuencia cinematográfica: módulo, almacén, guía visual, escenas, planificación, mejora Medio/Ultra | `lib/lab/secuencia/{tipos,almacen,escenas,guia,referencias,mejora,planificar,flujo,puente-montaje}.ts` | T54, T60 | Verificado realmente (almacén, HTTP, Chromium) · mediante simulación (ComfyUI falso) |
| Montaje de la secuencia (ffmpeg o Remotion) | `lib/lab/secuencia/montaje/{tipos,plan,ritmo,movimiento,ffmpeg}.ts`, `remotion/src/SecuenciaFotos.tsx`, `docs/lab/secuencia/MONTAJE.md` | T52 | Verificado realmente en Linux; Windows pendiente |
| Pantalla `/secuencia-cinematografica` (menú bajo «Crear imagen») | `lib/lab/app/paginas/secuencia.ts`, `lib/lab/app/estatico/secuencia.{js,css}`, `lib/lab/interfaz/menu.ts` | T54, T58 | Verificado realmente (Chromium 1440/1024/390 px) |
| Ejecutores `secuencia-imagenes`, `secuencia-mejora` y `secuencia-video` | `lib/lab/app/ejecutores/{secuencia,secuencia-montaje}.ts` | T52, T54 | Cola real · ComfyUI simulado |
| Nodos `sq-*` en el editor visual (15; catálogo 23 + 15 = 38) y plantillas versionadas | `lib/lab/motion/flujos/{tipos-secuencia,plantillas-secuencia}.ts`, `lib/lab/secuencia/{nodos,nodos-metricas}.ts` | T59 | Verificado mediante simulación; umbrales de evaluación sin calibrar |
| Auditoría de modelos multidisco (inventario, motor reanudable, clasificación, `NO_UTIL_NEXUSJUTSU`, consolidación, restauración) | `lib/lab/auditoria-modelos/**` (30 archivos + `casos/*.json`), `scripts/auditoria/modelos.mjs` | T53, T60 | Verificado realmente con árboles reales en Linux; ComfyUI, Ollama y GPU simulados |
| Ejecutor único de 17 fases para Codex | `scripts/auditoria/{Auditar-Nexusjutsu.ps1,auditar.mjs,generar-workflows.mjs}`, `lib/lab/pruebas-pc/{orquestador,fases-auditoria}.ts`, `lib/lab/auditoria-modelos/generar-casos.ts` | T57, T60 | Verificado mediante simulación; Windows, PowerShell y GPU pendientes |
| Pruebas del PC | `test/lab/pc/**` (`ayudantes-pc`, `servicios-falsos` y 10 `*-real` / `genjutsu-workflows` / `imagen-arquitecturas`) | T56, T57 | Se omiten sin motores reales; se ejecutan en el PC |
| GENJUTSU: 16 etapas con manejador | `lib/lab/etapas/{comfy-ejecucion,manejadores-comfy,manejadores-instrucciones}.ts`, `lib/lab/motores/adaptadores/fragmento-comfy.ts`, `lib/lab/genjutsu/{control-pose,poses}.ts`, `lib/lab/genjutsu/workflows/` | T56, T58 | CPU y ffmpeg verificados realmente · SAM 2, DWPose, VACE, LatentSync, RIFE y SeedVR2 mediante simulación · GPU pendiente |
| Imagen por arquitectura y validación de grafos | `lib/lab/modelos/firmas-familias.ts`, `lib/lab/workflows/plantillas-imagen.ts`, `lib/lab/seleccion/componentes-imagen.ts`, `lib/lab/motores/validar-workflow.ts` | T51 | Verificado mediante simulación (`/object_info` falso) |
| «Animar escena» (imagen inicial → vídeo) | `lib/lab/workflows/plantillas-video.ts`, `lib/lab/app/ejecutores/video.ts` (`imagenInicial`) | T58 | HTTP, ffmpeg y Chromium reales · ComfyUI simulado |
| Asistente conectado: planificar secuencias, destinos, explicar errores, diagnóstico, motores en el gestor | `lib/lab/prompts/{destinos,secuencia-plan}.ts`, `lib/lab/asistente/{explicar-error,diagnostico,uso-motores}.ts`, `lib/lab/motores/registro-asistente.ts` | T55 | Verificado mediante simulación (Ollama, whisper y ComfyUI falsos) |

## Recuentos tras «Asistente inteligente, optimización global y revisión visual» (2026-12-04, T45–T50)
- `test/lab`: **1393/1396** en una pasada completa (3 omitidas a propósito: `buscador-vivo`, requiere red y `NX_BUSCADOR_VIVO=1`); `npm test`: **409/409** (incluye `tsc --noEmit`); `npm run build` correcto. Archivos de prueba: 174 en `test/lab`, 47 en `test/`.
- Módulos nuevos o ampliados:
  - gestor global de recursos `lib/lab/recursos/{motores,inactividad,vigilancia}.ts` + `lib/lab/motores/registro-gestor.ts` (T46);
  - sensores, historial, perfil del hardware y limpieza `lib/lab/recursos/{sensores,historial-rendimiento}.ts`, `lib/lab/mantenimiento/` (T47);
  - Doodle 2D `lib/lab/motion/herramientas/doodle*.ts` + `remotion/src/HistoriaDoodle.tsx` (T48);
  - memoria, experiencias y RAG del asistente `lib/lab/asistente/{memoria,experiencias,conocimiento}/`, `skills.ts`, `recomendar.ts` y `recursos-gpu.ts` (T49).
- Pantallas nuevas o ampliadas: `/recursos` (panel vivo, liberar, historial), `/recursos/limpieza`, `/creacion-prompts/memoria`, y el estilo Doodle en `/motion-graphics/historias`.
- Demostración visual (T50): `scripts/demo/recorrido.ts` → `docs/lab/demo/` (`DEMO.md`, 39 capturas, `recorrido.mp4`, `indice.json`).
- Auditoría del estado real: `docs/lab/cierre/AUDITORIA_ESTADO_REAL.md`.
- Fichas T45–T50 en `docs/lab/RELEVO_NUBE.md`.

## Recuentos tras «Completar funciones pendientes» (2026-12-04, T37)
- `test/lab`: **1251/1251** en una pasada completa; `npm test`: **402/402** (incluye `tsc --noEmit`).
- Módulos nuevos: `lib/lab/buscador/`, `lib/lab/automatizacion/`, `lib/lab/genjutsu/anatomia/`, `lib/lab/motion/remotion/` y proyecto `remotion/`,
  `lib/lab/modelos/gestor-descargas.ts`, `lib/lab/motion/flujos/editor.ts`, `lib/lab/continuidad/{union-completa,regeneracion}.ts`.
- Pantallas nuevas: `/buscar-recursos` (solo administración), `/carpetas-vigiladas`, `/modelos/descargas`; editor visual en la ficha de flujo.
- Fichas T28–T37 en `docs/lab/RELEVO_NUBE.md`.

## Recuentos al cerrar la nube (2026-12-04)
- `test/lab`: **1062/1062** al cierre definitivo (T27); 1007/1007 tres veces seguidas en T19; `npm test`: **390/390** (incluye `tsc --noEmit`).
- Estado por bloque y qué falta en el PC: `docs/lab/PLAN_MAESTRO_NUBE.md`; fichas T0–T27 en `docs/lab/RELEVO_NUBE.md`.
- Informes de cierre y guía definitiva para Codex: `docs/lab/cierre/` (empezar por `GUIA_DEFINITIVA_CODEX.md`).

## Recuentos (2026-12-03, sesión 2)
- `node --test --experimental-strip-types test/lab/*.test.ts`: **447/447**, 0 todo (247 al empezar la sesión).
- `npm test`: **388/388** (archivos originales sin tocar).
- `npx tsc --noEmit`: 0 errores.

## Paquete incremental
`bash docs/lab/paquete/crear-paquete-incremental.sh` → `.export/nexusjutsu-lab-incremental.tgz` (solo commits posteriores a `base-relevo-32`). Instrucciones: [paquete/LEEME_INCREMENTAL.md](paquete/LEEME_INCREMENTAL.md).

## Etapa 3 — Aplicación de laboratorio completa (2026-12-03)
Objetivo: una aplicación navegable y funcional que use todo `lib/lab`, separada de los archivos originales (ninguno modificado).
- **Dónde:** `lib/lab/app/` · arranque: `node --experimental-strip-types lib/lab/app/iniciar.ts --datos <carpeta> --puerto 4600` (solo 127.0.0.1; datos por defecto en `.nexus-lab-datos/`). Primer arranque → /bienvenida crea la cuenta de administración.
- **Base:** servidor HTTP propio sin dependencias; almacén JSON atómico (temporal+fsync+rename, una instancia por archivo); sesiones persistentes (scrypt, token hasheado, bloqueo); CSRF + origen + CSP; cola persistente que se reanuda tras reiniciar; motor que comprueba ComfyUI, chat local, ffmpeg y nvidia-smi; subidas por firma; `servirArchivo` con Range (saltar en vídeo).

Leyenda: **REAL** = funciona y está probado aquí con disco/ffmpeg/HTTP reales · **SIMULADO** = probado solo contra un servidor falso (ComfyUI, chat) · **PC** = falta probarlo con GPU/modelos/Windows.

| Pantalla | Estado | Qué falta (PC) |
|---|---|---|
| Inicio, Configuración, Usuarios, Recursos de procesamiento | REAL | — |
| Creación de prompts (chat SSE, borradores → cola) | REAL (servidor) · SIMULADO (modelo) | llama.cpp/Ollama/LM Studio reales |
| Crear imagen (variantes, LoRA, referencias @n con IP-Adapter si está instalado) | SIMULADO (ComfyUI) | GPU, checkpoint, ComfyUI_IPAdapter_plus |
| Editar imagen (recortar, color, lienzo, difuminar/pixelar con máscara) | REAL (ffmpeg) | — |
| Editar imagen con IA (inpaint/outpaint) | SIMULADO | GPU |
| Crear video (fragmentos Wan + continuidad + unión) | SIMULADO | GPU, Wan 2.x |
| Editar video (cortar, unir con fundido, velocidad, color, regiones sin IA) | REAL (ffmpeg) | — |
| Editar video con IA (regiones) y GENJUTSU CONTROL | REAL (flujo, máscara, tramo) · SIMULADO (ComfyUI) | workflow de vídeo real (VACE…) como plantilla compartida por la administración, detección real de identidades |
| Motion Graphics (3 herramientas) | REAL (render CPU) | Windows/1080p/TTS |
| Mis generaciones, personajes, proyectos (compartir) | REAL | — |
| Modelos y LoRA | REAL (registro) | inventario real del PC |
| Biblioteca de workflows (importar, versiones, validar, **convertir visual→API**, plantillas) | REAL · SIMULADO (/object_info) | /object_info real completo |
| Cola de generación (SSE, cancelar, reintentar, Range) | REAL | — |

- **Nuevo en esta etapa (además de las pantallas):** conversor visual→API (`lib/lab/workflows/convertir.ts`: Reroute, bypass, silenciados, PrimitiveNode, semilla con control); referencias @n aplicadas con IP-Adapter según `/object_info` (`ejecutores/tecnicas.ts`; lo no instalado se explica en `referencias-no-usadas.txt`); **plantillas**: editar-video-ia y GENJUTSU ejecutan el workflow activo compartido por la administración (o propio de una cuenta de administración) rellenando `{{video}}`, `{{prompt}}`, `{{mascara}}`, `{{ref1}}`… (`ejecutores/plantillas.ts`).
- **Prueba visual:** `test/lab/app-navegador.test.ts` (Chromium: 18 rutas × 1440/820/390 × admin/invitada; desbordamiento, un h1, etiquetas, foco, contraste AA, menú móvil, consola). Capturas reales: `docs/lab/app/capturas/` (58, JPEG; `NX_CAPTURAS=1` las regenera). Corregido gracias a ella: Referrer-Policy (Origin null en Chrome), viñetas del menú móvil, captura con el menú lateral desplazado.
- **Recuentos:** laboratorio **537/537**, `npm test` **388/388**, `tsc` 0 errores. Commits: ver `commits.txt` de cada paquete.

## Etapa 4 — Nexus AI Engine, LightX2V y recursos (2026-12-04)
Plan y estado por bloque: [PLAN_MAESTRO_NUBE.md](PLAN_MAESTRO_NUBE.md) · Conexiones: [arquitectura/CONEXIONES.md](arquitectura/CONEXIONES.md) · Relevo: [RELEVO_NUBE.md](RELEVO_NUBE.md#sesión-4--nexus-ai-engine-lightx2v-y-recursos-2026-12-04)

| Área | Estado | Dónde | Pruebas |
|---|---|---|---|
| Investigación LightX2V | Investigado | `docs/lab/investigacion/LIGHTX2V.md` | — |
| Plan de descargas / asistente | Investigado (no verificado en el PC) | `docs/lab/investigacion/PLAN_DESCARGAS.md`, `ASISTENTE_LOCAL.md` | — |
| Motores (registro, selector, canalización, cliente LightX2V) | Implementado · simulación | `lib/lab/motores/` | 45 |
| Recursos (hardware, reservas, admisión, árbitro, monitor, recuperación) | Implementado · simulación | `lib/lab/recursos/` | 69 (+17 previas) |
| Calidad automática + benchmark | Implementado · ffmpeg real (negro/congelado) + simulación | `lib/lab/calidad/`, `lib/lab/benchmark/` | 35 |
| GENJUTSU multipersonaje, 16 etapas, plan largo | Implementado · simulación | `lib/lab/genjutsu/` | 44 |
| GENJUTSU: anatomía del sustituto por identidad y `etapas.json` (plan) | Integrado en la app · simulación | `lib/lab/app/ejecutores/genjutsu-etapas.ts`, `lib/lab/app/paginas/genjutsu.ts`, `lib/lab/app/ejecutores/video.ts` | 9 + 1 ampliada (`test/lab/app-genjutsu-etapas.test.ts`, `test/lab/app-genjutsu.test.ts`) |
| Biblioteca de modelos: varias raíces, 12 clases, firmas ampliables, workflows, duplicados | Integrado en la app · simulación (cabeceras sintéticas) | `lib/lab/modelos/{raices,universal,firmas,workflows,inventario}.ts`, `lib/lab/app/paginas/modelos.ts` | 8 + previas |
| Cola: árbitro entre motores y recuperación OOM | Integrado en la app · simulación | `lib/lab/app/nucleo/trabajos.ts`, `lib/lab/recursos/arbitro.ts` | 12 |
| Gestor de recursos de motores (registro, carga bajo demanda, inactividad, bloqueos, externos, disponibilidad) | Implementado · simulación | `lib/lab/recursos/{motores,inactividad,vigilancia}.ts`, `lib/lab/motores/registro-gestor.ts`, `docs/lab/recursos/CONTRATO_GESTOR.md` | 23 |
| Edición inteligente de vídeo (silencios, cortes, 9:16, clips, subtítulos, música) | Integrado en «Editar video» · ffmpeg real | `lib/lab/edicion-inteligente/`, `lib/lab/app/ejecutores/video.ts` | 15 |
| Conexión con la app (cola, calidad, pantalla) | Integrado (admisión, árbitro, OOM, informe de calidad, `ctx.estrategia` aplicada en `comfy.ts`/`video.ts`/`imagen.ts` desde T11) | `lib/lab/app/` | — |
| Motion Graphics: automatización visual (flujos de nodos, modo sencillo, metadatos, carpetas vigiladas: contrato) | Integrado en la app · pruebas unitarias y HTTP real | `lib/lab/motion/flujos/`, `lib/lab/app/paginas/motion-automatizacion.ts` | 17 (`test/lab/motion-flujos.test.ts`, `test/lab/motion-flujos-pantalla.test.ts`) Ejecutor `motion-flujo` y limpieza al borrar usuario (T13). |
| Asistente local (Ollama), pantalla de herramientas, selector de servidor | Integrado en la app · simulación (Ollama falso) | `lib/lab/asistente/`, `lib/lab/app/paginas/{prompts,sistema}.ts` | 15 + 13 |
| Memoria por usuario, experiencias medidas, RAG (BM25 + embeddings locales opcionales), skills, recomendador, espera de recursos | Integrado en la app · simulación (Ollama falso) + HTTP/Chromium reales | `lib/lab/asistente/{memoria,experiencias,conocimiento}/`, `recomendar.ts`, `skills.ts`, `recursos-gpu.ts`, `lib/lab/app/paginas/asistente-memoria.ts`; doc `docs/lab/asistente/ARQUITECTURA_MEMORIA.md` | 6+4+7+10+1 (`test/lab/asistente-{memoria,experiencias,conocimiento,herramientas,espera-navegador}`) |
| Correcciones de la revisión independiente (motor por tipo, errores de etapas, FIFO, streaming, cerrojo de renders) | Integrado · simulación + ffmpeg/FIFO reales | ver T15 en `RELEVO_NUBE.md` | 14 |

- **2026-12-04 · T62–T64:** `scripts/auditoria/interfaz.ts` + `test/lab/auditoria-interfaz.test.ts` (auditoría de toda la interfaz con Chromium; informe `docs/lab/cierre/AUDITORIA_INTERFAZ.md`); `scripts/demo/{recorrido,documento}.ts` (demo en PC/tablet/teléfono; genera `docs/lab/demo/DEMO.md`). Batería final: `test/lab` 1623/1627, `npm test` 409/409, build 0.
