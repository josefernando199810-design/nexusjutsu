#!/usr/bin/env bash
# Respaldo COMPLETO y recuperable de Nexusjutsu (no incremental): código de la rama, historial Git entero en un bundle
# verificable (todas las ramas y etiquetas), parches acumulados desde f3896ce, la rama WIP, documentación, pruebas, skills,
# agentes y workflows (van dentro del código), instrucciones de restauración y manifiesto SHA-256.
# Uso: bash docs/lab/paquete/crear-respaldo-completo.sh [carpeta-salida]   (por defecto .export/)
# No incluye: datos de usuario (.nexus-lab-datos, D:\NexusjutsuData), pesos de modelos, node_modules, secretos (.env*).
set -euo pipefail
RAMA="${RAMA:-lab/nube-fases-5-17}"
BASE="${BASE:-f3896ce}"
RAIZ="$(git rev-parse --show-toplevel)"
SAL="$(realpath -m "${1:-$RAIZ/.export}")"
NOMBRE="Nexusjutsu-Respaldo-Completo"
TMP="$(mktemp -d)"; D="$TMP/$NOMBRE"
mkdir -p "$D"/{codigo,historial,parches/rama,parches/wip,pruebas}
cd "$RAIZ"
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "Hay cambios sin commit: haz commit antes de respaldar." >&2; exit 1; }

[ "$(git rev-parse --is-shallow-repository)" = "false" ] || { echo "Clon superficial: ejecuta «git fetch --unshallow origin» antes (si no, el bundle no se puede restaurar)." >&2; exit 1; }
git archive --format=tar "$RAMA" | tar -x -C "$D/codigo"
git bundle create "$D/historial/nexusjutsu.bundle" --all
git bundle verify "$D/historial/nexusjutsu.bundle" >/dev/null
git format-patch -q -o "$D/parches/rama" "$BASE..$RAMA"
if git rev-parse -q --verify wip/genjutsu-anatomia >/dev/null; then git format-patch -q -o "$D/parches/wip" "$RAMA..wip/genjutsu-anatomia" || true; fi

{
  echo "Respaldo creado: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "Rama principal: $RAMA  último commit: $(git rev-parse "$RAMA")"
  echo "Árbol de la rama (git rev-parse $RAMA^{tree}): $(git rev-parse "$RAMA^{tree}")"
  echo "Commits desde $BASE: $(git rev-list --count "$BASE..$RAMA")"
  echo; echo "Ramas incluidas en el bundle:"; git for-each-ref --format='  %(refname) %(objectname:short) %(subject)' refs/heads refs/remotes refs/tags
  echo; echo "Últimos 15 commits de $RAMA:"; git log --oneline -15 "$RAMA" | sed 's/^/  /'
} > "$D/ESTADO.txt"

# Resultados de pruebas (los genera quien llama: PRUEBAS_DIR con *.txt)
if [ -n "${PRUEBAS_DIR:-}" ] && [ -d "$PRUEBAS_DIR" ]; then cp "$PRUEBAS_DIR"/*.txt "$D/pruebas/" 2>/dev/null || true; fi
cp "$RAIZ/docs/lab/paquete/RESTAURAR.md" "$D/RESTAURAR.md"
cp "$RAIZ/docs/lab/INSTRUCCIONES_CLAUDE_CODEX.md" "$D/INSTRUCCIONES_CLAUDE_CODEX.md"

# Comprobaciones de privacidad: ni secretos ni pesos ni vídeos personales.
if find "$D/codigo" -type f \( \( -name '.env*' ! -name '.env.example' \) -o -name '*.safetensors' -o -name '*.gguf' -o -name '*.ckpt' -o -name '*.pt' -o -name '*.pth' \) | grep -q .; then echo "Archivo prohibido en el respaldo" >&2; exit 1; fi
if grep -rIlE --exclude=crear-respaldo-completo.sh '(ghp_|github_pat_|sk-ant-|hf_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16})' "$D/codigo" >/dev/null 2>&1; then echo "Posible credencial en el código" >&2; grep -rIlE --exclude=crear-respaldo-completo.sh '(ghp_|github_pat_|sk-ant-|hf_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16})' "$D/codigo" >&2; exit 1; fi

(cd "$D" && find . -type f ! -name MANIFIESTO.sha256 -print0 | sort -z | xargs -0 sha256sum > MANIFIESTO.sha256)
mkdir -p "$SAL"
tar -C "$TMP" -czf "$SAL/$NOMBRE.tar.gz" "$NOMBRE"
sha256sum "$SAL/$NOMBRE.tar.gz" | tee "$SAL/$NOMBRE.tar.gz.sha256"
rm -rf "$TMP"
