# Conexiones del Nexus AI Engine (laboratorio) — dónde está cada pieza y cómo se enchufa

**Actualizado:** 2026-12-04 (tras conectar admisión, calidad y modelos a la app) · **Rama local:** `lab/nube-fases-5-17` · Regla: ningún módulo queda aislado sin decir aquí cómo se conecta.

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
                              calidad/metricas-ffmpeg.ts ─► calidad/evaluar.ts ─► calidad/reintentos.ts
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
| `recursos/arbitro.ts` | cola | ejecutores | Pendiente: envolver `ejecutar` de cada ejecutor pesado con `adquirir("pesado")` |
| `recursos/monitor.ts` | muestreo inyectable | historial, benchmark, aviso «pausar tras paso actual» | Pendiente de un temporizador real en la app |
| `recursos/recuperacion.ts` | errores del ejecutor | reintento con `planRetry` (oom.ts) | Pendiente: sustituir el reintento manual de la cola |
| `motores/*` | catálogo + historial + contexto de recursos | canalización con ejecutores inyectados | Ejecutores reales disponibles: ComfyUI (`app/ejecutores/comfy.ts`), ffmpeg; LightX2V: cliente listo, servidor **Pendiente de GPU** |
| `motores/lightx2v-cliente.ts` | `argumentosServidor()` para lanzarlo | `/v1/tasks/*` del servidor | Pendiente: lanzar el proceso desde `lib/engine` (Codex) con `--host 127.0.0.1` |
| `modelos/*` | raíces permitidas (Configuración) | biblioteca (`lib/lab/biblioteca/recurso.ts`), selector de motores | **Conectado** (ficha «Análisis detallado» en `paginas/modelos.ts`). Pendiente: varias raíces (D:\lora, D:\text_encoders…) y mapear a `IdentifiedResource` |
| `calidad/*` | archivo de salida + ffmpeg real | `informe-calidad.json`, `reintentos.ts`, benchmark | **Conectado** (informe): `app/ejecutores/calidad.ts` tras crear-video y plantillas. Pendiente: `decidirReintento` (regenerar tramos) con GPU |
| `benchmark/*` | ejecuciones medidas (origen «medido») | recomendación por hardware | Pendiente de GPU: no hay datos medidos; `generarPlan` produce la matriz para el PC |
| `genjutsu/*` | pantalla GENJUTSU (`app/paginas/genjutsu*`) | plan de etapas para `planResume`, plantillas de ComfyUI | Parcial: la app ejecuta plantillas; el plan de 16 etapas y el seguimiento aún no se usan en el ejecutor |

## Cómo conectar lo pendiente (orden recomendado)
1. **Admisión + árbitro en la cola** (`lib/lab/app/nucleo/trabajos.ts`): antes de `ej.ejecutar`, `admitir()`; si «esperar», reencolar con motivo visible; envolver ejecutores pesados con el árbitro.
2. **Calidad tras cada vídeo**: `medirVideo` + `evaluarVideo` sobre `salida.mp4`; guardar `informe-calidad.json` en la carpeta del trabajo; si hay defectos localizables, `decidirReintento`.
3. **Modelos**: escaneo bajo demanda desde la pantalla Modelos y LoRA con raíces de Configuración; solo «registrar en sitio».
4. **LightX2V**: cuando haya GPU, lanzar el servidor con `argumentosServidor` (siempre 127.0.0.1), comprobar `/health` y añadir su ejecutor a la canalización.
5. **GENJUTSU**: usar `construirPlan` + `clavesDePlan` para escribir el manifiesto de cada trabajo y reanudar con `planResume`.
