# Mapa del proyecto Nexusjutsu

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: vivo

Este mapa tiene **dos capas** que se conciliarán cuando llegue el ZIP del laboratorio:

- **Capa A — Repositorio actual** (verificada en esta sesión, abajo en detalle).
- **Capa B — Laboratorio (ZIP)**: desarrollo de la sesión anterior, **aún no recuperado**.

`scripts/continuidad/verificar.mjs` exige que todo archivo rastreado de `app/`,
`components/`, `lib/`, `test/`, `workflows/`, `scripts/` y `.claude/` aparezca aquí
con su ruta exacta.

## 0. Resumen de estado

| Dato | Capa A (repo, verificado) | Capa B (laboratorio, declarado) |
| --- | --- | --- |
| Commits | 50 en `main` (`git log --oneline main \| wc -l`), más los de continuidad en la rama de sesión | 93 (declarado por el usuario, sin verificar) |
| Pantallas | 1 aplicación con pestañas/modos (ver §2) | 17 (declarado, sin verificar) |
| Pruebas | 131 pruebas en 13 archivos, todas en verde (`npm test` → `# tests 131`, `# pass 131`), más `tsc --noEmit` | 779 (declarado, sin verificar) |
| Origen | Openjutsu (D3voz), último commit heredado `7fe118b` | Sesión anterior de Nexusjutsu |

## 1. Arquitectura

```
Navegador ── Next.js 16 (app/, components/) ── API routes (app/api) ── lib/comfy.ts
                                                     │                    │ @comfyorg/sdk
                                                     │                    ▼
                                                     │           comfy-api-proxy (:8189) ── ComfyUI (:8188)
                                                     └── app/api/picture → ComfyUI directo (COMFYUI_URL)
```

- Stack: Next.js 16, React 19, TypeScript 7, Node ≥ 22.6, pruebas con `node --test --experimental-strip-types`.
- Configuración: `.env.example` (`COMFY_BASE_URL`, `COMFY_API_KEY`, `COMFYUI_URL`, `OPENJUTSU_PASSWORD`).
- CI: `.github/workflows/ci.yml` → `npm ci`, `npm test`, `npm run build`, verificación de continuidad.

## 2. Pantallas / modos de la interfaz (Capa A)

| Pantalla / modo | Componente | Workflow(s) | Lógica |
| --- | --- | --- | --- |
| Bienvenida y modelos (describer visual) | `components/welcome.tsx` | — | `lib/model.ts` |
| Editor principal (contenedor de todos los modos) | `components/openjutsu.tsx` | — | — |
| Simple motion transfer | `components/openjutsu.tsx` | `workflows/simple.api.json`, `workflows/mask.api.json` | `lib/simple.ts` |
| Advanced motion transfer (1–4 personajes) | `components/openjutsu.tsx` | `workflows/advanced.api.json`, `workflows/advanced_maxq.api.json` | `lib/advanced.ts` |
| Object swap: Change / Add / Remove / Background | `components/openjutsu.tsx`, `components/object-placement.tsx` | `workflows/object.api.json`, `workflows/fit.api.json` | `lib/object.ts` |
| Object swap → From picture (+ Relight, 17 looks) | `components/from-picture.tsx` | `workflows/picture/*.api.json` | `lib/picture.ts`, `app/api/picture/route.ts` |
| Montage / Find people | `components/openjutsu.tsx` | `workflows/montage.api.json`, `workflows/people.api.json` | `lib/montage.ts` |
| Post-processing: Fix faces | `components/openjutsu.tsx` | `workflows/face.api.json` | `lib/face.ts` |
| Post-processing: Fix colours | `components/openjutsu.tsx` | `workflows/color.api.json` | `lib/color.ts` |
| Comprobación de instalación (setup check) | `components/openjutsu.tsx` | grafo del modo elegido | `lib/setup.ts`, `app/api/setup/route.ts` |

Tipos de trabajo admitidos (`lib/comfy.ts:47`): `simple, mask, advanced, advanced_maxq, object, fit, face, color, people, montage`.

## 3. Archivos (Capa A)

### app/
| Archivo | Función |
| --- | --- |
| `app/layout.tsx` | Layout raíz |
| `app/page.tsx` | Página única; monta `components/openjutsu.tsx` |
| `app/globals.css` | Estilos globales |
| `app/api/jobs/route.ts` | `POST`: valida formulario y envía trabajos de todos los tipos |
| `app/api/jobs/[id]/route.ts` | `GET` estado / `DELETE` cancelar trabajo |
| `app/api/jobs/[id]/events/route.ts` | `GET` eventos de progreso en vivo (stream) |
| `app/api/jobs/[id]/outputs/[outputId]/route.ts` | `GET` descarga de resultados |
| `app/api/models/route.ts` | `GET` listas de modelos/LoRAs de ComfyUI |
| `app/api/presets/route.ts` | `GET` presets de tono (Fix colours) |
| `app/api/setup/route.ts` | `POST` comprobación de nodos y modelos |
| `app/api/picture/route.ts` | `POST`/`GET` etapas de From picture contra ComfyUI directo |

### components/
| Archivo | Función |
| --- | --- |
| `components/openjutsu.tsx` | Editor principal: modos, formularios, progreso, resultados (≈1500 líneas) |
| `components/welcome.tsx` | Primera visita: elección del describer visual |
| `components/from-picture.tsx` | Flujo From picture: vista previa FLUX, descripción, render |
| `components/object-placement.tsx` | Pintar/colocar objeto sobre el fotograma |

### lib/
| Archivo | Función |
| --- | --- |
| `lib/comfy.ts` | Cliente SDK, `JOB_KINDS`, `submit*`, `listModels`, `getJob`, `getOutput` |
| `lib/http.ts` | Autenticación (`OPENJUTSU_PASSWORD`), solo-loopback, subida y validación de archivos |
| `lib/simple.ts` | Resoluciones, recortes, secciones, poda del grafo simple y de máscara |
| `lib/advanced.ts` | Hasta 4 personajes, poda del grafo avanzado |
| `lib/object.ts` | Modos de edición de objetos, pintura/colocación, poda object/fit |
| `lib/picture.ts` | From picture: LoRAs SolarRenderer, fotogramas, descripción, 17 looks de Relight |
| `lib/montage.ts` | Roles de personas, apariciones, etiquetas, poda montage |
| `lib/face.ts` | Fix faces: estilos, troceado por segundos |
| `lib/color.ts` | Fix colours: modos y rangos de tono |
| `lib/model.ts` | Modelo base, LoRAs, aceleración, describer visual |
| `lib/setup.ts` | Inspección de grafo y comprobación de instalación |
| `lib/progress.ts` | Descripción de nodos para el progreso |
| `lib/clips.ts` | Cálculo de clips por duración |

### Raíz y otros
| Archivo | Función |
| --- | --- |
| `instrumentation.ts` | Arranque de Next (instrumentación) |
| `proxy.ts` | Middleware/proxy de Next |
| `patch_proxy.py`, `patches/solarrenderer-long-clips.patch` | Parches para comfy-api-proxy y SolarRenderer |
| `start_openjutsu.bat` | Lanzador Windows |
| `CUSTOM_NODES_REPORT.md`, `README.md` | Documentación heredada (inglés) |
| `public/relight/*.webp` | Imágenes de ejemplo de los 17 looks |
| `docs/media/*` | Capturas y demo del README |

### workflows/
| Archivo | Función |
| --- | --- |
| `workflows/simple.api.json` | Simple swap |
| `workflows/mask.api.json` | Máscara (simple) |
| `workflows/advanced.api.json` | Advanced swap |
| `workflows/advanced_maxq.api.json` | Advanced, una pasada por persona |
| `workflows/object.api.json` | Object swap |
| `workflows/fit.api.json` | Ajuste de objeto |
| `workflows/people.api.json` | Find people |
| `workflows/montage.api.json` | Montage |
| `workflows/face.api.json` | Fix faces |
| `workflows/color.api.json` | Fix colours |
| `workflows/picture/README.md` | Requisitos de From picture |
| `workflows/picture/from_picture_prepare_flux3.api.json` | FLUX prepara el primer fotograma |
| `workflows/picture/from_picture_motion_flux3.api.json` | FLUX → normales → H3 |
| `workflows/picture/from_picture_solar_flux3.api.json` | FLUX → normales → SolarRenderer |
| `workflows/picture/from_picture_describe_flux3.api.json` | Descripción del vídeo en dos pasadas |
| `workflows/build/oneclick_single_build.js` | Generador del grafo simple |
| `workflows/build/oneclick_advanced_build.js` | Generador del grafo avanzado |
| `workflows/build/oneclick_object_build.js` | Generador del grafo de objetos |
| `workflows/build/openjutsu_face_build.py` | Generador de Fix faces |
| `workflows/build/openjutsu_picture_pipeline.py` | Generador de From picture |

### test/
| Archivo | Cubre |
| --- | --- |
| `test/proxy.ts` | Utilidad compartida (no es suite) |
| `test/simple.test.ts` | `lib/simple.ts` |
| `test/advanced.test.ts` | `lib/advanced.ts` |
| `test/object.test.ts` | `lib/object.ts` |
| `test/montage.test.ts` | `lib/montage.ts` |
| `test/face.test.ts` | `lib/face.ts` |
| `test/color.test.ts` | `lib/color.ts` |
| `test/model.test.ts` | `lib/model.ts` |
| `test/setup.test.ts` | `lib/setup.ts` |
| `test/http.test.ts` | `lib/http.ts` |
| `test/jobs.test.ts` | `app/api/jobs/route.ts` |
| `test/picture-settings.test.ts` | `lib/picture.ts` (ajustes) |
| `test/picture-pipeline.test.ts` | Workflows de From picture |
| `test/picture-route.test.ts` | `app/api/picture/route.ts` |

### Sistema de continuidad
| Archivo | Función |
| --- | --- |
| `CLAUDE.md`, `AGENTS.md` | Instrucciones permanentes (ahora versionadas) |
| `docs/continuidad/*.md` | Índice, relevo, mapa, reglas, protocolo ZIP |
| `.claude/settings.json` | Hook `SessionStart` → `scripts/continuidad/inicio.mjs` |
| `.claude/agents/Explore.md` | Agente explorador de solo lectura (Haiku) |
| `.claude/agents/Desarrollador.md` | Agente implementador (Sonnet) |
| `.claude/skills/orquestar/SKILL.md` | Orquestar, versión de proyecto con relevo integrado |
| `.claude/skills/relevo/SKILL.md` | Procedimiento de arranque y cierre de sesión |
| `scripts/continuidad/inicio.mjs` | Resumen de arranque (lo invoca el hook) |
| `scripts/continuidad/verificar.mjs` | Verificación (mapa, cabeceras, relevo, gitignore) |
| `scripts/continuidad/comparar-zip.mjs` | Inventario de diferencias repo ↔ ZIP, solo lectura |

## 4. Capa B — Laboratorio (pendiente de recuperar)

Se rellenará siguiendo `PROTOCOLO_RECUPERACION_ZIP.md`. Hasta entonces, **no se asume nada**
sobre su contenido. Plantilla a completar:

| Elemento del laboratorio | Ruta en ZIP | ¿Existe en Capa A? | Acción (conservar / fusionar / añadir) | Estado |
| --- | --- | --- | --- | --- |
| _(vacío hasta recibir el ZIP)_ | | | | |

Pantallas del laboratorio (17): _pendiente_ · Módulos: _pendiente_ · Pruebas (779): _pendiente_.
