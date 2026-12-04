// Modelos: progreso del hash en segundo plano (consulta /api/modelos/estado; sin JS la página sigue funcionando).
(() => {
  "use strict";
  const panel = document.querySelector("[data-hash-panel]");
  if (!panel || !window.Nx) return;
  const texto = panel.querySelector("[data-hash-texto]");
  const barra = panel.querySelector("[data-hash-barra]");
  let estabaActivo = panel.hasAttribute("data-activo");
  async function sondear() {
    try {
      const e = await window.Nx.api("/api/modelos/estado");
      if (e.activo) {
        estabaActivo = true;
        panel.setAttribute("data-activo", "1");
        const a = e.actual;
        const pct = a && a.total ? Math.round((a.leidos / a.total) * 100) : 0;
        barra.value = pct;
        texto.textContent = `Calculando ${a ? a.nombre : ""} (${pct} %) · en cola: ${e.pendientes} · terminados: ${e.hechos}`;
      } else if (estabaActivo) { location.reload(); return; }
    } catch (err) { texto.textContent = `No se pudo consultar el progreso: ${err.message}`; }
    setTimeout(sondear, estabaActivo ? 1000 : 4000);
  }
  sondear();
})();
