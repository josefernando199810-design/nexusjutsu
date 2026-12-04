# Motores del asistente en el gestor de recursos

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: normativo

`lib/lab/motores/registro-asistente.ts` → `registrarMotoresAsistente(gestor, deps)` da de alta en el gestor global (`lib/lab/recursos/motores.ts`) los motores que
usa el asistente. Antes solo el chat estaba cubierto por el árbitro; ahora visión, embeddings, Whisper y Remotion obedecen las mismas reglas que ComfyUI:
un solo pesado a la vez, nunca se interrumpe una generación, liberación por inactividad y bajo demanda.

| Motor | Clase | Qué libera | Quién lo usa |
| --- | --- | --- | --- |
| `vision` | pesado-gpu (`liberarAntesDePesado`) | `POST /api/generate {model, prompt:"", keep_alive:0}` al modelo con capacidad «vision» | `analisis/arbitro.ts` → `crearPesadoConGestor` |
| `embeddings` | ligero-gpu (`liberarAntesDePesado`) | igual, al modelo de embeddings | `conocimiento/embeddings.ts` (`conMotor`) y el reranker |
| `whisper` | `cpu` si se ejecuta con `-ng` (`NEXUS_WHISPER_SIN_GPU=1` o `deps.whisper.sinGpu`), si no `ligero-gpu` | aborta SOLO los procesos `whisper-cli` lanzados con `ejecutarGestionado`; `ocupado()` mientras haya alguno | `analisis/medios.ts` |
| `remotion` | cpu | `deps.remotion.cerrar()` (cierra lo propio); sin él no hay nada que cerrar | render de Remotion (conexión pendiente en el ejecutor) |

- **Memoria = ESTIMACIÓN** (`ESTIMACIONES_ASISTENTE.estimado === true`, nota «ESTIMACIONES sin medir»): visión 2 GB RAM / 8 GB VRAM, embeddings 1 / 1,5 GB, whisper 1–2 GB, remotion 2 GB RAM.
  Perfil de hardware: **32 GB de RAM definitivos** (el usuario no ampliará); sustituir por los picos medidos del historial en la RTX 5070 Ti real.
- **Verificado en el código oficial** (raw.githubusercontent.com): `ollama/ollama` `server/routes.go` GenerateHandler (`keep_alive: 0` + prompt vacío → `expireRunner`, `done_reason: "unload"`, antes de
  comprobar capacidades); `whisper.cpp` `examples/cli/cli.cpp` (`-ng/--no-gpu`). **No verificado**: nombres de los binarios de Windows de whisper.cpp (acceso denegado a sus releases desde la nube).
- **Tolerancia**: sin gestor (árbitro simple, pruebas) o con el motor sin registrar, todo se ejecuta como antes (`uso-motores.ts`: `comoGestor`, `conMotor`).
- Idempotente por gestor (`WeakMap`): varias instancias de `crearServicios` sobre el mismo gestor del proceso no duplican motores.

## Línea para `crearServicios` (la añade el coordinador; este bloque no tocó `servicios.ts`)

Dentro del `if (gestorRecursos)` de `lib/lab/app/servicios.ts`, después de registrar los demás motores:

```ts
(await import("../motores/registro-asistente.ts")).registrarMotoresAsistente(gestorRecursos, { ajustes });
```

`ajustes()` debe devolver `{ llmUrl, llmModelo }` (los ajustes vigentes). Opcional: `whisper: { sinGpu: true }` y `remotion: { cerrar }`.
Sin esa línea el asistente sigue funcionando por el camino anterior (árbitro simple) y los motores no aparecen en `/recursos`.

## Pruebas
`test/lab/registro-asistente.test.ts` (gestor REAL, motores y Ollama falsos): clases, descarga de la visión antes de un pesado, whisper (ocupado, bloqueo por vigilancia), espera/pospuesto, tolerancia.
Pendiente de GPU/Windows: medir VRAM real de visión/embeddings/whisper y comprobar con Ollama y whisper-cli reales.
