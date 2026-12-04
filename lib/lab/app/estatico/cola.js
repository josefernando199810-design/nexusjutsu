// Cola: mantiene accesible (aria-valuenow) la barra que cliente.js mueve con los eventos en vivo.
(() => {
  "use strict";
  if (!window.EventSource || !document.querySelector("[data-trabajo]")) return;
  const fuente = new EventSource("/api/trabajos/eventos");
  fuente.onmessage = (e) => {
    let ev; try { ev = JSON.parse(e.data); } catch { return; }
    if (ev.progreso === null || ev.progreso === undefined) return;
    for (const n of document.querySelectorAll(`[data-trabajo="${CSS.escape(ev.id)}"] [role="progressbar"]`)) n.setAttribute("aria-valuenow", String(Math.round(ev.progreso * 100)));
  };
})();
