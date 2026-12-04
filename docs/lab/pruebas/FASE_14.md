# Informe de pruebas — Fase 14: Bibliotecas personales y compartidas
**Fecha:** 2026-12-03 · **Rama local:** `lab/nube-fases-5-17` · **Base:** `f3896ce` · Componentes aislados, **no integrados**. Comando: `node --test --experimental-strip-types test/lab/<archivo>.test.ts`

| `test/lab/compartir-permisos.test.ts` | 5 | unitarias | 5/5 |
|---|---|---|---|

Accesos cruzados entre invitados, conversaciones y adjuntos siempre privados (la administración solo puede borrarlos), registros sin dueño, cuentas desactivadas, filtros Solo los míos / Compartidos / Todos los autorizados y validación de cambios de visibilidad.
Pendiente: aplicar `can()` en cada ruta API de la base de Codex y pruebas de permisos de archivos reales.
