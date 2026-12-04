// Secuencia cinematográfica: seguimiento en vivo de la secuencia (sondeo de /estado), subida múltiple de referencias/imágenes base.
(() => {
  "use strict";
  const raiz = document.querySelector("[data-secuencia]");
  if (raiz) {
    const id = raiz.dataset.secuencia;
    let version = Number(raiz.dataset.version), vivo = raiz.dataset.vivo === "1", espera = 2500;
    async function sondear() {
      try {
        const r = await fetch(`/secuencia-cinematografica/${encodeURIComponent(id)}/estado`, { credentials: "same-origin", cache: "no-store" });
        if (r.ok) {
          const j = await r.json();
          for (const e of j.escenas) {
            const art = document.querySelector(`[data-escena="${CSS.escape(e.id)}"] [data-estado-escena]`);
            if (art && art.textContent.trim() !== e.texto && !art.querySelector("[data-fijo]")) art.dataset.ultimo = e.texto;
          }
          // Hay cambios (nueva versión o fin del trabajo) y el usuario no está escribiendo: recargar la vista.
          const escribiendo = document.activeElement && ["TEXTAREA", "INPUT", "SELECT"].includes(document.activeElement.tagName);
          if ((j.version !== version || j.vivo !== vivo) && !escribiendo) { location.reload(); return; }
          if ((j.version !== version || j.vivo !== vivo)) { version = j.version; vivo = j.vivo; }
          espera = j.vivo ? 2500 : 8000;
        }
      } catch { espera = Math.min(espera * 2, 20000); }
      if (vivo) setTimeout(sondear, espera);
    }
    if (vivo) setTimeout(sondear, espera);
  }
  // Subida múltiple: data-multi="ref" (referencias con rol) | "base" (imágenes que transformar).
  document.addEventListener("change", async (e) => {
    const input = e.target;
    if (!(input instanceof HTMLInputElement) || input.type !== "file" || !input.dataset.multi || !input.files?.length) return;
    const tipo = input.dataset.multi;
    const lista = document.getElementById(tipo === "ref" ? "sq-refs" : "sq-bases");
    const estado = document.getElementById(tipo === "ref" ? "sq-ref-estado" : "sq-base-estado");
    const rol = document.getElementById("sq-rol-ref")?.value ?? "estilo";
    const archivos = [...input.files];
    input.value = "";
    for (const [i, f] of archivos.entries()) {
      if (estado) estado.textContent = `Subiendo ${i + 1} de ${archivos.length}…`;
      try {
        const r = await window.Nx.subirArchivo(f, "imagen");
        const li = document.createElement("li"); li.className = "sq-chip";
        const h = document.createElement("input"); h.type = "hidden";
        h.name = tipo === "ref" ? "ref" : "base"; h.value = tipo === "ref" ? `${r.id}|${rol}` : r.id;
        const s = document.createElement("span"); s.textContent = tipo === "ref" ? `${r.nombre} · ${rol}` : r.nombre;
        const b = document.createElement("button"); b.type = "button"; b.className = "nx-boton nx-boton--pequeno"; b.dataset.quitar = ""; b.textContent = "Quitar"; b.setAttribute("aria-label", "Quitar este archivo");
        li.append(h, s, " ", b); lista.append(li);
      } catch (err) { if (estado) estado.textContent = `No se pudo subir ${f.name}: ${err.message}`; return; }
    }
    if (estado) estado.textContent = `${archivos.length} archivo(s) añadido(s).`;
  });
  document.addEventListener("click", (e) => { const b = e.target.closest?.("[data-quitar]"); if (b) b.closest("li")?.remove(); });
})();
