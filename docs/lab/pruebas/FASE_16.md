# Fase 16 — Auditoría integral del laboratorio en la nube

**Fecha:** 2026-12-03 · **Rama local:** `lab/nube-fases-5-17` · **Base:** `f3896ce` (388 pruebas), **no** la de Codex (`72deb3b`, 613 pruebas).

## Alcance y bloqueo principal
- **Los 52 requisitos de PLAN_MAESTRO.md no se pueden auditar uno por uno aquí**: el archivo solo existe en el PC. Estado: **bloqueado**. Esta auditoría cubre los requisitos de las fases 5 a 17 tal como los describe el plan del dueño («Nexusjutsu — Desarrollo autónomo: fases 5 a 17»).
- Nada de esta rama está integrado en la aplicación. La categoría más alta posible aquí es «implementado con pruebas pendientes» (componente con pruebas, sin integrar ni probar en GPU/Windows).

Categorías del plan: **IV** implementado y verificado · **IP** implementado con pruebas pendientes · **PA** parcial · **BL** bloqueado · **PE** pendiente · **NC** no compatible.

## Resultado por requisito
| Fase · requisito | Estado | Evidencia / motivo |
|---|---|---|
| 5.1 Detección y memoria (RAM física/disponible/VRAM, 32→64 GB) | IP | `lib/lab/recursos/snapshot.ts`; falta medir en el PC |
| 5.2 Mecanismos ComfyUI/Pinokio | PA | ComfyUI v0.47.0 leído en el código (evidencia guardada); Pinokio sin verificar |
| 5.3 Perfiles y márgenes; liberación segura | IP | `perfiles.ts`; `/free` seguro entre prompts; cifras ESTIMADAS |
| 5.4 Etapas, intermedios, reconciliación, prompts auxiliares, orden de cola | IP | `lib/lab/etapas/`; falta el plan común de Nexus AI Engine (solo en Codex) |
| 5.5 OOM controlado sin bajar calidad en silencio | IP | `oom.ts` (corregido tras revisión) |
| 5.6 Fragmentación de vídeo | IP | `lib/lab/video/`; unión real con ffmpeg en CPU; falta GPU |
| 5.7 Progreso y ETA medidos | IP | `lib/lab/progreso/eta.ts` |
| 5.8 Regresiones Normal/Medio/Ultra, edición encadenada | BL | requiere GPU y la base de Codex |
| 6.1–6.3 Inventario, biblioteca central, importador seguro | IP | `lib/lab/importador/`, `lib/lab/biblioteca/` |
| 6.4 Estados y compatibilidad | IP | `biblioteca/estados.ts`, `compatibilidad.ts` |
| 6.5 Selección automática de LoRA | IP | `biblioteca/seleccion.ts`; vocabulario de etiquetas por acordar |
| 6.6 Explorador de recursos | BL | Hugging Face, Civitai y ComfyUI Registry bloqueados por la red de esta sesión |
| 6.7 Actualizaciones con rollback | IP | `biblioteca/versiones.ts` |
| 6.8–6.9 Biblioteca de workflows y aprendizaje operativo | IP | `lib/lab/workflows/` (capa para el inspector de Codex) |
| 6.10 UI real en navegador | PE | sobre la base de Codex |
| 7.1–7.8 Asistente local de prompts | PA | núcleo en `lib/lab/prompts/` con dobles; **sin modelo local no hay IA verificada**; sin interfaz |
| 8 Interfaz definitiva | PA | solo el contrato del menú (`lib/lab/interfaz/menu.ts`); rediseño, capturas y accesibilidad pendientes |
| 9 Crear y editar imágenes | PA | planificador (`edicion/imagen.ts`); calidad e investigación de modelos BL (GPU, red) |
| 10 Crear y editar vídeos | PA | planificador por regiones (`edicion/video.ts`); audio, voz, labios sin investigar en GPU |
| 11 GENJUTSU CONTROL | PA | planificador (`edicion/genjutsu.ts`); fidelidad BL (GPU) |
| 12 Vídeos largos | PA | `lib/lab/largos/` con cortes de escena reales; **5 minutos no verificados** |
| 13 Motion Graphics | PA | render programado real con ffmpeg; voces, música y labios PE |
| 14 Bibliotecas personales y compartidas | IP | `lib/lab/compartir/permisos.ts`; falta aplicarlo en cada ruta |
| 15 Licencias y acceso privado | PA | `lib/lab/acceso/`; instalador, firma, PWA, QR BL (Windows/Actions; push prohibido) |
| 16 Auditoría | PA | este documento; 52 requisitos BL |
| 17 Nexus Worker | IP | piloto con worker **simulado**; dos equipos reales BL |

## Revisiones independientes (modelo más capaz, distinto del autor)
- **Primera** (importador, etapas, prompts, workflows, compartir, acceso, biblioteca, recursos): 2 altos, 6 medios y 14 bajos. **Todos corregidos** con pruebas de regresión. Los altos: reintentos OOM que bajaban la precisión en «máxima calidad segura»; un usuario podía sobrescribir el workflow «inmutable» de otro.
- **Segunda** (worker, edición, largos, motion, vídeo): 2 altos, 4 medios y 10 bajos. **Todos corregidos** con pruebas. Los altos: títulos con `%` que desaparecían en `drawtext`; la unión no recortaba la cola del último fragmento (la prueba lo ocultaba).
- Lección para la integración: dos fallos altos estaban **ocultos por pruebas mal planteadas**. Al integrar, revisar que cada prueba ejercite la salida real y no un atajo.

## Ejecución final
| Comprobación | Resultado |
|---|---|
| `npm test` (suite original + `tsc`) | 388/388 |
| `node --test --experimental-strip-types test/lab/*.test.ts` | 247/247 (pruebas reales con ffmpeg en CPU incluidas) |
| `npx tsc --noEmit` | 0 errores |
| `npm run build` | no ejecutado: la rama no cambia ninguna página ni ruta |
| Navegador | no aplicable: sin interfaz nueva |
| GPU, Windows, Tailscale, modelos | no disponibles en esta sesión |

## Versión candidata
No se prepara: sin integración en la base de Codex no hay nada que publicar. La candidata se prepara en el PC tras integrar.
