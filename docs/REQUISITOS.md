# Requisitos de Nexusjutsu

> **Leer primero.** Todas las cifras de memoria de este documento son **aproximaciones** tomadas del catálogo de modelos (`lib/models/catalog.json`: campos `vramMinMB`, `vramRecMB`, `ramMinMB` y tamaños de archivo). **No se han medido en Windows con una GPU real** (pendiente de validar en GPU). La RAM mínima sale de una regla del catálogo: 1,25 × tamaño total de los archivos + 4 GB. Hasta medir en tu equipo, trátalas como orientación, no como garantía.

## Base del programa

- Windows 10 versión 22H2 (compilación 19045) o superior, o Windows 11, de 64 bits.
- Tarjeta gráfica **NVIDIA** para el motor que instala Nexusjutsu (ComfyUI portable de NVIDIA). Sin NVIDIA el asistente avisa de que la mayoría de modelos de vídeo no son viables.
- Disco: espacio libre suficiente para el motor y los modelos que elijas (columna «Descarga total» de las tablas). Un disco rápido para la carpeta de modelos mejora los tiempos de carga.
- Internet para descargar el motor, los modelos y las actualizaciones.

Nexusjutsu calcula la compatibilidad de cada modelo con **tu** equipo (recomendado, compatible, optimizado, no recomendado, incompatible) y la muestra en **Modelos de IA** y al elegir modelo; antes de generar avisa si la resolución o la duración pedidas pueden no caber.

## Mínimos y recomendados por modelo

«VRAM mínima» es lo que el catálogo estima con optimizaciones (por ejemplo, descargar capas a la RAM), «recomendada» para trabajar con holgura. «Descarga total» incluye los codificadores y VAE necesarios.

Solo se listan los modelos que tienen un flujo conectado en Nexusjutsu. Los demás del catálogo (FLUX 3, SeedVR2 7B, RelayVSR, HunyuanVideo, Wan T2V 14B, Fun Control, SCAIL-2 fp16, Wan-Animate-2 destilado, RMBG 3, Z-Image bf16) no se usan hasta convertir y validar su plantilla.

### Imagen

| Modelo | Herramientas | VRAM mínima | VRAM recomendada | RAM mínima | Descarga total |
|---|---|---|---|---|---|
| Z-Image-Turbo (int8) | Texto a imagen | 8 GB | 12 GB | 24 GB | 12,2 GB |
| FLUX.2 [klein] 4B | Texto a imagen | 8 GB | 12 GB | 32 GB | 16,1 GB |
| FLUX.2 [klein] 4B fp8 | Imagen a imagen, editar, vestuario | 6 GB | 12 GB | 24 GB | 12,5 GB |
| Qwen-Image-Edit-2511 (int8) | Imagen a imagen, editar, cambiar persona, vestuario, quitar objetos, fondo, restaurar rostros | 12 GB | 24 GB | 48 GB | 31,0 GB |
| BiRefNet | Fondo de imagen (PNG transparente) | 2 GB | 4 GB | 8 GB | 0,4 GB |
| Real-ESRGAN x4plus | Ampliar imagen y vídeo | 1 GB | 4 GB | 8 GB | 0,1 GB |
| SeedVR2 3B (int8) | Ampliar imagen y vídeo | 8 GB | 12 GB | 16 GB | 4,0 GB |

### Vídeo

| Modelo | Herramientas | VRAM mínima | VRAM recomendada | RAM mínima | Descarga total |
|---|---|---|---|---|---|
| Wan 2.2 TI2V 5B | Texto a vídeo, imagen a vídeo | 10 GB | 16 GB | 32 GB | 18,1 GB |
| Wan 2.2 I2V A14B (fp8) | Imagen a vídeo | 12 GB | 24 GB | 56 GB | 38,0 GB |
| SCAIL-2 (int8) | Sustituir personaje(s), transferir movimiento, detectar personas | 12 GB | 24 GB | 40 GB | 28,6 GB |
| Wan-Animate-2 14B (int8) | Transferir movimiento | 12 GB | 24 GB | 40 GB | 25,6 GB |
| Wan-Dancer 14B (fp8) | Baile desde música | 24 GB | 48 GB | 72 GB | 50,3 GB |
| RIFE v4.26 | Más fluidez (interpolar) | 1 GB | 4 GB | 8 GB | 0,0 GB (unos pocos MB) |
| FILM | Más fluidez (interpolar) | 2 GB | 6 GB | 8 GB | 0,1 GB |

### Modelos auxiliares

| Modelo | Para qué | VRAM mínima | VRAM recomendada | RAM mínima | Descarga total |
|---|---|---|---|---|---|
| SAM 3.1 | Seguir y enmascarar personas (viene con SCAIL-2) | 4 GB | 8 GB | 8 GB | 1,7 GB |
| Qwen3-VL 8B (int8) | Descripción de imágenes y traducción de instrucciones | 10 GB | 12 GB | 16 GB | 9,4 GB |
| Qwen3-VL 4B (fp8) | Alternativa más ligera | 6 GB | 8 GB | 16 GB | 5,2 GB |

## Resumen por herramienta

Con los datos anteriores, lo que el catálogo estima para cada una:

| Herramienta | Mínimo (VRAM / RAM) con el modelo más ligero conectado | Recomendado |
|---|---|---|
| Texto a imagen | 8 GB / 24 GB (Z-Image-Turbo int8) | 12 GB de VRAM |
| Imagen a imagen, editar, vestuario | 6 GB / 24 GB (FLUX.2 klein fp8) | 12 GB de VRAM; con Qwen-Image-Edit: 12 GB / 48 GB mínimo y 24 GB de VRAM recomendados |
| Cambiar persona, quitar objetos, restaurar rostros (imagen) | 12 GB / 48 GB (Qwen-Image-Edit) | 24 GB de VRAM |
| Fondo de imagen | 2 GB / 8 GB (BiRefNet) | 4 GB de VRAM |
| Ampliar imagen / vídeo | 1 GB / 8 GB (Real-ESRGAN) | 4 GB de VRAM (SeedVR2 3B: 8 GB mínimo, 12 GB recomendado) |
| Texto/imagen a vídeo | 10 GB / 32 GB (Wan 2.2 TI2V 5B) | 16 GB de VRAM; con Wan 2.2 I2V 14B: 24 GB y 56 GB de RAM |
| Transferir movimiento, sustituir personajes (vídeo) | 12 GB / 40 GB (SCAIL-2 o Wan-Animate-2) | 24 GB de VRAM |
| Baile desde música | 24 GB / 72 GB (Wan-Dancer 14B) | 48 GB de VRAM (según el catálogo; fuera del alcance de una GPU de consumo) |
| Más fluidez | 1 GB / 8 GB (RIFE) | 4 GB de VRAM |

Una duración o resolución mayor necesita más memoria que estos mínimos: el programa avisa antes de generar. Los trabajos de varias personas encadenan una pasada por persona (más tiempo, no más memoria máxima).

## Referencia histórica: MiniMax H3

El modo clásico se diseñó sobre MiniMax H3. La referencia documentada es una GPU **RTX 4060 Ti de 16 GB con 64 GB de RAM**, donde H3 + DMAD int8 funcionó; la medición publicada del autor del derivado es un pico de unos 14,7 GiB de VRAM y unos 46 GiB de RAM (catálogo: 16 GB de VRAM mínimos, 24 GB recomendados, 64 GB de RAM, unos 50,8 GB de descarga). **Es solo una referencia histórica**: H3 está bloqueado en EE. UU., UE, Reino Unido y Corea del Sur y no forma parte de las herramientas nuevas.

## Cómo comprobar tu equipo

1. **Dentro de Nexusjutsu:** el paso «Tu computadora» del asistente y **Configuración → Recursos** muestran tu GPU, VRAM, RAM y discos reales, y su uso cada 3 segundos.
2. **Diagnóstico independiente (sin instalar nada):** haz doble clic en `tools\diagnostico\diagnostico_pc.bat`. Es de **solo lectura**: no instala ni cambia nada y no envía datos a Internet. Funciona con Windows PowerShell 5.1 o PowerShell 7 y genera en la misma carpeta los archivos `diagnostico_<equipo>_<fecha>.txt` y `.json`. Puedes usarlos para comparar con las tablas de arriba.
3. **Prueba real:** empieza con calidad **Borrador** y duración corta; si funciona, sube. Los avisos de memoria de la comprobación previa son una estimación.

Más sobre lo que aún no está validado: [Limitaciones](LIMITACIONES.md). Fuentes de las cifras: [Inventario de modelos](INVENTARIO_MODELOS.md).
