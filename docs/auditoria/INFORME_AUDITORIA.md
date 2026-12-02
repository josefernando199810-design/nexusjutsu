# Informe de auditoría — Openjutsu (repositorio `nexusjutsu`)

Fecha: 2026-12-02 · Alcance: fases 1, 2 y diagnóstico de la fase 6. **No se ha modificado código de la aplicación**; solo se han añadido documentos, capturas y el script de diagnóstico.

Punto de restauración: commit `7fe118b` (rama `main`), etiqueta local `respaldo-pre-auditoria-2026-12-02` y copia `git bundle` completa en el scratchpad de la sesión.

---

## 0. Resumen ejecutivo

1. **El proyecto no es una maqueta: es una aplicación real y bien construida**, pero muy especializada. Es una interfaz Next.js sobre ComfyUI para **sustitución de personajes y objetos en vídeo** (el equivalente a *Motion Transfer* y *Object Swap* de Genjutsu) usando el modelo abierto **MiniMax H3**, SAM 3.1 y Qwen3‑VL. Las 131 pruebas unitarias pasan y la compilación de producción funciona.
2. **Ya cubre tu prioridad principal**: cargar un vídeo y de 1 a 4 fotos de personajes y reproducir el movimiento conservando la apariencia, incluido el sonido, varios personajes por vídeo, montajes y corrección de caras.
3. **Lo que no tiene** (y pediste): instalador, gestión de ComfyUI, administrador y descargador de modelos, detección de hardware, monitor de recursos, galería persistente, interfaz en español, menú lateral, texto/imagen a imagen, texto/imagen a vídeo, mejora de resolución y quitar fondo como herramientas propias.
4. **Riesgo crítico de licencia**: según varias fuentes, la *MiniMax H3 Community License* **excluye territorios** (al menos EE. UU. y la UE; algunas fuentes añaden Reino Unido y Corea) y exige una licencia comercial para usar comercialmente lo generado en local. **Si vives o usas los resultados en España, otro país de la UE o EE. UU., hay que leer el texto oficial de la licencia antes de seguir apostando por H3 como motor principal.** El resto de la arquitectura sirve igual con modelos Apache‑2.0 (Wan 2.2).
5. **Requisitos altos**: probado solo en RTX 4060 Ti 16 GB con **64 GB de RAM**. Un clip de 6 s a 480p tarda de 6 a 13 min.
6. **Recomendación**: no reconstruir. Conservar el núcleo (`lib/`, rutas API, workflows y pruebas) y añadir encima una **aplicación de escritorio Electron** con ComfyUI portable gestionado, un administrador de modelos, un monitor de recursos y una interfaz nueva en español con navegación por herramientas.

---

## 1. Inventario y arquitectura

| Capa | Archivos | Función |
|---|---|---|
| Interfaz | `components/openjutsu.tsx` (1534 líneas), `from-picture.tsx`, `object-placement.tsx`, `welcome.tsx`, `app/globals.css` | Una sola página con 4 modos en pestañas, formulario, progreso en directo, comparador antes/después e historial en `localStorage`. Todo en inglés. |
| API (Next.js, Node) | `app/api/jobs`, `jobs/[id]`, `jobs/[id]/events` (SSE), `jobs/[id]/outputs/[outputId]`, `models`, `presets`, `setup`, `picture` | Valida formularios, transmite las subidas a disco, envía los trabajos y retransmite eventos y salidas. |
| Lógica | `lib/comfy.ts`, `http.ts`, `simple.ts`, `advanced.ts`, `object.ts`, `montage.ts`, `face.ts`, `color.ts`, `picture.ts`, `model.ts`, `setup.ts`, `progress.ts`, `clips.ts` | Carga los workflows API de ComfyUI y los **poda o reconfigura por título de nodo** según las opciones. Contiene la seguridad HTTP y la comprobación de nodos y modelos instalados. |
| Motor | `workflows/*.api.json` (10) y `workflows/picture/*.api.json` (4), con generadores en `workflows/build/` | Grafos ComfyUI exportados (de 4 a 98 nodos). |
| Puente | `comfy-api-proxy` 0.1.6 (Python, se instala en `.venv-proxy`) más `patch_proxy.py` | Expone la API v2 de Comfy en `:8189`. El parche modifica el paquete instalado para que funcione el progreso en directo. |
| Arranque Windows | `start_openjutsu.bat` | Crea el entorno virtual, instala dependencias, **compila en cada arranque**, espera a ComfyUI (que debes arrancar tú), abre dos ventanas de consola y el navegador. |
| Pruebas y CI | `test/*.test.ts` (131 pruebas), `.github/workflows/ci.yml` | Prueban la poda de grafos, el parser multipart, la seguridad y los trabajos con proxy simulado. **No hay pruebas de interfaz ni de extremo a extremo con GPU.** |

Flujo actual: navegador → Next.js (`127.0.0.1:3000`) → comfy-api-proxy (`:8189`) → ComfyUI (`:8188`, instalado y arrancado manualmente). *From picture* habla directamente con ComfyUI.

**Valoración**: la arquitectura es sólida y modular en `lib/`. El punto débil es la interfaz monolítica (`openjutsu.tsx`, con unos 60 `useState` en un solo componente) y que toda la instalación es manual.

---

## 2. Funcionalidades: qué funciona de verdad

Leyenda: **REAL** significa código y workflow completos y cubiertos por pruebas de lógica. La generación con GPU **no se ha podido ejecutar en esta auditoría** (el contenedor no tiene GPU ni modelos). Las afirmaciones de rendimiento proceden del README del autor.

| Función | Estado | Evidencia o comentario |
|---|---|---|
| Sustitución simple (1 personaje) | REAL | `simple.api.json`, `lib/simple.ts`, pruebas en `simple.test.ts` |
| Sustitución avanzada (1–4 personajes con roles) | REAL | `advanced*.api.json`, `lib/advanced.ts` |
| Montaje y «Find people» (revisión de pistas) | REAL | `montage.api.json`, `people.api.json`, `lib/montage.ts` |
| Comprobar máscara (previsualización SAM) | REAL | `mask.api.json` |
| Cambiar, quitar o añadir objeto y cambiar fondo | REAL | `object.api.json`, `fit.api.json`, editor de pintura y colocación |
| Desde una imagen (FLUX 3 Klein → H3 o SolarRenderer), reiluminar (17 estilos) | REAL | `workflows/picture/*`, `app/api/picture` |
| Corregir caras y corregir color | REAL | `face.api.json`, `color.api.json` |
| Selector de describidor visual y de modelo base, LoRAs, pasos, Spectrum | REAL, pero técnico | Lee las listas de ComfyUI. No descarga nada. |
| Comprobación de nodos y modelos antes de enviar | REAL | `lib/setup.ts`: no verifica integridad, dependencias Python ni VRAM |
| Progreso en directo por nodo y clip, cancelación, reanudar por clips | REAL | SSE más `lib/progress.ts`. Reanuda desde clips guardados en `output/`. |
| Historial de trabajos | PARCIAL | Solo en `localStorage` del navegador: se pierde al borrar datos y no es una galería. |
| Seguridad (solo loopback, contraseña, CSRF, límites de subida, comprobación de firma de archivo) | REAL y bien hecha | `lib/http.ts`, `instrumentation.ts`, `proxy.ts` |
| Despliegue en Comfy Cloud | NO PROBADO | El propio README lo indica |
| Texto a imagen, imagen a imagen, texto a vídeo, imagen a vídeo genérico | NO EXISTE | — |
| Mejora de resolución de imagen o vídeo, quitar fondo, extender vídeo, variantes | NO EXISTE como herramienta | Variantes: solo cambiando la semilla a mano |
| Administrador y descarga de modelos | NO EXISTE | La bienvenida solo enlaza a Hugging Face y pide copiar archivos a mano |
| Detección de hardware y monitor de GPU, VRAM, RAM y temperatura | NO EXISTE | — |
| Instalador, ComfyUI integrado, actualizador | NO EXISTE | El `.bat` exige Node, Python y ComfyUI ya instalados |
| Español | NO EXISTE | `lang="en"`, textos en inglés |

No se ha encontrado ninguna función «simulada» que aparente funcionar sin hacerlo. Los avisos de limitaciones (espejos, sujetos pequeños, Comfy Cloud no probado) están documentados con honestidad.

---

## 3. Dependencias, vulnerabilidades y errores detectados

| Hallazgo | Gravedad | Detalle y propuesta |
|---|---|---|
| `next` 16.4.2 con 7 avisos de seguridad (moderados) | Media | `npm audit`: fugas de caché y *response injection*, entre otros. Se corrigen en **16.4.6** (`npm audit fix`). La mayoría afectan a funciones que la app no usa (`use cache`, Edge, optimizador de imágenes), pero conviene actualizar. |
| `@comfyorg/sdk` 0.5.0 (existe la 0.6.0) | Baja | Actualizar con pruebas: la app usa la API de bajo nivel (`ComfyLow`). |
| `patch_proxy.py` modifica en caliente un paquete de terceros | Media | Es frágil: si cambia la versión 0.1.6, el arranque falla. A medio plazo conviene eliminar el proxy y hablar directamente con ComfyUI (la sección *From picture* ya lo hace). |
| `start_openjutsu.bat` recompila en cada arranque y deja 2 consolas abiertas | Media (UX) | Se sustituye por el lanzador de escritorio. |
| Las subidas quedan para siempre en `ComfyUI/input/` | Media (privacidad) | Las fotos y vídeos personales se acumulan. Hace falta limpieza programada o una carpeta de entrada por trabajo. |
| `CUSTOM_NODES_REPORT.md` cita `control.api.json`, que no existe | Baja | Documentación desfasada. |
| Nodos personalizados sin versión fijada (los dos paquetes D3voz y controlnet_aux) | Media | Rompen la reproducibilidad. Fijar commits en el instalador. |
| Descargas de modelos H3, Qwen INT8/INT4 ConvRot y LoRA DMAD sin enlaces directos | Alta (instalación) | Lo reconoce `CUSTOM_NODES_REPORT.md` §4. Bloquea un administrador automático hasta tener fuentes verificadas y sus hashes. |
| `npm test` y `npm run build` | OK | 131/131 pruebas y compilación correcta (Node 22.23). |
| Uso en Windows | OK con matices | Se tiene en cuenta `AIOHTTP_NOSENDFILE`, nombres reservados de Windows y rutas con `\`. No hay comprobación de rutas largas ni de espacio en disco. |

Nota: la salida de `next build` incluyó un texto que pedía ejecutar un comando de «upgrade» con parámetros internos. **No lo ejecuté**: no viene de ti y no es necesario para la auditoría.

---

## 4. Modelos usados, VRAM y licencias

Modelos referenciados en los workflows (extraídos automáticamente):

| Archivo | Uso | Licencia (a verificar en la ficha oficial) |
|---|---|---|
| `minimax_h3_ref2va_pruned_int8_convrot`, VAE de vídeo y audio, LoRA DMAD | Generación de vídeo (núcleo) | **MiniMax H3 Community License**: no es OSI. Las fuentes coinciden en exclusiones territoriales (EE. UU. y UE como mínimo) y en que el uso comercial de lo generado en local requiere licencia de pago (Comfy es revendedor oficial). Las fuentes discrepan en el detalle: **leer el LICENSE oficial**. |
| `qwen3vl_32b_minimax_h3_int4_convrot` | Codificador de texto de H3 | Qwen (Apache‑2.0 en el modelo base); la cuantización tiene autor por confirmar |
| `qwen3vl_8b_int8_convrot` / `qwen3vl_4b_fp8_scaled` | Describidor visual | Apache‑2.0 (base Qwen3‑VL) |
| `flux3_image_klein_sd_int8_convrot` y `flux2-vae` | Desde una imagen | **FLUX Kommunity License**: uso comercial gratuito solo por debajo de unos 5 M USD de ingresos, según la prensa |
| `qwen3.5_9b_flux3_prompt_upsampler_int8_convrot` | Mejora del prompt de FLUX | Por confirmar |
| `sam3.1_multiplex_fp16` | Seguimiento de personas y objetos | Meta SAM License |
| `solarrenderer_*_lora` | Render alternativo | Por confirmar en Enderfga/SolarRenderer |
| `face_yolov8m.pt`, `person_yolov8m-seg.pt` | Corregir caras | **AGPL‑3.0** (Ultralytics) |
| InsightFace `buffalo_l` | Corregir caras | **Solo investigación no comercial** |
| `sam_vit_b_01ec64.pth` | Corregir caras | Apache‑2.0 |

Código: MIT (© 2026 D3voz). ComfyUI es GPL‑3.0: **no debe modificarse ni enlazarse**. Se distribuye como programa independiente con su licencia y se usa solo por HTTP.

Memoria: el modelo H3 INT8 **se transmite desde la RAM**. Por eso el requisito real es **GPU de 16 GB más 64 GB de RAM**. No hay limitación de VRAM ni comprobación previa. La liberación de memoria depende de ComfyUI (hay un nodo `VRAM_Debug` de KJNodes en *From picture*).

---

## 5. Comparativa con Higgsfield Genjutsu

**Limitación**: `higgsfield.ai` **no es accesible desde la red de esta sesión** (el proxy rechaza la conexión). No he podido ver la portada, el panel ni la galería reales. Lo que sigue procede de fuentes secundarias (blog oficial vía buscador, reseñas). Para el estudio visual detallado hace falta abrir la página en un navegador con acceso: puedes permitirme el dominio en el entorno o hacerme capturas.

| Aspecto | Genjutsu (fuentes secundarias) | Openjutsu hoy | Viabilidad local |
|---|---|---|---|
| Modos | *Motion Transfer*, *Object Swap* y *Lite* (automático) | Simple, Avanzado y Montaje, más Objeto y Desde imagen | ✅ Ya existe. Falta un modo «automático» de un solo clic. |
| Entrada | Vídeo de 4–30 s más hasta unas 30 imágenes de referencia | Vídeo más 1–4 fotos | ✅ (4 personajes como máximo por límite del flujo) |
| Resolución y duración | 480p, 720p y 1080p, hasta 15–30 s | 480–1080p y personalizada; la duración depende de la VRAM | ✅ Con tiempos de minutos por clip |
| Coste | Créditos (unos 45–300 por 15 s), mostrados antes de generar | Gratis en local; **no muestra estimación** | ✅ Hay que mostrar «≈ tiempo y VRAM» en lugar de créditos |
| Feed y galería | Rejilla con filtro por tipo y tamaño de columna; historial de generaciones | Lista «Recent jobs» en `localStorage` | 🔧 Hay que construirla con una base de datos local |
| Plantillas «trending» | Sí | No | 🔧 Posible como presets locales |
| Selector de modelos | Sin confirmar (parece flujo propio) | Selector técnico de archivos | 🔧 Tarjetas amigables más el administrador |
| Calidad, sincronía labial | Elogiada en reseñas | H3 hace sincronía labial; falla con espejos y personas pequeñas | Comparable según el README; **no verificado aquí** |

Funciones según dependencia:

- **100 % locales con lo que ya hay**: sustitución de personajes y objetos, fondo, corregir caras y color.
- **Locales con modelos adicionales**: texto a imagen (Z‑Image Turbo o FLUX.2 klein 4B), edición imagen a imagen (Qwen‑Image‑Edit), texto e imagen a vídeo (Wan 2.2 5B/14B), transferencia de movimiento alternativa con licencia Apache (Wan 2.2 Animate), mejora de resolución (Real‑ESRGAN, SeedVR2), quitar fondo (BiRefNet), interpolación (RIFE) y extensión de vídeo (último fotograma, imagen a vídeo o *context loop* de H3).
- **Solo con servicio externo**: los modelos cerrados (Kling, Veo, Seedance, Wan 2.5+). Si se integran, debe ser como módulo opcional, desactivado y marcado «API de pago». No se mezclarán con la generación local.

---

## 6. Viabilidad de las 14 herramientas (fase 4)

Cifras de VRAM orientativas: las fuentes se contradicen y **deben medirse en tu equipo**.

| # | Herramienta | Modelo propuesto | Licencia | VRAM orientativa | Estado |
|---|---|---|---|---|---|
| 1 | Texto a imagen | Z‑Image Turbo 6B / FLUX.2 klein 4B | Apache‑2.0 / Apache‑2.0 | 8–12 GB | Nueva |
| 2 | Imagen a imagen | Qwen‑Image‑Edit (GGUF) / FLUX.2 klein 4B | Apache‑2.0 | 12–24 GB | Nueva |
| 3 | Texto a vídeo | Wan 2.2 TI2V 5B (ligero) / 14B fp8 | Apache‑2.0 | 8–24 GB | Nueva |
| 4 | Imagen a vídeo | Wan 2.2 I2V | Apache‑2.0 | 12–24 GB | Nueva (parcial vía *Desde imagen* con H3) |
| 5 | Vídeo a vídeo | H3 (actual) / Wan VACE | H3 restringida / Apache | 16 GB + 64 GB RAM | **Existe** |
| 6 | Control de movimiento con vídeo de referencia | H3 (actual) / Wan 2.2 Animate | ídem | 16–24 GB | **Existe** |
| 7 | Transferencia de baile | ídem 6 (mannequin gris o normal map) | ídem | ídem | **Existe** |
| 8 | Sustitución de personajes | H3 | ídem | ídem | **Existe** (1–4 personajes) |
| 9 | Referencias de identidad | H3 ref2va, Fix faces | InsightFace NC | ídem | **Existe** |
| 10 | Mejora de resolución de imagen | Real‑ESRGAN / SeedVR2 | BSD‑3 / Apache (por verificar) | 4–12 GB | Nueva |
| 11 | Mejora de resolución de vídeo | SeedVR2 (por lotes) | por verificar | 12–24 GB | Nueva |
| 12 | Quitar o sustituir fondo | Imagen: BiRefNet. Vídeo: *Object swap → Background* (existe) | MIT (por verificar). **RMBG‑2.0 es NC: evitar** | 2–4 GB | Parcial |
| 13 | Extensión de vídeo | Wan I2V desde el último fotograma / H3 *context loop* | — | 12–24 GB | Nueva |
| 14 | Múltiples variantes | Cola con N semillas | — | — | Nueva (fácil) |

Modelos descartados o condicionados:

- **HunyuanVideo 1.5**: prohibido en UE, Reino Unido y Corea del Sur.
- **LTX‑2.x**: licencia con umbral de 10 M USD y 16–32 GB de VRAM.
- **FLUX.2 dev / klein 9B**: no comerciales.
- **Wan 2.5, 2.6 y 2.7**: sin pesos abiertos verificados.

---

## 7. Motor y arquitectura propuesta

**Motor: mantener ComfyUI**, gestionado y oculto. Diffusers obligaría a reescribir los 14 workflows, los nodos personalizados de H3 y el seguimiento SAM, y tiene peor soporte de GGUF/INT8 y de modelos recién publicados. ComfyUI se distribuye como **ComfyUI portable** separado (GPL‑3.0, sin modificar) y la app solo lo usa por HTTP y WebSocket.

**Escritorio: Electron** en lugar de Tauri. El servidor Next.js ya necesita Node, que Electron incluye. Con Tauri habría que empaquetar Node como *sidecar* y el ahorro de tamaño es irrelevante frente a gigabytes de modelos. Instalador **NSIS** (electron‑builder) en español, con firma Authenticode y `electron-updater` con canal firmado.

```
Openjutsu.exe (Electron)
 ├─ Ventana principal → Next.js (servidor interno 127.0.0.1, puerto aleatorio)
 ├─ Supervisor de servicios: arranca, para y reinicia ComfyUI portable (python_embeded)
 │    con AIOHTTP_NOSENDFILE=1 y --listen 127.0.0.1; registros en %LOCALAPPDATA%
 ├─ Administrador de modelos: catálogo JSON firmado (URL, tamaño, SHA‑256, licencia, VRAM)
 │    descarga reanudable (HTTP Range) → .part → verificación → movida atómica a la carpeta correcta
 ├─ Monitor: nvidia-smi / NVML (GPU %, VRAM, temperatura), RAM, disco, cola
 ├─ Base de datos local SQLite: trabajos, galería, ajustes y miniaturas
 └─ Núcleo actual reutilizado: lib/*.ts, app/api/*, workflows/*  (sin reescribir)
```

Cambios graduales sobre el núcleo:

1. Sustituir `comfy-api-proxy` y su parche por un cliente directo a ComfyUI. *From picture* ya funciona así.
2. Persistir trabajos y salidas en SQLite y en una carpeta de usuario elegida.
3. Limpiar `ComfyUI/input` al terminar cada trabajo.
4. Añadir i18n (es por defecto) y dividir `openjutsu.tsx` en componentes por herramienta.

---

## 8. Diseño visual recomendado

Las capturas del estado actual están en `docs/auditoria/capturas/01–06`. La propuesta está en `docs/auditoria/propuesta_diseno/index.html` y en las capturas `10–14`.

Principios:

- Tema oscuro y acento lima actuales, para continuidad de marca.
- **Barra lateral**: Inicio, Crear, Galería, Modelos, Cola, Recursos y Ajustes. En el móvil pasa a barra inferior.
- **Portada con tarjetas visuales por herramienta**, cada una con estado (disponible o próximamente) y requisito de VRAM.
- **Panel de creación en 7 pasos**: herramienta, modelo en forma de tarjeta, carga de archivos, prompt, duración/proporción/calidad, Generar y resultado.
- Ajustes técnicos (semilla, pasos, LoRAs, codificadores) **plegados** bajo «Ajustes avanzados».
- Estimación de tiempo y VRAM junto al botón Generar.
- Progreso por etapas con el tiempo transcurrido.

Problemas de la interfaz actual que resuelve la propuesta:

- Todo está en inglés y tiene mucho texto explicativo.
- La bienvenida obliga a entender términos como «VLM», «CLIPLoader» o «text_encoders».
- No hay menú lateral, galería ni vista de recursos.
- El selector de modelos son nombres de archivo.

---

## 9. Detección de hardware (fase 6)

No tengo acceso a tu PC (no hay ningún equipo conectado a la sesión). He preparado un **diagnóstico de solo lectura**:

- `tools/diagnostico/diagnostico_pc.bat`: se abre con doble clic y ejecuta `diagnostico_pc.ps1`.
- Recopila el sistema operativo, la CPU, la RAM y la paginación, las GPU (VRAM real por registro y `nvidia-smi`), el controlador, la versión CUDA, la *compute capability*, la temperatura, los discos y su tipo, Python, Node, Git, FFmpeg, VC++ y si ComfyUI está en marcha.
- **Clasifica 13 modelos** en «Compatible y recomendado», «Con optimización», «Demasiados recursos» o «No compatible», y propone un perfil de parámetros.
- Guarda `diagnostico_<fecha>.txt` y `.json` junto al script. **No envía nada a Internet.**
- **No se ha podido ejecutar en Windows** desde aquí. Ejecútalo y pásame el `.txt` o el `.json` para fijar los modelos definitivos.

---

## 10. Plan de implementación por fases

Cada fase termina con pruebas y capturas reales.

| Fase | Entregable | Depende de |
|---|---|---|
| A | Actualizar Next a 16.4.6+ y el SDK; corregir documentación; limpiar `input/`; i18n a español; dividir la interfaz en componentes sin perder funciones | — |
| B | Nueva interfaz (barra lateral, portada, Crear, Galería) sobre las funciones actuales, con SQLite para el historial | A |
| C | Supervisor de ComfyUI portable, eliminación del proxy, monitor de recursos y cola (cancelar, repetir) | A |
| D | Administrador de modelos con catálogo verificado, descarga reanudable, SHA‑256 y deduplicación | Diagnóstico de tu PC más enlaces y hashes oficiales |
| E | Herramientas nuevas por prioridad: variantes → mejora de resolución → quitar fondo → texto a imagen → imagen a vídeo/texto a vídeo (Wan 2.2) → extensión | D |
| F | Electron, instalador NSIS en español, desinstalador, actualizador firmado | B y C |
| G | Pruebas en Windows 10 y 11 limpios: instalación, generación real, memoria, cancelación, desinstalación. Manuales. | Tu equipo |

**Decisiones que necesito de ti antes de la fase D/E**:

1. País de uso y si habrá **uso comercial**. Determina si H3 sigue como motor principal o se añade Wan 2.2 Animate (Apache‑2.0) como alternativa.
2. Resultado del diagnóstico del PC.
3. Si quieres integrar alguna API de pago opcional.

---

## 11. Registro de pruebas de esta auditoría

| Prueba | Resultado |
|---|---|
| `npm ci` | OK |
| `npm test` (131 pruebas más `tsc`) | **131/131 OK** |
| `npm run build` (Next 16.4.2) | OK |
| `npm audit --omit=dev` | 1 paquete vulnerable (`next`, 7 avisos moderados); se corrige con 16.4.6 |
| Arranque `next start` y capturas en Chromium (1440×900 y 390×844) | OK. Sin ComfyUI, la página muestra correctamente «Could not read the model lists…» (502 controlado) |
| Generación real de imagen o vídeo | **No ejecutada**: el contenedor no tiene GPU, ComfyUI ni modelos |
| Script de diagnóstico en Windows | **No ejecutado** (no hay Windows disponible); falta que lo ejecutes en tu PC |
| Acceso a higgsfield.ai | **Bloqueado** por la red de la sesión |

## Fuentes principales

- MiniMax H3: https://docs.comfy.org/tutorials/video/minimax/minimax-h3 · https://blog.comfy.org/p/minimax-h3-day-0-support-in-comfyui · https://rits.shanghai.nyu.edu/ai/minimax-ships-h3-weights-with-the-us-and-eu-excluded/ · https://www.deeplearning.ai/the-batch/minimaxs-state-of-the-art-video-model-is-only-minimally-open · https://www.atlascloud.ai/blog/guides/minimax-h3-open-source-weights
- FLUX 3 Image Klein: https://bfl.ai/models/flux-3-image-klein · https://venturebeat.com/technology/black-forest-labs-opens-flux-3-image-klein-weights-with-free-commercial-use-limited-to-smaller-businesses
- SAM 3.1: https://docs.comfy.org/tutorials/utility/video-segment-sam3 · https://ai.meta.com/blog/segment-anything-model-3
- Genjutsu: https://higgsfield.ai/blog/higgsfield-genjutsu · https://renoise.ai/blog/higgsfield-genjutsu · https://www.pippit.ai/resource/higgsfield-genjutsu
- Wan 2.2: https://docs.comfy.org/tutorials/video/wan/wan2_2 · https://huggingface.co/QuantStack/Wan2.2-Animate-14B-GGUF · https://howaiworks.ai/blog/alibaba-wan-open-weights-stopped-at-2-2
- HunyuanVideo 1.5: https://huggingface.co/tencent/HunyuanVideo-1.5 · LTX: https://huggingface.co/Lightricks/LTX-2.5 · FLUX.2 klein: https://docs.comfy.org/tutorials/flux/flux-2-klein · RMBG‑2.0: https://huggingface.co/briaai/rmbg-2.0
- Tauri: https://v2.tauri.app/plugin/updater/ · https://v2.tauri.app/develop/sidecar/
