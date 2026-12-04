---
name: relevo
description: Sistema de relevo permanente de Nexusjutsu. Úsala al EMPEZAR una sesión (para retomar el estado) y SIEMPRE antes de terminar cualquier sesión que haya cambiado algo (para dejar el relevo escrito, verificado, commiteado y subido). También cuando el usuario pida «relevo», «traspaso», «handoff», «dónde nos quedamos» o el estado del proyecto.
when_to_use: Inicio de sesión, cierre de sesión, cambios de fase, antes de que el contexto se compacte, o cuando el usuario pregunta por el estado.
---
<!-- Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: normativo -->

# Relevo permanente

La sesión en la nube es efímera: **lo único que sobrevive es lo que está en git y subido a GitHub** (push
autorizado por el usuario el 2026-12-04 tras cada bloque de trabajo).

## Al empezar

1. `node scripts/continuidad/inicio.mjs` (lo hace el hook `SessionStart`; repítelo si no lo ves).
2. Lee `docs/continuidad/RELEVO.md` §1–4 y `CLAUDE.md` §2.
3. `git fetch origin <rama-asignada>`; si el remoto va por delante, `git merge --no-edit FETCH_HEAD`.
4. Resume al usuario en 3–5 líneas dónde estamos y cuál es el siguiente paso.

## Al terminar (o antes de un trabajo largo que pueda cortarse)

1. Reescribe `RELEVO.md` §1 Estado actual, §2 Siguiente paso, §3 Bloqueos, §4 Decisiones
   pendientes, con la fecha de hoy en la cabecera.
2. **Añade** al final de §5 una entrada (no edites las anteriores):
   ```
   ### AAAA-MM-DD · <sesión> · Fase <fase>
   - **Encargo:** …
   - **Hecho:** … (archivos)
   - **Evidencia:** comandos y resultado
   - **No verificado:** …
   - **Siguiente:** …
   ```
3. Si cambió la estructura, actualiza `MAPA_DEL_PROYECTO.md` (y su fecha).
4. `node scripts/continuidad/verificar.mjs` → sin errores.
5. `git add` + commit (`Relevo: <resumen>`) + `git push -u origin <rama-asignada>`
   (reintentar hasta 4 veces ante errores de red; nunca force push). Ramas `wip/<tema>` también se suben.
6. Comprueba `git status -sb` (sin «ahead») y confirma al usuario el commit subido. Si el push falla, resolverlo
   antes de seguir trabajando; solo entonces, como último recurso, `node scripts/continuidad/respaldo.mjs`.

## Reglas

- Hechos con evidencia; lo declarado sin verificar se marca como tal.
- Nunca se reduce el relevo: si algo deja de aplicar, se dice en una entrada nueva.
- Nunca sobrescribir un relevo más reciente con uno más antiguo (p. ej. del ZIP): se
  intercalan las entradas con marca `[ZIP]`.
