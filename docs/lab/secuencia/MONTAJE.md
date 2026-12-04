# Montaje «Unir imágenes y crear video» (bloque S2)

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: referencia técnica
> Contrato: `CONTRATO_SECUENCIA.md`. Código: `lib/lab/secuencia/montaje/`, `lib/lab/app/ejecutores/secuencia-montaje.ts`, `remotion/src/SecuenciaFotos.tsx`.

## Qué es

Toma las escenas de una secuencia (versión **actual** de cada una), un `PlanMontaje` y produce `video.mp4` + `informe-montaje.json`
con ffmpeg real o con la composición Remotion `SecuenciaFotos`. Es CPU/ligero: no usa GPU ni la cola pesada.
Trabajo de la cola: `secuencia-video` con `{ secuenciaId, plan }`. La página (S1) importa `validarPlanMontaje` / `exigirPlanMontaje`.

## Parámetros del plan (`PlanMontaje`)

| Campo | Valores / rango | Notas |
| --- | --- | --- |
| `escenas[]` | 1–60 `{ escenaId, duracionS? }` | El **orden del array es el orden del montaje** (reordenar = reordenar). Sin repetidos (duplica la escena en el editor). |
| `duracionGeneralS` | 0,5–60 | Duración de las escenas sin `duracionS`. |
| `duracionTotalS?` | 1–600 | Reparto **proporcional** (método del resto mayor en fotogramas): suma exacta. Error claro si no cabe (mínimo 0,5 s por escena). |
| `transicion` | `corte` · `fundido` · `fundido-negro` | Por omisión `fundido`. |
| `transicionS` | 0,1–3 (def. 0,6) | Se acota a la mitad de la escena más corta; si queda < 2 fotogramas → corte directo. Ambos casos se declaran en `avisos`. |
| `movimiento` | `ninguno` · `zoom` · `paneo-h` · `paneo-v` · `parallax` | Por omisión `zoom`. |
| `intensidadMovimiento` | 0–1 (def. 0,5) | Fuerza k = 0,04 + 0,20·intensidad (zoom final = 1 + k). |
| `color` | `ninguno` · `uniforme` | Corrección medida (ver abajo). |
| `audio?` | `{ subidaId, inicioS, finS?, volumen 0–1,5, fundidoEntradaS, fundidoSalidaS, cortesAlRitmo }` | Música/audio **subido**. `finS` ausente/null = hasta donde dure el video. Los fundidos no pueden sumar más que el tramo. |
| `narracion?` | `{ subidaId, volumen }` | **Archivo de audio subido. TTS NO existe** (se declara en el informe: `tts: "no disponible"`). Suena desde 0 s. |
| `subtitulos?` | `[{ escenaId, texto ≤ 200 }]` | Un texto por escena, visible durante toda la escena. |
| `vistaPrevia` | bool | Borrador: lado corto 360 px, x264 `ultrafast` CRF 30, AAC 96 k. Solo para revisar. |
| `resolucion` / `aspecto` | `720p` `1080p` `4k` / `16:9` `9:16` `1:1` | 4k = lado corto 2160. Dimensiones siempre pares. |
| `fps` | 24 · 25 · 30 · 60 | |
| `motor` | `auto` · `ffmpeg` · `remotion` | Ver «Motor». |

`validarPlanMontaje(x)` → `{ problemas: string[], plan?: PlanMontaje }`. Es estricta: campos desconocidos, tipos erróneos, NaN/Infinity,
rangos, ids fuera de `[\w-]{1,64}`, escenas/subtítulos repetidos o huérfanos, fundidos de audio mayores que el tramo.
`exigirPlanMontaje(x)` lanza `Error` con todos los problemas.

## Convención de tiempos

La escena *i* se muestra desde `inicioS` durante `duracionS`. El fundido hacia la siguiente **empieza en la frontera** y dura `transicionS`
(el clip lleva esos segundos extra de «cola»). Así el total del video = suma de duraciones y los cortes caen exactamente en las fronteras
(en los pulsos si se alinea al ritmo). Todas las duraciones se cuantizan a fotogramas enteros (por eso 7 × 1,2 s a 24 fps dura 8,458 s, no 8,4).

## Filtros de ffmpeg usados (comprobados con `ffmpeg -filters`)

- Por escena: `scale … force_original_aspect_ratio=increase:flags=lanczos:out_color_matrix=bt709:out_range=tv` + `crop` (modo «cover»: recorta
  al aspecto pedido, nunca deforma ni deja barras) → `format=yuv420p` → `eq=gamma:saturation` (si hay color) → `zoompan=z:x:y:d=N:s=WxH:fps`
  (la imagen se amplía ×2 antes del zoompan, ×1,5 en 4K, para evitar el temblor de píxel entero) → `setsar=1`.
- Unión: `xfade=transition=fade|fadeblack:duration:offset` en cadena, o `concat` (corte). Con >12 000 caracteres de grafo (~40 escenas) va por
  `-filter_complex_script` (límite de línea de órdenes de Windows).
- Color uniforme: `signalstats` (YAVG, SATAVG) sobre cada imagen reducida; objetivo = media de todas; gamma = ln(Y/255)/ln(Yobj/255) acotado a 0,5–2, **re-medido
  una vez** tras aplicarlo (corrige el error del modelo) y saturación ×0,7–×1,4 hacia la media. Cada escena queda registrada con luminancia antes/después en el informe.
- Audio: `atrim` + `asetpts` + `aformat` (48 kHz estéreo) + `volume` + `afade` (entrada/salida) + `apad` al total; con narración `amix=normalize=0` + `alimiter`.
  Sin audio se añade pista **silenciosa** (`anullsrc`) para que el MP4 siempre tenga AAC.
- Subtítulos: archivo `.ass` generado (PlayRes = resolución de salida, tamaño de letra 5 % del lado corto, contorno, margen inferior 6 %) y filtro `subtitles` (libass).
  El archivo va por **nombre relativo** con `cwd` = carpeta de trabajo (evita el escapado de rutas de Windows).
- Salida: `libx264 yuv420p` (CRF 18, `medium`; 4K `fast`), etiquetas BT.709 tv, AAC 192 k, `-movflags +faststart`. Progreso real por `-progress pipe:1`
  (`out_time_us`); cancelación por `AbortSignal` (SIGTERM, luego SIGKILL a los 3 s; borra el parcial).
- Si falta un filtro necesario (p. ej. `subtitles` sin libass) **falla con el motivo**; no se omiten subtítulos en silencio.

## Movimiento

`movimiento.ts` describe cada gesto de forma lineal en el progreso (z0→z1, fx, fy) y de ahí salen **tanto** las expresiones de `zoompan` **como** el CSS de Remotion
(una prueba evalúa las expresiones y las compara con la descripción). Escenas pares avanzan (zoom-in, paneo →, ↓) y las impares retroceden.
**Parallax**: no hay capa de primer plano (no hay segmentación en el laboratorio) → se aplica un **zoom diferencial** (zoom ×1,6 más fuerte con deriva diagonal). Se declara en
`informe-montaje.json` (`parallax: { capaPrimerPlano: false, modo: "zoom-diferencial" }`) y en `avisos`.

## Ritmo (`cortesAlRitmo`)

Algoritmo y límites en la cabecera de `ritmo.ts`: PCM mono 22 050 Hz (ffmpeg) → preénfasis → energía logarítmica en ventanas de 1024/256 → picos adaptativos → autocorrelación (60–200 BPM, prefiere
el doble si es casi igual de periódico) → rejilla ajustada por regresión lineal. **No inventa tempo**: sin ≥ 4 pulsos o con confianza < 0,25, `tempoBpm = null` y los cortes no se mueven
(se declara). Una frontera solo se mueve a un pulso a ≤ 50 % de la escena adyacente más corta; el total no cambia (la última escena absorbe la diferencia).
Límites: música sin percusión, rubato o tempos cambiantes dan baja confianza; no distingue tiempo fuerte de débil; el análisis cubre solo el tramo recortado y la duración del video.

## Motor

`motorSecuencia(pedido, disp)` en `lib/lab/motion/remotion/enrutador.ts` (misma regla que `motorDoodle`):
`ffmpeg` = explícito; `remotion` sin Remotion → **falla con el motivo**; `auto` = Remotion si está y, si no, ffmpeg **declarado** (`informe.motor.motivo` y `avisos`).
Remotion: las imágenes se recortan «cover», se les aplica el color con ffmpeg y viajan como data-URI JPEG (q:v 2) en el JSON de props (`validarProps("SecuenciaFotos")`; 1–60 escenas, ≤ 12 MB cada una, ≤ 300 s).
Salida de Remotion → intermedio ProRes → ffmpeg codifica; la música/narración se mezcla después con `-c:v copy`. Los subtítulos los dibuja el componente (HTML), no libass.
Diferencias conocidas: Remotion tiene tope de 300 s y mide el fundido con interpolación de opacidad CSS (idéntico al `fade` de xfade; `fadeblack` de xfade usa curvas smoothstep, Remotion usa rampa lineal).

## Salidas

- `video.mp4`.
- `informe-montaje.json`: `motor{pedido,usado,motivo}`, `ffmpeg` (versión), `salida{ancho,alto,fps,duracionS,bytes,audio}`, `plan` efectivo, `escenas[{inicioS,duracionS,fotogramas}]`, `cortes[]`,
  `cortesAlRitmo{usado,cortes[objetivoS,finalS,alineado,pulsoS]}`, `ritmo{tempoBpm,confianza,pulsos,metodo}`, `color[{gamma,saturacion,luminanciaAntes,luminanciaDespues}]`, `audio`, `narracion`,
  `parallax`, `tts`, `avisos[]`, `tiemposMs{ritmoMs,colorMs,preparacionMs,renderMs,audioMs,totalMs}`.

## Medidas reales (contenedor Linux, ffmpeg 6.1.1, CPU; 7 imágenes de 960×540, 8,4 s)

| Salida | Fotogramas | Tiempo de render (ffmpeg) |
| --- | --- | --- |
| 720p 24 fps | 203 | 5,2 s |
| 1080p 30 fps | 252 | 11,3 s |
| 4K 30 fps | 252 | 37,2 s |

Pruebas (`test/lab/secuencia-montaje.test.ts`, 22 pruebas, 22 pasan, ~60 s): duración ±0,1 s, resolución, fps y audio con ffprobe; luminancia a mitad de un fundido entre negro y blanco
intermedia (70–190) y fundido a negro que oscurece; audio con volumen 0,5 medido ≈ 0,50 ±0,06 del original, con la entrada y la salida < 35 % del nivel pleno y silencio tras el recorte;
pista de clics a 120 BPM → tempo 120 ±1,5, pulsos en múltiplos de 0,5 s y 6 cortes en múltiplos de 0,5 s ±1 fotograma (sin la opción, no); color uniforme: σ de la luminancia media entre escenas se
reduce a < 40 % (medida en el video); subtítulos visibles solo en su escena; cancelación; Remotion real (`motor: remotion` y `auto`).

## Límites y pendiente

- Verificado realmente solo en Linux. **No verificado**: Windows y macOS, fuentes de libass, 4K en equipos lentos, vídeos de más de unos minutos, imágenes muy grandes (>50 MP).
- Sin segmentación → sin parallax real. Sin TTS → la narración es un archivo subido.
- Remotion con muchas escenas en 4K: las props (data-URI) pueden pesar decenas de MB; para 4K largo usa `ffmpeg`.
- La mezcla de audio mono→estéreo aplica la ley estándar de swr (−3 dB por canal); los archivos estéreo conservan su nivel.

## Validación pendiente para Codex en Windows

1. Instalar ffmpeg **«full»** (gyan.dev o BtbN) con `libass`, `fontconfig`/`DirectWrite` y `librsvg`; comprobar `ffmpeg -filters | findstr "subtitles zoompan xfade signalstats"`.
2. Ejecutar `node --test --experimental-strip-types test/lab/secuencia-montaje.test.ts` (las pruebas de subtítulos se omiten solas si falta libass).
3. Comprobar que el texto de los subtítulos se ve con la fuente `Arial` (si libass no encuentra fuentes, se ve un aviso de fontconfig y el texto puede faltar: instalar una fuente o fijar `FONTCONFIG_FILE`).
4. Render 4K de 7 escenas (esperable ≥ 40 s en CPU; vigilar memoria: cada imagen se amplía a 5760×3240) y 60 escenas con grafo por archivo (`-filter_complex_script`; ffmpeg ≥ 7 lo marca obsoleto pero lo acepta).
5. Rutas con espacios y tildes en la carpeta de datos; cancelación (en Windows `SIGTERM` equivale a terminar el proceso).
6. Remotion con Chrome/Edge reales (`NEXUSJUTSU_REMOTION_BROWSER`).
