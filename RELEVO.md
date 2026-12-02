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

## Estado actual (2026-12-02, fin de la fase de desarrollo)
- Fases A–I implementadas. Evidencia en [docs/INFORME_PRUEBAS.md](docs/INFORME_PRUEBAS.md):
  - 304 pruebas;
  - 50 grafos válidos en ComfyUI v0.47.0;
  - generación real en CPU de Real-ESRGAN, BiRefNet y RIFE;
  - instalador compilado, instalado, arrancado y desinstalado en Windows por Actions.
- Herramientas conectadas a modelos abiertos permitidos en EE. UU. MiniMax H3 queda bloqueado por región.
- Documentación: README, manuales, requisitos, inventarios, seguridad, limitaciones y changelog.

## Próximos pasos
1. **El usuario** ejecuta `tools/diagnostico/diagnostico_pc.bat` y envía el resultado; con él se fijan los requisitos y los perfiles definitivos.
2. **Primera generación en GPU** en el equipo del usuario: instalar con `Nexusjutsu-Setup.exe` (artefacto `nexusjutsu-windows` de Actions), dejar que el asistente instale el motor y descargar un modelo pequeño (Z‑Image Turbo int8 o FLUX.2 klein 4B).
3. **Validar SCAIL‑2 con un vídeo real:** elegir la persona y medir memoria y tiempos.
4. **Seguridad pendiente:**
   - pasar a `utilityProcess` y `runAsNode: false`;
   - reenviador con token para ComfyUI;
   - 7‑Zip ≥ 25.01;
   - certificado de firma de código.
5. **Herramientas no disponibles:** vídeo a vídeo (plantilla Fun Control), alargar vídeo, objeto y fondo de vídeo, caras en vídeo y audio.
6. **Publicar una Release** para que funcione el actualizador.

## Errores conocidos
Ver [docs/LIMITACIONES.md](docs/LIMITACIONES.md).
