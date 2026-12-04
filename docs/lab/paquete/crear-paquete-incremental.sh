#!/usr/bin/env bash
# Crea el paquete incremental de recuperación: SOLO los commits posteriores a la etiqueta local `base-relevo-32`
# (los 32 commits que Codex ya recibió). Salida: .export/nexusjutsu-lab-incremental.tgz (excluida de git).
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
BASE=base-relevo-32
OUT=.export/incremental
grep -qx "/.export/" .git/info/exclude 2>/dev/null || echo "/.export/" >> .git/info/exclude
rm -rf "$OUT" && mkdir -p "$OUT/parches"
git format-patch -q --binary "$BASE..HEAD" -o "$OUT/parches"
# Huella de la base: sha256 de cada archivo del laboratorio tal como estaba en la base (para comprobar la copia de Codex).
git ls-tree -r --name-only "$BASE" -- lib/lab test/lab docs/lab | while read -r f; do
  printf '%s  %s\n' "$(git show "$BASE:$f" | sha256sum | cut -d' ' -f1)" "$f"
done > "$OUT/huella-base.txt"
cp docs/lab/paquete/verificar-base.sh docs/lab/paquete/LEEME_INCREMENTAL.md "$OUT/"
git log --oneline "$BASE..HEAD" > "$OUT/commits.txt"
git diff --stat "$BASE..HEAD" > "$OUT/resumen-cambios.txt"
tar -C .export -czf .export/nexusjutsu-lab-incremental.tgz incremental
echo "Paquete: .export/nexusjutsu-lab-incremental.tgz ($(wc -l < "$OUT/commits.txt") commits)"
