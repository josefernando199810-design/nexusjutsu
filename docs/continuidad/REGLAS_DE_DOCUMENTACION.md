# Reglas de documentación

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa (R8–R9; R9 actualizada con la regla de guardado en GitHub) · Tipo: normativo

## R1. Cabecera fechada obligatoria

Todo documento de `docs/continuidad/`, `CLAUDE.md`, `AGENTS.md`, `MAPA_PROYECTO.md`, `RELEVO.md`, los
documentos maestros de `docs/lab/` y los `SKILL.md`/agentes de `.claude/` lleva (también se acepta
`**Actualizado:** AAAA-MM-DD`, el formato del laboratorio), en sus primeras líneas:

```
> Última actualización: AAAA-MM-DD · Sesión: <id o nombre> · Tipo: <normativo|vivo|histórico>
```

- **normativo**: reglas; cambian poco y solo por decisión del usuario o del líder.
- **vivo**: estado actual (relevo, mapa); se reescriben sus secciones de estado.
- **histórico**: registro; solo se añade al final, nunca se edita lo anterior.

`verificar.mjs` comprueba que la cabecera exista y que la fecha sea válida y no futura.

## R2. Precedencia: lo más reciente gana

1. Ante dos versiones de un mismo documento, **prevalece la de fecha de cabecera más
   reciente**. Si falta cabecera, se usa la fecha del último commit que tocó el archivo
   (`git log -1 --format=%cs -- <archivo>`); si tampoco existe, la fecha del archivo en el ZIP.
2. **Prohibido sobrescribir** un documento más reciente con uno más antiguo. El contenido
   antiguo que aporte información nueva se **incorpora** (fusión) en el documento reciente,
   marcando su procedencia: `(recuperado de ZIP, AAAA-MM-DD)`.
3. Si las fechas empatan o no se pueden determinar: no se elige a ciegas; se fusiona a mano
   y se anota el conflicto en `RELEVO.md` → «Decisiones pendientes».
4. Las reglas normativas solo las cambia el usuario (o el líder con su autorización).
   Una restricción del usuario nunca se elimina por fusión.

## R3. Bitácoras: solo se añade

- `RELEVO.md` → «Bitácora de relevos» es **histórica**: se añaden entradas al final;
  nunca se borran ni reescriben entradas anteriores (se corrigen con una entrada nueva).
- Entradas recuperadas del ZIP se insertan en su orden cronológico con la marca
  `[ZIP]`, sin reescribir las existentes.

## R4. Evidencia, no afirmaciones

- Toda cifra (commits, pantallas, pruebas) indica cómo se obtuvo (comando o archivo) o se
  marca como «declarada por el usuario, sin verificar».
- No se escribe «terminado», «funciona» o «verificado» sin la evidencia correspondiente.

## R5. Mapa siempre al día

- Crear, mover o borrar cualquier archivo versionado obliga a actualizar `REGISTRO_ARCHIVOS.md` en el mismo
  commit (`registro.mjs --actualizar` y descripción real), y el mapa de carpetas (`MAPA_PROYECTO.md` o
  `docs/lab/MAPA_TRABAJO_NUBE.md`) si cambia la estructura.
- Todo módulo `lib/lab/<x>/` aparece en `docs/lab/arquitectura/CONEXIONES.md` con sus entradas, salidas y estado.
- `verificar.mjs` falla si un archivo no está registrado, si una ruta registrada no existe o si un módulo no
  tiene conexiones documentadas; avisa de rutas inexistentes en los mapas.

## R6. Idioma y estilo

- Documentación de continuidad en español. El código, los nombres de archivo y el
  `README.md` heredado mantienen su idioma (inglés).
- Rutas siempre exactas y relativas a la raíz del repo; usar `archivo:línea` al citar código.
- Frases cortas; tablas para inventarios; nada de documentación duplicada: se enlaza.

## R7. Dónde va cada cosa

| Contenido | Ubicación |
| --- | --- |
| Reglas permanentes y restricciones del usuario | `CLAUDE.md` §2–3 |
| Estado actual, siguiente paso, bloqueos | `RELEVO.md` |
| Qué hace cada archivo | `MAPA_DEL_PROYECTO.md` |
| Documentación de uso para usuarios finales | `README.md` (no se toca en fase de continuidad) |
| Notas temporales de trabajo | scratchpad de la sesión, **nunca** el repo |

## R8. Ficha obligatoria por tarea importante

Se añade al final de `docs/lab/RELEVO_NUBE.md` → «## Registro de tareas» (sección histórica: solo se añade)
al terminar cada tarea importante, **antes** del commit de esa tarea (el commit se anota en la ficha siguiente o
con `git log`; si se conoce, se pone su hash corto):

```
### T<n> · AAAA-MM-DD · <título>
- **Objetivo:** …
- **Archivos creados:** `ruta` … · **Archivos modificados:** `ruta` …
- **Funciones y responsabilidades:** `funcion()` en `ruta` — qué hace …
- **Conexiones entre módulos:** quién llama a quién (y fila actualizada en `docs/lab/arquitectura/CONEXIONES.md`)
- **Dependencias:** paquetes, binarios, modelos, GPU …
- **Decisiones técnicas:** decisión — motivo
- **Errores encontrados:** … · **Soluciones aplicadas:** …
- **Pruebas:** comando → resultado numérico real (p. ej. `npm test` → 388/388)
- **Limitaciones:** …
- **Estado real:** verificado realmente | verificado mediante simulación | implementado sin validación real | pendiente | bloqueado (motivo)
- **Commit:** <hash corto o «ver siguiente ficha»>
- **Siguiente tarea exacta:** …
```

`verificar.mjs` marca como error una ficha cuyo **Estado real** diga «verificado realmente», «terminado» o
«completado» sin comando o cifras en **Pruebas:**, y avisa si falta **Commit:**.

## R9. Guardado en GitHub y respaldos

- Tras cada bloque de trabajo: commit **y push** a la rama de trabajo, y comprobación de que el remoto quedó al día
  (`git status -sb` sin «ahead»). Autorizado por el usuario el 2026-12-04 aunque el repositorio sea público.
- Trabajo incompleto: rama `wip/<tema>` subida a GitHub. Ningún avance queda solo en el contenedor o en un worktree.
- Nunca force push. Nunca credenciales, datos personales ni archivos privados (revisar el diff antes de subir).
- `node scripts/continuidad/respaldo.mjs` (ZIP acumulado, TAR.GZ con bundle e incremental, verificados) **solo** si el
  usuario lo pide o si falla la sincronización con GitHub. Si el push falla, se resuelve antes de seguir.
- `verificar.mjs` avisa de ramas locales con commits sin subir (error con `--estricto`).
