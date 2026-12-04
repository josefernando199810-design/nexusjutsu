# Procedencia: ZIP recuperado del laboratorio (65766f9)

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: histórico

Archivos de la raíz de `Nexusjutsu-Codigo-Completo.zip` conservados tal cual (no se editan; son históricos):

| Archivo | Contenido |
| --- | --- |
| `LEEME.txt` | Qué contenía el ZIP y cómo se usaba |
| `INDICE.txt` | Estructura y función de cada archivo (origen de `docs/continuidad/REGISTRO_ARCHIVOS.md`) |
| `PENDIENTES.txt` | Dónde continuar según la sesión anterior (punto de partida de esta sesión) |
| `MANIFIESTO.sha256` | SHA-256 de los 789 archivos del ZIP |
| `LEEME_WIP.txt` | LEEME de la rama incompleta `wip/genjutsu-anatomia` |

Verificación realizada el 2026-12-04 en esta sesión:

- SHA-256 del ZIP: `f2b15200b0282410cb676175e792733f15b5e60492ccba9527854bd2bae31ed4` → coincide con el `.sha256` entregado.
- `sha256sum -c MANIFIESTO.sha256` → 789/789 correctos (786 archivos de código + LEEME, INDICE, PENDIENTES).
- Contenido de `estable/` = `59fdd33` (historial real, rama remota `claude/ecstatic-mendel-dfpbrm`) + 347 archivos nuevos
  en `lib/lab/`, `test/lab/`, `docs/lab/` + 3 documentos modificados; diferencias en `.bat` solo de fin de línea.
  Únicos archivos ausentes: los 2 vídeos excluidos a propósito por el ZIP, que siguen en el historial de git.
- Importado en el commit `7b95f9d` (etiqueta local `lab-65766f9-recuperado`). Los 93 commits individuales del laboratorio
  NO se reconstruyeron: están en `historial/nexusjutsu.bundle` del `.tar.gz` de la sesión anterior (no recibido aquí).
- Pruebas tras importar: `npm test` 388/388 (incluye `tsc --noEmit`), `test/lab` 779/779.
- Rama WIP: `wip/genjutsu-anatomia` = `7b95f9d` + parche `0001-WIP…` aplicado con `git am`; los dos archivos coinciden
  byte a byte con `archivos/` del ZIP.
