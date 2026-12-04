// Editar imagen: lienzo para pintar una máscara (blanco = zona afectada), la sube como PNG y rellena los campos mascaraId.
(() => {
  "use strict";
  const lienzo = document.getElementById("img-lienzo");
  const cv = document.getElementById("img-mascara");
  const img = document.getElementById("img-vista");
  const herr = document.getElementById("img-herr");
  if (!lienzo || !cv || !img || !herr) return;
  const estado = document.getElementById("img-mascara-estado");
  const grosor = document.getElementById("img-pincel");
  const MAX = 2048;
  const dec = (fn) => (img.complete && img.naturalWidth ? fn() : img.addEventListener("load", fn, { once: true }));
  const fuera = document.createElement("canvas"); // máscara real: fondo negro, trazos blancos
  let herramienta = "pincel", pintando = false, ultimo = null, hayTrazos = false;
  const ctx = cv.getContext("2d"), cf = fuera.getContext("2d");
  function preparar() {
    const k = Math.min(1, MAX / Math.max(img.naturalWidth, img.naturalHeight));
    cv.width = fuera.width = Math.max(1, Math.round(img.naturalWidth * k));
    cv.height = fuera.height = Math.max(1, Math.round(img.naturalHeight * k));
    cf.fillStyle = "#000"; cf.fillRect(0, 0, fuera.width, fuera.height);
    cv.hidden = false; herr.hidden = false;
  }
  function punto(e) {
    const r = cv.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * cv.width, y: ((e.clientY - r.top) / r.height) * cv.height };
  }
  function trazo(a, b) {
    const t = (Number(grosor.value) / (img.clientWidth || cv.width)) * cv.width;
    for (const [c, color, op] of [[ctx, "rgba(255,40,120,.55)", herramienta === "pincel" ? "source-over" : "destination-out"], [cf, herramienta === "pincel" ? "#fff" : "#000", "source-over"]]) {
      c.globalCompositeOperation = op; c.strokeStyle = color; c.lineWidth = t; c.lineCap = c.lineJoin = "round";
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    }
  }
  cv.addEventListener("pointerdown", (e) => { pintando = true; cv.setPointerCapture(e.pointerId); ultimo = punto(e); trazo(ultimo, ultimo); hayTrazos = true; });
  cv.addEventListener("pointermove", (e) => { if (!pintando) return; const p = punto(e); trazo(ultimo, p); ultimo = p; });
  for (const ev of ["pointerup", "pointercancel"]) cv.addEventListener(ev, () => { pintando = false; });
  herr.addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-herr]");
    if (!b) return;
    const h = b.dataset.herr;
    if (h === "pincel" || h === "borrador") {
      herramienta = h;
      for (const x of herr.querySelectorAll("button[aria-pressed]")) x.setAttribute("aria-pressed", String(x === b));
    } else if (h === "limpiar") {
      ctx.clearRect(0, 0, cv.width, cv.height); cf.fillStyle = "#000"; cf.fillRect(0, 0, fuera.width, fuera.height);
      hayTrazos = false; for (const i of document.querySelectorAll(".img-mascara-id")) i.value = "";
      estado.textContent = "Máscara borrada.";
    } else if (h === "usar") {
      if (!hayTrazos) { estado.textContent = "Pinta primero la zona."; return; }
      estado.textContent = "Subiendo máscara…";
      try {
        const blob = await new Promise((ok, mal) => fuera.toBlob((x) => (x ? ok(x) : mal(new Error("No se pudo crear la máscara."))), "image/png"));
        const r = await window.Nx.subirArchivo(new File([blob], "mascara.png", { type: "image/png" }), "imagen");
        for (const i of document.querySelectorAll(".img-mascara-id")) i.value = r.id;
        estado.textContent = "Máscara lista: márcala con «Solo en la zona pintada» al aplicar.";
      } catch (err) { estado.textContent = `No se pudo subir: ${err.message}`; }
    }
  });
  dec(preparar);
})();
