# Skills y agentes del proyecto

Se cargan solos en cualquier sesión de Claude Code abierta en este repositorio (nube o PC). Para usarlas en otros proyectos, copia las carpetas a `~/.claude/skills/` y `~/.claude/agents/` (en Windows: `%USERPROFILE%\.claude\`).

| Skill | Para qué |
|---|---|
| `orquestar` | Coordinador principal: fases, reparto entre agentes y modelos, integración, verificación, relevo |
| `arquitectura-software` | Next.js, TypeScript, Electron, API, servicios, almacenamiento |
| `diseno-ui-ux` | Interfaces, diseño adaptable, accesibilidad, verificación en navegador real |
| `comfyui` | API, nodos, workflows JSON, modelos/LoRA, dependencias, memoria |
| `ia-local` | LLM, visión, imagen, vídeo, audio, cuantización |
| `optimizacion-gpu` | CUDA, PyTorch, VRAM/RAM, offloading, recuperación ante OOM |
| `modelos-lora` | Verificación en Hugging Face, Civitai, GitHub y ComfyUI Registry |
| `pruebas-automatizadas` | Unitarias, API, Playwright, regresión; simulado vs. real |
| `auditoria-seguridad` | Auth, aislamiento multiusuario, archivos, red, dependencias (complementa `/security-review`) |
| `motion-graphics` | Remotion, Three.js, Blender, Manim, FFmpeg, narración |
| `windows-electron` | Instalador, actualizaciones, firma, recuperación, datos independientes |
| `documentacion-relevo` | RELEVO, MAPA, planes, informes |
| `git-recuperacion` | Puntos de recuperación, ramas, worktrees, recuperar código |

Agentes (`.claude/agents/`): `arquitecto` y `revisor` (opus), `implementador` y `probador` (sonnet), `documentador` (haiku).

Skills integradas que se aprovechan en lugar de duplicarlas: `/code-review`, `/security-review`, `/simplify`, `run`, `skill-creator`, `deep-research`.
