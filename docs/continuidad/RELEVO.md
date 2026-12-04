# Relevo permanente

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: vivo

Las secciones 1–4 se **reescriben** en cada relevo (estado vivo). La sección 5 es
**histórica**: solo se añaden entradas al final.

## 1. Estado actual

- **Fase:** CONTINUIDAD (reforzar documentación, Orquestar, agentes, mapa y relevo).
  Desarrollo de funciones **en pausa** por orden del usuario.
- **Rama de trabajo:** `ccr-121d3786-khqmzu` (no fusionar en `main` sin autorización).
- **Código:** idéntico a Openjutsu `7fe118b` (50 commits heredados). Ningún archivo de
  `app/`, `components/`, `lib/`, `test/` ni `workflows/` se ha modificado en esta fase.
- **Laboratorio (93 commits, 17 pantallas, 779 pruebas):** NO está en este repositorio.
  Llegará en un ZIP.

## 2. Siguiente paso

1. Esperar el ZIP del usuario.
2. Al recibirlo: ejecutar `docs/continuidad/PROTOCOLO_RECUPERACION_ZIP.md` fase por fase,
   empezando por el punto de restauración (Fase 0).
3. Tras la conciliación, informar y **esperar orden** antes de retomar el desarrollo.

## 3. Bloqueos y riesgos

- Sin el ZIP no se puede verificar nada del laboratorio; las cifras son declaradas.
- Causa probable de la pérdida anterior: el `.gitignore` heredado excluía `CLAUDE.md` y
  `AGENTS.md`, así que la documentación de continuidad nunca llegaba a git. **Corregido.**
- Las sesiones en la nube son efímeras: lo que no se sube con `git push` se pierde.

## 4. Decisiones pendientes

- Nombre del producto en código (`openjutsu`) vs. Nexusjutsu: se mantiene `openjutsu`
  hasta que el usuario decida.
- Destino final del trabajo (¿`main`?, ¿PR?): pendiente de autorización.

## 5. Bitácora de relevos (histórico — solo añadir al final)

### 2026-12-04 · session_01FUpGGhSkAnKqtjV7rikVBa · Fase CONTINUIDAD
- **Encargo:** reforzar reglas de documentación, Orquestar, agentes, mapa y sistema de
  relevo; no tocar funciones.
- **Hecho:** `.gitignore` deja de excluir `CLAUDE.md`/`AGENTS.md`; creados `CLAUDE.md`,
  `AGENTS.md`, `docs/continuidad/` (índice, reglas, mapa con capas A/B, protocolo ZIP,
  relevo), agentes y skills de proyecto en `.claude/`, hook `SessionStart`,
  `scripts/continuidad/` (inicio, verificar, comparar-zip), paso de verificación en CI.
- **Evidencia:** `node scripts/continuidad/verificar.mjs` sin errores; `npm test` y
  `npm run build` ejecutados (ver informe de la sesión).
- **No verificado:** contenido del laboratorio (sin ZIP).
- **Siguiente:** recuperación del ZIP según protocolo.
