# Conexiones del Nexus AI Engine (laboratorio) — dónde está cada pieza y cómo se enchufa

**Actualizado:** 2026-12-04 (tras conectar admisión, calidad y modelos a la app) (conciliación tras la recuperación del ZIP) · **Rama local:** `lab/nube-fases-5-17` · Regla: ningún módulo queda aislado sin decir aquí cómo se conecta.

## Diagrama de flujo de un trabajo
```
Pantalla (lib/lab/app/paginas/*)  ──►  cola persistente (lib/lab/app/nucleo/trabajos.ts)
                                         │
                                         ▼
     recursos/hardware.ts ─► recursos/admision.ts (admitir | esperar | rechazar, sin bajar calidad)
     recursos/reservas.ts ─┘          │
                                       ▼
                         recursos/arbitro.ts  (1 motor pesado a la vez; gancho «antes de pesado» = /free de ComfyUI
                                       │       o descarga del servidor LightX2V)
                                       ▼
 motores/catalogo.ts + historial.ts ─► motores/selector.ts ─► motores/canalizacion.ts
                                                                │   (ComfyUI prep → LightX2V → ComfyUI refinado →
                                                                │    RIFE/FILM → SeedVR2 → ffmpeg)
                                                                ▼
                              ejecutores: lib/lab/app/ejecutores/comfy.ts (ComfyUI real, HTTP+WS)
                                          motores/lightx2v-cliente.ts (servidor LightX2V, solo 127.0.0.1)
                                          lib/lab/video/ffmpeg.ts (ffmpeg real)
                                                                │
                     genjutsu/etapas.ts (16 etapas, claves) ◄───┤──► etapas/manifiesto.ts + etapas/reanudar.ts
                     genjutsu/plan-largo.ts (≤5 min)            │    (intermedios con sha256, reanudar sin repetir)
                                                                ▼
                              calidad/metricas-ffmpeg.ts ─► calidad/evaluar.ts ─► calidad/reintentos.ts ─► calidad/decision.ts
                                                                │                 (solo lo afectado, máx. 2, mejor)
                                                                ▼
                              recursos/monitor.ts (picos) ─► motores/historial.ts + benchmark/almacen.ts
                              recursos/recuperacion.ts (OOM: liberar, esperar, estrategia más eficiente)
```

## Tabla de conexiones
| Módulo | Entra desde | Sale hacia | Estado de la conexión |
|---|---|---|---|
| `lib/lab/recursos/hardware.ts` | runner `nvidia-smi` (array de args), `node:os`, `fs.statfs` | `admision.ts`, `snapshot.ts` (`inventarioASnapshot`), pantalla Recursos | **Conectado** (guardián de la cola y tarjeta «Protección de recursos» de /recursos) |
| `recursos/reservas.ts` | Configuración (valores por defecto estimados) | `admision.ts`, `monitor.ts` | Pendiente de calibrar con muestras reales del PC (`calibrarReservas`) |
| `recursos/admision.ts` | trabajo + `ToolNeeds` (perfiles.ts) + inventario | cola: esperar/rechazar con motivo y remedio | **Conectado**: `lib/lab/app/nucleo/recursos.ts` (`crearGuardianRecursos`) desde `nucleo/trabajos.ts`; necesidades por tipo ESTIMADAS mínimas |
| `recursos/arbitro.ts` | cola | ejecutores | **Conectado (2026-12-04)**: `nucleo/trabajos.ts` pide turno (clase por `clasificarTipo` de `nucleo/recursos.ts`), etapa «Esperando: <motivo>» sin revelar trabajos ajenos, concesión liberada en `finally` y renovada en cada progreso; `servicios.ts` inyecta la instancia (`"global"` = `globalThis[Symbol.for("nexusjutsu.arbitro")]`, para compartir con `lib/queue/scheduler.ts`) y el gancho «antes de pesado» = `freeMemory` de `lib/engine/free.ts`. Verificado mediante simulación |
| `recursos/monitor.ts` | muestreo inyectable | historial, benchmark, aviso «pausar tras paso actual» | Pendiente de un temporizador real en la app |
| `recursos/recuperacion.ts` | errores del ejecutor | reintento con `planRetry` (oom.ts) | **Conectado (2026-12-04)** en `nucleo/trabajos.ts` para trabajos pesados: liberar, esperar, ≤2 reintentos dentro del perfil; salida fuera del perfil → `pendiente-validacion` + `decision` («Requiere tu decisión»). **Pendiente**: ningún ejecutor aplica aún `ctx.estrategia` (falta en `ejecutores/comfy.ts`); `guardarProgreso` sin manifiesto de etapas |
| `motores/*` | catálogo + historial + contexto de recursos | canalización con ejecutores inyectados | Ejecutores reales disponibles: ComfyUI (`lib/lab/app/ejecutores/comfy.ts`), ffmpeg; LightX2V: cliente listo, servidor **Pendiente de GPU** |
| `motores/lightx2v-cliente.ts` | `argumentosServidor()` para lanzarlo | `/v1/tasks/*` del servidor | Pendiente: lanzar el proceso desde `lib/engine` (Codex) con `--host 127.0.0.1` |
| `modelos/*` | raíces permitidas (Configuración) | biblioteca (`lib/lab/biblioteca/recurso.ts`), selector de motores | **Conectado** (ficha «Análisis detallado» en `paginas/modelos.ts`). **Varias raíces conectadas (2026-12-04)**: `raices.ts` (clave antigua `carpetaModelos` + tabla `raices-modelos`, editable solo por administración en `paginas/sistema.ts`), `universal.ts` (12 clases, cuantización, evidencia), `firmas.ts` (integradas + `<datos>/firmas-modelos.json`), `workflows.ts` (UI/API sin ejecutar); lectores vía `importador/rutas.ts` (`abrirArchivoRegular`). Pendiente: firmas `verificado:false` hasta probar con archivos reales; `ResourceKind` propio para asistentes locales; mapear a `IdentifiedResource` |
| `calidad/*` | archivo de salida + ffmpeg real | `informe-calidad.json`, `reintentos.ts`, benchmark | **Conectado** (informe + decisión, 2026-12-04): `lib/lab/app/ejecutores/calidad.ts` tras crear-video y plantillas; `decidirReintento`/`mejorIntento` vía `calidad/decision.ts` (criterios con evidencia, decisión, plan de reintento selectivo por tramo/etapa, intentos); tarjeta en `paginas/cola.ts` solo para el dueño (`cargarVistaCalidad`). Pendiente: pasar el gancho `reintentar` desde `ejecutores/video.ts` y plantillas a un motor real (GPU); calibrar `UMBRALES_INICIALES` |
| `benchmark/*` | ejecuciones medidas (origen «medido») | recomendación por hardware | Pendiente de GPU: no hay datos medidos; `generarPlan` produce la matriz para el PC |
| `genjutsu/*` | pantalla GENJUTSU (`lib/lab/app/paginas/genjutsu*`) | plan de etapas para `planResume`, plantillas de ComfyUI | Parcial: la app ejecuta plantillas; desde 2026-12-04 `lib/lab/app/ejecutores/video.ts` llama a `planEtapasGenjutsu` (`lib/lab/app/ejecutores/genjutsu-etapas.ts`), que escribe `etapas.json` con el PLAN de 16 etapas (anatomía por identidad; humano→cuadrúpedo «adaptada»). Las etapas aún NO se ejecutan una a una (Prioridad 4) |
| `lib/lab/workflows/` | archivos de workflow ComfyUI (JSON visual/API) subidos desde la pantalla de workflows | `lib/lab/app/paginas/workflows-lab.ts`, `lib/lab/app/servicios.ts`, `lib/lab/seleccion/planificador.ts`; importa solo entre sí (`biblioteca`, `formato`, `validar`) | **Conectado a la app de laboratorio** (pantalla workflows-lab y servicios; plantillas en `lib/lab/app/ejecutores/plantillas.ts`) |
| `lib/lab/worker/` | solo pruebas (`test/lab/worker*.test.ts`, `transversal-*`); ningún módulo de la app lo importa | nada fuera del propio módulo (solo `node:*`) | **Aislado: componente con pruebas, pendiente de conectar** en el servidor principal y en el PC worker (no verificado: no hay worker real emparejado) |
| `lib/lab/seleccion/` | `lib/lab/app/paginas/imagen.ts`, `lib/lab/app/paginas/video.ts`, `lib/lab/app/ejecutores/imagen.ts`, `edicion/imagen-crear.ts`, `diseno/*` | `biblioteca/{compatibilidad,recurso,seleccion}.ts`, `workflows/{aprendizaje,biblioteca}.ts` | **Conectado a la app de laboratorio** (pantallas y ejecutor de imagen, pantalla de vídeo) |
| `lib/lab/prompts/` | `lib/lab/app/servicios.ts`, `lib/lab/app/nucleo/motor.ts`, `lib/lab/app/paginas/prompts.ts`, `diseno/*` | solo entre sí (adaptador a servidor LLM local 127.0.0.1) | **Conectado a la app de laboratorio** (pantalla Prompts). Pendiente de un servidor de lenguaje local real (no determinado si hay uno configurado) |
| `lib/lab/progreso/` | `lib/lab/largos/reanudar.ts` | nada (módulo puro) | **Conectado indirectamente** vía `largos/`; la app no lo usa directamente (no se ve su uso en pantallas de progreso en vivo) |
| `lib/lab/motion/` | `lib/lab/app/ejecutores/motion.ts`, `lib/lab/app/paginas/motion.ts` (incluye `motion/herramientas/`) | `lib/lab/video/ffmpeg.ts` | **Conectado a la app de laboratorio** (ejecutor y pantalla Motion; render con ffmpeg, sin GPU) |
| `lib/lab/largos/` | `lib/lab/app/ejecutores/video.ts`, `continuidad/plan.ts`, `genjutsu/plan-largo.ts`, `genjutsu/etapas.ts` | `etapas/manifiesto.ts`, `progreso/eta.ts`, `video/ffmpeg.ts`, `video/fragmentos.ts` | **Conectado a la app de laboratorio** (ejecutor de vídeo). Parcial: el plan largo de GENJUTSU aún no se usa en el ejecutor |
| `lib/lab/interfaz/` | `lib/lab/app/nucleo/plantilla.ts`, `lib/lab/app/nucleo/motor.ts`, `lib/lab/app/paginas/inicio.ts`, `motion/herramientas/index.ts`, `diseno/*` | nada (contrato de menú, módulo puro) | **Conectado a la app de laboratorio** (menú y página de inicio) |
| `lib/lab/importador/` | `lib/lab/modelos/{cabeceras,inventario,hash}.ts`, `biblioteca/recurso.ts`, `lib/lab/app/paginas/modelos.ts` | solo entre sí (`clasificar`, `escanear`, `gguf`, `safetensors`, `rutas`) | **Conectado a la app de laboratorio** (pantalla Modelos, vía `modelos/`) |
| `lib/lab/etapas/` | `lib/lab/app/nucleo/trabajos.ts` (solo `cola.ts`: orden tras reinicio), `genjutsu/etapas.ts`, `genjutsu/plan-largo.ts`, `largos/reanudar.ts`, `edicion/*`, `recursos/recuperacion.ts`, `worker/archivos.ts` | `etapas/manifiesto.ts` (escritura atómica) | **Parcial**: `cola.ts` conectado a la cola de la app; manifiesto y reanudación (`manifiesto.ts`, `reanudar.ts`, `prompts-aux.ts`) **pendientes de conectar** en el ejecutor (ver paso 5 de «Cómo conectar lo pendiente») |
| `lib/lab/edicion/` | `lib/lab/app/paginas/{genjutsu,video,imagen}.ts`, `lib/lab/app/ejecutores/{video,imagen,tecnicas}.ts`, `genjutsu/personajes.ts` | `seleccion/planificador.ts`, `biblioteca/seleccion.ts`, `etapas/*`, `video/fragmentos.ts` | **Conectado a la app de laboratorio** (pantallas y ejecutores de imagen/vídeo/GENJUTSU); la ejecución real con modelos queda **Pendiente de GPU/PC** |
| `lib/lab/diseno/` | `lib/lab/app/paginas/{imagen,video,prompts}.ts` (componentes `componentes.ts` y reductores `estado.ts`); `demo.ts` solo en pruebas | `biblioteca/recurso.ts`, `interfaz/menu.ts`, `prompts/asistente.ts`, `seleccion/planificador.ts`, `react` | **Conectado a la app de laboratorio** (`componentes.ts` y `estado.ts`); `demo.ts` y `nexus-lab.css` solo de demostración/pruebas (no determinado si el CSS se sirve en la app) |
| `lib/lab/continuidad/` | `lib/lab/app/ejecutores/video.ts` (según importaciones de la app) y `genjutsu/plan-largo.ts`, `genjutsu/etapas.ts` | `largos/escenas.ts`, `video/ffmpeg.ts` | **Conectado a la app de laboratorio** (ejecutor de vídeo); efecto visual real **Pendiente de GPU/PC** (no verificado con vídeo real) |
| `lib/lab/compartir/` | `lib/lab/app/paginas/biblioteca.ts`, `lib/lab/app/servicios.ts` | solo entre sí (`almacen.ts` en memoria: doble simulado de `lib/store`) | **Conectado a la app de laboratorio** (pantalla Biblioteca). Pendiente: sustituir el almacén en memoria por persistencia real (la cabecera lo declara simulado) |
| `lib/lab/acceso/` | solo pruebas (`test/lab/acceso.test.ts`) | `lib/contracts.ts` | **Aislado: componente con pruebas, pendiente de conectar** a Configuración (licencias por país) y al estado de Tailscale; solo lectura |
| `lib/lab/app/estatico/` | `lib/lab/app/servidor.ts` (ruta `/estatico/*`) y las páginas de `lib/lab/app/paginas/*` que enlazan su `.css`/`.js` | JS de cliente en el navegador (`window.Nx` de `cliente.js`); no importa módulos TypeScript | **Conectado a la app de laboratorio** (servido por `servidor.ts`; un par `.css`/`.js` por pantalla) |
| `lib/lab/edicion-inteligente/` (2026-12-04) | `lib/lab/app/ejecutores/video.ts` (operaciones `detectar-silencios`, `aplicar-cortes`, `reencuadre-vertical`, `proponer-clips`, `extraer-clips` de «editar-video») y `lib/lab/app/paginas/video.ts` (formularios en «Editar video»; `texto.ts` lee tramos/puntos escritos) | `video/ffmpeg.ts` (Exec, localPath, probeVideo), `largos/escenas.ts` (`detectSceneCuts`, sin duplicar), `motion/subtitulos.ts` (SRT/ASS) | **Conectado a la app** (silencios, cortes, reencuadre 9:16, clips) y verificado con ffmpeg real. `musica.ts` y `subtitulos-auto.ts` (quemado con segmentos dados) **sin pantalla aún**. **Bloqueado**: transcripción (Whisper local) y muletillas; seguimiento automático de personajes (detector). Propuestas siempre revisables: nada se aplica sin `confirmado: true` |
| `lib/lab/motion/flujos/` | pantalla `/motion-graphics/automatizacion` (`lib/lab/app/paginas/motion-automatizacion.ts`, enganchada desde `lib/lab/app/paginas/motion.ts`) | flujo propuesto + plan (listo/bloqueado por nodo), tabla `flujos-motion` por usuario (`crearAlmacenArchivo`) | Conectado a la pantalla (propuesta, guardar, duplicar, borrar). Pendiente: ejecutor `motion-flujo` que ejecute los nodos «listo» con `lib/lab/motion/herramientas/` y `lib/lab/motion/render.ts`; asistente local vía `lib/lab/prompts/`; limpiar `flujos-motion` al borrar usuario |

## Cómo conectar lo pendiente (orden recomendado)
1. **Admisión + árbitro en la cola** (`lib/lab/app/nucleo/trabajos.ts`): antes de `ej.ejecutar`, `admitir()`; si «esperar», reencolar con motivo visible; envolver ejecutores pesados con el árbitro.
2. **Calidad tras cada vídeo**: `medirVideo` + `evaluarVideo` sobre `salida.mp4`; guardar `informe-calidad.json` en la carpeta del trabajo; si hay defectos localizables, `decidirReintento` → plan selectivo (hecho: `calidad/decision.ts`; el gancho `reintentar` aún no se pasa desde `video.ts`).
3. **Modelos**: escaneo bajo demanda desde la pantalla Modelos y LoRA con raíces de Configuración; solo «registrar en sitio».
4. **LightX2V**: cuando haya GPU, lanzar el servidor con `argumentosServidor` (siempre 127.0.0.1), comprobar `/health` y añadir su ejecutor a la canalización.
5. **GENJUTSU**: usar `construirPlan` + `clavesDePlan` para escribir el manifiesto de cada trabajo y reanudar con `planResume`.
