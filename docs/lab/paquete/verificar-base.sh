#!/usr/bin/env bash
# Ejecutar desde la raíz del repositorio de Codex (Git Bash en Windows):  bash <carpeta-del-paquete>/verificar-base.sh
# Compara los archivos de lib/lab, test/lab y docs/lab con la huella de la base de la nube. Solo lee; no cambia nada.
set -uo pipefail
H="$(cd "$(dirname "$0")" && pwd)/huella-base.txt"
ok=0; distinto=0; falta=0
while read -r sum f; do
  if [ ! -f "$f" ]; then echo "FALTA     $f"; falta=$((falta+1)); continue; fi
  # Normaliza CRLF por si Git en Windows convirtió los finales de línea.
  if [ "$(tr -d '\r' < "$f" | sha256sum | cut -d' ' -f1)" = "$sum" ] || [ "$(sha256sum < "$f" | cut -d' ' -f1)" = "$sum" ]; then ok=$((ok+1)); else echo "DISTINTO  $f"; distinto=$((distinto+1)); fi
done < "$H"
echo "iguales=$ok distintos=$distinto faltan=$falta"
[ "$distinto" -eq 0 ] && [ "$falta" -eq 0 ]
