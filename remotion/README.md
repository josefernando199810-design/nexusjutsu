# Remotion en Nexusjutsu (proyecto aislado)

Esta carpeta es un proyecto npm **independiente** del resto de la aplicación: su `package.json` y `package-lock.json` no
tocan el `package.json` raíz, así que Remotion no entra en el build de Next ni en el empaquetado de Electron.

## Reparto con ffmpeg

| Operación | Motor |
| --- | --- |
| Animación tipográfica, composiciones con capas/plantillas React, gráficos animados, transiciones complejas | Remotion |
| Cortar, concatenar, audio, codificar, multiplexar, subtítulos simples, **encode final** | ffmpeg |

Remotion produce un intermedio de calidad alta (ProRes 422 HQ, 10 bits) y ffmpeg lo codifica a MP4 (libx264, CRF 16,
yuv420p, AAC). Si eliges Remotion y no está disponible, el trabajo falla con el motivo: **nunca** se cambia a ffmpeg en
silencio ni se baja la calidad. El código del enrutador está en `lib/lab/motion/remotion/enrutador.ts`.

## Instalación

```
cd remotion
npm install
```

Versiones fijadas: `remotion` y `@remotion/cli` 4.0.548, `react` y `react-dom` 18.3.1. Ocupa unos 281 MB en `node_modules`
(incluye el compositor binario de Remotion y esbuild; no incluye Chrome).

No se descarga Chrome Headless Shell: se usa el Chrome/Chromium/Edge ya instalado. Orden de búsqueda: variable
`NEXUSJUTSU_REMOTION_BROWSER`, y después Chrome/Edge (Windows), Google Chrome/Chromium (macOS), o
`/opt/pw-browsers/chromium`, `/usr/bin/chromium`, `/usr/bin/google-chrome` (Linux). Si no hay ninguno, Remotion queda «no
disponible» con ese motivo.

## Composiciones (`src/`)

- `TituloTipografico`: tipografía cinética al compás de un BPM (la usa «Animación creativa»).
- `TarjetaPublicitaria`: tarjeta por capas con marca, producto, oferta, precio y llamada a la acción (la usa «Publicidad animada»).

- `HistoriaDoodle`: estilo «Doodle 2D» de Historias animadas. Importa `lib/lab/motion/herramientas/doodle-dibujo.ts` (sin dependencias) y dibuja por fotograma el mismo SVG que usa el render con ffmpeg/librsvg: un dibujo, dos motores.

- `SecuenciaFotos`: «Unir imágenes y crear video» de la Secuencia cinematográfica (S2). Escenas como data-URI JPEG ya recortadas a la salida, Ken Burns (zoom, paneo, «parallax» como zoom diferencial), fundidos (`fundido`, `fundido-negro`) y subtítulos. El movimiento sale de `lib/lab/secuencia/montaje/movimiento.ts` (el mismo que usa zoompan). El audio lo mezcla ffmpeg después. Ver `docs/lab/secuencia/MONTAJE.md`.

Todas se parametrizan por props (JSON); el contrato está en `src/tipos.ts` y se valida en
`lib/lab/motion/remotion/props.ts` (una prueba comprueba que coinciden). Vista previa manual: `npm run estudio`.

## Licencia de Remotion (importante)

Remotion **no** es de código abierto libre: tiene licencia propia. Texto de `node_modules/remotion/LICENSE.md` (versión 4.0.548):

- «Individuals and small companies are allowed to use Remotion to create videos for free (even commercial), while a company
  license is required for for-profit organizations of a certain size.»
- Licencia gratuita si eres: una persona individual; una organización con ánimo de lucro de **hasta 3 empleados**; una
  organización sin ánimo de lucro; o estás evaluando Remotion sin usarlo aún comercialmente.
- Las demás organizaciones con ánimo de lucro necesitan una **licencia de empresa** (precios en
  https://www.remotion.dev/docs/license/pricing).
- No se permite copiar ni modificar el código de Remotion para vender o sublicenciar un derivado propio.
- El propio archivo avisa de que la licencia cambiará ligeramente en Remotion 5.0.

Antes de usar Remotion con fines comerciales en una organización, comprueba que cumples estas condiciones: Nexusjutsu no puede
decidirlo por ti. Esta nota no es asesoramiento legal.

## Archivos generados

`node_modules/`, `out/` y `.remotion/` están ignorados por git.
