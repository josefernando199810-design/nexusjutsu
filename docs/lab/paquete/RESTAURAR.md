# Restaurar Nexusjutsu desde `Nexusjutsu-Respaldo-Completo.tar.gz`

Desde 2026-12-04 la rama de trabajo es la indicada en `ESTADO.txt` (la original `lab/nube-fases-5-17` se recuperó desde el ZIP en el commit `7b95f9d`, etiqueta `lab-65766f9-recuperado`). Los respaldos los genera `node scripts/continuidad/respaldo.mjs`.

Contenido: `codigo/` (rama de trabajo lista para usar: código, pruebas, documentación, skills y agentes en `.claude/`, workflows) · `historial/nexusjutsu.bundle` (historial Git completo: todas las ramas y etiquetas) · `parches/rama/` (commits desde `f3896ce`, para `git am`) · `parches/wip/` (rama `wip/genjutsu-anatomia`, incompleta) · `pruebas/` (resultados al crear el respaldo) · `ESTADO.txt` · `MANIFIESTO.sha256` · `INSTRUCCIONES_CLAUDE_CODEX.md`.

## Linux / macOS / Git Bash
```bash
tar -xzf Nexusjutsu-Respaldo-Completo.tar.gz && cd Nexusjutsu-Respaldo-Completo
sha256sum -c --quiet MANIFIESTO.sha256 && echo "Manifiesto OK"
git bundle verify historial/nexusjutsu.bundle
git clone -b <rama de ESTADO.txt> historial/nexusjutsu.bundle ../nexusjutsu
cd ../nexusjutsu
git branch -a        # todas las ramas ya están como origin/* (p. ej. git checkout wip/genjutsu-anatomia)
git fetch ../Nexusjutsu-Respaldo-Completo/historial/nexusjutsu.bundle 'refs/remotes/origin/*:refs/remotes/github/*'   # ramas que había en GitHub
git rev-parse HEAD^{tree}     # debe coincidir con «Árbol de la rama» de ESTADO.txt
npm ci && npm test && node --test --experimental-strip-types test/lab/*.test.ts && npx tsc --noEmit
```

## Windows (PowerShell)
```powershell
tar -xzf Nexusjutsu-Respaldo-Completo.tar.gz; cd Nexusjutsu-Respaldo-Completo
Get-Content MANIFIESTO.sha256 | ForEach-Object { $h,$f = $_ -split '\s+',2; $f=$f.TrimStart('*'); if ((Get-FileHash -Algorithm SHA256 $f).Hash.ToLower() -ne $h) { "FALLA: $f" } }
git bundle verify historial\nexusjutsu.bundle
git clone -b <rama de ESTADO.txt> historial\nexusjutsu.bundle ..\nexusjutsu
```
(Sin salida «FALLA» = manifiesto correcto.)

## Integrar en la base de Codex
Ver `INSTRUCCIONES_CLAUDE_CODEX.md`, apartado 4.

## Verificado (2026-12-04, en un directorio independiente)
Manifiesto OK (885 archivos) · bundle completo (sin historia recortada) · árbol restaurado idéntico al de `ESTADO.txt` · `codigo/` idéntico al clon · `npm ci` OK · laboratorio 779/779 · `npm test` 388/388 · `tsc` 0 errores.
Nota: el respaldo exige un repositorio con historia completa (`git fetch --unshallow` si el clon era superficial); el script lo comprueba.
