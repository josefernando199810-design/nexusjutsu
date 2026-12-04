# Nexusjutsu — instrucciones permanentes para Claude

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: normativo

Nexusjutsu es la continuación del proyecto Openjutsu (Next.js + ComfyUI, intercambio de
personajes y objetos en vídeo). El código conserva los nombres `openjutsu` (paquete,
componentes, variables `OPENJUTSU_*`): **no se renombran** salvo orden expresa del usuario.

## 1. Arranque obligatorio de cada sesión (antes de tocar nada)

1. Lee `docs/continuidad/RELEVO.md` → sección «Estado actual» y «Siguiente paso».
2. Lee `docs/continuidad/MAPA_DEL_PROYECTO.md` (qué existe y dónde).
3. Lee `docs/continuidad/REGLAS_DE_DOCUMENTACION.md` si vas a escribir documentación.
4. Ejecuta `node scripts/continuidad/verificar.mjs` y atiende sus errores/avisos.
5. Comprueba `git status`, `git log --oneline -15` y la rama asignada a la sesión.

El hook `SessionStart` de `.claude/settings.json` imprime un resumen de esto, pero no
sustituye la lectura.

## 2. Restricciones vigentes del usuario (no caducan hasta que el usuario las levante)

- **Fase actual: CONTINUIDAD.** Solo se trabaja en documentación, Orquestar, agentes,
  mapa del proyecto y sistema de relevo. **No** reconstruir funciones ni continuar las
  fases de desarrollo hasta que el usuario lo indique.
- El desarrollo del laboratorio (93 commits, 17 pantallas, 779 pruebas, módulos) llegará en
  un ZIP. Al recibirlo se sigue **al pie de la letra**
  `docs/continuidad/PROTOCOLO_RECUPERACION_ZIP.md`: analizar, recuperar, conciliar mapas,
  **conservar todas las funciones existentes**.
- **Nunca sobrescribir documentación más reciente con documentación antigua.**
- No fusionar ramas, no crear PR, no publicar ni desplegar sin autorización expresa.

## 3. Reglas de trabajo

- Tareas grandes o multiarchivo → skill **orquestar** (versión de proyecto en
  `.claude/skills/orquestar/SKILL.md`). Agentes del proyecto en `.claude/agents/`.
  Pasa siempre `model` explícito al lanzar agentes (`haiku` para Explore, `sonnet` para
  Desarrollador).
- Toda sesión que cambie algo **termina con un relevo** (skill **relevo**): actualizar
  `RELEVO.md`, actualizar el mapa si cambió la estructura, `verificar.mjs` en verde,
  commit y push a la rama asignada. Un trabajo sin relevo se considera no terminado.
- El mapa debe mencionar todo archivo de `app/`, `components/`, `lib/`, `test/`,
  `workflows/`, `scripts/` y `.claude/`; `verificar.mjs` falla si falta alguno.
- Pruebas: `npm test` (node --test + `tsc --noEmit`) y `npm run build`, como en CI.
  Nunca modificar una prueba para ocultar un error real.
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
