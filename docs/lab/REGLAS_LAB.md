# Reglas del laboratorio en la nube (rama local `lab/nube-fases-5-17`)

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa (cabecera añadida tras recuperar el ZIP 65766f9) · Tipo: normativo

Esta rama parte de `f3896ce` (388 pruebas), **no** de la versión actual de Codex en el PC (`integracion/claude-cloud-fase5-20261203`, commit `72deb3b`, 613 pruebas). Por eso aquí solo se hacen **contratos, investigación y componentes aislados integrables**. Nada de lo hecho aquí está integrado en la aplicación.

## Reglas para todo agente
1. **Solo archivos nuevos** dentro de tu carpeta asignada: `lib/lab/<area>/` y `test/lab/<area>*.test.ts` (y, si te lo piden, `docs/lab/`). **No modifiques ningún archivo existente** (ni `lib/`, `app/`, `components/`, `package.json`, `tsconfig.json`, RELEVO, MAPA…).
2. Puedes **importar solo tipos** de `lib/contracts.ts` (`import type`) y módulos nativos de Node (`node:*`). No importes módulos de ejecución de `lib/` (ajustes, almacén, etc.): recibe dependencias por parámetro (inyección) para que el módulo sea integrable en la versión de Codex sin chocar.
3. **Sin dependencias nuevas** (ni npm ni pip). TypeScript estricto, ESM, imports con extensión `.ts` (p. ej. `import { x } from "./perfiles.ts"`), compatible con `node --experimental-strip-types` (nada de `enum`, `namespace` ni parámetros de propiedad en constructores).
4. Textos visibles (mensajes de error para el usuario, etiquetas) **en español**. Identificadores en inglés o español, coherentes dentro del módulo.
5. Cada módulo empieza con un comentario de cabecera: qué hace, de qué depende al integrarse (qué módulo existente de Nexusjutsu/Codex debería reutilizar o sustituir) y qué falta verificar.
6. Pruebas con `node:test` y `node:assert/strict` en `test/lab/`. Ejecutar: `node --test --experimental-strip-types test/lab/<archivo>.test.ts`. Tipos: `npx tsc --noEmit` (ignora errores en carpetas de otros agentes; los tuyos deben ser cero). `tsconfig.json` ya incluye `lib/**` y `test/**`.
7. Etiqueta honesta: las pruebas con dobles son **simuladas**. Nada de afirmar resultados de GPU, modelos o Windows.
8. **No hagas commit ni push.** El coordinador integra.
9. Seguridad: nunca deserializar archivos inseguros (pickle/.ckpt/.pt), nunca ejecutar código de terceros, validar rutas contra directorios raíz permitidos, no enviar datos fuera de `127.0.0.1`.
10. Responde con: archivos creados, comandos ejecutados con resultado real (nº de pruebas), decisiones, dependencias de integración y lo no verificado. Breve.

Contexto del proyecto: [MAPA_PROYECTO.md](../../MAPA_PROYECTO.md). Almacén JSON atómico existente: `lib/store/index.ts`. Hardware existente: `lib/system/hardware.ts`. Cola: `lib/queue/`. Motor ComfyUI: `lib/engine/`. Herramientas: `lib/tools/`.

## Regla permanente de continuidad (2026-12-04, del usuario; para todos los agentes y fases)
11. **Documentar y guardar después de CADA tarea**, no solo al final. Actualizar: `MAPA_PROYECTO.md` (sección del laboratorio), `docs/lab/MAPA_TRABAJO_NUBE.md`, `docs/lab/RELEVO_NUBE.md`, `docs/lab/PLAN_MAESTRO_NUBE.md` (el `PLAN_MAESTRO.md` real solo existe en el PC) y la documentación técnica del área.
12. Cada avance registra: qué se investigó · qué se implementó · rutas exactas · funciones creadas/modificadas · conexiones entre módulos y motores · dependencias · decisiones y motivos · pruebas y resultados · errores y soluciones · pendientes · tareas parciales · limitaciones · último commit · **siguiente paso exacto**.
13. Nada aislado ni sin documentar: si algo no puede integrarse aún, registrar dónde está, cómo funciona, qué necesita y cómo se conectará (ver `docs/lab/arquitectura/CONEXIONES.md`).
14. ~~Commits locales progresivos y paquete acumulado; nunca push sin autorización~~ **Sustituida el 2026-12-04 por el usuario:** commit **y push** a GitHub tras cada bloque (aunque el origin sea público), trabajo incompleto en ramas `wip/<tema>` subidas, sin force push, sin credenciales ni datos personales; paquetes ZIP/TAR.GZ solo a petición o si falla el push.
15. Cualquier IA (Claude, Codex, ChatGPT…) debe poder seguir desde el último commit leyendo solo `MAPA_PROYECTO.md` → `docs/lab/RELEVO_NUBE.md` → `docs/lab/PLAN_MAESTRO_NUBE.md`, sin el historial de la conversación.
16. (2026-12-04, cierre definitivo) Pruebas sin tiempos fijos, cada corrección con prueba que falle sin ella, privacidad en vistas compartidas, nunca degradar la calidad automáticamente y encargos con lista cerrada de archivos: detalle en `docs/continuidad/provisionales/REGLAS_AGENTES.md` reglas 12–16.
17. (2026-12-04, T38–T44) Reglas 21–25 de `docs/continuidad/provisionales/REGLAS_AGENTES.md`: esperas por condición, turno del asistente independiente del cliente, nunca sobrescribir ni borrar LoRA ni archivos finales de modelos, gestos táctiles sintéticos = «verificado mediante simulación» y formatos de API externas solo verificados con respuesta real.
