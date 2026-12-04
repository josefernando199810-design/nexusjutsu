# AGENTS.md — Nexusjutsu

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: normativo

Cualquier agente (Claude u otro) que trabaje en este repositorio sigue `CLAUDE.md`.
Resumen mínimo:

> Versión de la NUBE; existe otra `AGENTS.md` en el PC del usuario: conciliar sin perder reglas de ninguna.

1. Antes de actuar: leer `docs/continuidad/RELEVO.md`, `docs/continuidad/MAPA_DEL_PROYECTO.md` (qué mapa
   consultar) y la última ficha de `docs/lab/RELEVO_NUBE.md`.
2. Respetar la fase vigente y las restricciones del usuario indicadas en `CLAUDE.md` §2.
3. Nunca sobrescribir documentación más reciente con otra más antigua
   (`docs/continuidad/REGLAS_DE_DOCUMENTACION.md`).
4. Tras cada bloque de trabajo: ficha R8, `node scripts/continuidad/verificar.mjs` sin errores, **commit y push**
   (sin force push; trabajo incompleto en ramas `wip/<tema>` también subidas; sin credenciales ni datos
   personales). Respaldos ZIP/TAR.GZ/bundle solo a petición del usuario o si falla el push. Si el push falla,
   resolverlo antes de seguir. Autorizado por el usuario el 2026-12-04 aunque el repositorio sea público.
5. Entregar el código al coordinador: nada queda solo en un worktree.
6. Reglas de agentes: `docs/continuidad/provisionales/REGLAS_AGENTES.md` y `docs/lab/REGLAS_LAB.md`.

Roles: coordinador (Opus) planifica, integra y verifica; `arquitecto`/`revisor` (opus), `implementador`/
`Desarrollador`/`probador` (sonnet), `Explore`/`documentador` (haiku). Definiciones en `.claude/agents/`.
