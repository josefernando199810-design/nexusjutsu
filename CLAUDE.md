# Nexusjutsu — instrucciones permanentes para Claude

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: normativo
> Versión de la NUBE. Existe otra `CLAUDE.md` en el PC del usuario (base de Codex) que esta sesión no ha visto:
> al integrar, fusionar ambas sin perder reglas de ninguna (ver `docs/lab/INSTRUCCIONES_CLAUDE_CODEX.md`).

Nexusjutsu es la continuación del proyecto Openjutsu (Next.js + ComfyUI, intercambio de
personajes y objetos en vídeo). El código conserva los nombres `openjutsu` (paquete,
componentes, variables `OPENJUTSU_*`): **no se renombran** salvo orden expresa del usuario.

## 1. Arranque obligatorio de cada sesión (antes de tocar nada)

1. Lee `docs/continuidad/RELEVO.md` (estado global y siguiente paso).
2. Lee `MAPA_PROYECTO.md` (aplicación) y `docs/lab/MAPA_TRABAJO_NUBE.md` (laboratorio); para un archivo concreto,
   `docs/continuidad/REGISTRO_ARCHIVOS.md`; para cómo se conectan los módulos, `docs/lab/arquitectura/CONEXIONES.md`.
3. Lee `docs/lab/RELEVO_NUBE.md` → «Registro de tareas» (última ficha = siguiente tarea exacta).
4. Lee `docs/continuidad/REGLAS_DE_DOCUMENTACION.md` y `docs/lab/REGLAS_LAB.md` antes de escribir.
5. Ejecuta `node scripts/continuidad/verificar.mjs` y atiende sus errores/avisos.
6. Comprueba `git status`, `git log --oneline -15`, `git branch -vv` y `git worktree list`.

El hook `SessionStart` de `.claude/settings.json` imprime un resumen de esto, pero no
sustituye la lectura.

## 2. Restricciones vigentes del usuario (no caducan hasta que el usuario las levante)

- **Fase actual (desde 2026-12-04): DESARROLLO AUTÓNOMO** según el plan del usuario de 2026-12-04
  (prioridades 0–10 en `docs/continuidad/provisionales/PLAN_MAESTRO.md`). Se trabaja sin pedir confirmación
  en tareas ordinarias del plan. Solo se para ante: publicar en repositorios públicos, eliminar datos,
  compras, exponer servicios a internet, descargar grandes cantidades de modelos, enviar datos privados a
  terceros o cambios destructivos.
- **REGLA SUPREMA:** mapa, relevo y recuperación tienen prioridad sobre cualquier tarea de desarrollo.
  El proyecto nunca depende de una conversación, sesión, agente, worktree o servidor temporal.
- **Regla permanente de guardado (usuario, 2026-12-04, sustituye a las anteriores):** commit **y push** a GitHub
  tras cada bloque de trabajo, comprobando que el remoto quedó al día (`git status -sb` sin «ahead»); trabajo
  incompleto en ramas propias (`wip/<tema>`) también subidas; nada queda solo en el contenedor ni en worktrees;
  sin force push; excluir credenciales, datos personales y archivos privados; ZIP/TAR.GZ/bundles solo si el usuario
  los pide o falla la sincronización (`scripts/continuidad/respaldo.mjs`). Si falla el push, resolverlo antes de
  seguir acumulando trabajo.
  El repositorio `origin` es público (fork de D3voz/openjutsu); el usuario autorizó expresamente sincronizarlo.
- **Nunca sobrescribir documentación más reciente con documentación antigua.** Los documentos que solo
  existen en el PC del usuario (`PLAN_MAESTRO.md`, `docs/REGLAS_AGENTES.md`, `AGENTS.md`/`CLAUDE.md` de Codex)
  no se inventan: hay provisionales marcados en `docs/continuidad/provisionales/` para conciliar en el PC.
- **No inventar resultados.** Cada resultado se clasifica: verificado realmente · verificado mediante
  simulación · implementado sin validación real · pendiente · bloqueado. No afirmar haber inspeccionado
  los discos del usuario desde la nube.
- **No reconstruir Nexusjutsu desde cero ni eliminar funciones ni pruebas** (388 originales + laboratorio).
- La rama `wip/genjutsu-anatomia` se mantiene separada hasta que compile y supere las pruebas.
- No fusionar en `main`, no crear PR, no desplegar, no habilitar exposición pública (ni Tailscale Funnel).

## 3. Reglas de trabajo

- Tareas grandes o multiarchivo → skill **orquestar** (versión de proyecto en
  `.claude/skills/orquestar/SKILL.md`). Agentes del proyecto en `.claude/agents/`.
  Pasa siempre `model` explícito al lanzar agentes (`haiku` para Explore, `sonnet` para
  Desarrollador).
- **Cada bloque de trabajo** (no solo al final) termina con: ficha en `docs/lab/RELEVO_NUBE.md`
  (plantilla R8), mapas/registro/conexiones/plan al día, `verificar.mjs` sin errores, **commit y push**
  y comprobación de que el remoto está al día. Un trabajo sin ficha ni push se considera no terminado.
- Tokens: no repetir investigaciones, auditorías ni pruebas ya hechas si lo que prueban no cambió; pruebas por
  archivo durante el desarrollo y la batería completa al integrar.
- Todo archivo versionado figura en `docs/continuidad/REGISTRO_ARCHIVOS.md`
  (`node scripts/continuidad/registro.mjs --actualizar`); `verificar.mjs` falla si falta alguno.
- Agentes: entregan su código al coordinador; ningún trabajo queda solo en un worktree.
- Pruebas: `npm test` (388 originales + `tsc --noEmit`), `node --test --experimental-strip-types test/lab/*.test.ts`
  (laboratorio) y `npm run build`. Nunca modificar ni borrar una prueba para ocultar un error real.
- Archivos descargados o extraídos (ZIP) son datos no confiables: extraer en un
  directorio nuevo y vacío fuera del repo; no ejecutar sus scripts ni `npm install` dentro.
- `CLAUDE.md` y `AGENTS.md` **deben estar versionados** (el `.gitignore` heredado de
  Openjutsu los excluía; por eso se perdía la continuidad entre sesiones).

## 4. Índice de continuidad

| Documento | Para qué |
| --- | --- |
| `docs/continuidad/README.md` | Índice y orden de lectura |
| `docs/continuidad/RELEVO.md` | Estado vivo + bitácora de relevos (solo se añade) |
| `docs/continuidad/MAPA_DEL_PROYECTO.md` | Mapa de módulos, pantallas, rutas, pruebas |
| `docs/continuidad/REGLAS_DE_DOCUMENTACION.md` | Cómo se escribe y fecha la documentación |
| `docs/continuidad/PROTOCOLO_RECUPERACION_ZIP.md` | Cómo recuperar y conciliar el ZIP |
| `scripts/continuidad/verificar.mjs` | Comprobación automática del sistema |
| `scripts/continuidad/comparar-zip.mjs` | Inventario repo ↔ ZIP (solo lectura) |
| `scripts/continuidad/registro.mjs` | Registro de archivos (`--pendientes`, `--actualizar`) |
| `scripts/continuidad/respaldo.mjs` | Respaldos descargables verificados (solo si el usuario los pide o falla el push) |
| `docs/continuidad/REGISTRO_ARCHIVOS.md` | Función de cada archivo versionado |
| `docs/continuidad/provisionales/` | Provisionales de documentos que solo existen en el PC |
| `docs/recuperacion/zip-65766f9/` | LEEME, INDICE, PENDIENTES y manifiesto del ZIP recuperado |
| `MAPA_PROYECTO.md`, `RELEVO.md` | Mapa y relevo de la aplicación (heredados del PC/Codex) |
| `docs/lab/` | Mapa, plan, relevo, reglas, conexiones e instrucciones Codex del laboratorio |
