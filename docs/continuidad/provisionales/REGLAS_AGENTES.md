# docs/REGLAS_AGENTES.md — PROVISIONAL (versión de la nube)

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: normativo (reglas 17–20 añadidas el 2026-12-04, tras T28–T35)
> **PROVISIONAL.** El `docs/REGLAS_AGENTES.md` real solo existe en el PC del usuario y no se ha visto. Este archivo
> reúne las reglas de agentes vigentes en la nube para conciliarlas con el real; no lo sustituye.

Fuentes que reúne: `docs/lab/REGLAS_LAB.md` (reglas 1–15 del laboratorio), `.claude/skills/orquestar/SKILL.md`,
`.claude/agents/*.md`, `CLAUDE.md` §2–3 y el encargo del usuario de 2026-12-04.

## Reglas para todo agente

1. **Regla suprema:** mapa, relevo y recuperación antes que cualquier desarrollo. Nada queda solo en una conversación,
   sesión, agente, worktree o servidor temporal.
2. El coordinador asigna a cada agente: objetivo, archivos permitidos (lista cerrada), prohibidos, skills a cargar,
   criterio de aceptación y comando de prueba. **Un archivo, un dueño a la vez.**
3. El agente entrega al coordinador: implementación, pruebas (comando + cifras reales), documentación (texto para la
   ficha R8) y limitaciones. No hace push; solo hace commit si el encargo lo dice (p. ej. en su worktree).
4. El coordinador no acepta resultados sin revisar el diff y repetir las pruebas; integra todo worktree en la rama de
   sesión antes de cerrar la tarea y elimina el worktree.
5. No borrar ni debilitar pruebas; no modificar una prueba para ocultar un error real.
6. No eliminar funciones existentes ni cambiar diseños aprobados sin autorización.
7. Seguridad: nunca deserializar pickle/.ckpt/.pt; nunca ejecutar archivos desconocidos; validar rutas contra raíces
   permitidas (incluidas UNC, «C:foo», enlaces y junctions); motores solo en loopback; nada a servicios externos.
8. Etiquetado honesto del estado: verificado realmente · verificado mediante simulación · implementado sin validación
   real · pendiente · bloqueado.
9. Textos visibles en español; TypeScript estricto ESM compatible con `--experimental-strip-types`; sin dependencias
   nuevas sin justificar licencia, tamaño y necesidad.
10. Ningún agente despliega, borra datos del usuario ni expone servicios.
11. Guardado (usuario, 2026-12-04): el coordinador hace commit y push a GitHub tras cada bloque; trabajo incompleto en
    ramas `wip/<tema>` subidas; sin force push; sin credenciales ni datos personales; nada solo en worktrees.

12. **Pruebas sin tiempos fijos** (T19): esperar por condición (`test/lab/ayudantes/esperar.ts`), nunca con `setTimeout`
    fijo; no subir límites ni quitar aserciones para «estabilizar». Si una prueba es inestable, buscar la causa raíz
    (puede ser un defecto real, como `detener()` en T19).
13. **Toda corrección con una prueba que falle sin ella** (comprobado deshaciendo el cambio). Si una prueba existente
    afirmaba el defecto (p. ej. la fuga M1 en T27), se corrige su aserción explicándolo en la ficha, sin debilitarla.
14. **Privacidad en vistas compartidas** (T27): los mensajes visibles a todos (disponibilidad, cola, recursos) nunca
    incluyen datos de trabajos, discos, modelos ni rutas de otros usuarios.
15. **Nunca degradar calidad automáticamente** (T24/T26): selección de motor, perfil de memoria y recuperación solo
    cambian CÓMO se ejecuta; bajar precisión, resolución, pasos, fps, duración o modelo exige decisión explícita del usuario.
16. **Encargo cerrado:** cada agente recibe una lista cerrada de archivos; si el defecto está fuera, lo describe con
    archivo:línea y no lo toca. El coordinador registra solo los archivos que integra (filtra filas de otros agentes) y
    guarda el trabajo en curso de los agentes en `wip/agentes-en-curso` sin mezclarlo en la rama de trabajo.

17. **Pruebas fuera de la lista** (T29, T35): un agente no modifica pruebas que no estén en su lista, salvo una
    adaptación justificada que no debilite la comprobación (misma aserción sobre la conducta nueva pedida por el
    usuario). La declara en su informe con archivo y motivo; nunca borra ni relaja.
18. **Gestores con red** (T28, T32): exigen consentimiento de administración por cada operación (pedir no es
    descargar) y solo HTTPS a hosts permitidos, con revalidación de redirecciones; sin secretos en la interfaz; pickle
    rechazado por defecto.
19. **Nunca esqueleto humano por defecto** (T29): ave, serpentiforme y «otro» no usan el esqueleto humano de forma
    implícita; sin mapeo explícito validado van por máscaras y flujo.
20. **No sustituir un motor en silencio** (T30): si Remotion o FFmpeg no están disponibles, la operación queda «no
    disponible» o pide decisión al usuario; nunca se cambia de motor sin avisar ni se baja la calidad.

## Especialidades → skill a cargar

| Especialidad | Skill | Agente base |
| --- | --- | --- |
| Arquitectura | `arquitectura-software` | `arquitecto` (opus) |
| Seguridad | `auditoria-seguridad` | `revisor` (opus) |
| Interfaz | `diseno-ui-ux` | `implementador` / `Desarrollador` (sonnet) |
| ComfyUI | `comfyui` | `implementador` |
| LightX2V, GPU | `optimizacion-gpu` | `implementador` |
| Modelos y LoRA | `modelos-lora` | `implementador` / `Explore` |
| Vídeo, motion graphics | `motion-graphics` | `implementador` |
| IA local | `ia-local` | `implementador` |
| Pruebas | `pruebas-automatizadas` | `probador` (sonnet) |
| Windows y Electron | `windows-electron` | `implementador` |
| Documentación y recuperación | `documentacion-relevo`, `git-recuperacion`, `relevo` | `documentador` (haiku) |
