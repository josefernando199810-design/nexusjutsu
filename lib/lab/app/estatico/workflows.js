// Workflows: leer un archivo JSON local al área de texto (el servidor solo recibe texto; sin JS se pega a mano).
(() => {
  "use strict";
  document.addEventListener("change", async (e) => {
    const i = e.target;
    if (!(i instanceof HTMLInputElement) || i.type !== "file" || !i.dataset.leer) return;
    const f = i.files && i.files[0];
    const destino = document.getElementById(i.dataset.leer);
    if (!f || !destino) return;
    if (f.size > 5 * 1024 * 1024) { alert("El archivo supera 5 MB."); i.value = ""; return; }
    destino.value = await f.text();
    const n = document.getElementById(i.dataset.nombre || "");
    if (n && !n.value) n.value = f.name.replace(/\.json$/i, "").slice(0, 120);
  });
})();
