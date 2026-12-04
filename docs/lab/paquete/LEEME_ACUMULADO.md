# Paquete acumulativo del laboratorio en la nube (todas las sesiones)

Contiene **todos** los avances del laboratorio desde su comienzo: los commits de la rama `lab/nube-fases-5-17` posteriores a
`f3896ce` («Actualizar RELEVO con la revisión de seguridad, la verificación en navegador y el instalador final», que ya está
en el repositorio de Codex). Todo vive en `lib/lab/`, `test/lab/` y `docs/lab/` (más las skills de `.claude/`); **ningún
archivo original cambia** (`archivos-originales-cambiados.txt` debe estar vacío).

## Contenido
- `nexusjutsu-lab.bundle`: historial completo (git bundle; necesita `f3896ce` en el repositorio de destino).
- `parches/NNNN-*.patch`: los mismos commits como parches (`git format-patch --binary`), por si el bundle no encaja.
- `commits.txt`, `resumen-cambios.txt`, `HEAD.txt`: lista de commits, archivos cambiados y commit final.
- `RELEVO_NUBE.md`, `MAPA_TRABAJO_NUBE.md`: estado, qué es REAL / SIMULADO / pendiente en el PC.

## ¿Cuál uso?
- **Si Codex no integró nada todavía, o quieres empezar limpio:** este paquete (opción A o B).
- **Si ya integraste los 32 commits de la sesión 1 y el incremental de la sesión 2:** usa el paquete incremental, que lleva
  solo lo nuevo. Los identificadores de la sesión 1 no coinciden con estos (la rama se reconstruyó en la sesión 2; ver
  `LEEME_INCREMENTAL.md`).

## A) Con el bundle (recomendado) — Git Bash, Codex detenido, árbol limpio
```
git status --short                                   # vacío
git cat-file -t f3896ce                              # debe decir: commit
git fetch /ruta/acumulado/nexusjutsu-lab.bundle lab/nube-fases-5-17:lab/nube-acumulado
git switch -c integracion/lab-nube lab/nube-acumulado
node --test --experimental-strip-types test/lab/*.test.ts   # 537/537 en la nube
npm test                                                     # 388/388 en la nube
npx tsc --noEmit
```
Para llevarlo a la rama de trabajo de Codex: `git switch <rama-de-codex> && git merge --no-ff integracion/lab-nube`
(solo añade archivos en lib/lab, test/lab, docs/lab y .claude).

## B) Con parches
```
git switch -c integracion/lab-nube f3896ce   # o la rama de Codex si contiene f3896ce
git am -3 /ruta/acumulado/parches/*.patch
```
Si un parche falla: `git am --abort`, y aplica el bundle (opción A).

## Arrancar la aplicación de laboratorio
```
node --experimental-strip-types lib/lab/app/iniciar.ts --datos .nexus-lab-datos --puerto 4600
```
Abre http://127.0.0.1:4600 → /bienvenida crea la cuenta de administración. Solo escucha en 127.0.0.1. En «Configuración»
indica la URL local de ComfyUI y del servidor de chat; «Recursos de procesamiento» muestra lo que se detectó realmente.

## Lo que queda para Codex (no se pudo hacer en la nube)
1. **GPU real (RTX 5070 Ti):** ComfyUI con un checkpoint SDXL → Crear imagen; ComfyUI_IPAdapter_plus → referencias @n;
   Wan 2.x → Crear video; un workflow de vídeo (p. ej. VACE) importado (desde una cuenta de administración, activado y compartido) como plantilla con `{{video}}`, `{{prompt}}`,
   `{{mascara}}` → Editar video con IA y GENJUTSU. Pruebas: las marcadas SIMULADO en `MAPA_TRABAJO_NUBE.md`.
2. **Chat local real** (llama.cpp / Ollama / LM Studio) → Creación de prompts.
3. **Windows:** rutas, `rename` atómico con antivirus, fuentes de Motion Graphics, instalador.
4. **Tailscale + dos equipos** → Nexus Worker.
5. **Integración definitiva** en la aplicación original: almacén ↔ `lib/store`, sesiones ↔ `lib/auth`, cola ↔ `lib/queue`,
   motor ↔ `lib/engine` + `lib/system/hardware.ts` (cada módulo de `lib/lab/app` lo indica en su cabecera).
