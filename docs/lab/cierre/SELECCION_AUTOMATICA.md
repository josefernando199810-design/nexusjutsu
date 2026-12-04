> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: informe

# Selección automática sin degradar (punto 5)

Estado de todo lo de este informe: **verificado mediante simulación** (motores, biblioteca y memoria sintéticos). Sin GPU, ComfyUI ni LightX2V reales: **sin validación real**.

## 1. Criterios reales de cada selector

| Selector | Criterio | Dónde |
| --- | --- | --- |
| `elegirMotor` | Filtros duros: validación «No compatible», operación, modelo, familia de LoRA, experimental, SO, GPU (sm mínima), disponibilidad en ejecución, formatos permitidos/en disco | `lib/lab/motores/selector.ts:143-205` |
| `elegirMotor` | Memoria: por motor, mejor configuración que cabe AHORA; si solo cabe vaciando → «esperar»; si no cabe ni vaciado → «no-disponible» con remedio | `selector.ts:227-250`, `:263-290` |
| `elegirMotor` | Calidad efectiva = `calidadEsperada` − penalización de formato (fp8 3, int8/gguf/nvfp4 5) − penalización de optimizaciones que cambian el resultado (teacache/magcache 2, pocos-pasos 3, lightvae/lighttae 2, cuantizacion 3) | `selector.ts:98-106` |
| `elegirMotor` | Orden final: experimental al final → calidad → estabilidad del historial → validación → duración MEDIDA (solo si todos la tienen) → velocidad declarada → id | `selector.ts:294-312` |
| `elegirMotor` | Umbral = máx(calidad solicitada, techo alcanzable en el equipo); por debajo → «propuesta-confirmacion» salvo `aceptaMenorCalidad` | `selector.ts:289-330` |
| `puntuarEstabilidad` | Laplace (éxitos+1)/(ejecuciones+2) − 0,15 × OOM recientes; sin historial = 0,5 | `lib/lab/motores/historial.ts:129` |
| `planificarSeleccion` (modelo) | Tipo, instalado, uso automático, compatibilidad (licencia/formato/nodos), encaje en VRAM (o descarga parcial si el perfil lo permite), estilo, capacidades×2, evidencia ≤4×0,5, verificado, medido; el rendimiento solo desempata | `lib/lab/seleccion/planificador.ts:101-115`, `:152-165` |
| `planificarSeleccion` (LoRA) | Fijados: instalado, uso, compatibilidad con la base ELEGIDA y VRAM restante; si no → bloqueo. Automáticos: `selectLoras` | `planificador.ts:183-202` |
| `planificarSeleccion` (fijado) | Modelo fijado incompatible/ausente/sin memoria → bloqueo «No se sustituye automáticamente» | `planificador.ts:135-142` |
| Catálogo | LightX2V declara 6 modelos, 3 operaciones, LoRA wan/qwen-image, sm_80+; ComfyUI 6 modelos, 6 operaciones, sm_75+ | `lib/lab/motores/catalogo.ts` |

## 2. Defectos encontrados y corregidos (archivos permitidos)

1. **Cuantización/pocos pasos aplicados en silencio.** Con `calidadSolicitada` por defecto 0, si bf16 no cabía ahora, `elegirMotor` devolvía fp8 (o `pocos-pasos`) como «elegido» sin confirmación. Ahora el umbral es el techo alcanzable en el equipo y devuelve «propuesta-confirmacion» (o el usuario acepta con `aceptaMenorCalidad`). Prueba: «falta de VRAM…», «pocos pasos…».
2. **Estabilidad por encima de calidad.** Un motor de calidad 80 con buen historial ganaba a uno de 92. Ahora calidad primero; historial desempata. (Un experimental sigue sin desplazar a uno validado.)
3. **Optimizaciones que degradan sin penalización:** `lightvae`, `lighttae` y `cuantizacion` no restaban calidad; ahora sí (2/2/3).
4. **Rendimiento inventado.** La duración medida del historial (`duracionMediaMs`) no se usaba; ahora desempata solo si todos los candidatos la tienen; si no, velocidad declarada.
5. **Planificador: descarga parcial restaba 1,5 puntos de calidad**, pudiendo preferir un modelo con menos evidencia solo por caber en VRAM. Ahora solo desempata a igual calidad.
6. **LoRA fijado `desactivado`/`incompatible` se aplicaba.** Ahora bloquea. El bloqueo por compatibilidad «no verificable» salía con texto vacío; ahora explica.
7. **Workflow probado descartado (modelo desconectado o que no cabe) solo quedaba en el registro.** Ahora también en `avisos`.

Cada prueba nueva falla con el código anterior (comprobado: 6 de 11 en el primer intento, la 7.ª tras ajustar la evidencia).

## 3. Defectos fuera de los archivos permitidos (NO tocados)

- `lib/lab/recursos/perfiles.ts:64,128-135` (`AUTO_ORDER`/`resolveProfile`): el perfil «automático» escala a «equilibrado» y «económico» (niveles 3-5: `fp8TextEnc`, pesos fp8/int8, `perfiles.ts:84-89`) sin decisión del usuario. Propuesta: en automático limitar a `maxima-calidad-segura` y devolver `fits:false` + `suggestedProfile`; y la nota de `perfiles.ts:131` («precisión… no se modifican») es falsa cuando el nivel cambia precisión.
- `lib/lab/app/ejecutores/comfy.ts` (`aplicarEstrategia`, `verificarSinBajarCalidad`): correcto; solo cambia VAEDecode/Encode→Tiled, anota la precisión como «no aplicada» y la aserción defensiva rechaza cualquier otra entrada. Sin cambios necesarios.
- `lib/lab/recursos/oom.ts:90-109`: reintentos dentro del perfil; fuera → `ask-user` con `lowersQuality: true`. Correcto.
- `lib/lab/motores/canalizacion.ts:153-165`: respeta «propuesta-confirmacion» (`requiere-confirmacion`); con el cambio 1 aparecerán más confirmaciones, es lo esperado. No se revisó `lib/lab/modelos/` (estados multidisco) en este bloque: pendiente.
- `selector.ts`: un motor con `modelos: []` acepta cualquier modelo; ningún motor del catálogo lo hace con operaciones generativas, pero una declaración futura sí podría. Pendiente de decisión.

## 4. Pruebas

`test/lab/seleccion-sin-degradar.test.ts` (11): propiedad de compatibilidad sobre >1000 combinaciones, calidad > historial, falta de VRAM, pocos pasos/VAE ligero, LightX2V solo si lo declara, motor fijado, rendimiento del planificador, modelo fijado desconectado, LoRA fijado, LoRA sin arquitectura, aviso de workflow probado.
