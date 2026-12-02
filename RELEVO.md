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

## Hecho (verificado)
- Auditoría: `docs/auditoria/`.
- Next.js 16.4.6, sin vulnerabilidades en producción.
- Pruebas: 253/253 (`npm test`, incluido tsc).
- **Instalador de Windows:** GitHub Actions (`windows.yml`) en `windows-latest` hace todo esto en verde (commit d76e78d):
  - compila `Nexusjutsu-Setup.exe` y la versión portable;
  - instala en silencio y comprueba ejecutable, servidor, 7za, catálogo, acceso directo y entrada de desinstalación;
  - ejecuta la prueba de arranque;
  - desinstala en silencio y comprueba que todo se eliminó y que los datos se conservaron.
- **Grafos de herramientas:** 15 plantillas oficiales de ComfyUI convertidas y aceptadas por ComfyUI v0.41.2 real (`comfy-validate.yml`, `workflows/tools/VALIDACION.md`).
- **Backend:**
  - Ajustes, hardware real (nvidia-smi y PowerShell) y monitor de recursos.
  - Biblioteca persistente, personajes, proyectos y cola con etapas.
  - Bloqueo de H3 por región; mensajes en español.
- **Administrador de modelos:** catálogo verificado de 34 modelos (licencias oficiales, sha256 y tamaños reales) y descargas reanudables con verificación, deduplicación, pausa y reparación.
- **Motor ComfyUI gestionado:** instalación verificada por digest, supervisor con reinicios, `/api/engine` y liberación de memoria con la cola vacía.
- **Interfaz nueva en español:** portada, creación en dos columnas, biblioteca, personajes, proyectos, modelos, cola, configuración y asistente. Lo heredado queda en `/clasico`.
- **Seguridad:** autorización en todas las páginas cuando hay contraseña.

## En curso (2.ª oleada)
- **Conexión real de cada herramienta con ComfyUI:** detección y selección de personas, varios personajes, audio, traducción de instrucciones y generación real en CPU dentro de Actions.
- **Token de Hugging Face** para los modelos con acceso condicionado (FLUX 3).
- **Traducción de `/clasico`.**

## Pendiente de validar en el equipo del usuario
- Generación real en GPU.
- Instalación de ComfyUI portable con GPU.
- Diagnóstico de hardware (`tools/diagnostico`).
