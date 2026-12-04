# Mapa del proyecto Nexusjutsu — mapa de mapas (conciliado)

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: vivo

Este documento ya no repite el detalle: dice **qué mapa consultar para cada cosa** y deja constancia de la
conciliación entre el mapa inicial de esta sesión (capa A: base Openjutsu `7fe118b`) y el del laboratorio
(capa B: ZIP `65766f9`). Tras la recuperación, la capa B contiene íntegramente a la A: ninguna función de la capa A
se perdió (las 13 suites originales siguen en `test/` y pasan, 388/388).

## Qué mapa consultar

| Necesito… | Documento |
| --- | --- |
| Estructura de la aplicación (Electron, Next.js, `lib/`, rutas API, pantallas de la app definitiva) | `MAPA_PROYECTO.md` |
| Estructura del laboratorio de la nube (`lib/lab/`, 17 pantallas, ejecutores, motores) | `docs/lab/MAPA_TRABAJO_NUBE.md` |
| Cómo se conecta cada módulo del laboratorio y qué falta conectar | `docs/lab/arquitectura/CONEXIONES.md` |
| Qué hace un archivo concreto | `docs/continuidad/REGISTRO_ARCHIVOS.md` |
| Estado por bloque del encargo | `docs/lab/PLAN_MAESTRO_NUBE.md` y `docs/continuidad/provisionales/PLAN_MAESTRO.md` |
| Qué se hizo en cada tarea y siguiente tarea exacta | `docs/lab/RELEVO_NUBE.md` → «Registro de tareas» |
| Estado global y bloqueos | `docs/continuidad/RELEVO.md` |
| Integración en el PC (Codex) | **`docs/lab/cierre/GUIA_DEFINITIVA_CODEX.md`** (punto de entrada) y `docs/lab/INSTRUCCIONES_CLAUDE_CODEX.md` |
| Informes de cierre (instalador, pantallas, cobertura, integración, selección, pruebas del PC) | `docs/lab/cierre/` |
| Procedencia del código recuperado | `docs/recuperacion/zip-65766f9/README.md` |

## Resumen verificado (2026-12-04)

| Dato | Valor | Cómo se obtuvo |
| --- | --- | --- |
| Archivos versionados | 799 al crear el registro | `node scripts/continuidad/registro.mjs --pendientes` |
| Pantallas del laboratorio | 17 (en `lib/lab/app/paginas/`) | declarado en el ZIP; listadas en `docs/lab/MAPA_TRABAJO_NUBE.md` |
| Pruebas originales | 388/388 (390/390 tras T20: +2 de `electron-seguridad`; 402/402 tras T31: +12 de `electron-desinstalacion`) | `npm test` (incluye `tsc --noEmit`) |
| Pruebas del laboratorio | 779/779 al recuperar; 937/937 el 2026-12-04 (T13); 1007/1007 ×3 (T19); 1062/1062 al cierre definitivo (T27); 1251/1251 tras T37 | `node --test --experimental-strip-types test/lab/*.test.ts` |
| Capturas de interfaz | 58 (declarado al recuperar); 70 tras regenerar el 2026-12-04 (T13) | `ls docs/lab/app/capturas/*.jpg \| wc -l`; regenerar con `NX_CAPTURAS=1` |

## Conciliación capa A ↔ capa B

| Capa A (repo inicial) | Capa B (ZIP) | Resultado |
| --- | --- | --- |
| Código Openjutsu `7fe118b` (`app/`, `components/`, `lib/*.ts`, `workflows/`, 13 suites) | Evolucionado en el historial real hasta `59fdd33`, textos en español | Se conserva la versión evolucionada (historial real, más reciente) |
| `start_openjutsu.bat` | `start_nexusjutsu.bat` (renombrado en el historial real) | Misma función, nombre nuevo |
| Sistema de continuidad (`CLAUDE.md`, `AGENTS.md`, `docs/continuidad/`, `scripts/continuidad/`, agentes `Explore`/`Desarrollador`, skill `relevo`) | No existía | Añadido (`c2767e9`) |
| `.claude/skills/orquestar/SKILL.md` (continuidad) | Versión del laboratorio (sin cabecera) | Fusionadas: base del laboratorio + regla suprema |
| `.gitignore` excluía `CLAUDE.md`/`AGENTS.md` | También | Corregido: se versionan |
| — | `lib/lab/`, `test/lab/`, `docs/lab/` (347 archivos) | Añadidos íntegros (`7b95f9d`) |
| — | Rama `wip/genjutsu-anatomia` | Rama local separada |

## Sistema de continuidad (archivos)

| Archivo | Función |
| --- | --- |
| `CLAUDE.md`, `AGENTS.md` | Instrucciones permanentes (versión de la nube; conciliar con las del PC) |
| `docs/continuidad/README.md` | Índice y orden de lectura |
| `docs/continuidad/RELEVO.md` | Estado global + bitácora de sesiones |
| `docs/continuidad/REGLAS_DE_DOCUMENTACION.md` | Reglas R1–R9 |
| `docs/continuidad/PROTOCOLO_RECUPERACION_ZIP.md` | Cómo recuperar un ZIP sin perder nada |
| `docs/continuidad/REGISTRO_ARCHIVOS.md` | Función de cada archivo |
| `docs/continuidad/provisionales/PLAN_MAESTRO.md`, `docs/continuidad/provisionales/REGLAS_AGENTES.md` | Provisionales de documentos que solo existen en el PC |
| `.claude/settings.json` | Hook `SessionStart` → `scripts/continuidad/inicio.mjs` |
| `.claude/agents/` | `arquitecto`, `revisor`, `implementador`, `probador`, `documentador`, `Explore`, `Desarrollador` |
| `.claude/skills/orquestar/SKILL.md`, `.claude/skills/relevo/SKILL.md` | Coordinación y relevo; especialidades en las demás skills de `.claude/skills/` |
| `scripts/continuidad/verificar.mjs` | Validación automática (también en CI) |
| `scripts/continuidad/registro.mjs` | Registro de archivos |
| `scripts/continuidad/respaldo.mjs` | Respaldos descargables verificados |
| `scripts/continuidad/comparar-zip.mjs` | Inventario repo ↔ ZIP |
| `scripts/continuidad/inicio.mjs` | Resumen de arranque |
