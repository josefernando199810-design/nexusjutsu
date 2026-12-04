# F17 - Nexus Worker (piloto aislado)

Estado: contratos y componentes aislados en `lib/lab/worker/`. No integrado. Pruebas **simuladas** (worker local en 127.0.0.1 que NO ejecuta modelos). Nada verificado con GPU, ComfyUI, Windows ni dos equipos reales.

## Arquitectura
- **Principal**: conserva usuarios, interfaz, galerías, proyectos y la cola. Decide a qué worker va cada etapa (`asignacion.ts`) y es la única fuente de verdad del estado.
- **Worker** (equipo propio o servidor autorizado): solo ejecuta etapas/trabajos asignados con su motor local, guarda entradas en almacenamiento temporal y devuelve resultados.
- Módulos: `protocolo.ts` (mensajes v1), `autenticacion.ts` (emparejamiento, HMAC, anti-replay, revocación, rotación), `respuestas.ts` (firma de respuestas), `asignacion.ts` (elección, historial de intentos, snapshot del scheduler), `persistencia.ts` (almacén atómico inyectable), `limites.ts` (cuerpo, tiempo, cabeceras), `archivos.ts` (envío mínimo y temporal), `simulado.ts` (worker de prueba + cliente).

## Flujo
1. Emparejamiento: el principal genera un código de un solo uso (caduca, por defecto 10 min). El worker lo canjea y recibe `workerId` + secreto. El principal guarda solo un verificador derivado (sha256 con dominio), no el secreto.
2. Registro y capacidades: GPUs **por separado** (índice, nombre, VRAM), modelos con sha256, versión de motor, carga y límite de trabajos simultáneos.
3. Latido periódico. Latido vencido (30 s por defecto) o worker revocado => sus etapas vuelven a la cola del principal con intento+1.
4. Asignación: filtro por autorización de usuario, versión de motor, **una GPU con VRAM suficiente** (nunca suma entre GPUs ni máquinas), modelos por hash (o transferencia solo si el usuario la autoriza y el worker la acepta), límite de concurrencia; orden por menor carga relativa, mejor historial, menos transferencias.
5. Envío de entradas (`planTransfer`): solo las que la etapa necesita, con sha256, solo a workers autorizados para ese usuario/trabajo.
6. Ejecución, progreso y resultado. El principal acepta un resultado solo si coincide clave, **intento** y worker vigentes; cualquier otro (intento anterior, worker reemplazado, etapa cancelada o ya cerrada) se descarta.
7. Limpieza: el worker borra el temporal al terminar y por caducidad (TTL).

## Idempotencia y recuperación
Clave por `trabajo::etapa` (y mismo `ownerId`; otro usuario recibe `conflicto`). Una etapa fallida solo se reintenta con `submit(..., {retry: true})` (attempt+1). Reenviar la misma etapa devuelve la asignación existente (no duplica ejecución ni consume cupo); el worker también ignora un `assign` con intento igual o menor ya conocido. Cancelación: la etapa queda cancelada, se avisa al worker con su intento y cualquier resultado posterior se descarta.

## Transporte y firma
- Cada petición lleva `x-nexus-worker`, `x-nexus-timestamp` (ms), `x-nexus-nonce`, `x-nexus-signature` = HMAC-SHA256 de `versión\ndirección (principal->worker)\nMÉTODO\nhost\nworkerId\nruta+query\ntimestamp\nnonce\nsha256(cuerpo)`. Ventana ±60 s, caché de nonces acotada (10 000 y por tiempo; solo se registran tras firma válida; si se llena se rechaza), comparación en tiempo constante. Se comprueba la firma antes que existencia/revocación: cualquier fallo de autenticación devuelve el mismo 401 genérico. El piloto rechaza peticiones con query. El cliente solo acepta rutas que empiezan por `/` (no `//`) y del mismo origen.
- **El cifrado no lo da la firma**: se asume HTTPS sobre una red privada (Tailscale/WireGuard). `assertSecureUrl` exige `https:` y solo admite `http://127.0.0.1` con `allowLoopbackHttp` (pruebas).
- **Respuestas firmadas** (`respuestas.ts`): cada respuesta a una petición autenticada lleva `x-nexus-response-signature` = HMAC-SHA256 (mismo secreto que autenticó la petición) sobre versión, `response`, `worker->principal`, workerId, método, ruta, **nonce y timestamp de la petición**, estado HTTP y sha256 del cuerpo. El cliente la verifica con su secreto y rechaza respuestas sin firma, manipuladas, de otra petición (nonce distinto) o con otro estado/cuerpo. Los 401 genéricos (el worker no conoce al llamante) y los 400/413 previos a la autenticación no pueden firmarse: el cliente solo muestra su mensaje como "sin detalle verificable" y nunca actúa sobre su contenido. `client.raw()` no verifica (solo pruebas; devuelve `signatureError`).
- **Estado del scheduler persistente**: `scheduler.snapshot()` produce `{schemaVersion: 1, incarnation, savedAt, states}`; `parseSchedulerSnapshot` valida estrictamente (falla cerrado; versión desconocida = error, no se adivina). Tras reiniciar: `createScheduler({initial})` + `sweep(workers)`: las asignaciones cuyo worker no tiene latido vigente (o está revocado) vuelven a `queued`; al reasignarse suben de intento, y `complete()` descarta por intento cualquier resultado del anterior (el intento hace de epoch). Si el worker sí latió, la asignación continúa con el mismo intento. `onChange` permite guardar tras cada mutación; el principal debe `await saver.flush()` **antes** de enviar `assign` al worker (escritura previa), si no una caída entre medias dejaría una ejecución huérfana (se reasignaría con intento+1 y la huérfana se descartaría, pero habría gastado GPU).
- **Persistencia** (`persistencia.ts`): `StateStore {load, save}` inyectable; `createFileStateStore` valida la raíz (absoluta, dentro de `allowedRoots` si se da), el nombre (un componente simple, sin `..`, sin punto inicial, sin `.tmp`), rechaza destinos que no sean archivo normal (enlaces simbólicos), tope de 32 MB, escribe a un temporal `wx` modo 0600 con fsync y `rename` atómico. `createCoalescedSaver` evita escrituras concurrentes. El registro de workers también tiene `snapshot()`/`initial` (contiene verificadores: sensible).
- **Anti-replay tras reinicio**: dos capas. (1) Los nonces se pueden exportar/importar con caducidad (`exportNonces`/`importNonces`; solo se aceptan entradas no caducadas y con caducidad razonable); el worker simulado los guarda **antes de actuar** sobre cada petición aceptada. (2) `notBefore` (por defecto, el instante de arranque): una petición firmada antes del arranque se rechaza, lo que cierra el replay de lo capturado antes de reiniciar aunque no haya persistencia. Coste: si el reloj del cliente va retrasado respecto al arranque del worker, sus peticiones fallan hasta que lo corrija (ya había ventana de ±60 s). Con ambas capas, la ventana ya no depende de que la caché sobreviva; la persistencia queda como defensa adicional y para reinicios con relojes pasados.
- **Rotación y revocación**: `registry.rotate(workerId, graceMs)` (gracia 0..24 h, por defecto 5 min) genera un secreto nuevo y conserva el verificador anterior solo hasta `previousValidUntil`; solo hay dos secretos vigentes a la vez (una segunda rotación descarta el más antiguo). El verificador calcula siempre ambas firmas (sin diferencia de tiempo observable por rotación). Pasada la gracia el secreto viejo da el mismo 401 genérico. `endGrace` la termina antes; `revoke` es inmediato y anula también el secreto anterior; rotar un revocado se rechaza. La respuesta se firma con el secreto que autenticó la petición. Distribución del secreto nuevo al worker: fuera de este módulo (hoy, canal ya autenticado/humano); sin verificar.
- **Límites**: tope de cuerpo (por defecto 1 MB; 413 y cierre de conexión, también con `Content-Length` declarado enorme sin leer el cuerpo), tiempo máximo de petición (`requestTimeout`, 15 s; el servidor corta peticiones lentas), cabeceras duplicadas de autenticación, `host`, `content-length`, `content-type` o `transfer-encoding` (400) y `Content-Length` junto a `Transfer-Encoding` (400); el verificador rechaza además cabeceras de firma repetidas. El cliente tiene tiempo máximo por petición y tope de bytes de respuesta.
- Limitaciones: el verificador guardado sigue siendo sensible (permite verificar firmas) y debe tener permisos restringidos; la firma de respuesta no cifra nada (el cifrado sigue siendo HTTPS/red privada).

## Amenazas y mitigaciones
Estado: **Aplicado** = hay código y prueba simulada; **Diseño** = intención sin código; **Pendiente** = no hecho.
| Amenaza | Mitigación | Estado |
|---|---|---|
| Worker falso se registra | Código de un solo uso con caducidad, hash del código en el principal | Aplicado |
| Petición manipulada | HMAC sobre dirección, método, host, workerId, ruta+query, hash del cuerpo | Aplicado |
| Reflejar una petición al otro sentido u otro host | Etiqueta de dirección y host en la firma | Aplicado (el host depende de que el proxy no lo reescriba: sin verificar) |
| Repetición de petición | Ventana ±60 s + nonce único; caché acotada; nonces persistidos con caducidad y `notBefore` de arranque | Aplicado (probado simulado, incl. replay tras reinicio) |
| Respuesta del worker falsificada, alterada o reproducida | HMAC ligado al nonce de la petición, estado y hash del cuerpo; el cliente rechaza sin firma o manipulada; además valida forma, clave e intento | Aplicado (simulado, con proxy hostil en pruebas) |
| Secreto filtrado o antiguo | Rotación con doble secreto y gracia acotada; revocación inmediata | Aplicado (simulado); distribución del secreto nuevo sin definir |
| Pérdida del estado al reiniciar el principal | Snapshot versionado, escritura atómica, recuperación por latido y epoch por intento | Aplicado (simulado); sin pruebas de corte de energía ni Windows |
| Cuerpos enormes, peticiones lentas, cabeceras ambiguas | Tope de cuerpo, `requestTimeout`, rechazo de duplicadas y CL+TE | Aplicado (127.0.0.1; sin proxy real) |
| Enumerar workers válidos o revocados | 401 genérico sin firma válida | Aplicado |
| Worker comprometido o perdido | Revocación en el registro, consultada por el scheduler (`isRevoked`): sus etapas se reasignan, sus resultados se descartan y no recibe entradas | Aplicado; el principal debe pasar `registry.isRevoked` al scheduler (no es automático) |
| Resultado de un intento viejo pisa al nuevo | Número de intento + worker vigente | Aplicado |
| Otro usuario con la misma clave jobId::stageId | La idempotencia compara `ownerId` y rechaza discrepancias | Aplicado |
| Fuga de entradas a worker no autorizado | `planTransfer` exige etapa asignada a ese worker e intento, no revocado, latido vigente, autorización por usuario/trabajo; envío mínimo con sha256 | Aplicado |
| Archivo corrupto o alterado | sha256 al recibir; directorio = sha256(clave) (inyectivo); nombres Windows reservados, puntos finales y colisiones por mayúsculas rechazados | Aplicado (no probado en Windows real) |
| Datos residuales en el worker | Limpieza al terminar y por TTL (borrar no garantiza irrecuperabilidad) | Aplicado en el almacén; nadie lo invoca aún |
| Sobrecarga / capacidades absurdas | Límite de simultáneos; capacidades validadas (GPU ≤ 16, VRAM ≤ 1 TB, etc.) | Aplicado |
| Falsa suficiencia de VRAM | Se compara con cada GPU individual; jamás se suma. La VRAM la declara el propio worker y no se verifica | Aplicado (declarativo) |
| Proveedor externo curioso | **No se promete privacidad absoluta**: un servidor ajeno puede leer lo que ejecuta. Usar solo equipos propios o proveedores que el usuario autorice explícitamente | Sin mitigación técnica |
| Código de terceros | Intención de diseño: el worker no ejecuta nada recibido salvo parámetros de etapas conocidas y nunca pickle/.ckpt/.pt. El piloto simulado no ejecuta nada, y no hay código que lo imponga en un worker real | **Diseño, no código aplicado** |

## Instalación automatizada verificable (propuesta, sin implementar)
Paquete de worker publicado con su sha256 y firma; el instalador (1) descarga a un directorio nuevo, (2) comprueba hash contra el valor mostrado por el principal en la pantalla de emparejamiento, (3) no ejecuta nada hasta verificar, (4) muestra el código de emparejamiento y qué hará, (5) deja un desinstalador. Modelos solo por sha256 conocido. Sin contratar servidores ni gastar dinero.

## Pendiente para pruebas reales
- Dos equipos con Tailscale (HTTPS real, latencia, cortes de red, relojes desincronizados).
- GPUs reales y detección por GPU; ejecución real con ComfyUI; transferencia real de modelos grandes.
- Pruebas de corte de energía durante `rename`/fsync, semántica en NTFS, y distribución real del secreto rotado a un worker remoto (la persistencia, las respuestas firmadas y la rotación existen y están probadas solo con el worker simulado).
- Windows. Integración con `lib/queue/`, `lib/store/` y `lib/system/hardware.ts` de la versión de Codex.
