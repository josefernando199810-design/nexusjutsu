// Nexusjutsu · laboratorio — «Crear video» y «Editar video»: subida de referencias/vídeos y editor de regiones con lienzo.
// Sin JavaScript en línea (CSP script-src 'self'). Depende de window.Nx (cliente.js).
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);

  // Abrir el vídeo recién subido.
  const nuevoVideo = document.querySelector("[data-abrir-video]");
  if (nuevoVideo) nuevoVideo.addEventListener("change", () => { if (nuevoVideo.value) location.href = `/editar-video?v=${encodeURIComponent(nuevoVideo.value)}`; });

  // Crear video: la referencia subida aparece marcada en la lista.
  const refNueva = $("ref-nueva");
  if (refNueva) refNueva.addEventListener("change", () => {
    const lista = $("refs-lista");
    if (!refNueva.value || !lista) return;
    $("refs-vacio")?.remove();
    const n = lista.querySelectorAll("input[name=referencias]").length + 1;
    const et = document.createElement("label"); et.className = "nx-ref-check";
    const cb = document.createElement("input"); cb.type = "checkbox"; cb.name = "referencias"; cb.value = refNueva.value; cb.checked = true;
    const num = document.createElement("span"); num.textContent = ` @${n} `;
    const img = document.createElement("img"); img.src = `/subidas/${encodeURIComponent(refNueva.value)}`; img.alt = ""; img.width = 40; img.height = 40;
    et.append(cb, num, img, document.createTextNode(` ${$("ref-subir")?.files?.[0]?.name ?? "imagen"}`));
    lista.append(et);
  });

  // Crear video: «Añadir escena» (5 por defecto, hasta el máximo del servidor).
  const masEscena = $("escena-mas");
  if (masEscena) masEscena.addEventListener("click", () => {
    const lista = $("escenas-lista"), max = Number(document.querySelector("[data-escenas]")?.dataset.max ?? 12);
    const estado = $("escena-estado");
    const n = lista.querySelectorAll("input[name=escena]").length;
    if (n >= max) { estado.textContent = `Máximo ${max} escenas.`; masEscena.disabled = true; return; }
    const et = document.createElement("label"); et.className = "nx-escena";
    const inp = document.createElement("input"); inp.type = "text"; inp.name = "escena"; inp.maxLength = 500;
    et.append(document.createTextNode(`Escena ${n + 1} `), inp);
    lista.append(et); inp.focus();
    estado.textContent = `${n + 1} de ${max} escenas.`;
    if (n + 1 >= max) { masEscena.disabled = true; estado.textContent = `${n + 1} de ${max} escenas (máximo).`; }
  });

  // Editor de regiones.
  const ed = document.querySelector("[data-editor]");
  const lienzo = $("lienzo");
  if (!ed || !lienzo) return;
  const ctx = lienzo.getContext("2d");
  const idVideo = ed.dataset.video, duracion = Number(ed.dataset.duracion);
  const estado = (t, error) => { const e = $("r-estado"); e.textContent = t; e.classList.toggle("nx-errores", !!error); };
  let imagen = null, forma = null, puntos = [], arrastre = null;
  const herramienta = () => document.querySelector("input[name=r-herr]:checked").value;
  const pos = (ev) => { const r = lienzo.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)) }; };

  function pintar() {
    const W = lienzo.width, H = lienzo.height;
    ctx.clearRect(0, 0, W, H);
    if (imagen) ctx.drawImage(imagen, 0, 0, W, H); else { ctx.fillStyle = "#141b2d"; ctx.fillRect(0, 0, W, H); }
    ctx.lineWidth = 3; ctx.strokeStyle = "#7ae3ff"; ctx.fillStyle = "rgba(76,141,255,0.28)";
    const f = forma ?? (arrastre ? rectDe(arrastre.a, arrastre.b) : null);
    if (f && f.kind === "rect") { ctx.fillRect(f.x * W, f.y * H, f.w * W, f.h * H); ctx.strokeRect(f.x * W, f.y * H, f.w * W, f.h * H); }
    const pts = forma && forma.kind === "poligono" ? forma.points : puntos;
    if (pts.length) {
      ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p.x * W, p.y * H) : ctx.moveTo(p.x * W, p.y * H)));
      if (forma && forma.kind === "poligono") { ctx.closePath(); ctx.fill(); }
      ctx.stroke();
      ctx.fillStyle = "#fff"; pts.forEach((p) => ctx.fillRect(p.x * W - 3, p.y * H - 3, 6, 6)); ctx.fillStyle = "rgba(76,141,255,0.28)";
    }
  }
  const rectDe = (a, b) => ({ kind: "rect", x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });

  function cargar() {
    const t = Number($("r-t").value);
    if (!(t >= 0 && t <= duracion)) return estado("El instante está fuera del vídeo.", true);
    const im = new Image();
    im.onload = () => { imagen = im; pintar(); estado("Fotograma cargado. Dibuja la zona."); };
    im.onerror = () => estado("No se pudo cargar el fotograma.", true);
    im.src = `/editar-video/fotograma/${encodeURIComponent(idVideo)}?t=${t}&_=${Date.now()}`;
  }
  function cerrarPoligono() {
    if (puntos.length < 3) return estado("Un polígono necesita al menos 3 puntos.", true);
    forma = { kind: "poligono", points: puntos }; puntos = []; pintar(); estado("Zona lista. Elige el efecto y pulsa «Añadir región».");
  }
  lienzo.addEventListener("pointerdown", (ev) => {
    if (herramienta() === "rect") { forma = null; arrastre = { a: pos(ev), b: pos(ev) }; lienzo.setPointerCapture(ev.pointerId); }
    else { if (forma) { forma = null; puntos = []; } puntos.push(pos(ev)); pintar(); }
  });
  lienzo.addEventListener("pointermove", (ev) => { if (arrastre) { arrastre.b = pos(ev); pintar(); } });
  lienzo.addEventListener("pointerup", () => {
    if (!arrastre) return;
    const r = rectDe(arrastre.a, arrastre.b); arrastre = null;
    if (r.w < 0.01 || r.h < 0.01) { estado("El rectángulo es demasiado pequeño.", true); pintar(); return; }
    forma = r; pintar(); estado("Zona lista. Elige el efecto y pulsa «Añadir región».");
  });
  lienzo.addEventListener("dblclick", () => { if (herramienta() === "poligono") { puntos.pop(); cerrarPoligono(); } });
  lienzo.addEventListener("keydown", (ev) => { if (ev.key === "Enter" && herramienta() === "poligono") cerrarPoligono(); if (ev.key === "Escape") { forma = null; puntos = []; pintar(); } });
  $("r-cargar").addEventListener("click", cargar);
  $("r-borrar-forma").addEventListener("click", () => { forma = null; puntos = []; arrastre = null; pintar(); estado("Dibujo borrado."); });
  $("r-anadir").addEventListener("click", async () => {
    if (!forma) return estado("Primero dibuja la zona sobre el fotograma.", true);
    const efecto = $("r-efecto").value;
    if (efecto === "ia" && !$("r-prompt").value.trim()) return estado("Con IA hay que escribir un prompt.", true);
    try {
      await window.Nx.api(`/api/editar-video/${encodeURIComponent(idVideo)}/regiones`, { datos: {
        forma, tipo: $("r-tipo").value, efecto, inicio: Number($("r-inicio").value), fin: Number($("r-fin").value),
        intensidad: Number($("r-intensidad").value), fuerza: Number($("r-fuerza").value), prompt: $("r-prompt").value, negativo: $("r-negativo").value } });
      location.reload();
    } catch (e) { estado(`No se pudo añadir: ${e.message}`, true); }
  });
  pintar(); cargar();
})();
