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
  // Historias animadas: estilo Cuento / Doodle 2D (muestra una sección u otra) y plantillas de Doodle (rellenan personajes y guion).
  function estilo() {
    const sel = document.getElementById("mg-estilo");
    if (!sel) return;
    for (const g of document.querySelectorAll("[data-estilo]")) g.hidden = g.dataset.estilo !== (sel.value === "doodle" ? "doodle" : "clasico");
  }
  function plantillaDoodle() {
    const sel = document.getElementById("mg-dPlantilla");
    const raiz = document.querySelector("[data-plantillas]");
    if (!sel || !raiz || !sel.value) return;
    try {
      const p = JSON.parse(raiz.dataset.plantillas).find((x) => x.id === sel.value);
      if (!p) return;
      document.getElementById("mg-dPersonajes").value = p.personajes;
      document.getElementById("mg-dGuion").value = p.guion;
      const t = document.getElementById("mg-titulo");
      if (t) t.value = p.titulo;
    } catch { /* plantilla ilegible: se deja el texto como está */ }
  }
  document.addEventListener("change", (e) => {
    if (e.target?.id === "mg-estilo") estilo();
    if (e.target?.id === "mg-dPlantilla") plantillaDoodle();
    if (e.target?.matches?.("[data-paleta-de]")) marcar();
    if (e.target?.id === "mg-variantes") variantes();
  });
  const iniciar = () => { marcar(); variantes(); estilo(); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", iniciar); else iniciar();
})();
