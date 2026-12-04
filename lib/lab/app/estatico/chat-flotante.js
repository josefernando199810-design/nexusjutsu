// Nexusjutsu · chat flotante del asistente (esquina inferior derecha, todas las pantallas con sesión).
// Mismo asistente, mismas conversaciones y mismo historial que /creacion-prompts (contrato: docs/lab/asistente/CONTRATO_CHAT.md).
// Seguridad: todo texto del modelo o del usuario se pinta con textContent (nunca innerHTML); los adjuntos nunca se ejecutan;
// los borradores solo se enlazan: la revisión y la confirmación se hacen, de forma explícita, en el chat completo.
(() => {
  "use strict";
  const raiz = document.getElementById("nx-chat");
  if (!raiz || !window.fetch || !window.TextDecoder) return;
  const uid = raiz.dataset.usuario || "";
  const pantalla = raiz.dataset.activa || "";
  const csrf = document.querySelector('meta[name="nx-csrf"]')?.content ?? "";
  const claveEstado = `nx-chat:${uid}:estado`;
  const claveTam = `nx-chat:${uid}:tam`;
  // Dentro del chat completo (/creacion-prompts/<id>) no se muestra el flotante; las subpantallas «memoria» y «herramientas» tampoco,
  // pero NO son conversaciones: no se guardan como conversación activa (antes provocaba un 404 en la pantalla siguiente).
  const enChatCompleto = /^\/creacion-prompts\/([^/]+)\/?$/.exec(location.pathname);
  const subpantalla = enChatCompleto && /^(?:memoria|herramientas)$/.test(enChatCompleto[1]);
  const MIN_W = 300, MIN_H = 360;

  // ---- Estado persistente (por usuario) ----
  const leer = (k, d) => { try { return { ...d, ...JSON.parse(localStorage.getItem(k) || "{}") }; } catch { return { ...d }; } };
  const est = leer(claveEstado, { abierto: false, conv: null, borrador: "", adj: [], nuevos: 0, esperando: false });
  const tam = leer(claveTam, { w: 360, h: 520 });
  const guardar = () => { try { localStorage.setItem(claveEstado, JSON.stringify(est)); } catch { /* cuota */ } };
  const guardarTam = () => { try { localStorage.setItem(claveTam, JSON.stringify(tam)); } catch { /* cuota */ } };

  // Dentro del chat completo de una conversación: el flotante se oculta, pero queda enlazado a la misma conversación.
  if (enChatCompleto) { if (!subpantalla) { est.conv = decodeURIComponent(enChatCompleto[1]); guardar(); } return; }

  // ---- Utilidades ----
  const el = (tag, props = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "class") n.className = v; else if (k === "texto") n.textContent = v; else if (k.startsWith("on")) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? "" : v);
    }
    for (const h of hijos) if (h) n.append(h);
    return n;
  };
  const svg = (d) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("width", "22"); s.setAttribute("height", "22"); s.setAttribute("aria-hidden", "true"); s.setAttribute("focusable", "false"); const p = document.createElementNS("http://www.w3.org/2000/svg", "path"); p.setAttribute("d", d); p.setAttribute("fill", "none"); p.setAttribute("stroke", "currentColor"); p.setAttribute("stroke-width", "2"); p.setAttribute("stroke-linecap", "round"); p.setAttribute("stroke-linejoin", "round"); s.append(p); return s; };
  const ICONO = { chat: "M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z", min: "M5 12h14", cerrar: "M6 6l12 12M18 6L6 18", ampliar: "M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7", nuevo: "M12 5v14M5 12h14", clip: "M21 11l-9 9a5 5 0 0 1-7-7l9-9a3.5 3.5 0 0 1 5 5l-9 9a2 2 0 0 1-3-3l8-8", enviar: "M4 12l16-8-6 16-3-7z", x: "M6 6l12 12M18 6L6 18" };
  const tamano = (b) => b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(1)} MB`;
  const EXT = { imagen: /\.(png|jpe?g|webp|gif|bmp|avif)$/i, video: /\.(mp4|mov|webm|mkv|avi)$/i, audio: /\.(mp3|wav|ogg|flac|m4a|aac)$/i, pdf: /\.pdf$/i, word: /\.docx?$/i, excel: /\.(xlsx?|csv)$/i, zip: /\.zip$/i, json: /\.json$/i, texto: /\.(txt|md)$/i };
  const ETIQ = { imagen: "IMG", video: "VÍD", audio: "AUD", pdf: "PDF", word: "DOC", excel: "XLS", zip: "ZIP", json: "JSON", texto: "TXT", workflow: "WF", codigo: "COD", otro: "ARCH" };
  const adivinarTipo = (f) => { if ((f.type || "").startsWith("image/")) return "imagen"; for (const [t, re] of Object.entries(EXT)) if (re.test(f.name)) return t; return "otro"; };
  async function api(url, metodo = "GET", datos) {
    const r = await fetch(url, { method: metodo, credentials: "same-origin", headers: { "x-csrf": csrf, ...(datos !== undefined ? { "content-type": "application/json" } : {}) }, body: datos !== undefined ? JSON.stringify(datos) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || j.mensaje || `Error ${r.status}`); e.estado = r.status; throw e; }
    return j;
  }

  // ---- DOM ----
  const burbuja = el("button", { type: "button", class: "nxc-burbuja", "aria-label": "Abrir el asistente", "aria-expanded": "false", "aria-controls": "nxc-panel" });
  const insignia = el("span", { class: "nxc-insignia", hidden: true, "aria-hidden": "true" });
  const girando = el("span", { class: "nxc-girando", hidden: true, role: "status", "aria-label": "Respuesta en proceso" });
  burbuja.append(svg(ICONO.chat), insignia, girando);

  const titulo = el("h2", { class: "nxc-titulo", id: "nxc-titulo", texto: "Asistente" });
  const selector = el("select", { class: "nxc-selector", "aria-label": "Conversación" });
  const btn = (clase, icono, etiqueta, extra = {}) => { const b = el("button", { type: "button", class: `nxc-btn ${clase}`, "aria-label": etiqueta, title: etiqueta, ...extra }); b.append(svg(icono)); return b; };
  const bNueva = btn("nxc-btn--nueva", ICONO.nuevo, "Nueva conversación");
  const aPantalla = el("a", { class: "nxc-btn nxc-btn--completa", href: "/creacion-prompts", "aria-label": "Abrir en pantalla completa", title: "Abrir en pantalla completa" }); aPantalla.append(svg(ICONO.ampliar));
  const bMin = btn("nxc-btn--min", ICONO.min, "Minimizar el asistente");
  const bCerrar = btn("nxc-btn--cerrar", ICONO.cerrar, "Cerrar el asistente");
  const cab = el("div", { class: "nxc-cab" }, el("div", { class: "nxc-cab__fila" }, titulo, el("span", { class: "nxc-cab__acciones" }, bNueva, aPantalla, bMin, bCerrar)), selector);

  const aviso = el("p", { class: "nxc-aviso", role: "status", hidden: true });
  const lista = el("div", { class: "nxc-mensajes", role: "log", "aria-live": "polite", "aria-relevant": "additions text", "aria-label": "Mensajes", tabindex: "0" });
  const vacio = el("p", { class: "nxc-vacio", texto: "Pregúntame por cualquier pantalla de Nexusjutsu o adjunta archivos para que los revise." });
  lista.append(vacio);
  const error = el("p", { class: "nxc-error", role: "alert", hidden: true });
  const bandeja = el("ul", { class: "nxc-adjuntos", "aria-label": "Adjuntos pendientes" });
  const entrada = el("input", { type: "file", multiple: true, class: "nxc-oculto", tabindex: "-1", "aria-label": "Seleccionar archivos para adjuntar" });
  const bAdj = btn("nxc-btn--adj", ICONO.clip, "Adjuntar archivos");
  const texto = el("textarea", { class: "nxc-texto", rows: "2", placeholder: "Escribe un mensaje…", "aria-label": "Mensaje para el asistente", maxlength: "8000" });
  const bEnviar = el("button", { type: "submit", class: "nxc-enviar", "aria-label": "Enviar mensaje" }); bEnviar.append(svg(ICONO.enviar));
  const bParar = el("button", { type: "button", class: "nxc-parar", texto: "Detener", hidden: true, "aria-label": "Detener la respuesta del asistente", title: "Detener la respuesta del asistente" });
  const form = el("form", { class: "nxc-form", novalidate: true }, bAdj, texto, bEnviar);
  const pie = el("div", { class: "nxc-pie" }, bandeja, form, bParar, entrada);
  const asa = el("div", { class: "nxc-asa", role: "separator", "aria-orientation": "horizontal", "aria-label": "Cambiar el tamaño del chat (flechas del teclado)", tabindex: "0", title: "Arrastra para cambiar el tamaño" });
  const soltar = el("div", { class: "nxc-soltar", "aria-hidden": "true", hidden: true, texto: "Suelta los archivos para adjuntarlos" });
  const panel = el("section", { class: "nxc-panel", id: "nxc-panel", role: "dialog", "aria-modal": "false", "aria-labelledby": "nxc-titulo", hidden: true }, asa, cab, aviso, lista, error, pie, soltar);
  raiz.append(panel, burbuja);
  raiz.hidden = false;
  document.body.classList.add("nx-con-chat");

  // ---- Estado en memoria ----
  let capac = null;            // GET /api/asistente/estado
  let control = null;          // AbortController del turno en curso
  let sondeo = null;           // temporizador de sondeo de una respuesta en curso
  let enCurso = false;
  let envioActivo = false;
  const subidas = new Map();   // id local → { f, xhr, estado, progreso, id, motivo, url }
  const abierto = () => !panel.hidden;

  function tamAplicar() {
    const mw = Math.min(720, window.innerWidth - 24), mh = Math.min(900, window.innerHeight - 88);
    tam.w = Math.max(MIN_W, Math.min(mw, Number(tam.w) || 360)); tam.h = Math.max(MIN_H, Math.min(mh, Number(tam.h) || 520));
    panel.style.setProperty("--nxc-w", `${tam.w}px`); panel.style.setProperty("--nxc-h", `${tam.h}px`);
    asa.setAttribute("aria-valuenow", String(tam.w));
  }
  function pintarIndicadores() {
    const n = est.nuevos | 0;
    insignia.hidden = !(n > 0 && !abierto()); insignia.textContent = n > 99 ? "99+" : String(n);
    girando.hidden = !(enCurso || envioActivo);
    bParar.hidden = !(enCurso || envioActivo); // «Detener» visible mientras haya una respuesta en curso (también si empezó en otra pantalla)
    if (bParar.hidden) bParar.disabled = false;
    burbuja.setAttribute("aria-label", `${abierto() ? "Minimizar" : "Abrir"} el asistente${n > 0 && !abierto() ? `, ${n} mensaje${n === 1 ? "" : "s"} nuevo${n === 1 ? "" : "s"}` : ""}${enCurso || envioActivo ? ", respondiendo" : ""}`);
    burbuja.setAttribute("aria-expanded", String(abierto()));
    aPantalla.href = est.conv ? `/creacion-prompts/${encodeURIComponent(est.conv)}` : "/creacion-prompts";
  }
  function mostrarError(m) { error.textContent = m || ""; error.hidden = !m; }
  function ajustarEntrada() {
    const apagado = !capac || !capac.disponible;
    texto.disabled = apagado; bAdj.disabled = apagado;
    const ocupado = [...subidas.values()].some((s) => s.estado === "subiendo" || s.estado === "procesando" || s.estado === "recibido");
    bEnviar.disabled = apagado || envioActivo || enCurso || ocupado;
    bEnviar.title = ocupado ? "Espera a que terminen los adjuntos" : "Enviar mensaje";
  }

  // ---- Apertura / cierre ----
  function abrir(foco = true) {
    panel.hidden = false; est.abierto = true; est.nuevos = 0; guardar(); tamAplicar(); pintarIndicadores();
    cargarListaConversaciones(); alAbrirConversacion();
    if (foco) setTimeout(() => texto.focus(), 0);
    lista.scrollTop = lista.scrollHeight;
  }
  function minimizar(foco = true) { panel.hidden = true; est.abierto = false; guardar(); pintarIndicadores(); if (foco) burbuja.focus(); }
  function cerrar() { // cierra la conversación activa del flotante (no la borra); queda la burbuja para volver a abrir
    detenerSondeo(); if (control) control.abort();
    for (const s of subidas.values()) retirarLocal(s, false);
    est.conv = null; est.borrador = ""; est.adj = []; est.esperando = false; est.nuevos = 0; texto.value = ""; vaciarMensajes(); pintarBandeja();
    minimizar(true);
  }
  burbuja.addEventListener("click", () => (abierto() ? minimizar() : abrir()));
  bMin.addEventListener("click", () => minimizar());
  bCerrar.addEventListener("click", cerrar);
  panel.addEventListener("keydown", (e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); minimizar(); } });

  // ---- Redimensionado ----
  let arrastre = null;
  asa.addEventListener("pointerdown", (e) => { arrastre = { x: e.clientX, y: e.clientY, w: tam.w, h: tam.h }; asa.setPointerCapture(e.pointerId); e.preventDefault(); });
  asa.addEventListener("pointermove", (e) => { if (!arrastre) return; tam.w = arrastre.w + (arrastre.x - e.clientX); tam.h = arrastre.h + (arrastre.y - e.clientY); tamAplicar(); });
  const finArrastre = () => { if (arrastre) { arrastre = null; guardarTam(); } };
  asa.addEventListener("pointerup", finArrastre); asa.addEventListener("pointercancel", finArrastre);
  asa.addEventListener("keydown", (e) => {
    const d = { ArrowLeft: [24, 0], ArrowRight: [-24, 0], ArrowUp: [0, 24], ArrowDown: [0, -24] }[e.key];
    if (!d) return; e.preventDefault(); e.stopPropagation(); tam.w += d[0]; tam.h += d[1]; tamAplicar(); guardarTam();
  });
  window.addEventListener("resize", tamAplicar);

  // ---- Mensajes ----
  function vaciarMensajes() { lista.replaceChildren(vacio); }
  const esUsuario = (m) => /^(user|usuario)$/.test(String(m.rol ?? m.role ?? ""));
  function pegarAlFinal() { const cerca = lista.scrollHeight - lista.scrollTop - lista.clientHeight < 80; if (cerca) lista.scrollTop = lista.scrollHeight; }
  function nodoMensaje(rol, contenido, estadoMsg) {
    const art = el("article", { class: `nxc-msg nxc-msg--${rol}${estadoMsg ? ` is-${estadoMsg}` : ""}` });
    art.append(el("p", { class: "nxc-oculto", texto: rol === "user" ? "Tú dijiste:" : "El asistente dijo:" }));
    const t = el("div", { class: "nxc-msg__texto" }); t.textContent = contenido; art.append(t);
    if (estadoMsg === "generando") art.setAttribute("aria-busy", "true");
    return art;
  }
  function enlaceBorrador(conv, bid, descripcion) {
    const d = el("div", { class: "nxc-borrador" });
    d.append(el("strong", { texto: "Borrador propuesto" }));
    if (descripcion) d.append(el("p", { class: "nxc-borrador__t", texto: descripcion }));
    d.append(el("a", { class: "nxc-borrador__a", href: `/creacion-prompts/${encodeURIComponent(conv)}#borrador-${encodeURIComponent(bid)}`, texto: "Revisar y confirmar en el chat completo" }));
    d.append(el("p", { class: "nxc-pequeno", texto: "No se envía nada sin que lo confirmes allí." }));
    return d;
  }
  function pintarConversacion(c) {
    vacio.remove();
    const nodos = [];
    for (const m of c.mensajes || []) {
      const rol = esUsuario(m) ? "user" : "assistant";
      const art = nodoMensaje(rol, String(m.texto ?? ""), m.estado && m.estado !== "completo" ? m.estado : "");
      if (m.estado === "incompleto") art.append(el("p", { class: "nxc-pequeno", role: "note", texto: "Respuesta interrumpida. Lo escrito se conservó." }));
      for (const a of m.adjuntos || []) art.append(el("p", { class: "nxc-pequeno nxc-adj-linea", texto: `Adjunto: ${a.nombre} (${ETIQ[a.tipo] || "ARCH"}, ${tamano(a.bytes || 0)})` }));
      for (const b of m.borradores || []) art.append(enlaceBorrador(c.id, b.id ?? "", String(b.titulo ?? b.resumen ?? b.destino ?? "").slice(0, 160)));
      nodos.push(art);
    }
    lista.replaceChildren(...(nodos.length ? nodos : [vacio]));
    lista.scrollTop = lista.scrollHeight;
  }

  // ---- Conversaciones ----
  async function cargarListaConversaciones() {
    try {
      const j = await api("/api/asistente/conversaciones");
      const ops = (j.conversaciones || []).map((c) => el("option", { value: c.id, texto: `${c.titulo || "Sin título"}${c.enCurso ? " · respondiendo" : ""}` }));
      selector.replaceChildren(el("option", { value: "", texto: est.conv ? "Cambiar de conversación…" : "Elige una conversación" }), ...ops);
      selector.value = est.conv && (j.conversaciones || []).some((c) => c.id === est.conv) ? est.conv : "";
    } catch { /* el estado general ya avisa si la API no está */ }
  }
  selector.addEventListener("change", () => { if (selector.value) cambiarConversacion(selector.value); });
  async function cambiarConversacion(id) {
    detenerSondeo(); if (control) control.abort();
    for (const s of subidas.values()) retirarLocal(s, true);
    est.conv = id; est.adj = []; est.esperando = false; guardar(); pintarBandeja(); vaciarMensajes(); await alAbrirConversacion();
  }
  bNueva.addEventListener("click", async () => {
    mostrarError("");
    try { const c = await api("/api/asistente/conversaciones", "POST", {}); await cambiarConversacion(c.id); cargarListaConversaciones(); texto.focus(); }
    catch (e) { mostrarError(`No se pudo crear la conversación: ${e.message}`); }
  });
  async function asegurarConversacion() {
    if (est.conv) return est.conv;
    const c = await api("/api/asistente/conversaciones", "POST", {}); est.conv = c.id; guardar(); pintarIndicadores(); return c.id;
  }

  // Recupera el estado de la conversación activa desde el servidor y, si hay una respuesta en curso, la sigue por sondeo.
  async function alAbrirConversacion() {
    pintarIndicadores();
    if (!est.conv) { vaciarMensajes(); return; }
    await refrescar();
  }
  async function refrescar() {
    if (!est.conv || envioActivo) return;
    let c;
    try { c = await api(`/api/asistente/conversaciones/${encodeURIComponent(est.conv)}`); }
    catch (e) { if (e.estado === 404) { est.conv = null; est.esperando = false; guardar(); vaciarMensajes(); pintarIndicadores(); } return; }
    enCurso = !!c.enCurso;
    if (abierto()) pintarConversacion(c);
    if (enCurso) { iniciarSondeo(); }
    else {
      const eraEsperando = est.esperando; detenerSondeo();
      if (eraEsperando) { est.esperando = false; if (!abierto()) est.nuevos = (est.nuevos | 0) + 1; guardar(); }
    }
    pintarIndicadores(); ajustarEntrada();
  }
  function iniciarSondeo() { if (sondeo) return; sondeo = setInterval(refrescar, 1200); }
  function detenerSondeo() { if (sondeo) { clearInterval(sondeo); sondeo = null; } enCurso = false; }

  // ---- Envío (SSE) ----
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (control || bEnviar.disabled) return;
    const t = texto.value.trim();
    const adj = [...subidas.values()].filter((s) => s.id && s.estado !== "error").map((s) => s.id);
    if (!t) { mostrarError("Escribe un mensaje."); return; }
    mostrarError("");
    let conv;
    try { conv = await asegurarConversacion(); } catch (e) { mostrarError(`No se pudo abrir la conversación: ${e.message}`); return; }
    vacio.remove();
    lista.append(nodoMensaje("user", t, ""));
    for (const s of subidas.values()) if (s.id && s.estado !== "error") lista.lastChild.append(el("p", { class: "nxc-pequeno nxc-adj-linea", texto: `Adjunto: ${s.f.name} (${ETIQ[s.tipo] || "ARCH"}, ${tamano(s.f.size)})` }));
    texto.value = ""; est.borrador = ""; est.esperando = true; est.adj = []; guardar();
    for (const s of [...subidas.values()]) { if (s.url) URL.revokeObjectURL(s.url); } subidas.clear(); pintarBandeja();
    control = new AbortController(); envioActivo = true; bParar.hidden = false; pintarIndicadores(); ajustarEntrada();
    let asist = null, textoNodo = null, terminado = false;
    const contexto = { pantalla, ruta: location.pathname };
    const manejar = (e) => {
      if (e.tipo === "inicio") { asist = nodoMensaje("assistant", "", "generando"); textoNodo = asist.querySelector(".nxc-msg__texto"); lista.append(asist); }
      else if (e.tipo === "texto") { if (!asist) { asist = nodoMensaje("assistant", "", "generando"); textoNodo = asist.querySelector(".nxc-msg__texto"); lista.append(asist); } textoNodo.textContent += e.delta ?? ""; }
      else if (e.tipo === "herramienta" && asist) { asist.insertBefore(el("p", { class: "nxc-pequeno", texto: e.ok === false ? `Falló ${e.nombre}` : `Consultó ${e.nombre}` }), textoNodo); }
      else if (e.tipo === "aviso") { asist ??= (() => { const a = nodoMensaje("assistant", "", "generando"); textoNodo = a.querySelector(".nxc-msg__texto"); lista.append(a); return a; })(); asist.append(el("p", { class: "nxc-pequeno", role: "note", texto: String(e.mensaje ?? "") })); }
      else if (e.tipo === "esperando-recursos") { // «Esperando recursos…»: hay una generación en curso; el asistente no la interrumpe
        asist ??= (() => { const a = nodoMensaje("assistant", "", "generando"); textoNodo = a.querySelector(".nxc-msg__texto"); lista.append(a); return a; })();
        asist.querySelectorAll("[data-espera]").forEach((n) => n.remove());
        asist.insertBefore(el("p", { class: "nxc-pequeno", role: "status", "data-espera": "1", texto: String(e.mensaje ?? "Esperando recursos…") }), textoNodo);
      }
      else if (e.tipo === "error") mostrarError(String(e.mensaje ?? "Error del asistente."));
      else if (e.tipo === "borrador-vista") {
        let desc = ""; let bid = e.id;
        try { const doc = new DOMParser().parseFromString(String(e.html ?? ""), "text/html"); desc = (doc.querySelector(".pr-borrador")?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 160); } catch { /* sin vista previa */ }
        (asist ?? lista).append(enlaceBorrador(conv, String(bid ?? ""), desc));
      }
      else if (e.tipo === "fin") { terminado = true; if (asist) { asist.classList.remove("is-generando"); asist.removeAttribute("aria-busy"); } }
      pegarAlFinal();
    };
    try {
      const r = await fetch(`/api/prompts/${encodeURIComponent(conv)}/turno`, { method: "POST", credentials: "same-origin", signal: control.signal, headers: { "content-type": "application/json", "x-csrf": csrf }, body: JSON.stringify({ texto: t, ...(adj.length ? { adjuntos: adj } : {}), contexto }) });
      if (!r.ok) { const j = await r.json().catch(() => ({})); mostrarError(j.error || `Error ${r.status}`); texto.value = t; est.esperando = false; est.borrador = t; guardar(); lista.lastChild?.remove?.(); }
      else {
        const lector = r.body.getReader(), dec = new TextDecoder(); let buf = "";
        for (;;) {
          const { done, value } = await lector.read(); if (done) break;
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
      if (!(e && e.name === "AbortError")) { mostrarError("Se perdió la conexión con el laboratorio. Al volver se recupera lo guardado."); }
    } finally {
      const seguia = !abierto();
      envioActivo = false; control = null; bParar.hidden = true;
      if (terminado || est.esperando) { if (terminado) { est.esperando = false; if (seguia) est.nuevos = (est.nuevos | 0) + 1; guardar(); } }
      pintarIndicadores(); ajustarEntrada();
      if (terminado) { await refrescar(); cargarListaConversaciones(); }
      else if (est.esperando) { await refrescar(); }
      if (abierto()) texto.focus();
    }
  });
  // «Detener»: cancelación EXPLÍCITA en el servidor (POST /api/prompts/:id/cancelar). Cerrar la conexión no cancela el turno (sigue en el servidor),
  // así que NO se aborta la lectura: el servidor emite «fin» (incompleto, cancelado) y el flujo termina solo; lo escrito hasta ahora se conserva.
  bParar.addEventListener("click", async () => {
    if (!est.conv || bParar.disabled) return;
    bParar.disabled = true; mostrarError("");
    try {
      const j = await api(`/api/prompts/${encodeURIComponent(est.conv)}/cancelar`, "POST", {});
      const previo = { t: aviso.textContent, h: aviso.hidden };
      aviso.textContent = j.cancelado ? "Se pidió detener la respuesta. Lo escrito hasta ahora se conserva." : "No había ninguna respuesta en curso que detener.";
      aviso.hidden = false; setTimeout(() => { aviso.textContent = previo.t; aviso.hidden = previo.h; }, 4000);
      if (!control) await refrescar(); // la respuesta venía de otra pantalla: se recupera el estado final desde el servidor
    } catch (e) { mostrarError(`No se pudo detener la respuesta: ${e.message}`); bParar.disabled = false; }
  });
  texto.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
  texto.addEventListener("input", () => { est.borrador = texto.value; guardar(); });

  // ---- Adjuntos ----
  function limites() { return (capac && capac.limites) || { maxAdjuntos: 5, maxBytes: 20 * 1048576, porTipo: {} }; }
  function pintarBandeja() {
    bandeja.replaceChildren(...[...subidas.values()].map((s) => {
      const li = el("li", { class: `nxc-adj is-${s.estado}` });
      const vista = el("span", { class: "nxc-adj__vista", "aria-hidden": "true" });
      if (s.tipo === "imagen" && s.url) { const im = el("img", { alt: "", src: s.url }); vista.append(im); } else vista.textContent = ETIQ[s.tipo] || "ARCH";
      const nombre = el("span", { class: "nxc-adj__nombre", texto: s.f.name, title: s.f.name });
      const estadoTxt = s.estado === "subiendo" ? `Subiendo ${Math.round(s.progreso * 100)}%` : s.estado === "recibido" || s.estado === "procesando" ? `Procesando${s.proc ? ` ${Math.round(s.proc * 100)}%` : "…"}` : s.estado === "listo" ? "Listo" : s.estado === "no-disponible" ? `No se puede analizar: ${s.motivo || "herramienta local ausente"}` : `Error: ${s.motivo || "no se pudo adjuntar"}`;
      const meta = el("span", { class: "nxc-adj__meta", texto: `${s.formato || ETIQ[s.tipo] || "archivo"} · ${tamano(s.f.size)} · ${estadoTxt}` });
      const barra = el("progress", { class: "nxc-adj__barra", max: "1", value: String(s.estado === "subiendo" ? s.progreso : s.estado === "listo" ? 1 : s.proc || 0), "aria-label": `Progreso de ${s.f.name}` });
      if (s.estado === "listo" || s.estado === "error" || s.estado === "no-disponible") barra.hidden = true;
      const quitar = el("button", { type: "button", class: "nxc-adj__quitar", "aria-label": `Retirar ${s.f.name}`, title: "Retirar", onclick: () => retirarLocal(s, true) }); quitar.append(svg(ICONO.x));
      li.append(vista, el("span", { class: "nxc-adj__datos" }, nombre, meta, barra), quitar);
      return li;
    }));
    bandeja.hidden = subidas.size === 0;
    est.adj = [...subidas.values()].filter((s) => s.id && s.estado !== "error").map((s) => ({ id: s.id, nombre: s.f.name, size: s.f.size, tipo: s.tipo, formato: s.formato }));
    guardar(); ajustarEntrada();
  }
  function retirarLocal(s, avisar) {
    if (s.xhr) { try { s.xhr.abort(); } catch { /* ya terminó */ } }
    if (s.temporizador) clearTimeout(s.temporizador);
    s.cancelado = true;
    if (s.url) URL.revokeObjectURL(s.url);
    subidas.delete(s.clave);
    if (s.id && avisar) api(`/api/asistente/adjuntos/${encodeURIComponent(s.id)}/retirar`, "POST", {}).catch(() => { /* ya enviado o retirado */ });
    if (avisar) pintarBandeja();
  }
  function sondearAdjunto(s) {
    if (s.cancelado || !s.id) return;
    api(`/api/asistente/adjuntos/${encodeURIComponent(s.id)}`).then((j) => {
      if (s.cancelado) return;
      s.estado = j.estado; s.proc = j.progreso; s.formato = j.formato || s.formato; s.motivo = j.motivo; pintarBandeja();
      if (j.estado === "recibido" || j.estado === "procesando") s.temporizador = setTimeout(() => sondearAdjunto(s), 900);
    }).catch((e) => { if (s.cancelado) return; if (e.estado === 404) { subidas.delete(s.clave); pintarBandeja(); } else s.temporizador = setTimeout(() => sondearAdjunto(s), 2000); });
  }
  let contador = 0;
  async function anadir(archivos) {
    mostrarError("");
    const lim = limites();
    let conv;
    try { conv = await asegurarConversacion(); } catch (e) { mostrarError(`No se pudo abrir la conversación: ${e.message}`); return; }
    for (const f of archivos) {
      const tipo = adivinarTipo(f);
      if (subidas.size >= (lim.maxAdjuntos || 5)) { mostrarError(`Máximo ${lim.maxAdjuntos || 5} adjuntos por mensaje.`); break; }
      const tope = Math.min(lim.maxBytes || Infinity, (lim.porTipo && lim.porTipo[tipo]) || Infinity);
      if (f.size > tope) { mostrarError(`«${f.name}» pesa ${tamano(f.size)} y el máximo es ${tamano(tope)}.`); continue; }
      if (f.size === 0) { mostrarError(`«${f.name}» está vacío.`); continue; }
      const s = { clave: `l${++contador}`, f, tipo, estado: "subiendo", progreso: 0, id: null, url: tipo === "imagen" ? URL.createObjectURL(f) : null };
      subidas.set(s.clave, s); pintarBandeja();
      const xhr = new XMLHttpRequest(); s.xhr = xhr;
      xhr.open("POST", `/api/asistente/adjuntos?conversacion=${encodeURIComponent(conv)}`);
      xhr.withCredentials = true;
      xhr.setRequestHeader("x-csrf", csrf); xhr.setRequestHeader("x-nombre", encodeURIComponent(f.name)); xhr.setRequestHeader("content-type", f.type || "application/octet-stream");
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) { s.progreso = e.loaded / e.total; pintarBandeja(); } };
      xhr.onload = () => {
        let j = {}; try { j = JSON.parse(xhr.responseText); } catch { /* sin JSON */ }
        if (xhr.status >= 200 && xhr.status < 300 && j.id) { s.id = j.id; s.estado = j.estado || "recibido"; s.formato = j.formato; s.progreso = 1; pintarBandeja(); sondearAdjunto(s); }
        else { s.estado = "error"; s.motivo = j.error || (xhr.status === 413 ? "supera el tamaño máximo" : xhr.status === 415 ? "formato no admitido" : `HTTP ${xhr.status}`); pintarBandeja(); }
      };
      xhr.onerror = () => { s.estado = "error"; s.motivo = "se perdió la conexión"; pintarBandeja(); };
      xhr.send(f);
    }
  }
  bAdj.addEventListener("click", () => entrada.click());
  entrada.addEventListener("change", () => { const fs = [...(entrada.files || [])]; entrada.value = ""; if (fs.length) anadir(fs); });
  texto.addEventListener("paste", (e) => {
    const fs = [...(e.clipboardData?.files || [])];
    if (fs.length) { e.preventDefault(); anadir(fs.map((f) => (f.name && f.name !== "image.png" ? f : new File([f], `captura-${Date.now()}.${(f.type.split("/")[1] || "png").replace("jpeg", "jpg")}`, { type: f.type })))); }
  });
  let niv = 0;
  const conArchivos = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  panel.addEventListener("dragenter", (e) => { if (!conArchivos(e)) return; e.preventDefault(); niv++; soltar.hidden = false; });
  panel.addEventListener("dragover", (e) => { if (conArchivos(e)) e.preventDefault(); });
  panel.addEventListener("dragleave", () => { niv = Math.max(0, niv - 1); if (!niv) soltar.hidden = true; });
  panel.addEventListener("drop", (e) => { if (!conArchivos(e)) return; e.preventDefault(); niv = 0; soltar.hidden = true; if (!texto.disabled) anadir([...e.dataTransfer.files]); });

  // ---- Arranque ----
  texto.value = est.borrador || "";
  for (const a of est.adj || []) { // adjuntos pendientes de la página anterior: se reconsultan (sin miniatura local)
    const s = { clave: `l${++contador}`, f: { name: a.nombre, size: a.size || 0 }, tipo: a.tipo, formato: a.formato, estado: "recibido", progreso: 1, id: a.id, url: null };
    subidas.set(s.clave, s); sondearAdjunto(s);
  }
  pintarBandeja();
  async function arrancar() {
    try {
      capac = await api("/api/asistente/estado");
      if (!capac.disponible) { aviso.textContent = `El asistente no está disponible: ${capac.motivo || "sin motivo informado"}. No se simulan respuestas.`; aviso.hidden = false; }
      else if (capac.vision === false || (capac.documentos && Object.values(capac.documentos).some((v) => !v))) { aviso.textContent = `Capacidades limitadas: ${capac.vision === false ? "sin análisis de imágenes; " : ""}${capac.documentos ? Object.entries(capac.documentos).filter(([, v]) => !v).map(([k]) => k.toUpperCase()).join(", ") + (Object.values(capac.documentos).some((v) => !v) ? " sin lectura" : "") : ""}.`.replace(/; \./, "."); aviso.hidden = false; }
    } catch (e) { capac = { disponible: false }; aviso.textContent = `No se pudo consultar el estado del asistente: ${e.message}. No se simulan respuestas.`; aviso.hidden = false; }
    tamAplicar(); pintarIndicadores(); ajustarEntrada();
    if (est.abierto) { panel.hidden = false; pintarIndicadores(); cargarListaConversaciones(); }
    await alAbrirConversacion();
  }
  arrancar();
})();
