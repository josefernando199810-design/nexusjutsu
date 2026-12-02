# MAPA DEL PROYECTO — Openjutsu (nexusjutsu)

Interfaz Next.js sobre ComfyUI para sustituir personajes y objetos en vídeo con modelos abiertos en GPU local (MiniMax H3, SAM 3.1, Qwen3‑VL y FLUX 3 Klein).

## Estructura
| Ruta | Qué es |
|---|---|
| `app/page.tsx`, `app/layout.tsx`, `app/globals.css` | Página única y estilos (tema oscuro, acento #d6ff3f) |
| `components/openjutsu.tsx` | Interfaz principal: modos, formulario, progreso, historial (1534 líneas, monolítica) |
| `components/from-picture.tsx`, `object-placement.tsx`, `welcome.tsx` | Desde una imagen, editor de colocación, bienvenida y describidor |
| `app/api/jobs/**` | Enviar trabajo, estado, cancelación (DELETE), eventos SSE y descarga de salidas |
| `app/api/models`, `presets`, `setup`, `picture` | Listas de modelos de ComfyUI, presets de color, comprobación de nodos y modelos, flujo de *From picture* |
| `lib/http.ts` | Seguridad: solo loopback o contraseña, CSRF, multipart en streaming, comprobación de firma de archivo |
| `lib/comfy.ts` | Cliente @comfyorg/sdk, carga de workflows, subidas, liberación de entradas |
| `lib/simple|advanced|object|montage|face|color|picture|model.ts` | Poda y configuración de cada workflow por título de nodo |
| `lib/setup.ts` | Mapa de paquetes de nodos personalizados y carpetas de modelos |
| `workflows/*.api.json`, `workflows/picture/*`, `workflows/build/*` | Grafos ComfyUI y sus generadores |
| `test/*.test.ts` | 131 pruebas con `node --test` |
| `start_openjutsu.bat`, `patch_proxy.py` | Arranque manual en Windows y parche de comfy-api-proxy 0.1.6 |
| `tools/diagnostico/` | **Nuevo**: diagnóstico de hardware de solo lectura para Windows |
| `docs/auditoria/` | **Nuevo**: informe de auditoría, capturas y maqueta de diseño |

## Flujo de ejecución
Navegador → Next.js `127.0.0.1:3000` → comfy-api-proxy `:8189` → ComfyUI `:8188` (*From picture* va directo a `:8188`).

## Arquitectura objetivo (propuesta, ver informe §7)
Electron → Next.js interno más supervisor de ComfyUI portable, administrador de modelos, monitor y SQLite. Se reutilizan `lib/`, `app/api` y `workflows/`.
