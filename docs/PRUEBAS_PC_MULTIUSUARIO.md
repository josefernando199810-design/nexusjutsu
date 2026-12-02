# Pruebas en el PC: usuarios, acceso remoto, cola y límites

Lista para comprobar en el PC del dueño lo programado en las fases 2 a 7 (ver [PLAN_MULTIUSUARIO.md](PLAN_MULTIUSUARIO.md)). Marca cada punto y anota lo que falle, con una captura si puedes.

**Antes de empezar:**
1. Instala el instalador de la rama `ccr-113075ca-qxrbvu` (GitHub Actions → «Instalador de Windows» → artefacto `nexusjutsu-windows`).
2. Ten al menos un modelo pequeño descargado (Z‑Image‑Turbo).
3. Necesitas un segundo dispositivo (celular o tablet) con Tailscale.

## A. Cuentas (en el PC)
- [ ] La app abre sin pedir usuario ni contraseña: la ventana del PC es administración.
- [ ] **Usuarios** muestra el asistente «Crea tu cuenta de administrador». Créala.
- [ ] Crea dos invitados, por ejemplo `amigo1` y `amigo2`, con contraseñas de 10 caracteres o más.
- [ ] El menú de cuenta (abajo, en el menú lateral) muestra «Este equipo (administrador)».

## B. Acceso desde el celular
- [ ] **Configuración → Mis dispositivos:** activa el ajuste (puerto 47860) y **reinicia la app**. El estado dice «activo en el puerto 47860».
- [ ] En una terminal del PC: `tailscale serve --bg 47860`. **Nunca `tailscale funnel`.**
- [ ] En el celular, con Tailscale activado, abre `https://<nombre-del-pc>.<tu-red>.ts.net`. Debe aparecer **Entrar**.
- [ ] Al entrar por primera vez con la contraseña que dio la administración, aparece el diálogo «Cambiar contraseña» sin X de cierre y con el texto «Tu contraseña es temporal. Elige una nueva para continuar.»; no deja usar nada más hasta cambiarla, y después todo funciona.
- [ ] Una contraseña incorrecta da error; tras varios intentos, pide esperar.
- [ ] Entra como `amigo1`. El menú **no** muestra Modelos de IA, Configuración ni Usuarios.
- [ ] Escribir a mano `/modelos` o `/usuarios` en la dirección te devuelve a Inicio.

## C. Privacidad entre usuarios
- [ ] Como `amigo1`, crea una imagen. Aparece en **Mis generaciones**.
- [ ] Cierra sesión y entra como `amigo2`. **No** ve la imagen de `amigo1`.
- [ ] En el PC (administración) se ven las dos.
- [ ] En el disco, sus archivos están en `...\datos\library\usuarios\amigo1\`.
- [ ] Ver, reproducir y descargar desde el celular funciona; al descargar, el archivo queda en el teléfono.

## D. Configuraciones guardadas
- [ ] Como `amigo1`, en una herramienta: «Guardar como…» con un nombre, cambiar algo y volver a aplicarla.
- [ ] «Enviar al administrador». En el PC aparece en «Enviadas por invitados»; márcala como recomendada.
- [ ] Como `amigo2`, la configuración aparece en «Recomendadas» y «Restaurar recomendada» la aplica.

## E. Cola por turnos
- [ ] Como `amigo1`, manda 3 trabajos seguidos. Desde otro dispositivo, como `amigo2`, manda 1.
- [ ] Orden esperado: uno de `amigo1`, luego el de `amigo2` y después los demás de `amigo1`.
- [ ] **Cola de generación** muestra «Turno N de M» y un tiempo aproximado (aparece cuando ya hay trabajos terminados con los que calcularlo).
- [ ] Cerrar la app del celular no detiene el trabajo; al volver, el resultado está ahí.
- [ ] Como administración: **Adelantar** pone un trabajo primero, y **Cancelar** quita uno en espera.
- [ ] Si un trabajo falla, el siguiente arranca igual.
- [ ] Reinicia la app con trabajos en espera: siguen en la cola. Lo que se estaba generando se marca como fallido; usa «Repetir».

## F. Límites para invitados
- [ ] **Configuración → Límites para invitados:** pon «trabajos en la cola» en 2.
- [ ] Como `amigo1`, manda 3 trabajos: el tercero se rechaza con un mensaje claro.
- [ ] Pon una duración máxima de vídeo, por ejemplo 5 s, y pide uno más largo como invitado: se rechaza indicando el máximo.
- [ ] La administración no tiene límites.

## G. Eliminar una cuenta
- [ ] Elimina `amigo2` eligiendo **conservar** archivos: sus trabajos quedan visibles solo para administración.
- [ ] Una cuenta nueva llamada `amigo2` **no** ve nada de la anterior.

## Qué anotar si algo falla
- El punto de la lista y lo que esperabas.
- Lo que pasó, con una captura.
- El registro `%LOCALAPPDATA%\Nexusjutsu\datos\logs\app-servidor.log` (sus últimas líneas).
