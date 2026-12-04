# Reglas de documentación

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: normativo

## R1. Cabecera fechada obligatoria

Todo documento de `docs/continuidad/`, `CLAUDE.md`, `AGENTS.md` y los `SKILL.md`/agentes de
`.claude/` lleva, en sus primeras líneas:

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

- Crear, mover o borrar un archivo de código, prueba, workflow, script o configuración de
  `.claude/` obliga a actualizar `MAPA_DEL_PROYECTO.md` en el mismo commit.
- `verificar.mjs` falla si un archivo rastreado de esas carpetas no aparece en el mapa.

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
