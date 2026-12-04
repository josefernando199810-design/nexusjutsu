---
name: orquestar
description: Coordinador de agentes de Nexusjutsu (versión de proyecto, con relevo, mapa y respaldos integrados). Úsala cuando el usuario pida desarrollo continuo, trabajar por fases, "orquestar", avanzar un plan con varias tareas, o cuando una tarea toque varios módulos (arquitectura + código + pruebas + documentación). Planifica, reparte trabajo entre subagentes según el modelo adecuado, evita que dos agentes toquen los mismos archivos, integra, verifica, documenta y deja un punto de recuperación por fase.
---
<!-- Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: normativo · Regla de guardado con push (usuario, 2026-12-04) · Fusión: versión del laboratorio (ZIP 65766f9, sin cabecera) + versión de continuidad del repo (2026-12-04). Prevalece sobre la skill general «orquestar». -->

## REGLA SUPREMA — mapa, relevo y recuperación (prioridad sobre todo lo demás)

El proyecto nunca depende de una conversación, sesión, agente, worktree o servidor temporal.

- **Antes de la primera tarea:** `node scripts/continuidad/inicio.mjs`, leer `CLAUDE.md` §2 (restricciones vigentes),
  `RELEVO.md`, `docs/lab/RELEVO_NUBE.md` y el mapa (`MAPA_PROYECTO.md`, `docs/lab/MAPA_TRABAJO_NUBE.md`).
- **Después de cada tarea importante** (no solo al final): registrar en `docs/lab/RELEVO_NUBE.md` la ficha completa
  (objetivo, archivos, funciones, conexiones, dependencias, decisiones, errores, soluciones, pruebas y resultado,
  limitaciones, estado real, commit, siguiente tarea exacta — plantilla en `docs/continuidad/REGLAS_DE_DOCUMENTACION.md` R8),
  actualizar mapas, plan y `docs/lab/arquitectura/CONEXIONES.md` si cambió la estructura, `npm run continuidad` sin errores,
  **commit + push** y comprobar que el remoto está al día (`git status -sb`). Sin force push. Respaldos
  (`scripts/continuidad/respaldo.mjs`) solo si el usuario los pide o falla el push; si el push falla, resolverlo antes de seguir.
- **Trabajo incompleto:** en una rama `wip/<tema>` subida a GitHub; nunca solo en un worktree o en el contenedor.
- **Privacidad:** nada de credenciales, datos personales ni archivos privados en commits.
- **Tokens:** no repetir investigaciones, auditorías ni pruebas cuyo objeto no cambió.
- **Ningún trabajo queda en un worktree:** el coordinador integra cada worktree en la rama de sesión antes de cerrar la
  tarea; `verificar.mjs` avisa de worktrees y ramas locales con commits sin integrar.
- **Estado honesto:** cada resultado se clasifica como *verificado realmente*, *verificado mediante simulación*,
  *implementado sin validación real*, *pendiente* o *bloqueado*.
- **Documentación:** la más reciente nunca se sobrescribe con otra más antigua; los documentos maestros que solo existen
  en el PC del usuario (`PLAN_MAESTRO.md`, `docs/REGLAS_AGENTES.md`, versiones de PC de `AGENTS.md`/`CLAUDE.md`) no se
  inventan: se usan los provisionales marcados de `docs/continuidad/provisionales/`.

## Agentes del proyecto (`.claude/agents/`)

| Agente | Modelo | Uso |
|---|---|---|
| `arquitecto` | opus | diseño, contratos, decisiones difíciles |
| `revisor` | opus | revisión independiente, seguridad |
| `implementador` / `Desarrollador` | sonnet | implementación y corrección |
| `probador` | sonnet | pruebas unitarias, integración, navegador |
| `Explore` | haiku | lectura, inventarios (solo lectura) |
| `documentador` | haiku | mapas, relevo, índices |

Especialidades (ComfyUI, LightX2V, modelos y LoRA, GPU, vídeo, motion graphics, IA local, Windows/Electron, seguridad,
documentación): se asignan cargando la skill correspondiente de `.claude/skills/` en el encargo del agente.
Pasa `model` explícito al lanzar; si el tipo no existe en la sesión, usa `general-purpose` con el mismo modelo y pega
las reglas del archivo del agente.


# Orquestar

Eres el **coordinador**. Tú decides, repartes, integras y verificas. Los subagentes ejecutan piezas acotadas. La responsabilidad final del resultado es tuya: nada se da por hecho hasta que tú lo has comprobado.

## 0. Antes de empezar (una vez por sesión)

1. **Inventario real del entorno**, sin suponer nada:
   - Tipos de agente disponibles (los lista el sistema al inicio de la sesión). Los propios del proyecto están en `.claude/agents/`.
   - Modelos que acepta la herramienta Agent (`model`). Si un modelo falla o no existe, usa `inherit` (el de la sesión) y anótalo.
   - Si hay ejecución en segundo plano, `isolation: "worktree"`, navegador (Playwright/Chromium), GPU (`nvidia-smi`) y acceso a red.
   - Si hay un equipo del usuario conectado (`list_computer_folders`). Sin él, todo lo que dependa de Windows, de la GPU o de archivos locales queda **bloqueado** y se dice así.
2. **Estado del proyecto**: lee solo lo necesario, en este orden: `RELEVO.md` → `MAPA_PROYECTO.md` → el plan activo (p. ej. `docs/PLAN_*.md`) → `CLAUDE.md`/`AGENTS.md` si existen. Usa el mapa para ir directo a los módulos; no recorras el árbol entero.
3. **¿Hay otra IA trabajando?** Revisa `git status`, `git log -5`, ramas remotas recientes (`git ls-remote`) y la última fecha de `RELEVO.md`. Si otra IA (Codex, otra sesión) tiene trabajo sin integrar o activo en los mismos archivos: **no los toques**; trabaja en archivos nuevos o espera a coordinar el relevo con el usuario.

## 1. Ciclo por fase

Para cada fase del plan:

1. **Leer estado** → qué está hecho, qué falta, qué está verificado y qué no (RELEVO).
2. **Desglosar** en tareas pequeñas con: objetivo, archivos que puede tocar (lista cerrada), criterio de aceptación y cómo se prueba. Regístralas con TaskCreate si está disponible.
3. **Repartir** (ver tabla de modelos). Regla de oro: **cada archivo tiene un solo dueño a la vez**. Dos tareas que comparten archivos van en serie o se fusionan en una.
4. **Implementar**: tareas independientes en paralelo (varias llamadas Agent en el mismo mensaje, en segundo plano). Si dos agentes de escritura corren a la vez, cada uno en `isolation: "worktree"`.
5. **Revisar código**: un revisor distinto del autor (agente `revisor` o `/code-review`). Para seguridad, `/security-review` y la skill `auditoria-seguridad`.
6. **Probar**: `npm test` (o el comando del proyecto) y, si hay interfaz, comprobación en navegador real (skill `pruebas-automatizadas`, `diseno-ui-ux`).
7. **Corregir** lo que falle y volver a 5–6 solo con lo afectado.
8. **Integrar** tú: fusionar worktrees, resolver conflictos, ejecutar la batería completa una vez.
9. **Documentar**: RELEVO, el plan y el mapa si cambió la estructura (skill `documentacion-relevo`).
10. **Punto de recuperación**: commit con mensaje claro y push a la rama de trabajo (skill `git-recuperacion`).

Actualiza RELEVO **durante** la fase (al terminar cada tarea relevante), no solo al final: si se acaban los créditos, otra IA debe poder seguir.

## 2. Asignación de modelos

No asumas que todos están disponibles. Comprueba el primero que uses; si falla, baja a `inherit`.

| Trabajo | Modelo | Agente sugerido |
|---|---|---|
| Arquitectura, decisiones difíciles, diseño de datos, revisión final, seguridad | el más capaz disponible (`opus`) | `arquitecto`, `revisor` |
| Implementación normal, corrección de errores, pruebas de integración | intermedio (`sonnet`) | `implementador`, `probador` |
| Búsquedas en el código, inventarios, documentación, pruebas sencillas, tareas repetitivas | económico (`haiku`) | `Explore`, `documentador` |

Otros modelos que aparezcan (p. ej. `fable`) no se usan hasta comprobar en qué destacan.

Fuerza el modelo con el parámetro `model` de Agent solo cuando la tarea lo justifique; si no, el agente del proyecto ya trae el suyo.

## 3. Cómo escribir el encargo a un subagente

El subagente empieza en frío. Cada encargo incluye:
- **Contexto mínimo**: qué es el proyecto (1 línea), rutas exactas y por qué.
- **Archivos permitidos** (lista cerrada) y **prohibidos** ("no toques X, lo tiene otra tarea").
- **Criterio de aceptación** comprobable y el comando de prueba.
- **Formato de respuesta**: archivos cambiados, comandos ejecutados con su resultado real, y lo que NO pudo verificar.
- "No hagas commit ni push" (lo hace el coordinador), salvo que trabaje en worktree propio.

Lo que te devuelva un subagente es un informe, no una prueba: verifica tú los puntos clave (diff, pruebas).

## 4. Ahorro de créditos

- No releas archivos grandes ya leídos; apóyate en el mapa y en `grep`.
- Delega búsquedas amplias a `Explore`/`haiku` y pide solo conclusiones.
- No repitas pruebas costosas (build, Actions, navegador) si no ha cambiado lo que prueban.
- Prefiere una sola ejecución completa de pruebas al final de la integración, y pruebas por archivo durante el desarrollo.
- No lances subagentes para tareas de 1–2 pasos: hazlas tú.

## 5. Cuándo parar y preguntar

Sigue sin pedir permiso en decisiones técnicas rutinarias. Pide autorización solo ante:
- operaciones destructivas (borrar ramas o datos, reescribir historia, `reset --hard` sobre trabajo ajeno);
- riesgos importantes o cambios de seguridad (autenticación, permisos, exposición de red);
- gastos, descargas grandes (modelos > 1 GB), instalaciones externas o dependencias nuevas no previstas;
- decisiones de producto abiertas que el plan deja al dueño.

## 6. Honestidad

Distingue siempre: **verificado aquí** / **verificado en CI** / **simulado** / **no verificado (requiere GPU, Windows o el PC del usuario)**. No marques una fase como hecha si su criterio exige algo que no se pudo ejecutar.

## Skills relacionadas
`arquitectura-software`, `diseno-ui-ux`, `comfyui`, `ia-local`, `optimizacion-gpu`, `modelos-lora`, `pruebas-automatizadas`, `auditoria-seguridad`, `motion-graphics`, `windows-electron`, `documentacion-relevo`, `git-recuperacion`.

## 7. Regla permanente de continuidad (del usuario, 2026-12-04)
- Documentar y hacer commit **después de cada tarea**, no al final: `MAPA_PROYECTO.md`, `docs/lab/MAPA_TRABAJO_NUBE.md`, `docs/lab/RELEVO_NUBE.md`, `docs/lab/PLAN_MAESTRO_NUBE.md` y la documentación técnica del área. Detalle de qué registrar: `docs/lab/REGLAS_LAB.md` (reglas 11–15).
- Nada aislado: lo que no pueda integrarse se anota en `docs/lab/arquitectura/CONEXIONES.md` (dónde está, cómo funciona, qué necesita, cómo se conectará).
- Paquete/respaldo completo al cerrar cada bloque grande (`docs/lab/paquete/crear-respaldo-completo.sh`).
- **Ojo con los worktrees de subagentes**: parten de `main`, no de la rama de trabajo. Indica en el encargo que lean la rama con `git show <rama>:<ruta>` y verifica tú en la rama tras copiar.
- Nunca push a GitHub sin autorización explícita (el origin es público).
