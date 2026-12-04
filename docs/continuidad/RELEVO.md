# Relevo permanente

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: vivo

Las secciones 1–4 se **reescriben** en cada relevo (estado vivo). La sección 5 es **histórica**: solo se añaden
entradas al final. El detalle por tarea (fichas R8) está en `docs/lab/RELEVO_NUBE.md` → «Registro de tareas».

## 1. Estado actual

- **Fase:** DESARROLLO AUTÓNOMO según el encargo de 2026-12-04 (prioridades 0–10,
  `docs/continuidad/provisionales/PLAN_MAESTRO.md`). **Todas las prioridades 0–10 tienen implementación integrada en la
  nube**; lo que falta solo puede validarse en el PC (ver §3 y `docs/lab/PLAN_MAESTRO_NUBE.md` → «Validaciones en el PC»).
- **Rama de trabajo:** `ccr-121d3786-khqmzu`, subida a `origin` y al día. Historial real: `59fdd33` → `7b95f9d`
  (laboratorio recuperado, etiqueta `lab-65766f9-recuperado`) → `c2767e9` (continuidad) → bloques T0–T16 de esta sesión.
- **Ramas auxiliares:** `wip/genjutsu-anatomia` (integrada, `a8baa26`); `wip/agentes-en-curso` (instantáneas de agentes
  en curso; todo su contenido revisado ya está en la rama de trabajo: obsoleta, no se borra sin autorización).
- **Guardado:** regla R9 (commit y push tras cada bloque; sin force push; respaldos solo a petición o si falla el push).
- **Pruebas (2026-12-04, tras T15/T16):** `npm test` 388/388 (incluye `tsc`), `test/lab` 971/971, prueba de navegador
  real (Chromium) de todas las pantallas sin problemas; 70 capturas en `docs/lab/app/capturas/`.
- **Hecho hoy (fichas en `docs/lab/RELEVO_NUBE.md`):** T0 recuperación · T1 reglas/validación · T2 GENJUTSU anatomías ·
  T3 auditoría de seguridad · T4 Motion flujos · T5 guía Codex · T6 edición inteligente · T7 árbitro + OOM · T8 biblioteca
  multicarpeta · T9 calidad y reintentos · T10 canalización y etapas · T11 cableado · T12 asistente Ollama · T13
  motion-flujo y pantallas · T14 revisión independiente · T15 correcciones · T16 pantalla del asistente.

## 2. Siguiente paso

0. **Encargo del usuario (2026-12-04, antes de cerrar la nube), en curso con Orquestar:** (1) «Reintentar» desde la
   última etapa válida + acción independiente «Reiniciar desde cero» + invalidación solo de etapas dependientes;
   (2) almacenamiento multidisco de modelos (ubicaciones con identificación persistente aunque cambie la letra,
   conexión/desconexión, estados disponible/desconectado/pendiente/dañado, sin descargas duplicadas, continuidad con
   modelos internos, recuperación ante desconexión, biblioteca compartida con ComfyUI y Forge Neo sin enlaces
   simbólicos, conservar todos los LoRA y sus bases, configuración desde «Modelos y LoRA»; distribución provisional:
   interno 115,01 GiB, SSD externo 233,65 GiB, en evaluación 44,50 GiB); (3) estabilizar las dos pruebas ffmpeg lentas
   bajo carga sin ocultar errores; (4) **no eliminar ninguna rama antigua todavía**; actualizar mapa, plan, relevo e
   instrucciones para Codex; pruebas, commit y push; sin ZIP.
1. Después: esperar indicaciones del usuario. En la nube no queda otro trabajo del plan que pueda validarse sin el PC.
2. En el PC (Codex o una sesión local): seguir `docs/lab/PLAN_MAESTRO_NUBE.md` → «Validaciones en el PC» y
   `docs/lab/integracion/INTEGRACION_CODEX.md`.
3. Commit y push tras cada bloque; comprobar `git status -sb`.

## 3. Bloqueos y riesgos

- Sin GPU, Windows, modelos, ComfyUI, LightX2V, Ollama, Tailscale ni discos `D:` en la nube: todo lo que depende de
  ellos está «verificado mediante simulación» o «implementado sin validación real» (nombres de nodos RIFE/FILM/SeedVR2,
  flags de arranque de ComfyUI, firmas de familias de modelos, `qwen3.5:9b`, `keep_alive: 0`).
- Bloqueado por falta de modelo: transcripción y muletillas (Whisper local), seguimiento de personajes (detector),
  etapas GENJUTSU 2–5 y 7–15 (motores de GPU), regeneración por tramo de la calidad.
- Seguridad pendiente de `docs/SEGURIDAD.md`: L8 (puerto de métricas de LightX2V), X2/X3 (TOCTOU, baja), X4 (URLs
  loopback en `image_path`); comportamiento real de junctions NTFS y FIFO en Windows.
- Dos pruebas REAL con ffmpeg (`app-motion`, `motion-flujo-ejecutor`) pueden agotar el tiempo bajo carga alta (pasan
  solas y al repetir).
- `npm run build` terminaba con código 1 por el aviso de vulnerabilidad de Next.js: revisar al tocar el build.
- Ramas de sesiones anteriores en `origin` (`ccr-113075ca-qxrbvu`, `claude/audit-local-ai-windows-qbo0fb`,
  `claude/ecstatic-mendel-dfpbrm`) y `wip/agentes-en-curso`: no se borran sin autorización.

## 4. Decisiones pendientes

- Conciliar en el PC `PLAN_MAESTRO.md`, `docs/REGLAS_AGENTES.md`, `AGENTS.md`, `CLAUDE.md` con sus provisionales.
- Nombre en código (`openjutsu` en partes heredadas) vs. Nexusjutsu: se mantiene hasta que decida el usuario.
- «Reintentar» reanuda desde el manifiesto (decidido por el usuario el 2026-12-04: se conserva y se añade «Reiniciar desde cero»).
- Borrado de `wip/agentes-en-curso` y de las ramas antiguas de `origin`: el usuario ordena **no eliminarlas todavía** (2026-12-04).

## 5. Bitácora de relevos (histórico — solo añadir al final)

### 2026-12-04 · session_01FUpGGhSkAnKqtjV7rikVBa · Fase CONTINUIDAD
- **Encargo:** reforzar reglas de documentación, Orquestar, agentes, mapa y sistema de
  relevo; no tocar funciones.
- **Hecho:** `.gitignore` deja de excluir `CLAUDE.md`/`AGENTS.md`; creados `CLAUDE.md`,
  `AGENTS.md`, `docs/continuidad/` (índice, reglas, mapa con capas A/B, protocolo ZIP,
  relevo), agentes y skills de proyecto en `.claude/`, hook `SessionStart`,
  `scripts/continuidad/` (inicio, verificar, comparar-zip), paso de verificación en CI.
- **Evidencia:** `node scripts/continuidad/verificar.mjs` sin errores; `npm test` y
  `npm run build` ejecutados (ver informe de la sesión).
- **No verificado:** contenido del laboratorio (sin ZIP).
- **Siguiente:** recuperación del ZIP según protocolo.

### 2026-12-04 · session_01FUpGGhSkAnKqtjV7rikVBa · Fase CONTINUIDAD (verificación)
- **Evidencia de la entrada anterior:** `verificar.mjs` OK; en prueba negativa detecta
  fecha que retrocede, entrada de bitácora alterada y archivo sin mapear. `npm test`:
  131/131 en verde. `npm run build`: compila todas las rutas pero sale con código 1, igual
  que en el commit heredado `7fe118b` (registrado en §3). `comparar-zip.mjs` probado con un
  directorio falso: clasifica archivos, compara fechas de cabecera y avisa de symlinks.
- **Corrección:** el mapa decía 155 pruebas (conteo por grep); la cifra verificada es 131.
- **Siguiente:** recuperación del ZIP según protocolo.

### 2026-12-04 · session_01FUpGGhSkAnKqtjV7rikVBa · Fase DESARROLLO AUTÓNOMO (recuperación)
- **Encargo:** recuperar el ZIP del laboratorio, reforzar reglas permanentes, validación y respaldos; después
  prioridades 1–10 de forma autónoma.
- **Hecho:** ZIP verificado (SHA-256 y 789/789 del manifiesto) e importado sobre el historial real `59fdd33`
  (commit `7b95f9d`); rama WIP separada; sistema de continuidad fusionado (`c2767e9`); validador ampliado,
  registro de 799 archivos, provisionales de los documentos del PC, script de respaldos. Fichas T0 y T1 en
  `docs/lab/RELEVO_NUBE.md`.
- **Evidencia:** `npm test` 388/388, `test/lab` 779/779 tras importar.
- **Decisión:** el repositorio `origin` es público → no se sube el laboratorio; respaldos descargables.
- **Siguiente:** seguridad (Prioridad 1) y GENJUTSU (Prioridad 2), después respaldo.

### 2026-12-04 · session_01FUpGGhSkAnKqtjV7rikVBa · Regla permanente de guardado
- **Encargo del usuario:** commit y push a GitHub tras cada bloque (aunque el repositorio sea público), trabajo
  incompleto en ramas independientes subidas, sin force push, sin credenciales ni datos personales, respaldos
  ZIP/TAR.GZ/bundle solo a petición o si falla la sincronización, y ahorro de tokens.
- **Hecho:** regla incorporada en `CLAUDE.md`, `AGENTS.md`, `.claude/skills/orquestar/SKILL.md`,
  `.claude/skills/relevo/SKILL.md`, los 7 agentes de `.claude/agents/`, R9 de las reglas, regla 14 de
  `docs/lab/REGLAS_LAB.md` y el provisional de reglas de agentes. `verificar.mjs` sustituye el aviso de respaldo por
  el de commits sin subir. Push de `ccr-121d3786-khqmzu` (`f46021a..5581079`, fast-forward) y de `wip/genjutsu-anatomia`.
- **Evidencia:** `git push` sin errores; `git status -sb` sin «ahead»; revisión de credenciales con `git grep` sin
  coincidencias (solo `.env.example`, plantilla sin valores).
- **Siguiente:** integrar seguridad (P1), edición inteligente (P8), flujos de Motion (P9) y guía Codex (P10) al terminar sus agentes.

### 2026-12-04 · session_01FUpGGhSkAnKqtjV7rikVBa · Cierre del desarrollo autónomo en la nube (T6–T16)
- **Hecho:** prioridades 3–10 integradas (edición inteligente, árbitro + OOM, biblioteca multicarpeta, calidad y
  reintentos, canalización y etapas, asistente Ollama, motion-flujo, pantallas); revisión independiente (T14) sin
  hallazgos críticos ni altos y sus 11 hallazgos corregidos (T15) con pruebas que fallan sin la corrección; cuelgue del
  motor con un chat que no responde corregido (T16).
- **Evidencia:** `test/lab` 971/971, `npm test` 388/388, `verificar.mjs` sin errores, rama al día con `origin`.
- **No verificado:** todo lo que requiere GPU, Windows, modelos reales, Ollama o los discos `D:`.
- **Siguiente:** validaciones en el PC (`docs/lab/PLAN_MAESTRO_NUBE.md` → «Validaciones en el PC»).
