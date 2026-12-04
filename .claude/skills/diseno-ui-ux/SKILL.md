---
name: diseno-ui-ux
description: Diseño de interfaces profesionales para aplicaciones web y de escritorio: maquetación, navegación, diseño adaptable (escritorio, tablet, móvil), accesibilidad y experiencia de usuario. Úsala al crear o cambiar pantallas, componentes, estilos o flujos, y para verificarlos visualmente en un navegador real.
---
<!-- Última actualización: 2026-12-04 · Sesión: recuperación ZIP 65766f9 (cabecera añadida; contenido original del laboratorio) · Tipo: normativo -->

# Diseño UI/UX

## Criterios
- **Jerarquía**: una acción principal por pantalla; lo secundario, discreto. Estados vacíos con siguiente paso claro.
- **Coherencia**: reutiliza el kit existente (en Nexusjutsu `components/ui`, `components/styles`, identidad azul eléctrico/violeta). No introduzcas otra librería de componentes sin necesidad.
- **Estados completos**: cargando, vacío, error (con acción para resolverlo), éxito, deshabilitado con motivo ("No disponible: …").
- **Textos** en el idioma del producto (español), concretos, sin jerga técnica para el usuario final.
- **Adaptable**: comprueba al menos 1366×768 (portátil), 1920×1080, 768×1024 (tablet) y 390×844 (móvil). Nada debe desbordar en horizontal.
- **Accesibilidad**: navegación con teclado y foco visible, `label` en cada control, contraste AA (4.5:1 texto normal), `aria-*` solo cuando el HTML nativo no basta, objetivos táctiles ≥ 44 px, respeta `prefers-reduced-motion`.
- **Escritorio (Electron)**: sin dependencias de hover para funciones clave; atajos de teclado razonables; diálogos nativos a través del puente.

## Verificación visual en navegador real (obligatoria si hay navegador)
Chromium y Playwright suelen estar preinstalados en la nube (`require('playwright')`, `chromium.launch()` sin opciones; no instales otra versión). Flujo:
1. Arranca la app (`npm run dev` en segundo plano, o la skill `run`).
2. Script Playwright en el scratchpad: visita cada página tocada en los cuatro tamaños, captura pantalla (`deviceScaleFactor: 1` para tu revisión; 2 si la verá una persona) y recoge errores de consola.
3. Comprueba desbordes: `document.documentElement.scrollWidth > innerWidth`.
4. Mira las capturas tú mismo (Read sobre la imagen) antes de dar el cambio por bueno.
5. Si no hay navegador, dilo: "no verificado visualmente".

Guarda capturas que deban conservarse en `docs/capturas/`; las de trabajo, en el scratchpad.
