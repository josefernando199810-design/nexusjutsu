# Relevo permanente

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: vivo

Las secciones 1–4 se **reescriben** en cada relevo (estado vivo). La sección 5 es **histórica**: solo se añaden
entradas al final. El detalle por tarea (fichas R8) está en `docs/lab/RELEVO_NUBE.md` → «Registro de tareas».

## 1. Estado actual

- **Fase:** DESARROLLO AUTÓNOMO según el encargo de 2026-12-04 (prioridades 0–10,
  `docs/continuidad/provisionales/PLAN_MAESTRO.md`).
- **Rama de trabajo:** `ccr-121d3786-khqmzu` (local). Historial real: `59fdd33` (remoto) → `7b95f9d` (laboratorio
  recuperado del ZIP, etiqueta `lab-65766f9-recuperado`) → `c2767e9` (sistema de continuidad) → commits de esta sesión.
- **Rama separada:** `wip/genjutsu-anatomia` (GENJUTSU, anatomía por identidad) hasta revisión e integración.
- **Guardado:** desde el 2026-12-04 el usuario autoriza commit **y push** a GitHub tras cada bloque aunque `origin`
  sea público (regla R9). Rama de trabajo y `wip/genjutsu-anatomia` subidas sin force push. Respaldos ZIP/TAR.GZ
  solo a petición o si falla el push (primer respaldo `bdb56a4` ya entregado).
- **Pruebas tras la recuperación:** `npm test` 388/388 (incluye `tsc`), `test/lab` 779/779.
- **Prioridad 1 (seguridad):** auditoría independiente en curso por un agente revisor.

## 2. Siguiente paso

1. Revisar e integrar la auditoría de seguridad (Prioridad 1) con sus pruebas de regresión.
2. Revisar e integrar `wip/genjutsu-anatomia` (Prioridad 2) cuando compile y pase las pruebas.
3. Commit y push tras cada bloque; comprobar `git status -sb`.
4. Continuar con Prioridad 3 (árbitro + recuperación OOM en la cola, `lib/lab/app/nucleo/trabajos.ts`).

## 3. Bloqueos y riesgos

- Sin GPU, Windows, modelos, Ollama, Tailscale ni discos `D:` en la nube: lo que dependa de ellos queda
  «implementado sin validación real» o «bloqueado».
- `npm run build` sobre la base Openjutsu terminaba con código 1 por el aviso de vulnerabilidad de Next.js 16.4.2;
  el laboratorio usa Next.js ^16.4.6: revisar al tocar el build.
- Ramas de sesiones anteriores ya publicadas en `origin` antes de la orden de no publicar
  (`ccr-113075ca-qxrbvu`, `claude/audit-local-ai-windows-qbo0fb`, `claude/ecstatic-mendel-dfpbrm`): no se borran
  sin autorización del usuario.

## 4. Decisiones pendientes

- Conciliar en el PC `PLAN_MAESTRO.md`, `docs/REGLAS_AGENTES.md`, `AGENTS.md`, `CLAUDE.md` con sus provisionales.
- Nombre en código (`openjutsu` en partes heredadas) vs. Nexusjutsu: se mantiene hasta que decida el usuario.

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
