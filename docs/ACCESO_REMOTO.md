# Usar Nexusjutsu desde tu celular o con tus amigos

Esta guía es para ti, que tienes Nexusjutsu instalado en tu PC. Con ella podrás abrir la app desde tu celular o tu tablet, y dejar que unos pocos amigos de confianza la usen con su propia cuenta. Tu PC sigue haciendo todo el trabajo; los demás dispositivos solo muestran la pantalla.

Se usa **Tailscale**, una red privada y gratuita (para uso personal) que conecta solo los dispositivos que tú eliges. **La app no se publica en internet.**

## Antes de empezar
- Tu PC debe estar encendido y con Nexusjutsu abierto cuando alguien quiera usarlo.
- Necesitas una cuenta de Tailscale (puedes entrar con tu cuenta de Google o Microsoft).

## Paso a paso

1. **Instala Tailscale en tu PC y en tu celular.** Descárgalo en tailscale.com/download e inicia sesión con **la misma cuenta** en los dos.
2. **Crea tu cuenta de administrador.** En Nexusjutsu, abre **Usuarios** y crea tu cuenta (usuario y contraseña de 12 caracteres o más). Sin ella no se puede activar el acceso remoto. En esa misma pantalla puedes crear después las cuentas de tus amigos (rol «Invitado»).
3. **Activa el ajuste.** Ve a **Configuración > Mis dispositivos** y enciende «Permitir el acceso desde mis dispositivos». Deja el puerto en 47860, salvo que otro programa ya lo use.
4. **Reinicia Nexusjutsu.** Ciérralo del todo y ábrelo otra vez. La pantalla te dirá «Activo en el puerto 47860» cuando esté listo.
5. **Conecta Tailscale con la app.** Abre una terminal en tu PC (en Windows, «Símbolo del sistema» o «PowerShell») y ejecuta, una sola vez:

   ```
   tailscale serve --bg 47860
   ```

   (Si cambiaste el puerto, usa el tuyo: la pantalla de Configuración te muestra el comando exacto.)
6. **Busca la dirección de tu PC.** En la consola de Tailscale (login.tailscale.com, sección «Machines») verás el nombre de tu PC. La dirección tiene esta forma: `https://nombre-pc.nombre-red.ts.net`.
7. **Ábrela en el celular** (con Tailscale encendido), inicia sesión con tu cuenta de administrador y listo.

## Invitar a un amigo
1. En **Usuarios**, crea su cuenta de invitado y pásale el usuario y una contraseña temporal. Al entrar por primera vez tendrá que cambiarla.
2. En la consola de Tailscale, en **Machines**, abre el menú de tu PC y elige **Share**. Envía la invitación al correo de tu amigo. Él la acepta con su propia cuenta de Tailscale.
3. Con «Share» tu amigo **solo ve este PC**: no entra en el resto de tu red ni en tus otros dispositivos.
4. Tu amigo instala Tailscale, abre la dirección `https://nombre-pc.nombre-red.ts.net` e inicia sesión con la cuenta que le creaste.

## Quitar el acceso
- **A un amigo:** en **Usuarios**, desactiva o elimina su cuenta (deja de poder entrar al momento). Para cortar además la conexión, en la consola de Tailscale quita el «Share» de tu PC.
- **A todos:** apaga el ajuste en Configuración > Mis dispositivos y reinicia la app. Para quitar también el puente de Tailscale, ejecuta `tailscale serve reset`.

## Muy importante: nunca uses `tailscale funnel`
`tailscale funnel` publica la app **en internet**, para cualquier persona. Nexusjutsu está pensado para usarse solo dentro de tu red privada. Usa siempre `tailscale serve`.

## Si no carga
- Comprueba que **Nexusjutsu está abierto** en el PC y que el PC no se ha suspendido ni apagado.
- Comprueba que **Tailscale está encendido** en el PC y en el dispositivo desde el que entras.
- En Configuración > Mis dispositivos debe decir «Activo en el puerto …». Si dice «Reinicia Nexusjutsu para aplicar el cambio», reinicia la app. Si avisa de que el puerto está ocupado, elige otro puerto, guárdalo, reinicia y repite el paso 5 con el nuevo número.
- Vuelve a ejecutar `tailscale serve --bg 47860` (o ejecuta antes `tailscale serve reset`). Para ver el estado: `tailscale serve status`.
- Si te dice «Tu sesión ha terminado», vuelve a iniciar sesión.

## Cosas que conviene saber
- Nexusjutsu solo escucha dentro de tu propio PC; es Tailscale quien lo comparte, cifrado, con tus dispositivos.
- Las contraseñas y las cuentas se guardan solo en tu PC.
- Los invitados no pueden cambiar ajustes, instalar modelos ni gestionar usuarios.
