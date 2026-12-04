// Buscar recursos: la casilla de licencia habilita el botón de confirmar (el servidor la exige igualmente).
(function () {
  var casilla = document.querySelector("[data-requiere-casilla]");
  if (!casilla) return;
  var boton = casilla.form && casilla.form.querySelector('button[name="confirmar"]');
  if (!boton) return;
  function sincronizar() { boton.disabled = !casilla.checked; }
  casilla.addEventListener("change", sincronizar);
  sincronizar();
})();
