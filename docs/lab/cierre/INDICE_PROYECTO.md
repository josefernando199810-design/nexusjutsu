# Índice del proyecto: función → archivos → prueba → documento

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: vivo (Bloque R)
> Mapa vivo completo: `MAPA_PROYECTO.md`, `docs/lab/MAPA_TRABAJO_NUBE.md`, `docs/lab/arquitectura/CONEXIONES.md`. Si algo no coincide, mandan esos mapas.

| Función | Archivos principales | Prueba | Documento |
|---|---|---|---|
| App de laboratorio (servidor, cola, sesiones) | `lib/lab/app/**` | `test/lab/app-*.test.ts` | `docs/lab/arquitectura/CONEXIONES.md` |
| Crear imagen / plantillas por arquitectura | `lib/lab/workflows/plantillas-imagen.ts`, `lib/lab/auditoria-modelos/generar-casos.ts` | `test/lab/pc/imagen-arquitecturas.test.ts` | `docs/lab/auditoria/AUDITORIA_MODELOS.md` |
| Secuencia cinematográfica | `lib/lab/secuencia/**` | `test/lab/secuencia-*.test.ts`, `test/lab/pc/secuencia-real.test.ts` | `docs/lab/cierre/GUIA_DEFINITIVA_CODEX.md` |
| Vídeo | `lib/lab/video/**`, `lib/lab/app/ejecutores/` | `test/lab/app-video.test.ts`, `test/lab/pc/video-real.test.ts` | `docs/lab/motores/CATALOGO_MOTORES_NODOS.md` |
| Motion graphics y Doodle 2D | `lib/lab/motion/**` | `test/lab/motion-*.test.ts`, `test/lab/pc/motion-real.test.ts` | `docs/lab/motion/` |
| GENJUTSU (etapas, workflows) | `lib/lab/genjutsu/**`, `lib/lab/etapas/**` | `test/lab/pc/genjutsu-workflows.test.ts`, `genjutsu-real.test.ts` **(T55+ en curso)** | `docs/lab/genjutsu/ETAPAS_IMPLEMENTACION.md` **(T55+ en curso)** |
| Asistente (chat, memoria, motores) | `lib/lab/asistente/**` | `test/lab/asistente-*.test.ts`, `test/lab/pc/asistente-real.test.ts` **(T55+ en curso)** | `docs/lab/asistente/*.md` |
| Recursos, sensores y gestor | `lib/lab/recursos/**` | `test/lab/recursos-*.test.ts`, `test/lab/pc/recursos-real.test.ts` | `docs/lab/recursos/CONTRATO_GESTOR.md` |
| Modelos, ubicaciones, multidisco | `lib/lab/modelos/**` | `test/lab/modelos-*.test.ts` | `docs/lab/cierre/MULTIDISCO_VERIFICACION.md` |
| Auditoría de modelos (CLI) | `scripts/auditoria/modelos.mjs`, `lib/lab/auditoria-modelos/**` | `test/lab/auditoria-modelos*.test.ts` | `docs/lab/auditoria/AUDITORIA_MODELOS.md` |
| **Auditoría local de 17 fases (un comando)** | `scripts/auditoria/{Auditar-Nexusjutsu.ps1,auditar.mjs,generar-workflows.mjs}`, `lib/lab/pruebas-pc/{orquestador,fases-auditoria,fases,nucleo}.ts` | `test/lab/auditoria-ejecutor.test.ts`, `test/lab/pruebas-pc.test.ts` | `docs/lab/cierre/INICIO_RAPIDO_CODEX.md` |
| Pruebas en el PC (esqueletos) | `test/lab/pc/**` | las propias (se omiten con motivo sin motor) | `docs/lab/cierre/PRUEBAS_LOCALES_PC.md` |
| Recuperación y continuidad | `scripts/continuidad/**`, `docs/continuidad/**` | `node scripts/continuidad/verificar.mjs` | `docs/continuidad/README.md` |
| Instalador y recuperación en Windows | `electron/**`, `build/**` | pruebas de instalador (pendiente de Windows) | `docs/lab/cierre/INSTALADOR_Y_RECUPERACION.md` |
