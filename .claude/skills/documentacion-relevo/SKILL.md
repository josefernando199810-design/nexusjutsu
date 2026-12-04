---
name: documentacion-relevo
description: Mantener la documentación de relevo para que cualquier IA o persona continúe el trabajo: Mapa del Proyecto, RELEVO (estado, decisiones, siguiente paso), planes por fases, informes de pruebas y changelog. Úsala al empezar una sesión (leer), al terminar cada tarea relevante y al cerrar una fase (escribir), o cuando se acaban los créditos.
---
<!-- Última actualización: 2026-12-04 · Sesión: recuperación ZIP 65766f9 (cabecera añadida; contenido original del laboratorio) · Tipo: normativo -->

# Documentación y relevo

## Archivos y su función
| Archivo | Contiene | Cuándo se actualiza |
|---|---|---|
| `RELEVO.md` | Último estado, rama activa, qué está verificado y qué no, decisiones firmes, siguiente paso exacto | Tras cada tarea relevante y al cerrar la fase |
| `MAPA_PROYECTO.md` | Estructura, flujos de ejecución, dónde está cada cosa | Cuando cambia la estructura (módulo, ruta, carpeta nueva) |
| Plan activo (`docs/PLAN_*.md`) | Fases con casillas y criterio de hecho | Al terminar cada fase |
| `docs/INFORME_PRUEBAS.md` | Evidencias: comandos, resultados, runs de CI, capturas | Al verificar una fase |
| `CHANGELOG.md` | Cambios visibles para el usuario por versión | Al cerrar una versión |
| `CLAUDE.md` / `AGENTS.md` | Instrucciones para agentes. **En Nexusjutsu están en `.gitignore`: solo existen en el PC del dueño.** No los crees en el repo sin acordarlo. | — |

## Reglas para RELEVO
- Arriba del todo: fecha, rama y **"ÚLTIMO ESTADO"**. Lo antiguo baja; no se borra historia útil, se resume.
- Cada afirmación con su etiqueta: verificado aquí / en CI (run + commit) / no verificado (motivo).
- **"Siguiente"** debe ser una acción concreta que otra IA pueda ejecutar sin preguntar: archivo, comando, criterio.
- Si hay trabajo a medias: qué archivos están tocados, qué falta y cómo probarlo.
- Registrar quién trabaja dónde (p. ej. "Fase 1 la lleva una sesión local en el PC") para evitar que dos IA toquen lo mismo.
- Escrito en español, frases cortas, enlaces relativos.

## Al empezar una sesión
Leer RELEVO → MAPA → plan activo, en ese orden, y solo las secciones necesarias. No releer documentos completos ya resumidos.

## Si se acaban los créditos
Antes del último mensaje: actualizar RELEVO con el estado exacto, commit y push (skill `git-recuperacion`). Mejor un relevo breve y correcto que ninguno.

Tareas de redacción largas y mecánicas se pueden delegar al agente `documentador` (modelo económico); el coordinador revisa que lo escrito sea cierto.

## Regla permanente (2026-12-04)
Actualizar los documentos de relevo tras **cada** tarea (no solo al final), registrando: investigado, implementado, rutas exactas, funciones, conexiones, dependencias, decisiones, pruebas, errores y soluciones, pendientes, parciales, limitaciones, último commit y siguiente paso exacto. Ver `docs/lab/REGLAS_LAB.md` (11–15).
