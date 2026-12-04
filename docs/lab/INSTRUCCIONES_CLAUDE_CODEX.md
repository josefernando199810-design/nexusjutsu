# Instrucciones para Claude, Codex u otra IA — recuperar, reconstruir y continuar Nexusjutsu

**Actualizado:** 2026-12-04. Este documento no depende del historial de ninguna conversación.

## 0. Qué hay y dónde
- **Rama principal del trabajo de la nube:** `lab/nube-fases-5-17` (parte de `f3896ce`). Código nuevo en `lib/lab/`, pruebas en `test/lab/`, documentación en `docs/lab/`. Los archivos originales de Nexusjutsu solo se tocaron en `MAPA_PROYECTO.md` (sección «Laboratorio») y `.claude/skills/` (reglas).
- **Rama `wip/genjutsu-anatomia`:** 1 commit INCOMPLETO encima del anterior (selector de anatomía del sustituto en GENJUTSU + `etapas.json`). No compila: falta `lib/lab/app/ejecutores/genjutsu-etapas.ts` con `planEtapasGenjutsu(dir, trabajo, herramienta, {duracion, fps, audio})` que llame a `construirPlanDetallado` de `lib/lab/genjutsu/etapas.ts` y escriba `etapas.json`.
- **Base de Codex en el PC:** `D:\claude\nexusjutsu`, rama `integracion/claude-cloud-fase5-20261203` (commit `72deb3b`). Allí viven `PLAN_MAESTRO.md`, `AGENTS.md`, `CLAUDE.md`, `docs/REGLAS_AGENTES.md` (no están en GitHub ni en el respaldo de la nube).
- **Orden de lectura:** `MAPA_PROYECTO.md` → `docs/lab/RELEVO_NUBE.md` → `docs/lab/PLAN_MAESTRO_NUBE.md` → `docs/lab/arquitectura/CONEXIONES.md` → `docs/lab/REGLAS_LAB.md`.
- **AVISO (2026-12-04): la rama de trabajo actual es `ccr-121d3786-khqmzu`.** La rama original `lab/nube-fases-5-17` se recuperó desde el ZIP en el commit `7b95f9d`; donde este documento dice `lab/nube-fases-5-17`, el trabajo vigente está en `ccr-121d3786-khqmzu`.

## 1. Restaurar desde el respaldo completo (`Nexusjutsu-Respaldo-Completo.tar.gz`)
```bash
tar -xzf Nexusjutsu-Respaldo-Completo.tar.gz
cd Nexusjutsu-Respaldo-Completo
sha256sum -c MANIFIESTO.sha256            # todos deben dar OK
git bundle verify historial/nexusjutsu.bundle
git clone historial/nexusjutsu.bundle nexusjutsu -b lab/nube-fases-5-17
cd nexusjutsu && git branch -a   # todas las ramas del respaldo aparecen como origin/*
```
En Windows (PowerShell) el equivalente de `sha256sum -c` es comparar `Get-FileHash -Algorithm SHA256` con el manifiesto; `RESTAURAR.md` trae un script.

## 2. Restaurar desde GitHub (solo cuando el usuario haya autorizado un repositorio PRIVADO)
```bash
git clone <url-del-repo-privado> nexusjutsu && cd nexusjutsu
git checkout lab/nube-fases-5-17
```
Mientras el origin siga siendo **público**, no se ha subido nada de esta rama (orden expresa del usuario).

## 3. Reconstruir y probar
Requisitos: Node 22+ (el laboratorio usa `--experimental-strip-types`), ffmpeg/ffprobe en el PATH para las pruebas reales, Chromium (Playwright) opcional para la prueba visual.
```bash
npm ci
npm test                                                     # 388 pruebas originales
node --test --experimental-strip-types test/lab/*.test.ts    # pruebas del laboratorio
npx tsc --noEmit                                             # 0 errores
node --experimental-strip-types lib/lab/app/iniciar.ts --datos .nexus-lab-datos --puerto 4600   # app de laboratorio (solo 127.0.0.1)
```

## 4. Integrar en la base de Codex (PC)
1. `git fetch <bundle o repo> lab/nube-fases-5-17` y crear `integracion/lab-nube` desde `integracion/claude-cloud-fase5-20261203`.
2. `git cherry-pick f3896ce..lab/nube-fases-5-17` (todo son archivos nuevos salvo `MAPA_PROYECTO.md` y `.claude/skills/`: resolver a mano conservando ambas versiones).
3. Correr las tres baterías. Conectar cada módulo según su cabecera «Integración» y `docs/lab/arquitectura/CONEXIONES.md`.

## 5. Reparar / actualizar
- Si falla una prueba: ejecutarla sola (`node --test --experimental-strip-types test/lab/<archivo>.test.ts`), leer la cabecera del módulo y su documento en `docs/lab/`.
- Las pruebas marcadas `[simulado]` no prueban GPU/Windows: no declarar nada «verificado» sin la prueba real.
- Tras cada tarea: documentar y commit (REGLAS_LAB 11–15).

## 6. Instalador de Windows
El instalador es el de la aplicación original (Electron + Next standalone): `npm run build:next` → `npm run build:electron` → `npm run dist:win` (salida en `release/`), o el workflow `.github/workflows/windows.yml` (artefacto `nexusjutsu-windows`). **La aplicación de laboratorio (`lib/lab/app`) todavía no está dentro del instalador**: primero hay que integrarla en la base de Codex (almacén ↔ `lib/store`, sesiones ↔ `lib/auth`, cola ↔ `lib/queue`, motor ↔ `lib/engine`).

## 7. Pasos en el PC que la nube no puede hacer
1 Verificar archivos · 2 Integrar · 3 Dependencias autorizadas (Python de LightX2V solo con permiso; sus kernels no tienen build oficial para Windows) · 4 Rutas reales (`D:\Nexusjutsu` app / `D:\NexusjutsuData` datos) · 5 Detectar modelos (`lib/lab/modelos/inventario.ts`, solo «registrar en sitio») · 6 Validar Windows y GPU · 7 Pruebas reales (`lib/lab/benchmark/plan.ts`) · 8 Calibrar memoria (`calibrarReservas`) · 9 Acceso móvil · 10 Instalador.

**Cierre definitivo (2026-12-04): el punto de entrada es [cierre/GUIA_DEFINITIVA_CODEX.md](cierre/GUIA_DEFINITIVA_CODEX.md)**; prevalece en el orden sobre §4, §6 y §7.

Cierre de la nube (2026-12-04): qué está verificado en la nube y qué requiere Windows, GPU o modelos reales, en `docs/lab/PLAN_MAESTRO_NUBE.md`; pasos de multidisco y reintentos en `integracion/INTEGRACION_CODEX.md` §3.6–3.8.

## 8. Integración detallada (2026-12-04)
La integración del laboratorio en la aplicación definitiva (mapa por pares almacén/sesiones/cola/motores/hardware con conflictos y resolución, carpeta `D:\NexusjutsuData`, procedimiento para ordenar `D:\lora` y demás discos, instalador, Tailscale y lista de comprobación final) está en [docs/lab/integracion/INTEGRACION_CODEX.md](integracion/INTEGRACION_CODEX.md). Es normativo y prevalece sobre §4, §6 y §7 de este documento en lo que se contradiga.
