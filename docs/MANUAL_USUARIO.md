# Manual de usuario de Nexusjutsu

Este manual explica cómo usar Nexusjutsu sin conocimientos técnicos. Todo lo que aparece aquí existe en la aplicación. Cuando algo todavía no se ha comprobado en una tarjeta gráfica real, se indica como **pendiente de validar en GPU**.

Si aún no has instalado el programa, empieza por el [Manual de instalación](MANUAL_INSTALACION.md). Para saber si tu ordenador aguanta cada modelo, mira [Requisitos](REQUISITOS.md).

## Contenido

1. [Primer arranque y asistente](#1-primer-arranque-y-asistente)
2. [Cómo es el espacio de trabajo](#2-cómo-es-el-espacio-de-trabajo)
3. [Crear imagen](#3-crear-imagen)
4. [Crear vídeo](#4-crear-vídeo)
5. [Control de movimiento](#5-control-de-movimiento)
6. [Sustituir personajes paso a paso](#6-sustituir-personajes-paso-a-paso)
7. [Editar imagen y editar vídeo](#7-editar-imagen-y-editar-vídeo)
8. [Mis generaciones](#8-mis-generaciones)
9. [Mis personajes](#9-mis-personajes)
10. [Mis proyectos](#10-mis-proyectos)
11. [Modelos de IA](#11-modelos-de-ia)
12. [Cola de generación](#12-cola-de-generación)
13. [Configuración](#13-configuración)
14. [Modo clásico](#14-modo-clásico)
15. [Preguntas frecuentes](#15-preguntas-frecuentes)
16. [Solución de problemas](#16-solución-de-problemas)

El menú de la izquierda tiene estas entradas: **Inicio**, **Crear imagen**, **Crear vídeo**, **Control de movimiento**, **Sustituir personajes**, **Editar imagen**, **Editar vídeo**, **Mis generaciones**, **Mis personajes**, **Mis proyectos**, **Modelos de IA**, **Cola de generación** y **Configuración**.

![Pantalla de inicio](capturas/inicio_1920.png)

---

## 1. Primer arranque y asistente

La primera vez que abres Nexusjutsu aparece un **asistente de seis pasos**. Solo muestra datos reales de tu equipo; si algo no responde, te lo dice y te deja continuar.

![Asistente de bienvenida](capturas/bienvenida_1920.png)

1. **Bienvenida.** Pulsa **Empezar**.
2. **Tu computadora.** Nexusjutsu lee tu tarjeta gráfica, memoria y disco. Si no detecta una GPU NVIDIA, te avisa de que la mayoría de modelos de vídeo la necesitan y que algunos de imagen podrán funcionar, más despacio.
3. **Modelos.** Te propone, para cada tipo de tarea, un modelo recomendado para tu equipo. Marca los que quieras descargar (o ninguno, y pulsa **Continuar sin descargar**). Los modelos pesan mucho; el tamaño se muestra en cada tarjeta.
4. **Almacenamiento.** Eliges la carpeta de modelos y la carpeta donde se guardarán tus creaciones. Elige un disco con mucho espacio libre.
5. **Descarga.** Se descargan los modelos elegidos, con barra de progreso. Puedes **Continuar en segundo plano** y seguir usando el programa.
6. **Listo.** Pulsa **Comenzar a crear**.

Puedes cambiar todo esto más tarde en **Configuración** y **Modelos de IA**.

### El motor de generación

Para generar necesitas el **motor** (ComfyUI), el programa que ejecuta los modelos en tu tarjeta gráfica. Nexusjutsu lo instala solo en el paso 5 del asistente inicial (descarga de unos 2 GB, verificada). Si omitiste el asistente o la instalación falló, ve a **Configuración → Motor** y pulsa **Instalar motor**. Cuando termina, el motor se arranca y verás «Motor listo». Si algo falla, mira [Solución de problemas](#16-solución-de-problemas).

---

## 2. Cómo es el espacio de trabajo

Las seis páginas de creación (Crear imagen, Crear vídeo, Control de movimiento, Sustituir personajes, Editar imagen y Editar vídeo) comparten la misma disposición: **a la izquierda eliges y rellenas, a la derecha ves la vista previa y tus resultados recientes**.

![Espacio de trabajo: Crear vídeo](capturas/crear-video_1920.png)

De arriba abajo, en la columna izquierda:

- **Herramienta.** Cada página agrupa varias herramientas. Las que no puedes usar aparecen con un punto: uno indica «Falta un modelo» (instálalo desde Modelos de IA) y otro «No disponible» (con el motivo debajo).
- **Modelo de IA.** Eliges un **perfil** (Automático, Rápido, Equilibrado, Máxima calidad) y Nexusjutsu escoge el mejor modelo instalado para tu equipo; o abres la lista y eliges uno a mano. Cada modelo muestra su compatibilidad con tu equipo. Si el modelo recomendado no está instalado, hay un botón **Descargar**.
- **Archivos de referencia.** Arrastra o elige tus fotos, vídeos o canción. Donde se admite, puedes usar **un personaje guardado** en lugar de fotos sueltas.
- **Personas** (solo en las herramientas de vídeo con personas): detectar y elegir a quién cambiar.
- **Instrucciones.** Escribe **en español** lo que quieres (hasta 2000 caracteres). Hay ideas para empezar. Si en Configuración activaste «Traducir mis instrucciones», Nexusjutsu las traduce internamente al inglés cuando el modelo lo necesita (necesita un modelo de traducción instalado; la traducción se guarda en tu biblioteca).
- **Resultado.** Calidad (**Borrador**, **Estándar**, **Alta**), duración en vídeo (3, 5, 8 o 10 s), formato (16:9, 9:16, 1:1, 4:5; o el del archivo de entrada si la herramienta lo conserva) y las opciones propias de la herramienta.
- **Ajustes avanzados.** **Semilla** (repite la misma para obtener resultados parecidos; **Al azar** la cambia), **Evitar en el resultado** y **Variaciones** (de 1 a 4).

### Comprobación previa y avisos de memoria

Antes de generar, Nexusjutsu comprueba si lo que pides cabe en tu equipo. Si detecta riesgo (por ejemplo, poca VRAM para esa resolución o duración), muestra **avisos** y exige marcar «Entiendo el aviso y quiero generar igualmente». Es una estimación; no lo ignores si ya has tenido errores de memoria.

Cuando todo está listo, pulsa el botón de generar. El trabajo pasa a la **Cola de generación** y el resultado aparece a la derecha y en **Mis generaciones**.

---

## 3. Crear imagen

Menú: **Crear imagen**. Dos herramientas:

- **Texto a imagen:** describe lo que imaginas.
- **Imagen a imagen:** parte de una foto y di cómo transformarla.

Modelos que el programa conecta (si están instalados y caben en tu equipo): Z-Image-Turbo y FLUX.2 klein para texto a imagen; FLUX.2 klein fp8 y Qwen-Image-Edit para imagen a imagen.

![Crear imagen](capturas/crear-imagen_1920.png)

Consejo: empieza en **Borrador** para probar una idea y sube a **Alta** cuando te guste.

---

## 4. Crear vídeo

Menú: **Crear vídeo**. Dos herramientas:

- **Texto a vídeo:** describe el plano.
- **Imagen a vídeo:** tu imagen es el primer fotograma y describes qué debe ocurrir.

Modelos conectados: Wan 2.2 TI2V 5B (ambas) y Wan 2.2 I2V 14B (imagen a vídeo). Estos modelos son grandes (de 18 a 38 GB). Duración: 3, 5, 8 o 10 s. **Calidad, tiempos y memoria reales: pendiente de validar en GPU.**

---

## 5. Control de movimiento

Menú: **Control de movimiento** (herramienta *Transferir movimiento*). Copia los movimientos de un vídeo y los aplica a la persona de tu foto.

![Control de movimiento](capturas/control-movimiento_1920.png)

1. Sube el **vídeo con el movimiento**.
2. Sube la **foto de la persona que se moverá** (cuerpo entero, clara) o elige un personaje guardado.
3. Opcional: pulsa **Detectar personas** y elige a quién seguir (solo con SCAIL-2).
4. Opciones: **Conservar el audio original** y **Conservar el fondo del vídeo** (solo con SCAIL-2: activado, tu persona entra en la escena del vídeo; desactivado, se anima tu foto con su propio fondo).
5. Elige duración (cuenta desde el principio del vídeo) y genera.

Modelos: SCAIL-2 (permite elegir persona) y Wan-Animate-2 (usa todo el vídeo como guía; adecuado si solo hay una persona).

---

## 6. Sustituir personajes paso a paso

Menú: **Sustituir personajes**. Tres herramientas: **Cambiar personaje** (una persona de un vídeo), **Cambiar varios personajes** (varias personas de un vídeo) y **Cambiar persona en imagen** (una foto).

![Sustituir personajes](capturas/sustituir-personajes_1920.png)

### En un vídeo

1. **Elige la herramienta** (una persona o varias).
2. **Sube el vídeo.**
3. **Detecta a las personas.** Pulsa **Detectar personas**. SAM 3.1 analiza el vídeo en tu equipo (necesita el modelo SCAIL-2 instalado, que lo incluye) y muestra el primer fotograma con un recuadro numerado por persona.
4. **Elige a quién sustituyes.** Pulsa sobre el recuadro. Las zonas resaltadas son la máscara que se usará: **comprueba que cubre a la persona correcta**. Con «Cambiar varios personajes», marca a las que quieras cambiar; **las no marcadas se conservan**. Si no detectas a nadie, se sustituye a la persona más clara del vídeo.
5. **Una foto por persona.** Sube la foto del personaje nuevo (cuerpo entero y clara) o elige un personaje guardado, para cada persona marcada.
6. **Ajusta** audio y fondo:
   - **Conservar el audio original.**
   - **Conservar el fondo y la cámara del vídeo** (en «Cambiar personaje»): activado, cambia solo a la persona; desactivado, tu foto se mueve como la persona del vídeo, con el fondo de tu foto.
7. **Elige duración** (3, 5, 8 o 10 s, desde el principio del vídeo), formato y calidad, y genera.

### En una foto

Sube la **foto de la escena** y la **persona nueva** (hasta 4 fotos, o un personaje), y genera. Usa Qwen-Image-Edit.

### Qué se conserva y límites honestos

- Se intenta conservar la escena, el movimiento y, si lo marcas, el audio. El resultado **intenta** conservar la identidad, la ropa y los movimientos; **puede no ser perfecto**.
- Una persona que **no aparece en el primer fotograma** del tramo no se puede elegir.
- Con varias personas, se hace **una pasada por cada persona sustituida**, así que tarda más.
- Elegir persona solo funciona con SCAIL-2; Wan-Animate-2 no lo permite.
- Todo esto está **pendiente de validar en GPU**: la selección de persona, el encadenado de pasadas y los vídeos largos todavía no se han probado con los modelos reales.
- Usa solo fotos de personas que te hayan dado su consentimiento y respeta los derechos de imagen.
- En **Estados Unidos, UE, Reino Unido y Corea del Sur** no se puede usar MiniMax H3 (licencia); la sustitución usa SCAIL-2.

---

## 7. Editar imagen y editar vídeo

### Editar imagen

![Editar imagen](capturas/editar-imagen_1920.png)

Herramientas: **Editar imagen** (describe el cambio), **Cambiar vestuario** (foto de la persona y de la ropa), **Cambiar fondo de imagen** (describe el nuevo fondo; vacío = quitarlo y obtener un PNG transparente), **Quitar objetos de imagen**, **Ampliar imagen** (×2 o ×4) y **Restaurar rostros**. Modelos conectados: Qwen-Image-Edit, FLUX.2 klein fp8, BiRefNet, Real-ESRGAN y SeedVR2 según la herramienta.

### Editar vídeo

![Editar vídeo](capturas/editar-video_1920.png)

Herramientas disponibles: **Ampliar vídeo** y **Más fluidez (interpolar)**, que añade fotogramas intermedios con RIFE o FILM. Las demás (*Vídeo a vídeo*, *Editar objetos del vídeo*, *Cambiar fondo de vídeo*, *Alargar vídeo*, *Corregir rostros del vídeo* y *Audio para vídeo*) **aparecen como no disponibles**, con el motivo en pantalla. Están explicados en [Limitaciones](LIMITACIONES.md).

---

## 8. Mis generaciones

Menú: **Mis generaciones**. Tu biblioteca de todo lo creado, con filtros **Todo**, **Imágenes**, **Vídeos**, **Favoritos** y **Fallidas**.

![Mis generaciones](capturas/biblioteca_1920.png)

Al abrir una generación puedes verla, **descargarla**, marcarla como **favorita**, moverla a un proyecto o **eliminarla** (pide confirmación). Desde una generación puedes también continuar editándola en la herramienta correspondiente. Los archivos se guardan en la carpeta de la biblioteca que elegiste.

---

## 9. Mis personajes

Menú: **Mis personajes**. Guarda a las personas que usas a menudo: sube una foto de su cara y, si quieres, otras de cuerpo entero o de su ropa. Después puedes elegir el personaje en lugar de subir fotos cada vez, en cualquier herramienta que lo admita. Puedes editar o eliminar un personaje (pide confirmación).

![Mis personajes](capturas/personajes_1920.png)

---

## 10. Mis proyectos

Menú: **Mis proyectos**. Agrupa tus generaciones en carpetas (una campaña, un vídeo musical, una historia): **Nuevo proyecto**, renombrar y eliminar. Para meter algo en un proyecto, abre la generación en **Mis generaciones** y elige el proyecto. **Eliminar un proyecto solo borra la carpeta, no sus generaciones.**

![Mis proyectos](capturas/proyectos_1920.png)

---

## 11. Modelos de IA

Menú: **Modelos de IA**. El catálogo de modelos verificados, con su licencia, tamaño, compatibilidad con tu equipo y estado.

![Modelos de IA](capturas/modelos_1920.png)

- **Descargar.** Descarga con verificación de integridad. Si cierras el programa, la descarga se puede reanudar. Los archivos compartidos entre modelos no se descargan dos veces.
- **Pausar / Reanudar / Cancelar.** Mientras se descarga.
- **Reparar.** Si un modelo aparece como **dañado** (la comprobación de integridad falló), pulsa **Reparar** para volver a descargar lo necesario.
- **Desinstalar.** Borra el modelo y libera espacio (pide confirmación).
- **Licencia y región.** Cada tarjeta muestra la licencia y las regiones excluidas. Si tu región no lo permite, no se puede descargar.

### Modelos con acceso condicionado (token de Hugging Face)

Algunos modelos, como **FLUX 3 Image Klein**, están en Hugging Face con acceso condicionado. Para descargarlos:

1. Abre el repositorio del modelo (hay un enlace en su tarjeta) y **acepta sus condiciones** con tu cuenta de Hugging Face.
2. Crea un token de acceso de lectura en tu cuenta de Hugging Face.
3. En Nexusjutsu, ve a **Configuración → Cuentas**, pega el token y guárdalo. El token se guarda solo en tu equipo y no se vuelve a mostrar.
4. Vuelve a **Modelos de IA** y descarga.

---

## 12. Cola de generación

Menú: **Cola de generación**. Muestra los trabajos en curso y los últimos terminados, con su etapa (preparando modelo, analizando, detectando personas, generando, procesando) y progreso. Puedes **cancelar** un trabajo en curso y **Repetir** uno terminado o fallido. Una insignia en el menú indica cuántos trabajos hay activos.

![Cola](capturas/cola_1920.png)

Importante: si cierras Nexusjutsu a mitad de un trabajo, **ese trabajo no se reengancha al volver a abrir**; hay que repetirlo (ver [Limitaciones](LIMITACIONES.md)).

---

## 13. Configuración

Menú: **Configuración**, con siete secciones.

![Configuración](capturas/configuracion_1920.png)

- **General.**
  - **Región de uso** (Estados Unidos, Unión Europea, Reino Unido, Corea del Sur u otro país o región). Decide qué licencias se pueden activar; ajústala a donde usas el programa.
  - **Perfil por defecto:** **Automático** (elige el mejor modelo instalado para tu equipo), **Rápido** (prioriza velocidad), **Equilibrado** (equilibrio entre tiempo y calidad) y **Máxima calidad** (el mejor resultado, aunque tarde más).
  - **Traducir mis instrucciones** y **Modo desarrollador** (muestra el registro del motor).
- **Almacenamiento.** Carpeta de modelos y carpeta de la biblioteca (con botón para elegir y para abrir la carpeta), la carpeta de datos (solo lectura) y el espacio libre de cada disco.
- **Cuentas.** Token de Hugging Face para modelos con acceso condicionado.
- **Recursos.** Uso de GPU, VRAM, RAM y disco en este momento (se actualiza cada 3 segundos) y los datos de tu equipo. Los valores que no se pueden leer se muestran como «No disponible».
- **Motor.** Estado del motor y botones **Instalar motor**, **Iniciar**, **Detener** y **Reiniciar**.
- **Actualizaciones.** **Buscar actualizaciones** y, cuando hay una versión descargada, **Reiniciar y actualizar**. Solo en la aplicación de escritorio; la versión portable no se actualiza sola.
- **Acerca de.** Versión, atribución a Openjutsu (D3voz, MIT), licencias de los modelos y créditos de las imágenes.

---

## 14. Modo clásico

El **modo clásico** conserva las herramientas de Openjutsu (sustitución simple y avanzada, montaje, objetos, «desde una imagen» y postprocesado). No aparece en el menú: se abre escribiendo `/clasico` tras la dirección de la aplicación. Depende de MiniMax H3 y de otros componentes, y **queda bloqueado en Estados Unidos, la Unión Europea, el Reino Unido y Corea del Sur**. Salvo que lo necesites, usa las herramientas del menú.

![Modo clásico](capturas/clasico_1920.png)

---

## 15. Preguntas frecuentes

**¿Mis fotos y vídeos se envían a Internet?** No. Se procesan en tu equipo. Internet solo se usa para descargar el motor, los modelos y las actualizaciones.

**¿Funciona sin tarjeta NVIDIA?** El motor que instala Nexusjutsu es el de NVIDIA. Sin GPU NVIDIA la mayoría de modelos de vídeo no son viables; algunos de imagen podrían funcionar más despacio. Pendiente de validar en GPU.

**¿Cuánto tarda en generar?** No lo sabemos todavía con modelos reales: no se han medido en GPU. Empieza con calidad **Borrador** y duraciones cortas.

**¿Por qué una herramienta aparece «No disponible» o «Falta un modelo»?** La propia herramienta muestra el motivo: falta instalar un modelo, el motor está detenido, tu región no permite la licencia, o aún no hay un flujo conectado.

**¿Puedo escribir en español?** Sí. Con «Traducir mis instrucciones» activado se traducen internamente cuando el modelo lo necesita.

**¿Puedo usar los resultados con fines comerciales?** Depende de la licencia del modelo usado. Revisa [Inventario de licencias](INVENTARIO_LICENCIAS.md).

**¿Dónde se guardan mis cosas?** En la carpeta de datos (por defecto `%LOCALAPPDATA%\Nexusjutsu\datos`) y en las carpetas que elijas en Configuración → Almacenamiento.

**¿Puedo usar Nexusjutsu desde otro ordenador de la red?** No está pensado para eso. Si lo haces, define `NEXUSJUTSU_PASSWORD` (usuario `nexusjutsu`); ver el [README](../README.md).

---

## 16. Solución de problemas

**Windows muestra «Windows protegió su PC» (SmartScreen).** El instalador aún no está firmado. Pulsa **Más información → Ejecutar de todas formas**.

**«Motor detenido» o «Error del motor».** Ve a **Configuración → Motor** y pulsa **Iniciar** o **Reiniciar**. Si el motor se cae repetidamente, tras varios reinicios automáticos queda en error y hay que pulsar **Reiniciar** a mano. Activa **Modo desarrollador** para ver el registro del motor. Si estaba sin instalar, pulsa **Instalar motor**.

**Falta de memoria (VRAM) o error al generar.** Prueba, por este orden: calidad **Borrador**, una duración más corta, un formato más pequeño, un perfil **Rápido** o un modelo más ligero, y cierra otros programas que usen la GPU. Mira el uso en Configuración → Recursos y compara con [Requisitos](REQUISITOS.md).

**Una descarga se queda a medias o el modelo aparece «dañado».** Pulsa **Reanudar** si estaba pausada, o **Reparar** si aparece dañado. Comprueba que hay espacio libre en el disco de modelos.

**Un modelo pide token.** Es de acceso condicionado: sigue los pasos de [Modelos con acceso condicionado](#modelos-con-acceso-condicionado-token-de-hugging-face).

**El botón de descargar está desactivado.** O tu región no permite la licencia, o el modelo es incompatible con tu equipo.

**Pedí una detección y no encuentra a nadie.** Prueba con otro vídeo o más luz; se sustituirá a la persona más clara. Para detectar y elegir personas necesitas SCAIL-2 instalado.

**Cerré el programa y el trabajo desapareció.** Los trabajos en curso no se reenganchan al reiniciar: pulsa **Repetir** en la Cola.

**Quiero ver si mi PC cumple.** Ejecuta `tools\diagnostico\diagnostico_pc.bat` (ver [Requisitos](REQUISITOS.md)).

Más detalles de lo que todavía no funciona o no se ha validado: [Limitaciones](LIMITACIONES.md).
