> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: vivo

# Contrato del gestor de recursos de motores

Amplía el árbitro existente (`lib/lab/recursos/arbitro.ts`); no es otro sistema. Código: `lib/lab/recursos/motores.ts`
(`GestorRecursos extends Arbitro`), `inactividad.ts` (configuración), `vigilancia.ts` (ronda periódica y tope de espera),
`lib/lab/motores/registro-gestor.ts` (alta de los adaptadores de la canalización).

## Cómo obtenerlo
- `s.gestorRecursos` (`Servicios`): `GestorRecursos | null` (null si se inyectó un `Arbitro` simple o `arbitro: false`, solo pruebas).
- `globalThis[Symbol.for("nexusjutsu.arbitro")]` (opción `arbitro: "global"`): el gestor ES el árbitro del proceso; `esGestor(x)` lo comprueba.
- Vigilancia: se inicia en `s.arrancar()` y se apaga en `s.detener()` (no descarga motores al apagar). Intervalo 5 s (ESTIMADO).

## Registrar un motor (quien integra un motor nuevo)
```ts
gestor.registrar({ id, nombre?, clase: "pesado-gpu" | "ligero-gpu" | "cpu", ramMB?, vramMB?,   // memoria ESTIMADA
  cargar(): Promise<void>, liberar(): Promise<void>,   // liberar = sacar de RAM/VRAM o cerrar el proceso PROPIO; nunca borrar archivos
  ocupado?(), inactividadMs?, latidoMs?, operacionMaxMs?, pararAmable?(), liberarAntesDePesado? })
```
Ya registrados por `servicios.ts`: `comfyui` (pesado-gpu; liberar = POST /free) y `asistente` (ligero-gpu; liberar = Ollama `keep_alive: 0`,
`liberarAntesDePesado`). Quien añada otros (visión, embeddings, Whisper, Remotion…) usa el mismo `registrar`; los adaptadores de la
canalización con `registrarEjecutoresEnGestor(gestor, ejecutores)`. Un motor NO registrado se comporta como en el árbitro simple.

## Usar un motor
`const c = await gestor.usar("comfyui", { trabajoId, tipo, prioridad, signal })` (o `gestor.adquirir({clase, motor, …})`, que es lo que ya hace la cola).
La **carga ocurre al conceder**. `c.liberar()` al terminar (idempotente), `c.renovar()` = latido, `c.senal` (AbortSignal) y `c.alBloquear`
(Promise<string>) avisan si la vigilancia la bloquea. Registrar, `estado()` y `disponibilidadPara()` jamás cargan nada.

## Estado para el panel (síncrono)
`gestor.estado()` (incluye además los campos del árbitro: `ligerosActivos`, `enCola` (número), `motorAnterior`) y `await gestor.estadoActual()`
(relee antes los procesos externos de la GPU):
```ts
{ motores: [{ id, nombre, clase, estado: "descargado"|"cargando"|"cargado"|"en-uso"|"liberando"|"bloqueado"|"error",
              ramMB|null, vramMB|null /* ESTIMADAS, solo si está cargado */, ultimoUso|null, liberaEn|null /* ISO */,
              inactividadMs, trabajosActivos, mensaje|null }],
  cola: [{ trabajoId|null, tipo|null, motor, esperaDesde /* ISO */, motivo|null }],
  reservas: [{ recurso: "ram"|"vram"|"disco"|"temperatura", valor, unidad: "MB"|"C", origen: "defecto"|"configurada" }],
  pesadosActivos, maxPesados, bloqueoPesados: string|null,
  externos: [{ nombre, vramMB|null }] | null,   // null = sin dato (sin nvidia-smi); nunca inventado; se excluyen los pid propios
  historial: [{ en /* ISO */, motor, tipo: "cargando"|"reutilizado"|"liberando"|"bloqueado"|"error", motivo, duracionMs, ok }],  // últimas 100
  config: { inactividadMs, porMotor, maxPesados, margenRamMB|null, margenVramMB|null } }
```
## Acciones (no lanzan salvo configuración inválida)
- `await gestor.liberar(id)` → `{ liberado, motivo }`: nunca con operación activa ni con `ocupado()`.
- `await gestor.liberarInactivos()` → `{ liberados: string[], omitidos: [{ id, motivo }] }`.
- `await gestor.configurarInactividad(id | null, ms | null)`: `null` como id = global (3 min por defecto); `ms` null con id = quitar lo propio. Precedencia: por motor > valor propio del motor > global. Persistida.
- `await gestor.configurarMaxPesados(n)` (1..4, por defecto 1) y `await gestor.configurarMargenes({ ramMB?, vramMB? })` (null = por defecto de `reservas.ts`: 6144 / 1536 MB).
- Persistencia: fila `gestor-recursos` de la tabla `ajustes` (el almacén de configuración existente); no toca la fila `general`.

- `gestor.bloquearPesados(motivo | null)` (sincrónico): con motivo, los pesados NUEVOS no se admiten y esperan en cola mostrando ese motivo en `estado().cola[].motivo` y `estado().bloqueoPesados`; `null` lo levanta y la cola avanza. Nunca interrumpe lo ya en marcha ni afecta a los ligeros. Lo usa el supervisor de temperatura (≥88 °C bloquea, <80 °C levanta).

## Disponibilidad para el asistente
`await gestor.disponibilidadPara("asistente-gpu"|"asistente-cpu"|"vision"|"embeddings"|"whisper")` →
`{ ahora: boolean, alternativa: "cpu"|"modelo-ligero"|"esperar"|null, motivo }`. Solo consulta: no carga, libera ni interrumpe nada.
Con un pesado activo (GPU): `ahora:false` y alternativa `cpu` (`modelo-ligero` para visión). También considera la RAM/VRAM medida tras los márgenes.

## Reglas
Liberación por inactividad (ronda de vigilancia), inmediata de lo inactivo de GPU al empezar un pesado (el asistente al empezar imagen, la imagen
al empezar vídeo), o manual. Nunca con operación activa. Un pesado a la vez por defecto. Aplicaciones externas: se listan, se descuentan (la VRAM
libre medida ya las excluye) y NUNCA se cierran. Bloqueo (sin latido durante `latidoMs`/30 min por defecto, o más de `operacionMaxMs`): turno
liberado, señal abortada, parada amable del motor propio (tope 15 s), trabajo `pendiente-validacion` («Reintentar»; intento no contado).
No se reduce la calidad automáticamente (eso sigue siendo de admisión/OOM, con confirmación del usuario).

## Qué NO está verificado (requiere Windows + GPU reales)
`nvidia-smi --query-compute-apps` real; cierre real de ComfyUI (POST /free) y LightX2V (su `descargar()` hoy no hace nada); memoria realmente
liberada; cifras de memoria por motor (ESTIMADAS en `METADATOS_MOTORES`); tiempos (inactividad 3 min, vigilancia 5 s, tope 15 s: ESTIMADOS).
