// Creación de prompts: envío por SSE (fetch con streaming) con pintado en vivo y cancelación. Sin JS, el formulario hace POST normal.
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
    burbuja("user", t, "completo");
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
      else if (e.tipo === "error") mostrarError(e.mensaje);
      else if (e.tipo === "borrador-vista") { const d = document.createElement("div"); d.innerHTML = e.html; borradores.append(...d.children); }
      else if (e.tipo === "fin") { terminado = true; fin(asistente, e.estado); }
    };
    try {
      const r = await fetch(raiz.dataset.turno, { method: "POST", credentials: "same-origin", signal: control.signal, headers: { "content-type": "application/json", "x-csrf": window.Nx ? window.Nx.csrf : "" }, body: JSON.stringify({ texto: t }) });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        mostrarError(j.error || `Error ${r.status}`);
        texto.value = t;
      } else {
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
  cancelar.addEventListener("click", () => { if (control) control.abort(); });
})();
