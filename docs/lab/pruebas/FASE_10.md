# Informe de pruebas — Fase 10: Crear y editar videos
**Fecha:** 2026-12-03 · **Rama local:** `lab/nube-fases-5-17` · Componentes aislados, **no integrados**.

| `test/lab/edicion-video.test.ts` | planificación pura | pasan |
|---|---|---|

Regiones numeradas (persona, objeto, manos, cabello, ropa, fondo) con pincel/borrador, deshacer/rehacer, prompt y referencia por región e intervalo temporal; solo se procesan los segmentos necesarios; corrección de una región sin repetir todo; original conservado. Quitar marcas de agua exige declaración de material autorizado.
**Pendiente:** detección y seguimiento de máscaras (SAM 3.1 en la base), audio, voz y sincronización labial (capacidades reales sin investigar en GPU), interfaz bajo la vista previa.
