---
name: git-recuperacion
description: Git seguro y recuperación: puntos de recuperación, ramas, commits pequeños, integración de ramas y worktrees de subagentes, y prevención de pérdida de código. Úsala al cerrar una tarea o fase, antes de operaciones arriesgadas, al integrar trabajo de varios agentes o al recuperar algo perdido.
---
<!-- Última actualización: 2026-12-04 · Sesión: recuperación ZIP 65766f9 (cabecera añadida; contenido original del laboratorio) · Tipo: normativo -->

# Git y recuperación

## Puntos de recuperación
- Commit al terminar cada tarea que deje el proyecto en verde (pruebas pasando). Mensajes en español, en imperativo, que digan qué y por qué.
- Push a la rama de trabajo asignada al terminar cada fase (y antes si la sesión puede cortarse). En sesiones en la nube el contenedor es efímero: lo no subido se pierde.
- Antes de algo arriesgado (migración de datos, refactor grande, actualización de dependencias): commit previo o rama `respaldo/<fecha>-<motivo>` local.
- En la nube, el proxy git solo permite push a la rama de trabajo: no se pueden subir etiquetas ni otras ramas. Usa commits en la rama y anótalos en RELEVO como punto de restauración.

## Prohibido sin autorización explícita
`git push --force` (salvo `--force-with-lease` en tu propia rama ya integrada), `git reset --hard` sobre trabajo no guardado, `git clean -fdx`, borrar ramas, reescribir historia publicada, `git checkout -- .` con cambios ajenos. Antes de descartar algo, míralo (`git diff`, `git stash list`).

## Varios agentes
- Cada subagente que escribe en paralelo usa `isolation: "worktree"`; el coordinador integra con `git merge` (o cherry-pick) y ejecuta las pruebas tras cada integración.
- Nunca dos agentes en el mismo archivo a la vez. Si aparece un conflicto, lo resuelve el coordinador leyendo ambos lados, no "aceptando todo lo mío".
- Otra IA (Codex u otra sesión) con cambios en el mismo repo: trae su rama (`git fetch origin <rama>`), compara (`git log A..B`, `git merge-base --is-ancestor`) y coordina antes de tocar sus archivos.

## Si el push es rechazado
`git fetch origin <rama> && git merge --no-edit FETCH_HEAD`, pruebas, push otra vez; nunca forzar. Reintentar errores de red hasta 4 veces con espera creciente.

## Recuperar
- `git reflog` (commits "perdidos" tras reset/rebase), `git fsck --lost-found` (objetos sueltos), `git stash list`.
- Archivo borrado: `git log --diff-filter=D -- <ruta>` y `git checkout <commit>^ -- <ruta>`.
- Comparar con el respaldo: `git diff <respaldo>..HEAD --stat`.
