# RELEVO — estado para la próxima sesión

**Última actualización**: 2026-12-02 · Rama: `claude/audit-local-ai-windows-qbo0fb`

## Hecho
- Auditoría completa (`docs/auditoria/INFORME_AUDITORIA.md`). No se ha cambiado código de la app.
- Capturas del estado actual (`docs/auditoria/capturas/01–06`) y maqueta del rediseño (`docs/auditoria/propuesta_diseno/index.html`, capturas `10–14`; datos ficticios).
- Diagnóstico de PC para Windows (`tools/diagnostico/diagnostico_pc.bat` y `.ps1`). **Sin ejecutar en Windows.**
- Pruebas: `npm test` 131/131 OK y `npm run build` OK. `npm audit`: next 16.4.2 tiene 7 avisos moderados; se corrige en 16.4.6.

## Puntos de restauración
- Commit `7fe118b` (main antes de la auditoría). Etiqueta local `respaldo-pre-auditoria-2026-12-02` (no subida al remoto).

## Bloqueos y decisiones pendientes del usuario
1. Licencia MiniMax H3: exclusiones territoriales (EE. UU. y UE, según fuentes) y licencia comercial. Confirmar país y uso.
2. Resultado del diagnóstico del PC.
3. Acceso a higgsfield.ai: está bloqueado en la red de la sesión, por lo que no se pudo estudiar la UI real.
4. ¿Integrar API de pago opcional? (sí/no)
5. Enlaces oficiales y hashes de los modelos H3/Qwen ConvRot y la LoRA DMAD (no documentados).

## Errores conocidos
- `CUSTOM_NODES_REPORT.md` cita `control.api.json` (no existe).
- Las subidas se acumulan en `ComfyUI/input/`.
- El historial solo vive en `localStorage`.
- `patch_proxy.py` depende de comfy-api-proxy 0.1.6 exacto.

## Próximos pasos (plan §10 del informe)
A (actualizaciones, i18n y división de la interfaz) → B (nueva interfaz y SQLite) → C (supervisor de ComfyUI y monitor) → D (administrador de modelos) → E (herramientas nuevas) → F (Electron e instalador) → G (pruebas en Windows).
