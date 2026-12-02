#!/bin/bash
# uso: fetch_hf_api.sh <carpeta_cache> <repo1> <repo2> ...
# Guarda https://huggingface.co/api/models/<repo>?blobs=true como <carpeta_cache>/<owner>_<repo>.json (no repite los ya guardados).
D=$1; shift
mkdir -p "$D"
for r in "$@"; do
  f="$D/$(echo $r | tr '/' '_').json"
  [ -s "$f" ] && continue
  curl -sL --max-time 120 -o "$f" "https://huggingface.co/api/models/$r?blobs=true"
  echo "$r $(stat -c %s "$f")"
done
