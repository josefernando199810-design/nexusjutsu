# F8 — Nuevo diseño visual: componentes aislados y demo verificada en navegador

**Fecha:** 2026-12-03 · Componentes **aislados**, no conectados a páginas · Datos de ejemplo.

## Qué hay
- `lib/lab/diseno/componentes.ts`: NxMenu (desde `buildMenu`), NxSelector (estilo/calidad), NxReferencias (@1..@n con papel), NxRegiones (línea de tiempo + prompt por región), NxProgreso («Calculando…» sin evidencia), NxMensaje y NxBorrador (eventos del asistente), NxPlan (plan de selección explicado). React con `createElement` (sin JSX) para probarse con `--experimental-strip-types`.
- `lib/lab/diseno/nexus-lab.css`: clases `nx-`, tokens de `app/globals.css` con reserva; foco visible, `prefers-reduced-motion`, móvil.
- `lib/lab/diseno/estado.ts`: reductores puros (eventos del asistente → vista, plan → vista, editor de regiones 1..n).
- `lib/lab/diseno/demo.ts` + `docs/lab/diseno/generar-demo.ts` → `docs/lab/diseno/demo.html` (abre sin servidor). Capturas reales: `captura-1440.png`, `captura-390.png`.

## Verificación real (Chromium 1440/1024/768/390 px, `test/lab/diseno-navegador.test.ts`)
- Sin desbordamiento horizontal en los cuatro anchos.
- Tab recorre enlaces, entradas «Pendiente» (enfocables para leer su motivo), radios y botones; todo foco tiene contorno de 2 px.
- Contraste ≥ 4,5:1 en los 11 textos secundarios más tenues (fondos semitransparentes mezclados). Mutación: un texto a `#3a405a` da 1,86 y la prueba falla.
- Defectos encontrados al mirar las capturas y corregidos: «Intercambi‑o» partido a mitad de palabra; borradores separados del mensaje que los propuso.

## Integración (Codex)
Envolver en las páginas con `"use client"` donde haya interacción, conectar callbacks y `useReducer` con `estado.ts`; la ruta del asistente emite los eventos de `prompts/asistente.ts` por SSE. **No verificado:** dentro de la app de Codex (su `globals.css` actual puede haber cambiado), interacción real con ratón (los componentes son controlados), lectores de pantalla reales. Si Playwright no está en el PC, la prueba de navegador se omite y lo dice.
