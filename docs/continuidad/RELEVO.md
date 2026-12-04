# Relevo permanente

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: vivo

Las secciones 1–4 se **reescriben** en cada relevo (estado vivo). La sección 5 es **histórica**: solo se añaden
entradas al final. El detalle por tarea (fichas R8) está en `docs/lab/RELEVO_NUBE.md` → «Registro de tareas».

## 1. Estado actual

- **Punto de recuperación Windows del 2026-12-04:** la auditoría de escritorio está en pausa entre casos. Consultar el [relevo local saneado](../../RELEVO.md#punto-de-recuperación-de-auditoría-windows--2026-12-04) y, en el PC, `CONTINUIDAD_PARA_CLAUDE.md` junto a las evidencias. Hay tres correcciones locales de compatibilidad. El binario sin firmar fue bloqueado por Windows. ComfyUI responde con CUDA y la generación de la nueva instalación sigue pendiente de validación.

- **Encargo «Cierre definitivo del desarrollo, secuencia cinematográfica y preparación de auditoría local»: COMPLETADO en
  la nube (T51–T63).** Puntos principales:
  - GENJUTSU con las 16 etapas con manejador, puntos por personaje y estado de etapas en pantalla (T56, T58).
  - Secuencia cinematográfica completa: guía, escenas, Ultra, «Animar escena», montaje con ffmpeg/Remotion y nodos en el
    editor (T52, T54, T58, T59).
  - Imagen por arquitectura (Z-Image, FLUX, FLUX.2, Qwen Image/Edit) validada contra `/object_info` (T51).
  - Auditoría multidisco de modelos que nunca borra y conserva los LoRA (T53, T60).
  - Asistente conectado y perfil de 32 GB (T55).
  - Ejecutor único de 17 fases para Codex (T57).
  - Revisión independiente y correcciones (T60), documentación (T61), auditoría de toda la interfaz (T62) y demo en PC,
    tablet y teléfono (T63).
  - **Punto de entrada para Codex:** `docs/lab/cierre/INICIO_RAPIDO_CODEX.md`.
- **Fase:** DESARROLLO AUTÓNOMO según el encargo de 2026-12-04 (prioridades 0–10,
  `docs/continuidad/provisionales/PLAN_MAESTRO.md`). Encargo «Completar funciones pendientes» (2026-12-04) **implementado en
  la nube** (T28–T37): buscador de recursos, anatomías de ave/serpentiforme/otro, Remotion junto a FFmpeg, desinstalación
  conservadora + `D:\descargas_nexusjutsu` + multidisco verificado de extremo a extremo, gestor de descargas, editor visual de
  nodos, carpetas vigiladas, regeneración selectiva + etapa 13 «unión» + 5–12 escenas, e integración. Después:
  «Últimos ajustes» (T38–T41), asistente completo y flotante (T42–T44), y el encargo «Asistente inteligente, optimización
  global y revisión visual» (T45–T50):
  - gestor global de recursos;
  - sensores y panel `/recursos`;
  - limpieza segura;
  - Doodle 2D;
  - memoria/RAG del asistente;
  - demostración visual en `docs/lab/demo/`;
  - auditoría en `docs/lab/cierre/AUDITORIA_ESTADO_REAL.md`.
  Lo que sigue sin implementar o solo puede validarse en el PC: esa auditoría, `COBERTURA_PLAN.md` §3 y `PLAN_MAESTRO_NUBE.md`.
- **Rama de trabajo:** `ccr-121d3786-khqmzu`, subida a `origin` y al día. Historial real: `59fdd33` → `7b95f9d`
  (laboratorio recuperado, etiqueta `lab-65766f9-recuperado`) → `c2767e9` (continuidad) → bloques T0–T50 de esta sesión.
- **Ramas auxiliares:** `wip/genjutsu-anatomia` (integrada, `a8baa26`); `wip/agentes-en-curso` (instantáneas de agentes
  en curso; todo su contenido revisado ya está en la rama de trabajo: obsoleta, no se borra sin autorización).
- **Guardado:** regla R9 (commit y push tras cada bloque; sin force push; respaldos solo a petición o si falla el push).
- **Pruebas (2026-12-04, tras T63, batería final):**
  - `test/lab/*.test.ts`: 1623/1627 (4 omitidas: 3 del buscador en vivo, 1 de `pwsh`).
  - `test/lab/pc/*.test.ts`: 8 correctas, 36 omitidas por falta de motores reales (se ejecutan en el PC).
  - `npm test`: 409/409, más `tsc`.
  - `npm run build`: 0.
- **Pruebas anteriores (2026-12-04, tras T50):** `test/lab` 1393/1396 (3 omitidas: buscador en vivo), `npm test` 409/409 (incluye
  `tsc --noEmit`), `npm run build` correcto. Tras T37: 402/402 y 1251/1251; antes 1062/1062 (T27) y 1007/1007 tres veces seguidas (T19); navegador real (Chromium) también para el editor de nodos.
- **Hecho hoy (fichas en `docs/lab/RELEVO_NUBE.md`):** T0 recuperación · T1 reglas/validación · T2 GENJUTSU anatomías ·
  T3 auditoría de seguridad · T4 Motion flujos · T5 guía Codex · T6 edición inteligente · T7 árbitro + OOM · T8 biblioteca
  multicarpeta · T9 calidad y reintentos · T10 canalización y etapas · T11 cableado · T12 asistente Ollama · T13
  motion-flujo y pantallas · T14 revisión independiente · T15 correcciones · T16 pantalla del asistente · T17
  reintentos y «Reiniciar desde cero» · T18 almacenamiento multidisco · T19 pruebas ffmpeg estables bajo carga · T20
  instalador y recuperación · T21 pantallas y controles · T22 cobertura del plan · T23 inventario de integración · T24
  selección sin degradar · T25 pruebas locales del PC · T26 perfil automático sin bajar precisión · T27 seguridad T16–T19 · T28 buscador · T29 anatomías · T30 Remotion · T31 desinstalación y multidisco e2e · T32 gestor
  de descargas · T33 editor de nodos · T34 carpetas vigiladas · T35 regeneración, unión y escenas · T36 anatomía en etapas
  y D1/D2 · T37 integración · T38 contratos del buscador · T39 carpetas como entrada de nodos · T40/T41 etapas 10/11 y
  gestos del editor · T42 descargas únicas · T43 asistente con adjuntos · T44 chat flotante · T45 pruebas de descargas sin
  intermitencia · T46 gestor global de recursos · T47 sensores, panel y limpieza · T48 Doodle 2D · T49 memoria y RAG del
  asistente · T50 demostración visual y auditoría.

## 2. Siguiente paso

000. **En el PC (Codex): `docs/lab/cierre/INICIO_RAPIDO_CODEX.md` → `scripts\auditoria\Auditar-Nexusjutsu.ps1 -Fases 1,2,3,4`,
   después el resto de fases.** Codex solo ejecuta y corrige incompatibilidades de Windows. Validaciones concretas:
   `GUIA_DEFINITIVA_CODEX.md` §8. No aplicar NO_UTIL ni consolidar sin confirmación del usuario.
00. **«Asistente inteligente, optimización global y revisión visual» (2026-12-04): COMPLETADO en la nube** (T45–T50).
   Lo que debe validar Codex: pasos 26–35 de `docs/lab/cierre/GUIA_DEFINITIVA_CODEX.md`. Brechas reales:
   `docs/lab/cierre/AUDITORIA_ESTADO_REAL.md` (GENJUTSU no llega de extremo a extremo; la etapa 10 no tiene motor en la app).
0. **Encargo final de la nube (2026-12-04): COMPLETADO.** (1) Reintentos → T17; (2) multidisco → T18; (3) pruebas
   ffmpeg → T19 (causa real en `detener()`, corregida con prueba); (4) mapa, plan, relevo e instrucciones para Codex al
   día; ninguna rama borrada; sin ZIP. Qué está verificado en la nube y qué requiere Windows, GPU o modelos reales:
   `docs/lab/PLAN_MAESTRO_NUBE.md` → «Verificado en la nube frente a lo que requiere el PC».
1. **«Completar funciones pendientes» (2026-12-04): COMPLETADO en la nube** (T28–T37). Lo que debe validar Codex: pasos
   14–21 de `docs/lab/cierre/GUIA_DEFINITIVA_CODEX.md`.
1b. **Cierre definitivo de la nube (2026-12-04): COMPLETADO** (puntos 1–10 del encargo; T20–T27). En la nube no queda
   trabajo útil que pueda validarse sin Windows, GPU o modelos reales.
2. **En el PC (Codex): empezar por `docs/lab/cierre/GUIA_DEFINITIVA_CODEX.md`** (orden exacto de integración en 21 pasos,
   pruebas, errores conocidos, dependencias, criterios de aceptación). Primer comando:
   `scripts\pruebas-pc\Ejecutar-PruebasPC.ps1 -Fases entorno,gpu,motores,benchmark`.
3. Commit y push tras cada bloque; comprobar `git status -sb`.

## 3. Bloqueos y riesgos

- **Riesgos del cierre (T51–T63):**
  - Pendiente de confirmar en el PC:
    - `SaveVideo` con `format.codec` frente a `codec` (la plantilla nueva y la antigua difieren);
    - nombres de codificadores y VAE por arquitectura;
    - umbrales de evaluación de secuencia (estimados);
    - SAM 2 con puntos reales;
    - LatentSync, RIFE y SeedVR2.
  - En FAT/exFAT, mover sin enlaces es un riesgo aceptado.
  - La cámara no se estima en GENJUTSU.
  - Pendiente de Windows: la sintaxis del .ps1.
  - La etapa «bloqueados por falta de modelo» de abajo es anterior: las 16 etapas ya tienen manejador.
- Sin GPU, Windows, modelos, ComfyUI, LightX2V, Ollama, Tailscale ni discos `D:` en la nube: todo lo que depende de
  ellos está «verificado mediante simulación» o «implementado sin validación real» (nombres de nodos RIFE/FILM/SeedVR2,
  flags de arranque de ComfyUI, firmas de familias de modelos, `qwen3.5:9b`, `keep_alive: 0`).
- Bloqueado por falta de modelo: transcripción y muletillas (Whisper local), seguimiento de personajes (detector),
  etapas GENJUTSU 2–5 y 7–15 (motores de GPU), regeneración por tramo de la calidad.
- Seguridad pendiente de `docs/SEGURIDAD.md`: L8 (puerto de métricas de LightX2V), X2/X3 (TOCTOU, baja; X3 incluye
  `escribirExtraModelPaths`), X4 (URLs loopback en `image_path`); junctions NTFS y FIFO en Windows. M1 y B1–B6 (T27): corregidos.
- Instalador (T20): H3 (desinstalar borra `models\`), H4 (sin copia de `db\` antes de actualizar), H5 (sin modo seguro),
  H2 en NSIS: pendientes de Windows (`docs/lab/cierre/INSTALADOR_Y_RECUPERACION.md`).
- Dos colas sin árbitro común hasta integrar `lib/queue` (paso 6 de la guía).
- `npm run build` terminaba con código 1 por el aviso de vulnerabilidad de Next.js: revisar al tocar el build.
- Ramas de sesiones anteriores en `origin` (`ccr-113075ca-qxrbvu`, `claude/audit-local-ai-windows-qbo0fb`,
  `claude/ecstatic-mendel-dfpbrm`) y `wip/agentes-en-curso`: no se borran sin autorización.

## 4. Decisiones pendientes

- **Decididas por el usuario (2026-12-04, encargo «Completar funciones pendientes»):** una sola aplicación final (el
  laboratorio es temporal y sus funciones se integran en el programa original); «Crear video» con 5 escenas por defecto,
  ampliable a 12; Remotion y FFmpeg complementarios según la operación; `D:\descargas_nexusjutsu` entre las ubicaciones
  conocidas de modelos; la desinstalación conserva por defecto modelos, LoRA, proyectos y datos personales (borrarlos
  exige una confirmación independiente y explícita); no se elimina ninguna rama antigua.
- **Decididas por el usuario (2026-12-04, encargo «Últimos ajustes de integración»):** (1) un **único gestor de descargas**
  centralizado para toda la aplicación que reúna `DownloadManager` (original) y el gestor del laboratorio sin duplicar
  descargas, colas, registros, archivos ni recursos; (2) anatomías: sin mapeo compatible se conserva el modo de máscaras y
  movimiento, informando claramente de sus limitaciones; nunca esqueleto humano para animales ni bajada silenciosa de calidad;
  (3) el archivo de una carpeta vigilada debe ser entrada real de los nodos (vídeo, imagen, audio, automatizaciones) y nunca
  se procesa mientras se copia o descarga; (4) editor de nodos con rehacer, zoom con dos dedos, desplazamiento táctil,
  selección múltiple, duplicar nodos, guardado automático seguro y adaptación a PC, tablet y teléfono; (5) manejadores de las
  etapas 10 y 11 preparados sin GPU, con la ejecución real pendiente para Codex; (6) buscador: contratos de API verificados
  con la documentación oficial o, si no es posible, pruebas preparadas y lista exacta para Codex; (7) confirmadas: una sola
  aplicación Nexusjutsu, 5 escenas por defecto ampliables a 12, Remotion y FFmpeg complementarios, desinstalación
  conservadora, almacenamiento multidisco nativo, **conservar todas las ramas antiguas** y **conservar todos los LoRA de
  imágenes** (ninguna operación automática los borra, mueve ni sustituye).
- **Encargo del usuario (2026-12-04, «Asistente IA completo y flotante»):** un solo asistente con dos modalidades — chat
  completo (se conserva en el menú con todas sus funciones) y chat flotante en la esquina inferior derecha de todas las
  pantallas — con el mismo motor, historial y conversaciones; adjuntos múltiples de todos los formatos; análisis solo con
  herramientas locales detectadas (sin simular); conexión con la pantalla y el proyecto activos; confirmación antes de
  modificar nada; procesamiento local, historial por usuario y coordinación con el gestor de recursos sin interrumpir
  generaciones. Contrato: `docs/lab/asistente/CONTRATO_CHAT.md`.
- **Encargo del usuario (2026-12-04, «Asistente inteligente, optimización global y revisión visual»):** asistente especializado en
  Nexusjutsu con memoria persistente por usuario (confirmado frente a supuesto; consultar, editar, desactivar y borrar), RAG
  y biblioteca de conocimientos con actualización incremental, experiencias de trabajos, herramientas y skills, sin entrenar
  ni tocar pesos; aprovechar Qwen 3.5 9B y los modelos de visión ya instalados sin descargar otros sin comprobar; **gestor
  global de recursos prioritario** (ampliar el existente, no otro): todos los motores con carga bajo demanda, liberación
  por inactividad (3 min configurable, por motor), liberación manual, un solo pesado, aplicaciones externas, reserva para
  Windows, OOM y procesos bloqueados; el asistente no compite por la GPU; perfiles para Ryzen 7 7800X3D + RTX 5070 Ti 16 GB +
  32/64 GB sin bajar calidad sin autorización; supervisión de temperaturas y recursos sin inventar sensores; panel
  /recursos reutilizado; limpieza que nunca borra modelos, LoRA, personajes, proyectos, generaciones aprobadas, archivos
  personales ni memoria; estilo Doodle 2D dentro de Historias animadas; demostración visual completa y auditoría del
  estado real; privacidad local y Tailscale privado.
- **Resueltas:** fusión de gestores de descargas (→ único gestor) y «ave sin mapeo» (→ máscaras y movimiento con aviso).

- Conciliar en el PC `PLAN_MAESTRO.md`, `docs/REGLAS_AGENTES.md`, `AGENTS.md`, `CLAUDE.md` con sus provisionales.
- Nombre en código (`openjutsu` en partes heredadas) vs. Nexusjutsu: se mantiene hasta que decida el usuario.
- «Reintentar» reanuda desde el manifiesto (decidido por el usuario el 2026-12-04: se conserva y se añade «Reiniciar desde cero»).
- Decisiones D1, D8, D9 de `docs/lab/cierre/COBERTURA_PLAN.md`, prefijo `/lab`, política de motores con `modelos: []`
  y confirmación aparte para `models\` al desinstalar (guía de Codex §5).
- Borrado de `wip/agentes-en-curso` y de las ramas antiguas de `origin`: el usuario ordena **no eliminarlas todavía** (2026-12-04).

### Encargo «Cierre definitivo del desarrollo, secuencia cinematográfica y preparación de auditoría local» (usuario, 2026-12-04)

Hacer en la nube todo el desarrollo posible; Codex solo ejecuta, mide, compara y corrige incompatibilidades de Windows.

**Bloques del encargo**
1. GENJUTSU completo: manejadores de las 16 etapas, `motorFragmentos` cableado y workflows ComfyUI con nodos reales verificados en el código fuente oficial.
2. Nuevo módulo **Secuencia cinematográfica**:
   - menú justo debajo de «Crear imagen»;
   - reutiliza el motor de imagen y las calidades Normal/Medio/Ultra;
   - guía visual con bloqueos y editor de escenas;
   - «Mejorar secuencia a Ultra» y «Crear video secuencial» con ffmpeg/Remotion;
   - contrato en `docs/lab/secuencia/CONTRATO_SECUENCIA.md`.
3. Integración de motores, modelos y workflows sin inventar nodos ni endpoints.
4. Biblioteca multidisco sin copiar archivos: `D:\lora`, `C:\Users\<usuario>\Downloads\Nexusjutsu`, `Downloads`, `C:\Forge-Neo`…
5. Motor automatizado de auditoría de modelos, reanudable y con invalidación.
6. Clasificación de modelos y carpeta `NO_UTIL_NEXUSJUTSU` (subcarpetas 01–05, en la misma unidad).
   - **Nunca borrar nada**; los LoRA de imagen y sus bases siempre se conservan.
7. Consolidación preparada; los traslados solo los hace Codex.
8. Optimización final y asistente conectado (planificación de secuencias).
9. Ejecutor único de 17 fases para Codex, reanudable.
10. Auditoría de interfaz, revisión independiente, demo actualizada e inicio rápido para Codex.

**Hardware definitivo**
- 7800X3D, RTX 5070 Ti 16 GB, **32 GB de RAM (ya no se ampliará a 64 GB)**, MSI MAG B650 Tomahawk WiFi, Windows.
- Disco D: aplicación, motores, modelos, LoRA, workflows, configuración y bases de datos.
- Disco C: imágenes, vídeos, audios, exportaciones y temporales.

## 5. Bitácora de relevos (histórico — solo añadir al final)

### 2026-12-04 · session_01FUpGGhSkAnKqtjV7rikVBa · Fase CONTINUIDAD
- **Encargo:** reforzar reglas de documentación, Orquestar, agentes, mapa y sistema de
  relevo; no tocar funciones.
- **Hecho:** `.gitignore` deja de excluir `CLAUDE.md`/`AGENTS.md`; creados `CLAUDE.md`,
  `AGENTS.md`, `docs/continuidad/` (índice, reglas, mapa con capas A/B, protocolo ZIP,
  relevo), agentes y skills de proyecto en `.claude/`, hook `SessionStart`,
  `scripts/continuidad/` (inicio, verificar, comparar-zip), paso de verificación en CI.
- **Evidencia:** `node scripts/continuidad/verificar.mjs` sin errores; `npm test` y
  `npm run build` ejecutados (ver informe de la sesión).
- **No verificado:** contenido del laboratorio (sin ZIP).
- **Siguiente:** recuperación del ZIP según protocolo.

### 2026-12-04 · session_01FUpGGhSkAnKqtjV7rikVBa · Fase CONTINUIDAD (verificación)
- **Evidencia de la entrada anterior:** `verificar.mjs` OK; en prueba negativa detecta
  fecha que retrocede, entrada de bitácora alterada y archivo sin mapear. `npm test`:
  131/131 en verde. `npm run build`: compila todas las rutas pero sale con código 1, igual
  que en el commit heredado `7fe118b` (registrado en §3). `comparar-zip.mjs` probado con un
  directorio falso: clasifica archivos, compara fechas de cabecera y avisa de symlinks.
- **Corrección:** el mapa decía 155 pruebas (conteo por grep); la cifra verificada es 131.
- **Siguiente:** recuperación del ZIP según protocolo.

### 2026-12-04 · session_01FUpGGhSkAnKqtjV7rikVBa · Fase DESARROLLO AUTÓNOMO (recuperación)
- **Encargo:** recuperar el ZIP del laboratorio, reforzar reglas permanentes, validación y respaldos; después
  prioridades 1–10 de forma autónoma.
- **Hecho:** ZIP verificado (SHA-256 y 789/789 del manifiesto) e importado sobre el historial real `59fdd33`
  (commit `7b95f9d`); rama WIP separada; sistema de continuidad fusionado (`c2767e9`); validador ampliado,
  registro de 799 archivos, provisionales de los documentos del PC, script de respaldos. Fichas T0 y T1 en
  `docs/lab/RELEVO_NUBE.md`.
- **Evidencia:** `npm test` 388/388, `test/lab` 779/779 tras importar.
- **Decisión:** el repositorio `origin` es público → no se sube el laboratorio; respaldos descargables.
- **Siguiente:** seguridad (Prioridad 1) y GENJUTSU (Prioridad 2), después respaldo.

### 2026-12-04 · session_01FUpGGhSkAnKqtjV7rikVBa · Regla permanente de guardado
- **Encargo del usuario:** commit y push a GitHub tras cada bloque (aunque el repositorio sea público), trabajo
  incompleto en ramas independientes subidas, sin force push, sin credenciales ni datos personales, respaldos
  ZIP/TAR.GZ/bundle solo a petición o si falla la sincronización, y ahorro de tokens.
- **Hecho:** regla incorporada en `CLAUDE.md`, `AGENTS.md`, `.claude/skills/orquestar/SKILL.md`,
  `.claude/skills/relevo/SKILL.md`, los 7 agentes de `.claude/agents/`, R9 de las reglas, regla 14 de
  `docs/lab/REGLAS_LAB.md` y el provisional de reglas de agentes. `verificar.mjs` sustituye el aviso de respaldo por
  el de commits sin subir. Push de `ccr-121d3786-khqmzu` (`f46021a..5581079`, fast-forward) y de `wip/genjutsu-anatomia`.
- **Evidencia:** `git push` sin errores; `git status -sb` sin «ahead»; revisión de credenciales con `git grep` sin
  coincidencias (solo `.env.example`, plantilla sin valores).
- **Siguiente:** integrar seguridad (P1), edición inteligente (P8), flujos de Motion (P9) y guía Codex (P10) al terminar sus agentes.

### 2026-12-04 · session_01FUpGGhSkAnKqtjV7rikVBa · Cierre del desarrollo autónomo en la nube (T6–T16)
- **Hecho:** prioridades 3–10 integradas (edición inteligente, árbitro + OOM, biblioteca multicarpeta, calidad y
  reintentos, canalización y etapas, asistente Ollama, motion-flujo, pantallas); revisión independiente (T14) sin
  hallazgos críticos ni altos y sus 11 hallazgos corregidos (T15) con pruebas que fallan sin la corrección; cuelgue del
  motor con un chat que no responde corregido (T16).
- **Evidencia:** `test/lab` 971/971, `npm test` 388/388, `verificar.mjs` sin errores, rama al día con `origin`.
- **No verificado:** todo lo que requiere GPU, Windows, modelos reales, Ollama o los discos `D:`.
- **Siguiente:** validaciones en el PC (`docs/lab/PLAN_MAESTRO_NUBE.md` → «Validaciones en el PC»).

### 2026-12-04 · session_01FUpGGhSkAnKqtjV7rikVBa · Encargo final de la nube (T17–T19) y entrega a Codex
- **Hecho:** «Reintentar» desde la última etapa válida + «Reiniciar desde cero» + invalidación selectiva (T17);
  almacenamiento multidisco con identidad de volumen, desconexión, estados, sin descargas duplicadas, YAML para ComfyUI y
  argumentos para Forge Neo sin enlaces simbólicos (T18); pruebas ffmpeg estables bajo carga con la causa real corregida
  en `detener()` (T19); mapas, plan, relevo e instrucciones para Codex actualizados.
- **Evidencia:** `test/lab` 1007/1007 ×3, `npm test` 388/388, `verificar.mjs` sin errores, rama al día con `origin`.
- **Ramas:** ninguna borrada (orden del usuario).
- **No verificado:** Windows, GPU, modelos reales, ComfyUI/Forge Neo reales, SSD extraíble (tabla en `PLAN_MAESTRO_NUBE.md`).
- **Siguiente:** integración definitiva de Codex en el PC (`docs/lab/integracion/INTEGRACION_CODEX.md` §3.6–3.8).

### 2026-12-04 · session_01FUpGGhSkAnKqtjV7rikVBa · Cierre definitivo del desarrollo en la nube (T20–T27)
- **Hecho:** instalador/recuperación (H1 y H2 corregidos en `electron/`), auditoría de pantallas con prueba automática
  (0 destinos rotos), cobertura del plan, inventario de integración, selección sin degradar (7 defectos), perfil
  automático sin bajar precisión, sistema de pruebas locales del PC, revisión de seguridad T16–T19 (M1 y B1–B6
  corregidos, `cmd.exe`/`powershell.exe` por ruta absoluta) y guía definitiva para Codex.
- **Evidencia:** `test/lab` 1062/1062, `npm test` 390/390, `verificar.mjs` sin errores, rama al día con `origin`.
- **Ramas:** ninguna borrada. Sin ZIP.
- **No verificado:** Windows, GPU, modelos reales, ComfyUI/LightX2V/Ollama/Forge Neo reales, Tailscale real.
- **Siguiente:** `docs/lab/cierre/GUIA_DEFINITIVA_CODEX.md` en el PC.

### 2026-12-04 · «Completar funciones pendientes» (T28–T37) · session_01FUpGGhSkAnKqtjV7rikVBa
- Ocho funciones implementadas con agentes en paralelo (archivos disjuntos) e integradas por el coordinador; decisiones del
  usuario aplicadas (5 escenas por defecto hasta 12; Remotion y FFmpeg complementarios; `D:\descargas_nexusjutsu`;
  desinstalación que conserva datos salvo confirmación explícita; ninguna rama borrada).
- Multidisco: comprobado que está implementado, con prueba de extremo a extremo por HTTP (T31).
- Pruebas: `npm test` 402/402, `test/lab` 1251/1251, `tsc` limpio. Sin GPU, Windows ni modelos reales: nada de eso se declara verificado.

### 2026-12-04 · «Asistente inteligente, optimización global y revisión visual» (T45–T50) · session_01FUpGGhSkAnKqtjV7rikVBa
- **Gestor global de recursos** (amplía el árbitro, no lo duplica):
  - motores registrados, carga bajo demanda e inactividad de 3 min configurable;
  - liberación manual, que nunca borra archivos;
  - un trabajo pesado a la vez;
  - el asistente responde sin GPU o espera, y nunca interrumpe.
- **Supervisión y limpieza:**
  - sensores con `null` honesto cuando no hay dato;
  - perfil 7800X3D/5070 Ti/32→64 GB;
  - panel `/recursos`;
  - limpieza desactivada por defecto que nunca toca lo protegido.
- **Doodle 2D** con render real en Linux.
- **Asistente:** memoria por usuario que el usuario confirma, experiencias medidas y RAG con BM25 más embeddings solo si ya están instalados.
- **Demostración visual:** 39 capturas y vídeo, con 0 errores y 0 desbordamientos.
- **Auditoría por el código:** GENJUTSU solo ejecuta de verdad las etapas 1 y 6 en la app.
- **Pruebas:** `test/lab` 1393/1396 (3 omitidas a propósito), `npm test` 409/409, build correcto.
- **Sin verificar:** Windows, GPU, modelos ni sensores reales; nada de eso se declara verificado.
- **Ramas:** ninguna borrada. Sin ZIP.
- **Siguiente:** guía Codex, pasos 26–35.

### 2026-12-04 · «Cierre definitivo del desarrollo, secuencia cinematográfica y preparación de auditoría local» (T51–T63) · session_01FUpGGhSkAnKqtjV7rikVBa
- Bloques: T51 imagen por arquitectura · T52 montaje · T53 auditoría de modelos · T54 Secuencia cinematográfica ·
  T55 asistente conectado · T56 GENJUTSU 16 etapas · T57 ejecutor único · T58 puntos GENJUTSU y «Animar escena» · T59 nodos de
  secuencia · T60 revisión independiente y correcciones · T61 documentación · T62 auditoría de interfaz · T63 demo.
- Batería final: `test/lab` 1623/1627 (4 omitidas) · `test/lab/pc` 8 + 36 omitidas · `npm test` 409/409 · build 0.
- Ningún modelo borrado ni movido. Ninguna rama borrada. Sin ZIP, PR ni fusión en `main`.
- Incidencia de documentación: en T60 se añadió el comando de prueba a la línea «Pruebas» de la ficha T52 de `RELEVO_NUBE.md`
  (añadido; no se quitó nada).
- Siguiente: Codex en el PC con `docs/lab/cierre/INICIO_RAPIDO_CODEX.md`.
