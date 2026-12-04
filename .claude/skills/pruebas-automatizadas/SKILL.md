---
name: pruebas-automatizadas
description: Pruebas automatizadas: unitarias, de integración, de API, de navegador con Playwright y de regresión. Úsala al escribir o ampliar pruebas, al verificar una fase, al reproducir un error con una prueba antes de corregirlo, o al informar del estado de verificación distinguiendo pruebas simuladas de pruebas reales.
---
<!-- Última actualización: 2026-12-04 · Sesión: recuperación ZIP 65766f9 (cabecera añadida; contenido original del laboratorio) · Tipo: normativo -->

# Pruebas automatizadas

## Niveles
- **Unitarias**: funciones puras de `lib/`. Rápidas, sin red ni disco real (directorio temporal si hace falta).
- **Integración/API**: llamar a los manejadores de `app/api/**/route.ts` con `Request` reales y un `NEXUSJUTSU_DATA_DIR` temporal. Incluir casos de autorización: sin sesión, otro usuario (debe dar 404, no 403, para no revelar existencia), invitado vs. administración.
- **Navegador (Playwright)**: flujos de usuario en la app arrancada; capturas y errores de consola. Chromium preinstalado: no ejecutes `playwright install`. Si se lanza una suite de `@playwright/test`, pasa `--trace off`.
- **Contra servicios reales**: ComfyUI real en CI (`comfy-validate.yml`), instalador en `windows-latest` (`windows.yml`).
- **Regresión**: cada error corregido deja una prueba que fallaba antes del arreglo.

## Simulado vs. real (decláralo siempre)
| Etiqueta | Significado |
|---|---|
| **Simulada** | dobles/mocks (p. ej. ComfyUI falso en `test/`). Prueba la lógica propia, no la integración. |
| **Real local** | ejecutada aquí contra el componente real (Next build, Chromium, CPU). |
| **Real CI** | ejecutada en GitHub Actions; cita el run y el commit. |
| **Real en el equipo** | ejecutada en el PC del usuario con GPU. |
| **No verificada** | no se pudo ejecutar; di por qué. |

Un informe nunca dice "funciona" sin la etiqueta.

## En Nexusjutsu
- `npm test` = `node --test --experimental-strip-types test/*.test.ts` + `tsc --noEmit`. Una sola prueba: `node --test --experimental-strip-types test/<archivo>.test.ts`.
- `npm run build` antes de cerrar una fase que toque páginas o rutas.
- Informe de la fase en `docs/INFORME_PRUEBAS.md` (añade sección; no borres las anteriores).
- No repitas el build ni Actions si no cambió nada que lo afecte.

## Buenas prácticas
- Nombres de prueba que describen el comportamiento en español.
- Nada de `sleep` fijos: espera a condiciones.
- Pruebas deterministas: semillas y relojes controlados.
- Nunca desactives ni saltes una prueba para ponerla en verde; si es incorrecta, corrígela y explica por qué.
