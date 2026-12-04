# AGENTS.md — Nexusjutsu

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: normativo

Cualquier agente (Claude u otro) que trabaje en este repositorio sigue `CLAUDE.md`.
Resumen mínimo:

1. Antes de actuar: leer `docs/continuidad/RELEVO.md` y `docs/continuidad/MAPA_DEL_PROYECTO.md`.
2. Respetar la fase vigente y las restricciones del usuario indicadas en `CLAUDE.md` §2.
3. Nunca sobrescribir documentación más reciente con otra más antigua
   (`docs/continuidad/REGLAS_DE_DOCUMENTACION.md`).
4. Terminar siempre con un relevo actualizado y `node scripts/continuidad/verificar.mjs` sin errores.

Roles: Líder (Opus) planifica y verifica · Explore (Haiku) solo lectura · Desarrollador
(Sonnet) implementa. Definiciones en `.claude/agents/`.
