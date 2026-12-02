# Plan: acceso remoto y multiusuario

Acordado con el dueño del proyecto el 2026-12-02. Complementa a [RELEVO.md](../RELEVO.md) y a [MAPA_PROYECTO.md](../MAPA_PROYECTO.md).

## Contexto
- **Equipo del dueño:** Windows 11, RTX 5070 Ti (16 GB), 32 GB de RAM (Windows informa 31,1), Ryzen 7 7800X3D y más de 1 TB libre.
- **Instalación:** Nexusjutsu 0.2.0 en `C:\Users\josef\AppData\Local\Nexusjutsu`, instalado «solo para mí».
- **Carpeta de trabajo para Claude Code en el PC:** `D:\claude`.
- **Usuarios previstos:** el dueño (administración) y 3 amigos de confianza (invitados), que entran desde el celular o la tablet mientras el PC hace de servidor.

## Hecho
- [x] **Descargas de modelos.** La lista de servidores permitidos rechazaba la CDN de Hugging Face (`us.aws.cdn.hf.co`), así que ningún modelo se descargaba. Ahora se admite `*.hf.co`; el token solo va a `huggingface.co` y cada archivo se verifica con su sha256 (`lib/models/env.ts`). El instalador se compiló en Actions (run 46829304116, rama `ccr-113075ca-qxrbvu`).
- [x] **Aviso de RAM.** Saltaba con 32 GB instalados; el límite pasa a 30 GB (`lib/system/hardware.ts`).
- [ ] **Pendiente:** confirmar en el PC que los modelos ya se descargan con el instalador nuevo.

## Fases pendientes (en este orden)

1. **Primera generación real en la GPU.** Instalador nuevo, descarga de Z‑Image‑Turbo, BiRefNet y Real‑ESRGAN, y una generación de prueba. Corregir lo que falle antes de seguir.

2. **[HECHO] Acceso desde mis dispositivos (Tailscale).**
   - Ajuste `remoteAccess { enabled, port }` (por defecto desactivado, puerto 47860). Solo se activa si existe el administrador principal; el puerto debe estar entre 1024 y 65535.
   - Electron lee el ajuste de `db/settings.json` al arrancar (`electron/acceso.ts`): con el ajuste activo usa ese puerto fijo; si está ocupado cae a uno aleatorio y lo avisa en Configuración y en `logs/app-servidor.log`. Sigue escuchando solo en `127.0.0.1`.
   - Configuración, sección «Mis dispositivos»: interruptor, puerto, estado (activo en el puerto X o reinicia para aplicar), el comando `tailscale serve --bg <puerto>` y el aviso de no usar `funnel`.
   - Guía para el dueño: `docs/ACCESO_REMOTO.md`. Pruebas: ajuste, lectura en Electron y petición con Host `*.ts.net` con y sin `X-Forwarded-Proto`.

3. **Usuarios con dos roles.**
   - **Administración:** se crea en el primer arranque. Crea, desactiva y elimina usuarios y restablece contraseñas. Ve todos los trabajos y archivos, gestiona la cola y los ajustes globales, y no tiene límites.
   - **Invitado:** crea, ve y descarga solo lo suyo y cambia su propia contraseña. No tiene acceso al panel de usuarios ni a los ajustes globales.
   - No hay registro abierto. Las contraseñas se guardan con hash fuerte (scrypt de `node:crypto`, sin dependencias nativas). Los usuarios se guardan en JSON con escritura atómica en `NEXUSJUTSU_DATA_DIR`, nunca en el repositorio.
   - Al eliminar un usuario se elige si se conservan sus archivos.

4. ✅ **Carpetas privadas por usuario.** *(Hecha el 2026-12-02.)* Generaciones, personajes y proyectos tienen `ownerId`; un invitado solo ve y usa lo suyo (lo ajeno responde 404, también por id adivinado, archivo, cancelar, repetir, fotos y trabajos heredados), la administración ve todo y lo anterior sin dueño solo lo ve ella. Carpetas `usuarios/<id>/` en la biblioteca y en personajes. El modo clásico (`POST /api/jobs`, `/api/picture`) queda para administración. Eliminar una cuenta borra o conserva (sin dueño) sus datos. 19 pruebas nuevas en `test/ownership-*.test.ts`; `npm test` con 334 pruebas en verde y `npm run build` correcto. Detalles en [DISENO_MULTIUSUARIO.md](DISENO_MULTIUSUARIO.md), «Notas de implementación (fase 4)».
   - Las entradas, las salidas y la biblioteca van en una carpeta por usuario.
   - Cada trabajo queda ligado a su dueño en el servidor.
   - Todas las rutas de API (subida, descarga, progreso, cancelación, historial, biblioteca, personajes y proyectos) comprueban la propiedad.
   - Pruebas que demuestren que un invitado no puede acceder a nada de otro, tampoco adivinando IDs.

5. **Ajustes por usuario. HECHA.**
   - Resumen: `lib/user-presets.ts` (colección `user-presets`), rutas `/api/configuraciones[/id][/recomendar|/enviar]`, selector `components/presets/PresetPicker.tsx` integrado en `Workspace.tsx` (sirve a las 6 páginas de creación) y pruebas en `test/user-presets.test.ts`. Detalles en `docs/DISENO_MULTIUSUARIO.md`.
   - Se guardan en el servidor, para que sigan al usuario entre dispositivos.
   - Configuraciones con nombre.
   - «Restaurar recomendados» usa los recomendados que publica el administrador.
   - Un invitado puede enviar una configuración al administrador, que decide si la publica.

6. ✅ **Cola por turnos.** *(Hecha el 2026-12-02.)* Las herramientas nuevas pasan por `lib/queue/scheduler.ts`: etapa `queued`, un solo trabajo activo contra ComfyUI, rotación entre dueños (el atendido hace más tiempo primero; FIFO dentro de cada dueño; uno solo va seguido), «Adelantar» de la administración (`POST /api/queue/[id]/adelantar`), cancelación en espera sin tocar ComfyUI y reanudación tras reiniciar (lo que esperaba sigue en la cola; lo que se ejecutaba queda fallido). `GET /api/queue` da `position`, `total` y `etaSeconds` sin revelar trabajos ajenos. `/cola` muestra «Turno N de M» y el tiempo aproximado; la administración ve el dueño y puede adelantar o cancelar. El modo clásico queda fuera, pero la cola espera mientras tiene un trabajo activo. Detalles en [DISENO_MULTIUSUARIO.md](DISENO_MULTIUSUARIO.md), «Notas de implementación (fases 6 y 7)».
   - Se muestra «turno N de M» con un tiempo estimado; se puede cerrar la app mientras se espera.
   - Hay turnos rotativos entre usuarios solo cuando varios esperan; un usuario solo ejecuta todos sus trabajos seguidos.
   - Límite de trabajos en cola por invitado, configurable por el administrador (por defecto 10).
   - El administrador puede adelantar o cancelar cualquier trabajo.

7. ✅ **Límites para invitados.** *(Hecha el 2026-12-02.)* `settings.guestLimits` (`maxQueued` 10 por defecto; duración, lado largo y pasos sin límite por defecto), editable en Configuración → «Límites para invitados». Al crear o repetir: 429 si el invitado ya tiene el máximo de trabajos en la cola; 400 con el máximo si se pasa de duración, lado largo (incluida la ampliación) o pasos (solo Wan 2.2 5B y Qwen-Image-Edit, los únicos cuyos pasos dependen de la petición). La administración no tiene límites. 18 pruebas nuevas (`test/queue-order.test.ts`, `test/queue-scheduler.test.ts`, `test/guest-limits.test.ts`); `npm test` con 366 pruebas en verde y `npm run build` correcto.

## Decisiones abiertas del dueño
- **Repositorio privado o público.** Si pasa a privado, Actions tiene minutos limitados (Windows cuenta doble) y `electron-updater` necesita configuración para Releases privadas.
- **Publicar la primera Release** para que funcione el actualizador.

## Reglas de trabajo
- Trabajar fase por fase, con pruebas en cada una, y actualizar este archivo y `RELEVO.md` al terminar.
- No crear pull requests sin que el dueño lo pida.
- Un solo chat modificando el código a la vez.
