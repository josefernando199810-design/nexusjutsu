# F7 - Modelos locales de lenguaje y visión para "Creación de prompts" (A VERIFICAR)

> **Todo este documento está marcado como "a verificar".** Se escribió de memoria, sin poder consultar las fuentes: Hugging Face está bloqueado desde la sesión que lo redactó. Los tamaños, cuantizaciones, licencias y nombres exactos de modelo deben comprobarse en la página oficial de cada modelo antes de decidir. No se ha probado ningún modelo ni ninguna GPU.

## Requisitos del módulo
- Solo local: el servidor escucha en 127.0.0.1/::1/localhost; el adaptador (`lib/lab/prompts/adaptador.ts`) rechaza otros hosts.
- Buen español, seguir instrucciones largas y salida estructurada (borradores con referencias @1..n).
- Opcional: visión (describir imágenes adjuntas).
- Convivencia con la generación: la VRAM se comparte con ComfyUI (ver `memoria.ts`).

## Runtimes (a verificar)
| Runtime | API | Descarga por API | Notas |
|---|---|---|---|
| Ollama | `/v1` compatible OpenAI y `/api/*` | Sí (`keep_alive: 0`) | Fácil de instalar; gestiona modelos. Licencia del programa: a verificar (MIT, según recuerdo). |
| llama.cpp `llama-server` | `/v1` compatible OpenAI | No estándar | Muy ligero, GGUF; visión según versión/mmproj (a verificar). Licencia del programa: MIT (a verificar). |
| LM Studio | `/v1` compatible OpenAI | No estándar | Interfaz propia; licencia del programa propietaria (a verificar). |

## Candidatos de modelo (a verificar todos)
| Familia | Variante de ejemplo | Visión | Español | Licencia conocida (verificar) | Aprox. a 4 bits (GGUF Q4) |
|---|---|---|---|---|---|
| Qwen3 | 8B / 14B (denso) | No | Bueno | Apache-2.0 en la mayoría de variantes (verificar cada una) | 8B: ~5-6 GB; 14B: ~9-10 GB |
| Qwen2.5-VL | 7B | Sí | Bueno | Apache-2.0 en 7B; **otras tallas pueden tener licencia distinta** (verificar) | ~5-6 GB + proyector de visión |
| Gemma 3 | 12B (multimodal), 4B | Sí (4B/12B/27B) | Bueno | Licencia propia "Gemma Terms of Use" (NO es Apache; verificar restricciones) | 12B: ~8 GB |
| Llama 3.x | 3.1 8B / 3.2 Vision 11B | 3.2 Vision sí | Aceptable | "Llama Community License" (propia; verificar condiciones y región para visión) | 8B: ~5 GB |
| Mistral Small | 3.x ~24B | Algunas versiones | Bueno | Apache-2.0 en versiones recientes (verificar versión concreta) | ~14-15 GB (casi toda una GPU de 16 GB) |

## Presupuesto para 16 GB de VRAM (estimación, a verificar)
- Pesos a 4 bits ≈ 0,55-0,65 GB por mil millones de parámetros, más caché KV (crece con el contexto, p. ej. 1-3 GB con 8k-16k) y sobrecarga ~0,5-1 GB.
- Mientras se genera imagen/vídeo con ComfyUI, el modelo de difusión suele necesitar la mayor parte de la VRAM: **conviene descargar el modelo conversacional antes de generar** (`beforeHeavyGeneration`) o ejecutarlo en CPU/RAM (más lento).
- Recomendación inicial a validar: modelo de 7-14B a 4 bits (p. ej. Qwen3 8B/14B, Gemma 3 12B) para texto; Qwen2.5-VL 7B o Gemma 3 12B si se quiere visión. Mistral Small 24B queda justo y no convive con la generación.

## Pendiente de verificar
1. Licencia exacta, uso comercial y restricciones de cada modelo y variante en su página oficial.
2. Tamaños reales de los GGUF y del proyector de visión; calidad real en español con prompts de imagen/vídeo.
3. Soporte de imágenes por `/v1/chat/completions` en la versión instalada de cada runtime (el adaptador envía `image_url` con data URL).
4. Si llama.cpp/LM Studio ofrecen ya una API de descarga en la versión instalada.
5. Comportamiento en Windows y consumo real de VRAM junto a ComfyUI.
