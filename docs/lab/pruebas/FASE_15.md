# Informe de pruebas — Fase 15: Windows, instalador y acceso remoto
**Fecha:** 2026-12-03 · **Rama local:** `lab/nube-fases-5-17` · **Base:** `f3896ce` · Componentes aislados, **no integrados**. Comando: `node --test --experimental-strip-types test/lab/<archivo>.test.ts`

| `test/lab/acceso.test.ts` | 6 | unitarias (JSON de Tailscale de ejemplo) | 6/6 |
|---|---|---|---|

- Licencias: país indicado a mano (sin geolocalización), región derivada, autorizaciones especiales con referencia verificable y caducidad; la revisión manual no desbloquea nada.
- Tailscale: solo lectura del estado; detecta Funnel activo, HTTPS ausente y reenvío a otro puerto. **El formato JSON debe verificarse** con la versión instalada en el PC.
- **No hecho aquí:** instalador, reparación, actualización, rollback, inicio automático, firma, PWA y QR (requieren Windows/Actions; el push a Actions está prohibido mientras el origin sea público).
