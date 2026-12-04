# Paquete incremental del laboratorio en la nube (sesión 2)

Contiene **solo** los commits hechos después de los 32 commits que Codex ya integró (`nexusjutsu-lab-paquete.tgz`).
Todo sigue siendo componente aislado en `lib/lab/`, `test/lab/` y `docs/lab/`. No toca archivos originales.

## Contenido
- `parches/NNNN-*.patch`: los commits nuevos, en orden (`git format-patch`).
- `commits.txt`, `resumen-cambios.txt`: lista de commits y archivos cambiados.
- `huella-base.txt` + `verificar-base.sh`: sha256 de cada archivo del laboratorio en la base de la nube, para comprobar que la copia de Codex es la misma antes de aplicar.

## Por qué parches y no bundle
La sesión 2 empezó en un contenedor nuevo sin la rama `lab/nube-fases-5-17` (nunca se subió: el origin es público). La rama se **reconstruyó reproduciendo el historial de la sesión 1**: mismo contenido (247/247 pruebas del laboratorio y 388/388 originales), pero **otros identificadores de commit**. Un bundle exigiría esos commits; los parches se aplican por contenido.

Diferencias conocidas de la reconstrucción respecto a la copia de Codex:
- `lib/lab/motion/subtitulos.ts` línea 43: en la copia de la nube U+200B se escribe como escape `"\\\u200b"`; en la copia original probablemente es el carácter invisible literal. Son equivalentes. Si `verificar-base.sh` marca solo este archivo como DISTINTO, es esto.
- El commit F7 de prompts quedó en otra posición del historial (mismo contenido).

## Integración exacta (en el PC, con Codex detenido y el árbol limpio)
Git Bash, desde la raíz del repositorio de Codex:
```
git status --short                       # debe salir vacío
git switch -c integracion/lab-nube-s2    # rama nueva desde donde integraste los 32 commits
bash /ruta/incremental/verificar-base.sh # iguales=N distintos=0 faltan=0 (o solo subtitulos.ts, ver arriba)
git am -3 /ruta/incremental/parches/*.patch
node --test --experimental-strip-types test/lab/*.test.ts
npm test
```
PowerShell:
```
git switch -c integracion/lab-nube-s2
git am -3 (Get-ChildItem C:\ruta\incremental\parches\*.patch | Sort-Object Name | ForEach-Object FullName)
node --test --experimental-strip-types (Get-ChildItem test\lab\*.test.ts | ForEach-Object FullName)
npm test
```
Si `git am` se detiene por un conflicto (p. ej. porque Codex ya modificó un archivo del laboratorio al integrar las fases 5 y 6): `git am --show-current-patch=diff`, resolver, `git add`, `git am --continue`. Para abandonar sin tocar nada: `git am --abort`.

Si Codex ya **movió** módulos del laboratorio a su ubicación definitiva (p. ej. `lib/lab/workflows/biblioteca.ts` → `lib/workflows/...`), aplicar con `git am -3 --directory=` no sirve; mejor aplicar en una rama aparte sobre la base del laboratorio y llevar el diff a mano. Cada parche explica en su mensaje qué cambia y por qué.

## Qué hay en esta sesión
Ver `docs/lab/MAPA_TRABAJO_NUBE.md` (estado por prioridad) y `docs/lab/RELEVO_NUBE.md` (sección "Sesión 2").
