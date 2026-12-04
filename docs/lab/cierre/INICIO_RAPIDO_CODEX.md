# Inicio rápido para Codex: auditar Nexusjutsu en el PC con un solo comando

> Última actualización: 2026-12-04 · Sesión: session_01FUpGGhSkAnKqtjV7rikVBa · Tipo: vivo (Bloque R)
> Codex solo **ejecuta, observa y corrige incompatibilidades**: no programa funciones nuevas ni investiga. Detalle técnico: `GUIA_DEFINITIVA_CODEX.md`.

## 1. Preparar (una vez)
1. Rama de trabajo: `ccr-121d3786-khqmzu` (integrar con `git fetch` + `git merge`; sin force push; no tocar `main`).
2. Dependencias de Windows (la auditoría **detecta y no instala**): Node 22+, npm, git, ffmpeg (con `xfade`, `zoompan`, `libass`, `librsvg`), `nvidia-smi`,
   ComfyUI y Ollama **ya arrancados** (la auditoría nunca arranca ni para motores), modelo `qwen3.5:9b` en Ollama, `npm install`.
3. Playwright (solo fase 14): `npm install --no-save playwright` y `npx playwright install chromium`.

## 2. Comando principal
```
scripts\auditoria\Auditar-Nexusjutsu.ps1
```
Es un envoltorio fino: traduce parámetros a `node scripts/auditoria/auditar.mjs` (también `npm run auditar -- <opciones>`).

| Parámetro | Efecto |
|---|---|
| `-Fases 1,4,motores` / `-Desde N` / `-Hasta N` | Elige fases (número o id). 17 fases, ver `-Ayuda` |
| `-Reanudar` (por defecto) / `-DesdeCero` | Reanuda; `-DesdeCero` aparta `estado\` a `estado-previo-<fecha>` (no borra) |
| `-Salida` | Por defecto `D:\NexusjutsuData\auditoria` |
| `-Ubicaciones "D:\lora,C:\...\models"` | Carpetas de modelos extra para el inventario |
| `-ComfyUrl`, `-OllamaUrl`, `-Lightx2vUrl` | Solo 127.0.0.1 por http |
| `-SoloRapida` | Solo pruebas rápidas por modelo |
| `-Pausar` / `-Continuar` | Crea/quita `PAUSA` (se respeta entre casos) |
| `-Estado` | Muestra el progreso sin ejecutar nada |

## 3. Qué hace por dentro
- Un proceso **supervisor** (cerrojo `auditoria.lock` con PID vivo, `progreso.json` cada segundo) lanza **un proceso hijo por fase** con su log en `logs\`.
- Estado persistente por caso (`estado\casos.jsonl` + `indice.json` atómico). Un caso válido con la **misma huella** (código, URLs, opciones) no se repite; los
  fallidos, pendientes y bloqueados se reintentan. Si se corta la luz o se cierra la ventana: repetir el mismo comando.
- Entre pruebas libera memoria: ComfyUI `/free` y Ollama `keep_alive: 0`.
- Un fallo no crítico no detiene la auditoría. **Parada segura** (código 3, `critico.json`): disco por debajo de 5 GB, GPU ≥ umbral del panel (88 °C; 85 °C en
  portátil), 3 OOM seguidos o un motor que respondía y dejó de hacerlo tras 3 reintentos.
- Códigos de salida: 0 correcto · 1 fallos o fases interrumpidas · 2 argumentos · 3 parada crítica · 4 ya hay otra ejecución.

## 4. Dónde están los resultados (`<Salida>`)
`RESUMEN.txt` (una pantalla: qué falló, dónde mirar y **el comando exacto para repetir solo lo afectado**) · `informe-final.md` y `.json` · `progreso.json` ·
`errores.jsonl` · `logs\fase-NN-<id>.log` · `evidencias\fase-NN\<caso>.txt` · `critico.json` · `COMANDOS_PENDIENTES.txt` (fase 16).

## 5. Cómo leer los estados
`correcto` ok · `fallo` mirar `logs\` y la evidencia del caso · `pendiente` falta un motor, modelo o dato (el motivo lo dice; **no es un fallo**) ·
`bloqueado` falta una herramienta o permiso (Playwright, nvidia-smi…) · `omitido`/`no-aplicable` con motivo. Los resultados se clasifican además como
verificado realmente · mediante simulación · pendiente de Windows · pendiente de GPU · bloqueado. GENJUTSU (16 etapas, T56/T58) y el asistente (T55) ya existen y se ejecutan; solo si un caso apunta a un archivo
ausente del repositorio queda «no aplicable» (archivo ausente): no se inventa su resultado.

## 6. Repetir y clasificar modelos
- Repetir lo afectado: copiar la línea «REPETIR SOLO LO AFECTADO» de `RESUMEN.txt` (ya reanuda sin rehacer lo válido).
- Clasificación de modelos (fase 16): la auditoría **no aplica nada**. Revisar `COMANDOS_PENDIENTES.txt`; para consolidar, primero el plan y después, con
  confirmación humana: `node scripts/auditoria/modelos.mjs consolidar --plan` y solo entonces `--aplicar`. Nada se borra ni mueve solo; `restaurar` deshace.

## 7. Criterio «plataforma verificada»
Veredicto `plataforma-verificada` solo si las 16 fases de ejecución corrieron, sin `fallo`, `pendiente` ni `bloqueado`, y nada quedó sin ejecutar. Cualquier otra
cosa es `incompleta`, `con-fallos` o `parada-critica`, y el informe lo dice sin maquillarlo.
