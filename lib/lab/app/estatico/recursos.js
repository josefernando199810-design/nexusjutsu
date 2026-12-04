// Panel de recursos: refresca el bloque «#rec-vivo» cada pocos segundos. Sin JavaScript la página ya muestra el estado.
// No refresca mientras el foco esté dentro del bloque (para no quitar un botón de debajo del dedo) ni con la pestaña oculta.
(() => {
  "use strict";
  const caja = document.getElementById("rec-vivo");
  if (!caja || !window.fetch) return;
  const url = caja.dataset.url || "/recursos/vivo";
  const cada = Math.max(2000, Number(caja.dataset.cadaMs) || 5000);
  let enCurso = false;
  async function refrescar() {
    if (enCurso || document.hidden || caja.contains(document.activeElement)) return;
    enCurso = true;
    try {
      const r = await fetch(url, { credentials: "same-origin", headers: { accept: "text/html" } });
      if (r.ok) { caja.innerHTML = await r.text(); caja.dataset.actualizado = String(Date.now()); }
    } catch { /* se reintenta en el siguiente ciclo */ } finally { enCurso = false; }
  }
  setInterval(refrescar, cada);
})();
