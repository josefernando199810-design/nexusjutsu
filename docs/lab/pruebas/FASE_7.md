# Informe de pruebas — Fase 7: Creación de prompts (asistente local)
**Fecha:** 2026-12-03 · **Rama local:** `lab/nube-fases-5-17` · **Base:** `f3896ce` · Componentes aislados, **no integrados**. Comando: `node --test --experimental-strip-types test/lab/<archivo>.test.ts`

| Archivo | Pruebas | Tipo | Resultado |
|---|---|---|---|
| `test/lab/prompts.test.ts` | 17 | **simuladas** (fetch falso con SSE, almacén en memoria) | 17/17 |

Cubre streaming, cancelación a mitad, servidor apagado, host externo rechazado (solo 127.0.0.1/::1/localhost), sin modelo (no simula respuestas), recorte de contexto sin cortar mensajes, delimitadores de datos no confiables escapados en adjuntos (reduce el riesgo de inyección de instrucciones; no lo elimina), herramienta no permitida, borrador hacia herramienta no disponible, confirmación de un solo uso y aislamiento de chats entre invitados.

**Esto NO es una IA funcional verificada.** No hay modelo local en esta sesión.

## Validación real pendiente (en el PC)
1. Arrancar un servidor local compatible con OpenAI (Ollama `/v1` o llama.cpp `--port`) con un modelo de [F7_MODELOS_LOCALES.md](../investigacion/F7_MODELOS_LOCALES.md), tras verificar su licencia y tamaño.
2. Ejecutar `listLocalModels` y un chat con streaming y cancelación contra `http://127.0.0.1:<puerto>`.
3. Probar una imagen adjunta con un modelo de visión y `beforeHeavyGeneration` (Ollama `keep_alive: 0`) midiendo la VRAM antes y después.
4. Desconectar la red y repetir (funcionamiento sin conexión).
