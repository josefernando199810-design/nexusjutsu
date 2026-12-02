# Referencia de experiencia: Higgsfield → Nexusjutsu

Qué patrones de experiencia tomamos de Higgsfield (Genjutsu y su portada) y cómo los adaptamos a una
aplicación local, en español y con identidad propia. **No se copia** su marca, nombres de producto, textos,
imágenes, iconos ni código.

## Cómo se estudió y limitaciones

- Fecha: 2026-12-02. Navegador Chrome automatizado (Playwright) a 1920 × 1080 a través del proxy de la sesión.
- Páginas abiertas: `/es/start/genjutsu?feed-type=video&col-size=2&view=generations` (redirige a
  `/es/ai/video?view=generations&model=genjutsu`), la portada `/es`, `/es/ai-image` y `/create/video`.
- **Limitación importante:** solo cargó el HTML de `higgsfield.ai`. Sus hojas de estilo, scripts, imágenes y
  vídeos se sirven desde `assets.higgsfield.ai` (y textos desde `l10n.higgsfield.ai`), dominios que la red de la
  sesión rechaza (≈ 250 peticiones bloqueadas por página). Las capturas salieron sin estilos, así que **no se
  pudo ver el diseño visual real** (colores, tipografía, proporciones ni animaciones). Lo que sigue se basa en la
  estructura y los textos del HTML, en el informe de auditoría (§5) y en patrones conocidos de la categoría.
- Las capturas de referencia están solo en el scratchpad de la sesión (no se suben al repositorio).

## Estructura observada (del HTML)

- Navegación principal por áreas de creación (Explorar, Imagen, Vídeo, Audio…) más estudios especializados
  (Cinema Studio, Genjutsu, Editing Room…) y acceso a comunidad, precios y cuenta.
- Portada con **banners de lanzamientos en carrusel**: cada uno con nombre, una frase y un botón «Abrir …».
- Bloques de **herramientas destacadas** con título corto y una frase («Un video, muchas versiones»).
- Página de imagen: **barra de instrucciones** con selector de modelo y de proporción («3:4») junto al botón
  Generar; galería «mira lo que puedes crear» con «Pruébalo ahora» sobre cada ejemplo; guía de tres pasos.
- Feed de generaciones con parámetros `feed-type=video`, `col-size=2` y `view=generations`: filtro por tipo,
  **tamaño de columna elegible** y vista de «mis generaciones».

## Patrones que adoptamos y cómo los adaptamos

| Patrón | En Nexusjutsu |
|---|---|
| Héroe a sangre con carrusel de lanzamientos | Héroe cinematográfico de la portada con seis demostraciones (sustitución, movimiento, vídeo, transformación, escenario, cine). Avance automático con barra de progreso por diapositiva, pausa al pasar el ratón o el foco, botón de pausa, flechas y teclado. Fotos de Unsplash marcadas como ilustrativas. |
| Título corto + una frase + un botón | Cada diapositiva y cada tarjeta lleva solo eso; el botón abre la herramienta. Sin texto técnico. |
| Tarjetas grandes de herramientas con imagen propia | Mosaico («bento») con tamaños distintos para que no parezca una rejilla repetitiva; cada tarjeta con una foto diferente que representa la herramienta. |
| Estudio de creación con controles junto a Generar | Plantilla `Workspace`: columna de pasos (herramienta, modelo, archivos, instrucciones, calidad/duración/formato) con el botón Generar **siempre visible** abajo; a la derecha, el escenario grande con el resultado. |
| Selector de modelo y proporción como «píldoras» | Perfiles Automático/Rápido/Equilibrado/Máxima calidad y controles segmentados grandes; la elección manual de modelo queda plegada. |
| Feed con filtro por tipo y tamaño de columna | Mis generaciones: mosaico con filtros (todo, imágenes, vídeos, favoritos, fallidas), herramienta, modelo, búsqueda y densidad de 2 a 5 columnas recordada. |
| Ejemplos con «Pruébalo» | Ideas de instrucciones que rellenan el campo con un clic; «Continuar editando» desde cualquier resultado. |
| Coste visible antes de generar | En local no hay créditos: se muestra la compatibilidad con el equipo y avisos de memoria en lugar de precios. |

## Lo que hacemos distinto (identidad propia)

- Marca Nexusjutsu: azul eléctrico → violeta del logotipo oficial, fondo casi negro azulado, tipografías
  Sora (titulares) y Figtree (texto), autoalojadas con `next/font`.
- Todo funciona sin conexión y sin cuenta; nada de precios, créditos ni comunidad.
- Datos reales o estados vacíos honestos: si una API todavía no existe, la interfaz lo dice; nunca inventa
  generaciones, modelos ni valores de hardware.
- Licencias y región visibles en cada modelo; herramientas bloqueadas por licencia aparecen como tales.

## Decisiones de diseño (resumen)

- **Tokens** en `app/globals.css` (`:root`): fondos `--bg #05070f` → `--surface-4`, texto `--text #f4f6ff`
  / `--text-2 #b9c0dc` / `--text-3 #8d95b5` (AA sobre el fondo), marca `--blue #2f6bff`, `--violet #8b3dff`,
  degradado `--brand`, estados ok/info/warn/danger, radios, tamaños y tiempos de animación.
- **Estilos por área** en `components/styles/*.css` (portada, espacio de trabajo, biblioteca, páginas y asistente).
  Los estilos heredados de Openjutsu quedan aislados bajo `.legacy` (`components/legacy/clasico.css`).
- **Movimiento**: solo `transform` y `opacity` (fundidos del carrusel, zoom lento de la foto, entradas
  escalonadas, barras de progreso); todo se desactiva con `prefers-reduced-motion`.
- **Controles**: botones de 44 px (54–58 px los principales), enlaces del menú de 44 px (40 px en pantallas
  de poca altura), foco visible en todos.
- **Barra lateral** contraíble con estado guardado; en pantallas estrechas pasa a menú deslizante.
