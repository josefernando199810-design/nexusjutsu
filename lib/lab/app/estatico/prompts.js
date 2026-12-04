// Creación de prompts: envío por SSE (fetch con streaming) con pintado en vivo y cancelación. Sin JS, el formulario hace POST normal.
// Adjuntos múltiples (hasta 10) de todos los tipos del contrato (docs/lab/asistente/CONTRATO_CHAT.md): selector múltiple, arrastrar y
// soltar, pegar imágenes del portapapeles, vista previa con nombre, tamaño y formato, progreso del análisis local (consulta
// /api/asistente/adjuntos/:id) y botón «Retirar». Al enviar viajan los ids en `adjuntos` junto con `contexto` (pantalla y ruta).
(() => {
  "use strict";
  const raiz = document.getElementById("pr-raiz");
  const form = document.getElementById("pr-form");
  if (!raiz || !form || !window.fetch || !window.TextDecoder) return;
  const lista = document.getElementById("pr-mensajes");
  const borradores = document.getElementById("pr-borradores");
  const avisos = document.getElementById("pr-avisos");
  const error = document.getElementById("pr-error");
  const texto = document.getElementById("pr-texto");
  const enviar = document.getElementById("pr-enviar");
  const cancelar = document.getElementById("pr-cancelar");
  let control = null;

  // ---- Adjuntos -------------------------------------------------------------------------------------------------------
  const zona = document.getElementById("pr-adj-zona");
  const entrada = document.getElementById("pr-adj-archivos");
  const listaAdj = document.getElementById("pr-adj-lista");
  const adj = []; // { clave, id, nombre, bytes, tipo, formato, estado, progreso, mensaje, motivo, li, ctl, temporizador }
  const MAX_ADJ = 10;
  const csrf = () => (window.Nx ? window.Nx.csrf : "");
  const tam = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const ETIQUETA = { recibido: "Recibido", procesando: "Procesando", listo: "Listo", "no-disponible": "Análisis parcial", error: "Error", subiendo: "Subiendo" };
  const terminal = (e) => e === "listo" || e === "no-disponible" || e === "error";

  function pintar(a) {
    if (!a.li) { a.li = document.createElement("li"); a.li.className = "pr-adj-item"; listaAdj.append(a.li); }
    a.li.textContent = "";
    const t = document.createElement("span"); t.className = "pr-adj-nombre"; t.textContent = a.nombre;
    const m = document.createElement("span"); m.className = "nx-pequeno"; m.textContent = ` · ${a.tipo || "archivo"}${a.formato ? ` ${a.formato}` : ""} · ${tam(a.bytes)} · ${ETIQUETA[a.estado] || a.estado}`;
    a.li.append(t, m);
    if (!terminal(a.estado)) {
      const p = document.createElement("progress"); p.max = 1; p.value = a.progreso || 0; p.className = "pr-adj-progreso";
      p.setAttribute("aria-label", `Procesando ${a.nombre}`);
      if (a.estado === "subiendo") p.removeAttribute("value");
      a.li.append(" ", p);
    }
    if (a.mensaje && !terminal(a.estado)) { const n = document.createElement("div"); n.className = "nx-pequeno"; n.textContent = a.mensaje; a.li.append(n); }
    if (a.motivo && a.estado !== "listo") { const n = document.createElement("div"); n.className = a.estado === "error" ? "nx-errores" : "nx-pequeno"; n.setAttribute("role", a.estado === "error" ? "alert" : "note"); n.textContent = a.motivo; a.li.append(n); }
    const b = document.createElement("button"); b.type = "button"; b.className = "nx-boton nx-boton--fantasma nx-boton--pequeno"; b.textContent = "Retirar"; b.setAttribute("aria-label", `Retirar ${a.nombre}`);
    b.addEventListener("click", () => retirar(a));
    a.li.append(" ", b);
  }
  async function consultar(a) {
    try {
      const r = await fetch(`/api/asistente/adjuntos/${encodeURIComponent(a.id)}`, { credentials: "same-origin" });
      if (!r.ok) throw new Error(String(r.status));
      const e = await r.json();
      a.estado = e.estado; a.progreso = e.progreso; a.mensaje = e.mensaje || ""; a.motivo = e.motivo || ""; a.tipo = e.tipo; a.formato = e.formato;
      pintar(a);
      if (!terminal(a.estado)) a.temporizador = setTimeout(() => consultar(a), 700);
    } catch { a.estado = "error"; a.motivo = "Se perdió la conexión con el laboratorio."; pintar(a); }
  }
  async function subirUno(f) {
    const a = { clave: Math.random().toString(36).slice(2), id: null, nombre: f.name || "adjunto", bytes: f.size, tipo: "", formato: "", estado: "subiendo", progreso: 0, mensaje: "", motivo: "", ctl: new AbortController() };
    adj.push(a); pintar(a);
    try {
      const r = await fetch(`/api/asistente/adjuntos?conversacion=${encodeURIComponent(raiz.dataset.chat)}`, { method: "POST", credentials: "same-origin", signal: a.ctl.signal, headers: { "x-csrf": csrf(), "x-nombre": encodeURIComponent(a.nombre), "content-type": f.type || "application/octet-stream" }, body: f });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { a.estado = "error"; a.motivo = j.error || `Error ${r.status}`; pintar(a); return; }
      a.id = j.id; a.nombre = j.nombre; a.tipo = j.tipo; a.formato = j.formato; a.bytes = j.bytes; a.estado = j.estado; pintar(a);
      consultar(a);
    } catch (e) { if (!(e && e.name === "AbortError")) { a.estado = "error"; a.motivo = "No se pudo subir el archivo."; pintar(a); } }
  }
  function anadir(archivos) {
    const nuevos = [...archivos];
    const sitio = MAX_ADJ - adj.filter((a) => a.estado !== "error").length;
    if (nuevos.length > sitio) mostrarError(`Máximo ${MAX_ADJ} adjuntos por mensaje.`); else error.hidden = true;
    nuevos.slice(0, Math.max(0, sitio)).forEach(subirUno);
  }
  async function retirar(a) {
    clearTimeout(a.temporizador); if (a.ctl) a.ctl.abort();
    if (a.id) { try { await fetch(`/api/asistente/adjuntos/${encodeURIComponent(a.id)}/retirar`, { method: "POST", credentials: "same-origin", headers: { "x-csrf": csrf(), "content-type": "application/json" }, body: "{}" }); } catch { /* si falla, el servidor lo limpia con la conversación */ } }
    a.li?.remove(); adj.splice(adj.indexOf(a), 1);
  }
  if (zona && entrada && listaAdj && raiz.dataset.chat) {
    zona.hidden = false;
    entrada.addEventListener("change", () => { anadir(entrada.files); entrada.value = ""; });
    const dentro = (ev) => ev.dataTransfer && [...(ev.dataTransfer.types || [])].includes("Files");
    ["dragenter", "dragover"].forEach((n) => form.addEventListener(n, (ev) => { if (dentro(ev)) { ev.preventDefault(); zona.classList.add("is-arrastrando"); } }));
    ["dragleave", "drop"].forEach((n) => form.addEventListener(n, () => zona.classList.remove("is-arrastrando")));
    form.addEventListener("drop", (ev) => { if (dentro(ev)) { ev.preventDefault(); anadir(ev.dataTransfer.files); } });
    texto.addEventListener("paste", (ev) => {
      const fs = [...((ev.clipboardData && ev.clipboardData.files) || [])].filter((f) => f.type.startsWith("image/"));
      if (fs.length) { ev.preventDefault(); anadir(fs.map((f, i) => (f.name && f.name !== "image.png" ? f : new File([f], `captura-${Date.now()}-${i}.${(f.type.split("/")[1] || "png").replace("jpeg", "jpg")}`, { type: f.type })))); }
    });
  }

  function burbuja(rol, contenido, estado) {
    const a = document.createElement("article");
    a.className = `nx-mensaje nx-mensaje--${rol} is-${estado}`;
    if (estado === "generando") a.setAttribute("aria-busy", "true");
    const oculto = document.createElement("p");
    oculto.className = "nx-visualmente-oculto";
    oculto.textContent = rol === "user" ? "Tú dijiste:" : "El asistente dijo:";
    const t = document.createElement("div");
    t.className = "nx-mensaje__texto";
    t.textContent = contenido;
    a.append(oculto, t);
    const envoltorio = document.createElement("div");
    envoltorio.className = "pr-msg";
    envoltorio.append(a);
    lista.append(envoltorio);
    document.getElementById("pr-vacio")?.remove();
    return a;
  }
  const mostrarError = (m) => { error.textContent = m; error.hidden = false; };

  function fin(asistente, estado) {
    if (!asistente) return;
    asistente.classList.remove("is-generando");
    asistente.classList.add(`is-${estado}`);
    asistente.removeAttribute("aria-busy");
    if (estado === "incompleto" && !asistente.querySelector(".nx-aviso")) {
      const n = document.createElement("p");
      n.className = "nx-aviso";
      n.setAttribute("role", "note");
      n.textContent = "Respuesta interrumpida. Lo escrito se conservó.";
      asistente.append(n);
    }
  }

  form.addEventListener("submit", async (ev) => {
    if (control) { ev.preventDefault(); return; }
    const t = texto.value.trim();
    if (!t || enviar.disabled) return; // sin texto o envío desactivado: el navegador/servidor lo gestionan
    ev.preventDefault();
    error.hidden = true; avisos.textContent = "";
    if (adj.some((a) => !terminal(a.estado))) { mostrarError("Espera a que terminen de procesarse los adjuntos o retíralos."); return; }
    if (adj.some((a) => a.estado === "error")) { mostrarError("Hay adjuntos con error: retíralos antes de enviar."); return; }
    const enviados = adj.slice();
    const ids = enviados.map((a) => a.id);
    const b = burbuja("user", t, "completo");
    if (enviados.length) { const n = document.createElement("p"); n.className = "nx-pequeno"; n.textContent = `Adjuntos: ${enviados.map((a) => a.nombre).join(", ")}`; b.append(n); }
    texto.value = "";
    control = new AbortController();
    enviar.disabled = true; cancelar.hidden = false; form.setAttribute("aria-busy", "true");
    let asistente = null; let texto_ = null; let terminado = false;
    const manejar = (e) => {
      if (e.tipo === "inicio") { asistente = burbuja("assistant", "", "generando"); texto_ = asistente.querySelector(".nx-mensaje__texto"); }
      else if (e.tipo === "texto" && texto_) texto_.textContent += e.delta;
      else if (e.tipo === "herramienta" && asistente) {
        let ul = asistente.querySelector(".nx-consultas");
        if (!ul) { ul = document.createElement("ul"); ul.className = "nx-consultas"; asistente.insertBefore(ul, texto_); }
        const li = document.createElement("li");
        li.className = `nx-consulta${e.ok ? "" : " is-fallo"}`;
        li.textContent = e.ok ? `Consultó ${e.nombre}` : `Falló ${e.nombre}`;
        ul.append(li);
      }
      else if (e.tipo === "aviso") { const li = document.createElement("li"); li.textContent = e.mensaje; avisos.append(li); }
      else if (e.tipo === "esperando-recursos") { // «Esperando recursos…»: hay una generación en curso; el asistente no la interrumpe
        avisos.querySelectorAll("[data-espera]").forEach((n) => n.remove());
        const li = document.createElement("li"); li.className = "pr-espera"; li.dataset.espera = "1"; li.setAttribute("role", "status"); li.textContent = e.mensaje; avisos.append(li);
      }
      else if (e.tipo === "error") mostrarError(e.mensaje);
      else if (e.tipo === "borrador-vista") { const d = document.createElement("div"); d.innerHTML = e.html; borradores.append(...d.children); }
      else if (e.tipo === "fin") { terminado = true; fin(asistente, e.estado); }
    };
    try {
      const r = await fetch(raiz.dataset.turno, { method: "POST", credentials: "same-origin", signal: control.signal, headers: { "content-type": "application/json", "x-csrf": window.Nx ? window.Nx.csrf : "" }, body: JSON.stringify({ texto: t, ...(ids.length ? { adjuntos: ids } : {}), contexto: { pantalla: "creacion-prompts", ruta: location.pathname } }) });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        mostrarError(j.error || `Error ${r.status}`);
        texto.value = t;
        b.parentElement?.remove();
      } else {
        // Los adjuntos pasan al mensaje: ya no se pueden retirar desde aquí.
        enviados.forEach((a) => { clearTimeout(a.temporizador); a.li?.remove(); }); adj.length = 0;
        const lector = r.body.getReader(); const dec = new TextDecoder(); let buf = "";
        for (;;) {
          const { done, value } = await lector.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf("\n\n")) !== -1) {
            const bloque = buf.slice(0, i); buf = buf.slice(i + 2);
            const linea = bloque.split("\n").find((l) => l.startsWith("data: "));
            if (linea) { try { manejar(JSON.parse(linea.slice(6))); } catch { /* evento ilegible */ } }
          }
        }
      }
    } catch (e) {
      if (e && e.name === "AbortError") { terminado = true; fin(asistente, "incompleto"); } else mostrarError("Se perdió la conexión con el laboratorio. Recarga para ver lo guardado.");
    } finally {
      if (!terminado) fin(asistente, "incompleto");
      control = null; enviar.disabled = false; cancelar.hidden = true; form.removeAttribute("aria-busy"); texto.focus();
    }
  });
  cancelar.addEventListener("click", () => {
    if (!control) return;
    // El servidor ya no cancela al cerrarse la conexión: la cancelación es explícita.
    fetch(`/api/prompts/${encodeURIComponent(raiz.dataset.chat)}/cancelar`, { method: "POST", credentials: "same-origin", headers: { "x-csrf": window.Nx ? window.Nx.csrf : "", "content-type": "application/json" }, body: "{}" }).catch(() => {}).finally(() => { if (control) control.abort(); });
  });
})();
