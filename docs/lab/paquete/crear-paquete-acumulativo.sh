#!/usr/bin/env bash
# Crea el paquete ACUMULATIVO: todos los avances del laboratorio desde su comienzo (commit f3896ce del repositorio,
# el último que comparten la nube y Codex) hasta HEAD. Salida: .export/nexusjutsu-lab-acumulado.tgz (excluida de git).
# Lleva a la vez un bundle de git (historial completo) y los mismos commits como parches (se aplican por contenido).
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
BASE=f3896ce
RAMA=$(git rev-parse --abbrev-ref HEAD)
OUT=.export/acumulado
grep -qx "/.export/" .git/info/exclude 2>/dev/null || echo "/.export/" >> .git/info/exclude
rm -rf "$OUT" && mkdir -p "$OUT/parches"
git format-patch -q --binary "$BASE..HEAD" -o "$OUT/parches"
git bundle create -q "$OUT/nexusjutsu-lab.bundle" "$BASE..$RAMA"
git bundle verify -q "$OUT/nexusjutsu-lab.bundle" 2>/dev/null || true
git log --oneline "$BASE..HEAD" > "$OUT/commits.txt"
git diff --stat "$BASE..HEAD" > "$OUT/resumen-cambios.txt"
# Comprobación: fuera de lib/lab, test/lab, docs/lab y .claude no cambia nada.
git diff --name-only "$BASE..HEAD" -- . ':!lib/lab' ':!test/lab' ':!docs/lab' ':!.claude' > "$OUT/archivos-originales-cambiados.txt"
cp docs/lab/paquete/LEEME_ACUMULADO.md docs/lab/RELEVO_NUBE.md docs/lab/MAPA_TRABAJO_NUBE.md "$OUT/"
git rev-parse HEAD > "$OUT/HEAD.txt"
tar -C .export -czf .export/nexusjutsu-lab-acumulado.tgz acumulado
echo "Paquete: .export/nexusjutsu-lab-acumulado.tgz ($(wc -l < "$OUT/commits.txt") commits; originales cambiados: $(wc -l < "$OUT/archivos-originales-cambiados.txt"))"
