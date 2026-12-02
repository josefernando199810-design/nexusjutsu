# Cambios

Formato: agrupado por áreas. La versión 0.2.0 reúne todo el trabajo desde el commit `7fe118b` (estado de `main` antes de la auditoría, punto de restauración en GitHub).

## 0.2.0 – Nexusjutsu (2026-12-02)

Nexusjutsu sustituye a Openjutsu como producto: nueva identidad, interfaz en español, aplicación de escritorio para Windows, motor gestionado y catálogo de modelos. El código heredado se conserva en el modo clásico.

### Marca y documentación
- Contrato de arquitectura y marca Nexusjutsu (azul eléctrico y violeta). Se conserva la atribución MIT a Openjutsu (D3voz).
- Auditoría completa del proyecto, propuesta de diseño y diagnóstico de PC (`docs/auditoria/`, `tools/diagnostico/`).
- Inventarios de modelos y de licencias verificados contra las fuentes oficiales; documentación de motor, herramientas, escritorio y seguridad.
- Documentación para usuarios y desarrolladores: README, manuales de usuario e instalación, requisitos, limitaciones y mapa del proyecto.
- Referencia de diseño y capturas de la nueva interfaz.

### Interfaz
- Nueva interfaz en español: inicio con carrusel, seis páginas de creación (Crear imagen, Crear vídeo, Control de movimiento, Sustituir personajes, Editar imagen, Editar vídeo), Mis generaciones, Mis personajes, Mis proyectos, Modelos de IA, Cola de generación y Configuración.
- Asistente de primer arranque en seis pasos.
- Espacio de trabajo con comprobación previa y avisos de memoria, detección y elección de personas, audio y opciones reales de cada herramienta.
- Modo clásico (`/clasico`) con la interfaz heredada traducida al español y aviso cuando la licencia de MiniMax H3 no permite usarla en la región.
- Todas las páginas protegidas por la autorización cuando hay contraseña (no solo la portada).

### Herramientas y motor de generación
- 23 herramientas definidas y su disponibilidad calculada por región, modelos instalados y estado del motor, con motivos en español.
- Herramientas nuevas conectadas directamente a ComfyUI a partir de plantillas oficiales convertidas: texto a imagen, imagen a imagen, editar, cambiar persona, vestuario, quitar objetos, fondo, ampliar, restaurar rostros, texto e imagen a vídeo, transferir movimiento, sustituir uno o varios personajes (SCAIL-2), más fluidez, ampliar vídeo y baile desde música.
- Cliente directo de ComfyUI con progreso real por WebSocket, cancelación, borrado de las subidas temporales y liberación de memoria con la cola vacía.
- Conversor de plantillas de ComfyUI al formato API y 15 grafos convertidos y validados contra un ComfyUI real.
- Pruebas con un ComfyUI simulado.

### Motor ComfyUI gestionado
- Instalación del ComfyUI portable oficial en versión fija, verificado por huella digital (SHA-256).
- Supervisor con reinicios con espera creciente, vigilancia periódica y limpieza de procesos huérfanos; rutas `/api/engine`.
- Un ComfyUI externo que no responde se informa como detenido, no como conectado.

### Modelos
- Catálogo verificado de 34 modelos con licencias oficiales, SHA-256 y tamaños reales.
- Administrador de modelos: descargas reanudables con verificación, deduplicación, pausa, reanudación, reparación y desinstalación.
- Compatibilidad por equipo y bloqueo por región.
- Modelos con acceso condicionado de Hugging Face (p. ej. FLUX 3 Image Klein): marca de acceso condicionado, token guardado solo en local y avisos.

### Datos y biblioteca
- Almacén JSON local con escritura atómica; biblioteca de generaciones con favoritos, personajes con fotos, proyectos, cola con etapas y vigilante de trabajos.
- Hardware real (nvidia-smi y PowerShell) y monitor de recursos.
- Mensajes de error traducidos al español y `NEXUSJUTSU_PASSWORD` como variable de contraseña (se sigue aceptando `OPENJUTSU_PASSWORD`).

### Escritorio e instalador
- App de escritorio con Electron y electron-builder: instalador NSIS en español (`Nexusjutsu-Setup.exe`) y versión portable.
- Página del instalador para elegir carpeta de datos y modelos; comprobación de versión de Windows; desinstalación que pregunta antes de borrar datos y solo borra lo que Nexusjutsu crea.
- Actualizaciones con electron-updater.
- Correcciones del empaquetado: advertencias del NSIS, `node_modules` y `7za.exe` del servidor incluidos, servidor standalone que no rastrea todo el proyecto.

### Seguridad
- Token de sesión del servidor, puertos aleatorios del motor y carpeta de datos con permisos restringidos y marcador.
- Fusibles de Electron, proxy de Python con dependencias fijadas por hash, descargas del motor acotadas a hosts permitidos.
- Firma solo en ramas protegidas, acciones de GitHub fijadas por SHA y paquete de Electron reproducible.
- Actualización a Next.js 16.4.6 (sin vulnerabilidades en producción).

### Pruebas e integración continua
- `windows.yml`: compila el instalador y la versión portable, instala en silencio, comprueba, ejecuta la prueba de arranque, desinstala y verifica que los datos se conservan.
- `comfy-validate.yml`: valida los grafos contra ComfyUI real, comprueba que los grafos enlazados son aceptados por POST /prompt y genera de verdad en CPU con Real-ESRGAN, BiRefNet y RIFE.

### Pendiente
Ver [docs/LIMITACIONES.md](docs/LIMITACIONES.md): sobre todo la generación real en GPU con los modelos grandes, que está pendiente de validar.
