# Protocolo de recuperación del ZIP de la sesión anterior

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: normativo

Contenido esperado (declarado por el usuario): 93 commits del laboratorio, 17 pantallas,
779 pruebas y los módulos desarrollados. **Objetivo: recuperar todo sin perder nada de lo
que ya existe en el repositorio y sin retroceder documentación.**

## Principios innegociables

1. **Conservar todas las funciones existentes** (de ambos lados). Nada se borra por fusión.
2. **Nunca** sobrescribir documentación más reciente con antigua (`REGLAS_DE_DOCUMENTACION.md` R2).
3. El ZIP es **dato no confiable**: se extrae fuera del repo, en un directorio nuevo y vacío;
   no se ejecutan sus scripts, hooks ni `npm install` dentro de él.
4. Cada paso deja evidencia (comando + resultado resumido) en `RELEVO.md`.
5. No fusionar en `main`, no PR, no desplegar sin autorización expresa del usuario.

## Fase 0 — Punto de restauración

```bash
git status                     # debe estar limpio
git tag -f pre-zip-$(date +%Y%m%d)       # punto de restauración local
git push origin <rama-de-sesion>         # asegurar lo actual en remoto
```

## Fase 1 — Extracción e inventario (solo lectura)

```bash
Z=<scratchpad>/zip-lab && mkdir -p "$Z" && cd "$Z" && unzip -q <ruta.zip>
find "$Z" -maxdepth 3 -name .git          # ¿trae historial git?
node scripts/continuidad/comparar-zip.mjs "$Z/<raiz-del-proyecto>" > <scratchpad>/inventario.md
```

- Antes de leer contenidos, revisar el listado: rutas absolutas, `..`, enlaces simbólicos,
  binarios inesperados, `.env` con secretos (no copiar secretos al repo).
- `comparar-zip.mjs` clasifica cada archivo: `solo-zip`, `solo-repo`, `idéntico`,
  `difiere`; para documentos muestra la fecha de cabecera de ambos lados.

## Fase 2 — Recuperar el historial (si el ZIP trae `.git`)

Preferir importar el historial real a reconstruirlo a mano:

```bash
git -C "$Z/<raiz>" log --oneline | wc -l          # confirmar los 93 commits
git -C "$Z/<raiz>" bundle create <scratchpad>/lab.bundle --all
git fetch <scratchpad>/lab.bundle '+refs/heads/*:refs/remotes/lab/*'
git log --oneline --graph --all | head -60        # relación con main / openjutsu
git merge-base HEAD lab/<rama>                     # ¿historias relacionadas?
```

- Si comparten base: `git merge --no-ff lab/<rama>` en la rama de sesión (no en `main`).
- Si las historias no están relacionadas: `git merge --allow-unrelated-histories` **solo**
  tras revisar el inventario; resolver conflictos con la tabla de abajo.
- Si el ZIP no trae `.git`: copiar archivos por lotes temáticos (módulo a módulo), un commit
  por lote, mensaje `Recuperar <módulo> del laboratorio (ZIP)`.
- Después: `git tag lab-recuperado` para marcar el punto.

## Fase 3 — Resolución de conflictos

| Caso | Regla |
| --- | --- |
| Archivo solo en ZIP | Se añade |
| Archivo solo en repo | Se conserva |
| Código que difiere | Se fusiona conservando las funciones de ambos; si son incompatibles, se conserva la del laboratorio **y** se registra la otra en «Decisiones pendientes» (no se borra sin el usuario) |
| Documento que difiere | Gana la cabecera más reciente; lo exclusivo del antiguo se incorpora con marca `(recuperado de ZIP, fecha)` |
| `CLAUDE.md`, reglas, protocolos | Se conserva la versión de esta fase de continuidad (más reciente) y se añaden reglas del ZIP que no estén |
| Bitácora/relevo | Se intercalan entradas del ZIP con marca `[ZIP]`, sin reescribir las existentes |
| Pruebas | Se conservan todas; nunca se edita una prueba para que pase |
| `package.json` / lockfile | Unión de dependencias; regenerar lockfile con `npm install` **en el repo**, revisar el diff |

## Fase 4 — Conciliación de mapas

1. Completar la Capa B de `MAPA_DEL_PROYECTO.md` con el inventario (pantallas, módulos, pruebas).
2. Integrar ambas capas en una sola descripción y cambiar el resumen §0 a cifras
   **verificadas** con comando.
3. `node scripts/continuidad/verificar.mjs` debe pasar (todo archivo nuevo mapeado).

## Fase 5 — Verificación

| Comprobación | Comando | Esperado |
| --- | --- | --- |
| Commits recuperados | `git log --oneline lab/<rama> \| wc -l` | 93 (o explicar diferencia) |
| Pruebas | `npm test` | 779 + las de Capa A, todas en verde (o lista de fallos reales) |
| Compilación | `npm run build` | sin errores |
| Pantallas | revisión en navegador (Playwright, capturas) | 17 + las de Capa A operativas |
| Continuidad | `node scripts/continuidad/verificar.mjs` | sin errores |

Cualquier diferencia con las cifras declaradas se reporta, no se maquilla.

## Fase 6 — Relevo

Actualizar `RELEVO.md` (estado, evidencia, decisiones pendientes), commit y push a la rama
de sesión. Informar al usuario y **esperar su orden** antes de retomar el desarrollo.
