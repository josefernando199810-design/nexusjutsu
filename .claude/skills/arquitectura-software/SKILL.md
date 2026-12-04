---
name: arquitectura-software
description: Arquitectura modular para aplicaciones Next.js + TypeScript + Electron con API, servicios y almacenamiento local. Úsala al diseñar módulos nuevos, contratos de datos, rutas API, capas de servicio o persistencia, al decidir dónde va un código o al reorganizar responsabilidades.
---
<!-- Última actualización: 2026-12-04 · Sesión: recuperación ZIP 65766f9 (cabecera añadida; contenido original del laboratorio) · Tipo: normativo -->

# Arquitectura de software

## Principios
- **Capas claras**: página/componente (UI) → ruta API (validación, autorización, HTTP) → servicio en `lib/` (lógica) → almacenamiento/cliente externo. La UI no habla con ComfyUI ni con el disco; las rutas no contienen lógica de negocio.
- **Contrato primero**: tipos compartidos en un único sitio (en Nexusjutsu, `lib/contracts.ts` y `docs/arquitectura/CONTRATO.md`). Cambiar el contrato es una decisión de arquitectura: revisa a todos sus consumidores.
- **Un módulo, una responsabilidad**; dependencias en una sola dirección (sin ciclos). Si dos módulos se necesitan mutuamente, extrae la parte común.
- **Sin estado global oculto**: configuración por variables de entorno leídas al usarse (no al importar), como hace `COMFYUI_URL` en este proyecto.
- **Persistencia**: escritura atómica (archivo temporal + rename), esquema versionado y migraciones tolerantes a datos antiguos. Rutas siempre bajo el directorio de datos; nunca concatenar rutas con entrada del usuario sin normalizar y comprobar que siguen dentro.
- **Errores**: tipados en el servicio, traducidos a mensajes para el usuario (en español en este proyecto) en la capa API/UI.
- **Lo heredado se aísla**, no se mezcla: en Nexusjutsu el modo `/clasico` y `lib/comfy.ts`.

## Next.js (App Router)
- Rutas API en `app/api/**/route.ts`; `export const runtime = "nodejs"` cuando se use `fs`, `child_process` o `crypto`.
- Componentes de servidor por defecto; `"use client"` solo donde haya estado o eventos.
- Salida `standalone` para empaquetar con Electron.
- Autorización centralizada (`proxy.ts`, `lib/http.ts`) + comprobación de propiedad en cada ruta que toque datos de usuario.

## Electron
- Proceso principal mínimo; la lógica vive en el servidor Next. `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, puente con `contextBridge` y una lista cerrada de canales. Ver skill `windows-electron`.

## Antes de proponer un cambio estructural
1. Lee `MAPA_PROYECTO.md` y el documento de arquitectura del área (`docs/arquitectura/*.md`).
2. Escribe la propuesta: problema, opción elegida, alternativas descartadas, archivos afectados, migración de datos, pruebas.
3. Si cambia el mapa o el contrato, actualízalos en el mismo commit.

Decisiones complejas o irreversibles → modelo más capaz (agente `arquitecto`).
