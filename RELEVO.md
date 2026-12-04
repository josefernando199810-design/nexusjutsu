# RELEVO — estado para la próxima sesión

**Última actualización:** 2026-12-02 (noche) · **Rama activa:** `ccr-113075ca-qxrbvu`, que parte de `claude/audit-local-ai-windows-qbo0fb` e incluye todo lo de esa rama.

## Multiusuario y acceso remoto (2026-12-02, noche): ÚLTIMO ESTADO
- **Hecho en `ccr-113075ca-qxrbvu`:**
  - arreglo de descargas desde la CDN de Hugging Face (`*.hf.co`) y del aviso de RAM;
  - fases 2 a 7 de [docs/PLAN_MULTIUSUARIO.md](docs/PLAN_MULTIUSUARIO.md): acceso por Tailscale, cuentas (administración e invitado), carpetas privadas, configuraciones por usuario, cola por turnos y límites para invitados.
- **Diseño y notas de implementación:** [docs/DISENO_MULTIUSUARIO.md](docs/DISENO_MULTIUSUARIO.md). Guía para el dueño: [docs/ACCESO_REMOTO.md](docs/ACCESO_REMOTO.md).
- **Verificado aquí:**
  - `npm test` 388/388 (incluido tsc) y `npm run build`.
  - Revisión de seguridad independiente: 9 hallazgos, todos corregidos con pruebas de regresión (ver `docs/SEGURIDAD.md` y `docs/DISENO_MULTIUSUARIO.md`, «Correcciones de la revisión de seguridad»).
  - Recorrido en navegador real simulando el PC y un celular detrás de un proxy https.
  - Instalador de Windows compilado y probado en Actions (run 46848694402, commit bed4bf1).
- **Detalles menores conocidos:**
  - en un móvil de 844 px de alto el menú lateral se desplaza;
  - el aviso «Falta descargar un modelo» queda estrecho en el móvil.
- **No verificado:** nada de esto se ha probado aún en el PC real con GPU ni con Tailscale real.
- **Siguiente:** el dueño recorre [docs/PRUEBAS_PC_MULTIUSUARIO.md](docs/PRUEBAS_PC_MULTIUSUARIO.md) con el instalador de Actions de esta rama, y se corrige lo que falle.
- **Fase 1 (modelos y primera generación en GPU):** la lleva una sesión local en el PC (`D:\claude`), que anota sus resultados en el plan.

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

## Punto de recuperación de auditoría Windows — 2026-12-04

- Se verificó la rama publicada `ccr-121d3786-khqmzu` en
  `6611aaaca705e80a5634f8b0e62403c8b4c53ec9`. El trabajo local se conservó en
  un checkout separado. Comparación de historias: 83 commits exclusivos de nube,
  16 exclusivos del PC y 55 mensajes de conflicto. Sin fusión.
- Se corrigieron tres incompatibilidades: variables NSIS limitadas al
  desinstalador, comparación de carpetas de Electron respetando la opción de
  mayúsculas, y lectura de la lista de filtros FFmpeg con dos o tres marcas.
  Las pruebas específicas y el empaquetado se registran por separado.
- Next y el empaquetado NSIS/portable compilaron. Windows rechazó el inicio
  del instalador y del ejecutable Electron sin firma. Instalación definitiva,
  acceso directo, actualización y arranque de Electron quedan sin validar.
- ComfyUI v0.47.0 verificado por SHA-256, arrancado en loopback y detectó la
  RTX 5070 Ti con CUDA. Generación en GPU aún sin salida certificada en esta
  revisión. Los modelos se registraron por ruta sin copiar ni consolidar.
- PowerShell fases 1–4 ejecutadas y restantes iniciadas con estado persistente.
  El primer resumen registró 6 casos correctos, 1 fallo, 6 pendientes y 1
  bloqueado. Se corrigió el falso fallo de xfade. Siguen librsvg ausente,
  dependencias del asistente y verificación de motores. npm test registró
  406/409 aprobadas, 2 fallidas y 1 omitida antes del último ajuste de rutas.
- Chrome local: 32 rutas, 128 observaciones en cuatro vistas emuladas.
  Recursos desborda en tablet y teléfono. Doodle falló por librsvg. Cuento
  quedó esperando recursos e imagen Normal en cola, sin resultado verificado.
  Medio y Ultra, dispositivos físicos y proyectos restantes siguen pendientes.
- Se pidió pausa entre casos a las dos ejecuciones del auditor. Conservar
  logs, JSONL, estados y el Excel parcial local. El documento privado
  `CONTINUIDAD_PARA_CLAUDE.md` en la carpeta local de evidencia contiene las
  rutas, el estado de procesos, las correcciones y los pasos para retomar.
  No publicar esa carpeta, credenciales, medios, modelos ni binarios.
- Próximo bloque tras autorización del dueño: conciliar ramas preservando
  los módulos originales y los finales, compilar con firma aprobada,
  diagnosticar reservas y retomar solo lo no validado. Cámara por referencia,
  InfiniteTalk, LatentSync real y los proyectos audiovisuales siguen abiertos.
