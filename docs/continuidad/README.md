# Sistema de continuidad y recuperación — índice

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: normativo

Objetivo: que cualquier sesión nueva (en la nube, efímera) pueda retomar el trabajo sin
depender de la memoria de la sesión anterior. Todo lo necesario vive **dentro del repo**
y se sube con cada commit.

## Orden de lectura

1. `RELEVO.md` — dónde estamos y qué toca ahora.
2. `MAPA_DEL_PROYECTO.md` — qué existe y dónde.
3. `REGLAS_DE_DOCUMENTACION.md` — antes de escribir cualquier documento.
4. `PROTOCOLO_RECUPERACION_ZIP.md` — solo cuando haya que recuperar trabajo externo.

## Piezas del sistema

| Pieza | Ubicación | Garantía |
| --- | --- | --- |
| Instrucciones permanentes | `CLAUDE.md`, `AGENTS.md` | Se cargan al iniciar; versionadas en git |
| Relevo permanente | `docs/continuidad/RELEVO.md` | Estado vivo + bitácora que solo crece |
| Mapa | `docs/continuidad/MAPA_DEL_PROYECTO.md` | `verificar.mjs` exige que cubra todos los archivos |
| Reglas de documentación | `docs/continuidad/REGLAS_DE_DOCUMENTACION.md` | Cabecera fechada; precedencia por fecha |
| Orquestar (proyecto) | `.claude/skills/orquestar/SKILL.md` | Flujo con relevo integrado |
| Relevo (skill) | `.claude/skills/relevo/SKILL.md` | Procedimiento de cierre y arranque |
| Agentes | `.claude/agents/Explore.md`, `.claude/agents/Desarrollador.md` | Disponibles también en la nube |
| Hook de arranque | `.claude/settings.json` → `scripts/continuidad/inicio.mjs` | Muestra el relevo al iniciar sesión |
| Verificación | `scripts/continuidad/verificar.mjs` (`npm run continuidad`) | También corre en CI |
| Inventario ZIP | `scripts/continuidad/comparar-zip.mjs` | Compara repo ↔ ZIP sin modificar nada |
