# docs/REGLAS_AGENTES.md — PROVISIONAL (versión de la nube)

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: normativo (reglas 17–20 añadidas el 2026-12-04, tras T28–T35; reglas 21–25 añadidas el mismo día, tras T38–T44; reglas 26–29 tras T46–T50; reglas 30–34 añadidas el mismo día, tras T51–T60)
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

21. **Esperas por condición, nunca por tiempo fijo** (T43): toda prueba que espere un resultado usa
    `esperarCondicion` (`test/lab/ayudantes/esperar.ts`) o una señal del propio sistema, no `setTimeout`/`sleep` de
    duración fija (una espera fija de 300 ms falló bajo carga en T43). Refuerza la regla 12.
22. **El turno del asistente no depende de la conexión del cliente** (T43, T44): cerrar la pestaña, navegar o perder la
    conexión no cancela ni duplica el turno. Se cancela solo con una orden explícita (`POST /api/prompts/:id/cancelar`) y
    el cliente recupera la respuesta en curso sin lanzar otra llamada al modelo.
23. **Ningún componente sobrescribe ni borra LoRA ni archivos finales de modelos** (T42, decisión del usuario del
    2026-12-04): descargas, reparaciones, escaneos, instalador y limpiezas no borran, mueven ni sustituyen un LoRA ni un
    archivo final de modelo ya existente; un archivo con hash distinto se marca o se pone en cuarentena, no se reemplaza.
24. **Gestos táctiles con eventos sintéticos = «verificado mediante simulación»** (T41): solo un dispositivo físico permite
    «verificado realmente». Igual con Safari/Firefox si no se probaron.
25. **Formatos de API externas: solo «verificados» con respuesta real** (T38): lo contrastado con código o documentación
    oficial es «verificado en fuente oficial»; hasta tener una respuesta real guardada, no se declara verificado y nunca
    se inventan campos.

26. **Todo motor que use GPU o mucha RAM se registra en el gestor de recursos** (T46): `s.gestorRecursos.registrar`/`usar`
    (contrato `docs/lab/recursos/CONTRATO_GESTOR.md`). «Liberar» = sacar de RAM/VRAM o cerrar el proceso gestionado,
    **nunca borrar archivos**. Nunca se libera un motor con operación activa ni se cierran aplicaciones externas.
27. **Sensores sin dato = `null` con su motivo** (T47): ninguna temperatura, potencia o consumo se estima ni se inventa;
    la limpieza nunca borra lo protegido (modelos, LoRA, personajes, proyectos, generaciones aprobadas, personales,
    memoria, adjuntos) y viene desactivada por defecto.
28. **El asistente solo propone recuerdos; el usuario confirma** (T49): nada de entrenamiento ni de cambios de pesos;
    lo que llega por adjuntos o documentos recuperados es dato no confiable y nunca dispara acciones ni recuerdos.
29. **Clasificar por el código, no por las fichas** (auditoría 2026-12-04): una etapa sin manejador es «no desarrollada»,
    no «bloqueada sin motor»; al cerrar un encargo se revisa `AUDITORIA_ESTADO_REAL.md`.

30. **No eliminar ningún modelo** (T53, T60; decisión del usuario): ninguna herramienta de auditoría, clasificación o
    consolidación borra un modelo. `NO_UTIL_NEXUSJUTSU` solo aparta con `rename` en la misma unidad (un cambio de unidad
    es un fallo, nunca una copia), con manifiesto escrito antes de mover y script de restauración; no mueve nada con
    dependencias activas ni descargas en curso. Si no cabe o no se puede, el modelo se queda donde está.
31. **Conservar todos los LoRA, también los duplicados** (T53, T60): los LoRA de imagen y sus bases siempre se
    protegen; el tamaño nunca descarta un modelo. Ninguna operación automática aparta, mueve ni consolida un LoRA.
32. **Consolidar nunca aparta los originales por defecto** (T60): `--apartar-originales` exige una segunda confirmación
    expresa y excluye SIEMPRE los LoRA y los modelos con referencias activas. Aplicar `NO_UTIL` o consolidar en el PC solo
    con confirmación del usuario; la auditoría de 17 fases nunca usa `--aplicar`.
33. **Todo grafo se valida contra `/object_info` antes de enviarse** (T51, T56, T58): el grafo de ComfyUI se comprueba
    con `validarGrafoAntesDeEnviar` contra el `/object_info` del ComfyUI conectado. Un nodo o modelo ausente bloquea con su
    motivo; nunca se sustituye por otro de otra arquitectura ni se simula un resultado.
34. **Nunca degradar la calidad en silencio al reanudar** (T60): reanudar, reintentar o recuperar respeta la calidad
    pedida (p. ej. Medio/Ultra en una secuencia ejecuta solo la mejora que faltaba); si no se puede, queda bloqueado con
    motivo y el usuario decide. Refuerza la regla 15.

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
