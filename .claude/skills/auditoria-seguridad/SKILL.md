---
name: auditoria-seguridad
description: Auditoría de seguridad de aplicaciones locales con acceso remoto y varios usuarios: permisos, autenticación, sesiones, aislamiento entre usuarios, privacidad, dependencias y cadena de suministro, exposición de red y seguridad de archivos. Úsala al revisar cambios que toquen auth, rutas API, archivos, red, Electron o dependencias. Complementa al comando integrado /security-review (que revisa el diff); esta skill da la lista de comprobación del dominio.
---
<!-- Última actualización: 2026-12-04 · Sesión: recuperación ZIP 65766f9 (cabecera añadida; contenido original del laboratorio) · Tipo: normativo -->

# Auditoría y seguridad

Para revisar el diff pendiente usa primero `/security-review`. Después aplica esta lista al área tocada.

## Autenticación y sesiones
- Hash de contraseñas fuerte (scrypt/argon2) con sal; comparación en tiempo constante (`timingSafeEqual`).
- Límite de intentos/retardo en el login; cookies `HttpOnly`, `SameSite=Lax/Strict`, `Secure` detrás de https; rotación de sesión al iniciar sesión y al cambiar contraseña; invalidar sesiones al desactivar o borrar una cuenta.
- CSRF en todas las mutaciones (token o comprobación de `Origin`).
- Sin registro abierto si el diseño no lo prevé; contraseñas temporales obligan a cambiarse.

## Autorización y aislamiento multiusuario
- Comprobación de propiedad en **cada** ruta que lee o escribe datos: lista, detalle, archivos, cancelar, repetir, progreso (SSE/WebSocket), descargas.
- Recurso ajeno → 404 (no revelar existencia). Prueba con IDs adivinados.
- Roles comprobados en el servidor, nunca solo ocultando botones.
- Limites por usuario (cola, tamaño de subida) contra abuso.

## Archivos
- Rutas construidas desde IDs validados (formato estricto), `path.resolve` + comprobar prefijo del directorio permitido; rechazar `..`, rutas absolutas y enlaces simbólicos fuera.
- Validar tipo y tamaño de las subidas; nombres generados por el servidor; `Content-Disposition: attachment` y `X-Content-Type-Options: nosniff` al servir.

## Red y acceso remoto
- Escuchar en `127.0.0.1`; exponer solo mediante un túnel autenticado (Tailscale `serve`, nunca `funnel` sin decisión explícita del dueño).
- Comprobar `Host`/`Origin` permitidos (anti DNS rebinding); servicios internos (ComfyUI, proxies) nunca accesibles desde fuera ni sin token.

## Electron
`contextIsolation`, `sandbox`, sin `nodeIntegration`, puente mínimo, `setWindowOpenHandler` y `will-navigate` restringidos, fusibles (`runAsNode` desactivado, integridad de asar), CSP. Ver `windows-electron`.

## Dependencias y cadena de suministro
- `npm audit --omit=dev`; versiones fijadas con lockfile; revisar paquetes nuevos (mantenimiento, scripts `postinstall`).
- Descargas externas (motor, modelos, nodos) verificadas por SHA-256 y commit fijado.
- Secretos fuera del repositorio y de los logs.

## Privacidad
Nada sale del equipo salvo lo documentado (descargas, actualizaciones). Sin telemetría no declarada.

## Informe
Cada hallazgo: gravedad, escenario concreto de explotación, archivo:línea, corrección y prueba de regresión. Registrar en `docs/SEGURIDAD.md`. Cambios de seguridad con impacto en el usuario → avisar al dueño antes de aplicarlos.
