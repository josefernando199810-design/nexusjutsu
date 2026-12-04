// Motion Graphics — mejora progresiva: resalta la paleta de la plantilla elegida y desactiva «formato» con las tres variantes.
(() => {
  "use strict";
  const PALETA_DE = { cuento: "cuento", noche: "neon", aventura: "bosque", impacto: "atardecer", elegante: "mono", fresca: "pastel", pulso: "neon", "neon-loop": "oceano", minimal: "mono" };
  function marcar() {
    const sel = document.querySelector("[data-paleta-de]");
    if (!sel) return;
    const id = sel.dataset.paletaDe === "paleta" ? sel.value : PALETA_DE[sel.value];
    for (const f of document.querySelectorAll("tr[data-paleta]")) f.classList.toggle("mg-elegida", f.dataset.paleta === id);
  }
  function variantes() {
    const c = document.getElementById("mg-variantes");
    const f = document.querySelector("[data-solo-sin-variantes]");
    if (c && f) f.disabled = c.checked;
  }
  document.addEventListener("change", (e) => {
    if (e.target?.matches?.("[data-paleta-de]")) marcar();
    if (e.target?.id === "mg-variantes") variantes();
  });
  const iniciar = () => { marcar(); variantes(); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", iniciar); else iniciar();
})();
