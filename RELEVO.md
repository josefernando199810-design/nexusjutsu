# RELEVO — estado para la próxima sesión

**Última actualización:** 2026-12-02 · **Rama:** `claude/audit-local-ai-windows-qbo0fb`

## Decisiones firmes
1. **Nombre: Nexusjutsu.** Identidad azul eléctrico y violeta; logotipo en `public/brand/nexusjutsu-mark.svg`. Se conserva la atribución MIT del Openjutsu original (D3voz).
2. **Región principal: EE. UU.** La licencia oficial de MiniMax H3 (§I.5, leída el 2026-12-02) excluye EE. UU., la UE, el Reino Unido y Corea del Sur. Con esas regiones, H3 no se instala ni se habilita. El código heredado se conserva, bloqueado por región.
3. **Motor: ComfyUI gestionado** dentro del servidor Next (`lib/engine`, se activa con `NEXUSJUTSU_MANAGED_ENGINE=1`). Se usa ComfyUI portable oficial con versión fijada y digest de GitHub verificado.
4. **Escritorio: Electron más electron-builder** (NSIS en español, `Nexusjutsu-Setup.exe`, más una versión portable).
5. **Persistencia: JSON local con escritura atómica** en `NEXUSJUTSU_DATA_DIR`. Sin dependencias nativas.
6. **Herramientas nuevas: plantillas oficiales de ComfyUI** (paquete PyPI `comfyui-workflow-templates-json`), convertidas a formato API y validadas contra ComfyUI real en GitHub Actions.
7. **Infraestructura: GitHub Actions.** Desde este contenedor GitHub está bloqueado salvo el repositorio propio, así que el `.exe` se compila y se prueba en `windows-latest` y los workflows se validan en `ubuntu`. El repositorio es público, sin coste.

## Respaldo
- Commit `7fe118b` (main antes de la auditoría) y etiqueta local `respaldo-pre-auditoria-2026-12-02`.
- **No se pudo subir la etiqueta:** el proxy git de la sesión solo admite push a la rama de trabajo (la API de refs da 403). El commit ya está en `origin/main`, que sirve como punto de restauración en GitHub.

## Hecho
- Auditoría: `docs/auditoria/`.
- Next.js actualizado a 16.4.6 (`npm audit` sin vulnerabilidades); 131/131 pruebas pasan.
- Contrato de arquitectura: `lib/contracts.ts` y `docs/arquitectura/CONTRATO.md`.

## En curso
Agentes en worktrees separados: modelos y licencias, backend, motor, escritorio, descargas de modelos e interfaz. El coordinador fusiona los resultados.

## Pendiente de validar en el equipo del usuario
- Generación real en GPU.
- Instalación de ComfyUI portable con GPU.
- Diagnóstico de hardware (`tools/diagnostico`).
