// Nexusjutsu · laboratorio — GENJUTSU CONTROL: subida de vídeo y recuadro de identidad sobre un fotograma.
// Sin JavaScript en línea (CSP). Sin JS el recuadro se escribe a mano en los campos numéricos (%).
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const nuevo = $("gj-nuevo");
  if (nuevo) nuevo.addEventListener("change", () => {
    const sel = $("gj-video");
    if (!nuevo.value || !sel) return;
    for (const o of [...sel.options]) if (!o.value) o.remove();
    const o = document.createElement("option"); o.value = nuevo.value; o.textContent = $("gj-subir")?.files?.[0]?.name ?? "vídeo nuevo"; sel.append(o); sel.value = nuevo.value;
  });
  // Aviso del modo flujo: al elegir la anatomía se muestra su aviso (sin recargar); el servidor decide el vigente al guardar.
  for (const sel of document.querySelectorAll('select[name^="anat_"]')) {
    sel.addEventListener("change", () => {
      const caja = sel.closest("fieldset");
      if (!caja) return;
      for (const av of caja.querySelectorAll(".nx-aviso-anat")) av.hidden = av.dataset.anat !== sel.value;
    });
  }
  const ed = document.querySelector("[data-editor-ident]");
  const lienzo = $("gj-lienzo");
  if (!ed || !lienzo) return;
  const ctx = lienzo.getContext("2d");
  const idVideo = ed.dataset.video, duracion = Number(ed.dataset.duracion);
  let imagen = null, caja = null, arrastre = null;
  const pos = (ev) => { const r = lienzo.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)) }; };
  const rectDe = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
  function pintar() {
    const W = lienzo.width, H = lienzo.height;
    ctx.clearRect(0, 0, W, H);
    if (imagen) ctx.drawImage(imagen, 0, 0, W, H); else { ctx.fillStyle = "#141b2d"; ctx.fillRect(0, 0, W, H); }
    const r = caja ?? (arrastre ? rectDe(arrastre.a, arrastre.b) : null);
    if (r) { ctx.lineWidth = 3; ctx.strokeStyle = "#7ae3ff"; ctx.fillStyle = "rgba(76,141,255,0.28)"; ctx.fillRect(r.x * W, r.y * H, r.w * W, r.h * H); ctx.strokeRect(r.x * W, r.y * H, r.w * W, r.h * H); }
  }
  function volcar(r) {
    const set = (id, v) => { const e = $(id); if (e) e.value = (Math.round(v * 1000) / 10).toString(); };
    set("gj-f-x", r.x); set("gj-f-y", r.y); set("gj-f-w", r.w); set("gj-f-h", r.h);
    const t = $("gj-f-t"); if (t) t.value = $("gj-t").value;
  }
  function cargar() {
    const t = Number($("gj-t").value);
    if (!(t >= 0 && t <= duracion)) return;
    const im = new Image();
    im.onload = () => { imagen = im; pintar(); };
    im.src = `/editar-video/fotograma/${encodeURIComponent(idVideo)}?t=${t}&_=${Date.now()}`;
  }
  lienzo.addEventListener("pointerdown", (ev) => { caja = null; arrastre = { a: pos(ev), b: pos(ev) }; lienzo.setPointerCapture(ev.pointerId); });
  lienzo.addEventListener("pointermove", (ev) => { if (arrastre) { arrastre.b = pos(ev); pintar(); } });
  lienzo.addEventListener("pointerup", () => {
    if (!arrastre) return;
    const r = rectDe(arrastre.a, arrastre.b); arrastre = null;
    if (r.w >= 0.01 && r.h >= 0.01) { caja = r; volcar(r); }
    pintar();
  });
  $("gj-cargar").addEventListener("click", cargar);
  pintar(); cargar();
})();
