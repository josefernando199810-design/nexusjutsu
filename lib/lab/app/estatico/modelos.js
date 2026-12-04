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

// Modelos → Descargas: progreso en vivo (consulta /api/modelos/descargas); si cambia el estado de alguna, recarga la página.
(() => {
  "use strict";
  const panel = document.querySelector("[data-descargas]");
  if (!panel || !window.Nx) return;
  const mb = (n) => (n >= 2 ** 30 ? `${(n / 2 ** 30).toFixed(1)} GB` : n >= 2 ** 20 ? `${(n / 2 ** 20).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);
  let firma = null;
  async function sondear() {
    let activa = false;
    try {
      const { descargas } = await window.Nx.api("/api/modelos/descargas");
      const nueva = descargas.map((d) => `${d.id}:${d.estado}`).join("|");
      if (firma !== null && nueva !== firma) { location.reload(); return; }
      firma = nueva;
      for (const d of descargas) {
        if (d.estado === "descargando" || d.estado === "verificando") activa = true;
        const barra = panel.querySelector(`[data-d-barra="${d.id}"]`);
        const texto = panel.querySelector(`[data-d-texto="${d.id}"]`);
        if (barra && d.porcentaje !== null) barra.value = d.porcentaje;
        if (texto) texto.textContent = `${mb(d.bytes)} de ${d.total === null ? "tamaño desconocido" : mb(d.total)}${d.porcentaje !== null ? ` (${d.porcentaje} %)` : ""}${d.bytesPorSegundo ? ` · ${mb(d.bytesPorSegundo)}/s · quedan ${d.etaSegundos === null ? "—" : d.etaSegundos + " s"}` : ""}`;
      }
    } catch { /* se reintenta */ }
    setTimeout(sondear, activa ? 1000 : 4000);
  }
  sondear();
})();
