# Informe de pruebas — Fase 17: Nexus Worker (piloto)
**Fecha:** 2026-12-03 · **Rama local:** `lab/nube-fases-5-17` · Componente aislado, **no integrado**.

| `test/lab/worker.test.ts` | 17 | simuladas + extremo a extremo por HTTP en 127.0.0.1 con worker **SIMULADO** (no ejecuta modelos) | 17/17 |
|---|---|---|---|

Cubre firma HMAC (válida, inválida, caducada, repetida), emparejamiento de un solo uso, revocación, HTTPS obligatorio, asignación por VRAM de **una sola GPU** (dos de 12 GB no sirven para una etapa de 20 GB), modelos por hash, idempotencia, latido vencido con reasignación, resultado tardío descartado, cancelación y envío mínimo de archivos con limpieza.

Pendiente real: dos equipos con Tailscale, TLS real, persistencia tras reinicio, respuestas del worker firmadas, instalación automatizada verificable. Diseño: [F17_NEXUS_WORKER.md](../investigacion/F17_NEXUS_WORKER.md).
