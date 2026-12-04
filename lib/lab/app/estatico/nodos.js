// Nexusjutsu · laboratorio — editor visual de nodos (lienzo) de «Automatización» de Motion Graphics.
// Mejora progresiva: sin JavaScript sigue la lista de nodos y los formularios de edición del servidor. Aquí NO hay librerías.
// La validación de este archivo es solo AYUDA al usuario; el servidor (POST /api/motion/flujos/:id/grafo) valida de nuevo y manda.
// Datos: <script type="application/json" id="nd-datos"> (catálogo de tipos, compatibilidad de puertos, grafo, versión, estado por nodo).
// Todo texto del usuario se pinta con textContent (nunca innerHTML).
(() => {
  "use strict";
  const raiz = document.getElementById("nd-editor");
  const fuente = document.getElementById("nd-datos");
  if (!raiz || !fuente) return;
  let D;
  try { D = JSON.parse(fuente.textContent || ""); } catch { raiz.hidden = false; raiz.textContent = "No se pudieron leer los datos del editor; usa la lista de nodos."; return; }
  const csrf = document.querySelector('meta[name="nx-csrf"]')?.content ?? "";
  const ANCHO_NODO = 210;
  const CAT = new Map(D.catalogo.map((t) => [t.id, t]));
  const ETIQUETA_ESTADO = { ejecutado: "Ejecutado", "pendiente-motor": "Pendiente de motor", error: "Error", bloqueado: "Bloqueado", listo: "Listo", "en-curso": "En curso", contexto: "Contexto", omitido: "Omitido" };

  // ---- estado ----
  let G = { nombre: D.nombre, nodos: JSON.parse(JSON.stringify(D.nodos)), conexiones: JSON.parse(JSON.stringify(D.conexiones)) };
  let version = D.version;
  let estados = D.estado?.nodos ?? {};
  let trabajo = D.estado?.trabajo ?? null;
  let sucio = false, sel = null, armado = null, ocupado = false;
  let vista = { x: 24, y: 24, k: 1 };
  let probNodos = {}, probCables = {};   // id de nodo -> [{gravedad, mensaje, transitorio}] ; índice de conexión -> true
  const historial = [];
  const nodosEl = new Map();

  // ---- utilidades DOM ----
  function h(tag, attrs, ...hijos) {
    const e = document.createElementNS(attrs?.svg ? "http://www.w3.org/2000/svg" : "http://www.w3.org/1999/xhtml", tag);
    for (const [k, v] of Object.entries(attrs ?? {})) {
      if (k === "svg" || v === false || v == null) continue;
      if (k === "clase") e.setAttribute("class", v);
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? "" : String(v));
    }
    for (const c of hijos.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
    return e;
  }
  const def = (n) => CAT.get(n.tipo);
  const nodo = (id) => G.nodos.find((n) => n.id === id);
  const serializar = () => JSON.stringify({ nombre: G.nombre, nodos: G.nodos, conexiones: G.conexiones });
  const restaurar = (txt) => { const o = JSON.parse(txt); G.nombre = o.nombre; G.nodos = o.nodos; G.conexiones = o.conexiones; };
  const copia = (o) => JSON.parse(JSON.stringify(o));

  // ---- esqueleto ----
  raiz.textContent = "";
  raiz.hidden = false;
  const estadoEl = h("p", { clase: "nd-estado-global nx-pequeno", role: "status", "aria-live": "polite", id: "nd-estado-global" });
  const btn = (texto, alClic, o = {}) => h("button", { type: "button", clase: `nx-boton ${o.clase ?? ""}`, onclick: alClic, id: o.id, "aria-label": o.aria }, texto);
  const bDeshacer = btn("Deshacer", () => deshacer(), { id: "nd-deshacer" });
  const bGuardar = btn("Guardar", () => guardar(), { clase: "nx-boton--primario", id: "nd-guardar" });
  const bEjecutar = btn("Ejecutar", () => ejecutar(), { id: "nd-ejecutar" });
  const barra = h("div", { clase: "nd-barra", role: "toolbar", "aria-label": "Acciones del editor" },
    bGuardar, bEjecutar, bDeshacer,
    btn("−", () => zoom(1 / 1.2), { aria: "Alejar", id: "nd-alejar" }), btn("+", () => zoom(1.2), { aria: "Acercar", id: "nd-acercar" }), btn("Ajustar", () => ajustar(), { id: "nd-ajustar" }));
  const paleta = h("div", { clase: "nd-paleta", role: "group", "aria-label": "Añadir nodo" },
    h("span", { clase: "nx-pequeno" }, "Añadir nodo:"),
    D.catalogo.map((t) => h("button", { type: "button", clase: "nd-chip", "data-tipo": t.id, title: t.descripcion, onclick: () => anadir(t.id) }, `+ ${t.etiqueta}`)));
  const svg = h("svg", { svg: true, clase: "nd-cables", "aria-hidden": "false" });
  const temp = h("path", { svg: true, clase: "nd-temp", d: "", hidden: true });
  svg.append(temp);
  const mundo = h("div", { clase: "nd-mundo" }, svg);
  const lienzo = h("div", { clase: "nd-lienzo", id: "nd-lienzo", role: "group", "aria-label": "Lienzo de nodos. Arrastra para mover; usa el panel para conectar con el teclado." }, mundo);
  const panel = h("aside", { clase: "nd-panel", "aria-label": "Propiedades" });
  raiz.append(
    h("p", { clase: "nx-pequeno" }, "Arrastra desde el círculo de una salida (derecha) hasta una entrada (izquierda). Con teclado o pantalla táctil: elige un nodo y usa «Conectar con menú» del panel. Los cambios no se guardan hasta pulsar «Guardar»."),
    barra, estadoEl, paleta, h("div", { clase: "nd-cuerpo" }, lienzo, panel));

  function decir(texto, tipo = "info", extra) {
    estadoEl.textContent = texto;
    estadoEl.className = `nd-estado-global nx-pequeno nd-estado-global--${tipo}`;
    if (extra) estadoEl.append(" ", extra);
  }

  // ---- historial (deshacer básico) ----
  function empujar(antes) { historial.push(antes); if (historial.length > 60) historial.shift(); actualizarBotones(); }
  function deshacer() {
    const antes = historial.pop();
    if (antes === undefined) return;
    restaurar(antes);
    sucio = true; estados = {}; limpiarProblemas(false);
    if (sel?.tipo === "nodo" && !nodo(sel.id)) sel = null;
    if (sel?.tipo === "cable" && !G.conexiones[sel.i]) sel = null;
    armado = null;
    renderTodo(); decir("Cambio deshecho.");
  }
  /** Aplica un cambio al grafo con historial y limpia estados/errores desactualizados. */
  function mutar(fn) {
    const antes = serializar();
    fn();
    empujar(antes);
    sucio = true; estados = {}; limpiarProblemas(false);
    actualizarBotones();
  }
  function limpiarProblemas(todo) {
    if (todo) { probNodos = {}; probCables = {}; return; }
    for (const k of Object.keys(probNodos)) { probNodos[k] = probNodos[k].filter((p) => !p.transitorio); if (!probNodos[k].length) delete probNodos[k]; }
  }
  function actualizarBotones() {
    bDeshacer.disabled = historial.length === 0;
    bGuardar.disabled = ocupado;
    bEjecutar.disabled = ocupado;
    raiz.classList.toggle("nd-sucio", sucio);
  }

  // ---- reglas del cliente (espejo de las del servidor; el servidor manda) ----
  const compatibles = (s, e) => (D.compat[s] ?? []).includes(e);
  function alcanza(origen, destino) {
    const visto = new Set(), pila = [origen];
    while (pila.length) {
      const a = pila.pop();
      if (a === destino) return true;
      if (visto.has(a)) continue;
      visto.add(a);
      for (const c of G.conexiones) if (c.desde === a) pila.push(c.hasta);
    }
    return false;
  }
  function errorConexion(desde, ps, hasta, pe) {
    const a = nodo(desde), b = nodo(hasta);
    if (!a || !b) return "El nodo no existe.";
    if (a.id === b.id) return "Un nodo no puede conectarse consigo mismo.";
    const so = def(a).salidas.find((p) => p.id === ps), en = def(b).entradas.find((p) => p.id === pe);
    if (!so || !en) return "Ese puerto no existe.";
    if (!compatibles(so.tipo, en.tipo)) return `No se puede conectar «${so.etiqueta}» (${so.tipo}) con «${en.etiqueta}» (${en.tipo}): los tipos no son compatibles.`;
    if (G.conexiones.some((c) => c.hasta === hasta && c.puertoEntrada === pe)) return `La entrada «${en.etiqueta}» de «${b.id}» ya está conectada; quita antes esa conexión.`;
    if (G.conexiones.length >= D.limites.conexiones) return `Un flujo admite como máximo ${D.limites.conexiones} conexiones.`;
    if (alcanza(b.id, a.id)) return "Esa conexión crearía un ciclo; el flujo debe avanzar siempre hacia delante.";
    return null;
  }
  function conectar(desde, ps, hasta, pe) {
    limpiarProblemas(false);
    const err = errorConexion(desde, ps, hasta, pe);
    if (err) {
      probNodos[hasta] = [{ gravedad: "error", mensaje: err, transitorio: true }];
      decir(`No se pudo conectar: ${err}`, "error");
      renderNodos(); renderCables();
      return false;
    }
    mutar(() => G.conexiones.push({ desde, puertoSalida: ps, hasta, puertoEntrada: pe }));
    armado = null;
    renderTodo();
    decir(`Conectado «${desde}» → «${hasta}».`, "ok");
    return true;
  }
  function incompletos(n) {
    const d = def(n), faltas = [];
    for (const p of d.entradas) if (p.requerido && !G.conexiones.some((c) => c.hasta === n.id && c.puertoEntrada === p.id)) faltas.push(`Falta conectar: ${p.etiqueta}`);
    for (const p of d.parametros) { const v = n.parametros[p.id]; if (p.requerido && (v === undefined || v === "" || (typeof v === "string" && v.trim() === ""))) faltas.push(`Falta: ${p.etiqueta}`); }
    return faltas;
  }

  // ---- operaciones ----
  function idNuevo(tipo) {
    let i = 1, id = tipo;
    while (nodo(id)) { i++; id = `${tipo.slice(0, 36)}-${i}`; }
    return id;
  }
  function anadir(tipo) {
    if (G.nodos.length >= D.limites.nodos) { decir(`Un flujo admite como máximo ${D.limites.nodos} nodos.`, "error"); return; }
    const n = G.nodos.length;
    const nuevo = { id: idNuevo(tipo), tipo, x: 40 + (n % 3) * 260, y: 40 + Math.floor(n / 3) * 230, parametros: {} };
    for (const p of CAT.get(tipo).parametros) if (p.porDefecto !== undefined && p.tipo !== "texto") nuevo.parametros[p.id] = p.porDefecto;
    mutar(() => G.nodos.push(nuevo));
    sel = { tipo: "nodo", id: nuevo.id };
    renderTodo();
    nodosEl.get(nuevo.id)?.focus({ preventScroll: true });
    decir(`Nodo «${nuevo.id}» añadido.`, "ok");
  }
  function borrarNodo(id) {
    mutar(() => { G.nodos = G.nodos.filter((n) => n.id !== id); G.conexiones = G.conexiones.filter((c) => c.desde !== id && c.hasta !== id); });
    sel = null; armado = null; renderTodo(); decir(`Nodo «${id}» borrado con sus conexiones.`, "ok");
    lienzo.focus({ preventScroll: true });
  }
  function borrarCable(i) {
    const c = G.conexiones[i];
    if (!c) return;
    mutar(() => G.conexiones.splice(i, 1));
    sel = null; renderTodo(); decir(`Conexión «${c.desde}» → «${c.hasta}» borrada.`, "ok");
  }

  // ---- vista (zoom / desplazamiento) ----
  function aplicarVista() { mundo.style.transform = `translate(${vista.x}px, ${vista.y}px) scale(${vista.k})`; }
  function zoom(f, cx, cy) {
    const r = lienzo.getBoundingClientRect();
    const px = cx ?? r.width / 2, py = cy ?? r.height / 2;
    const k = Math.min(2, Math.max(0.4, vista.k * f));
    vista.x = px - ((px - vista.x) / vista.k) * k; vista.y = py - ((py - vista.y) / vista.k) * k; vista.k = k;
    aplicarVista(); renderCables();
  }
  function ajustar() {
    if (!G.nodos.length) { vista = { x: 24, y: 24, k: 1 }; aplicarVista(); return; }
    const r = lienzo.getBoundingClientRect();
    const xs = G.nodos.map((n) => n.x), ys = G.nodos.map((n) => n.y);
    const w = Math.max(...xs) + ANCHO_NODO + 40 - Math.min(...xs), hh = Math.max(...ys) + 220 - Math.min(...ys);
    const k = Math.min(1, Math.max(0.4, Math.min(r.width / w, r.height / hh)));
    vista = { k, x: 20 - Math.min(...xs) * k, y: 20 - Math.min(...ys) * k };
    aplicarVista(); renderCables();
  }

  // ---- render ----
  function renderTodo() { renderNodos(); renderCables(); renderPanel(); actualizarBotones(); aplicarVista(); }

  function elPuerto(n, p, dir) {
    const conectado = dir === "in" ? G.conexiones.some((c) => c.hasta === n.id && c.puertoEntrada === p.id) : G.conexiones.some((c) => c.desde === n.id && c.puertoSalida === p.id);
    const falta = dir === "in" && p.requerido && !conectado;
    const nombre = `${dir === "in" ? "Entrada" : "Salida"} ${p.etiqueta}, tipo ${p.tipo}${dir === "in" ? (p.requerido ? ", obligatoria" : ", opcional") : ""}${conectado ? ", conectada" : falta ? ", sin conectar" : ""}`;
    const esArmado = armado && armado.nodo === n.id && armado.dir === dir && armado.puerto === p.id;
    return h("button", {
      type: "button", clase: `nd-puerto nd-puerto--${dir}${conectado ? " nd-conectado" : ""}${falta ? " nd-falta" : ""}${esArmado ? " nd-armado" : ""}`,
      "data-nodo": n.id, "data-dir": dir, "data-puerto": p.id, "data-tipo": p.tipo, "aria-label": nombre, "aria-pressed": esArmado ? "true" : "false",
      onclick: (e) => { if (e.detail === 0) clicPuerto(n.id, dir, p.id); },
    }, h("i", { clase: "nd-pt", "aria-hidden": "true" }), h("span", { clase: "nd-pn" }, p.etiqueta, h("small", {}, ` ${p.tipo}${p.requerido ? " *" : ""}`)));
  }
  function elNodo(n) {
    const d = def(n);
    const est = estados[n.id];
    const errores = (probNodos[n.id] ?? []).map((p) => h("p", { clase: `nd-msg nd-msg--${p.gravedad}`, role: p.gravedad === "error" ? "alert" : null }, p.mensaje));
    const faltas = incompletos(n).map((t) => h("p", { clase: "nd-msg nd-msg--incompleto" }, t));
    return h("div", {
      clase: `nd-nodo${sel?.tipo === "nodo" && sel.id === n.id ? " nd-sel" : ""}${probNodos[n.id]?.some((p) => p.gravedad === "error") ? " nd-con-error" : ""}${est ? ` nd-est-${est.estado}` : ""}`,
      "data-id": n.id, tabindex: "0", role: "group", "aria-label": `Nodo ${d.etiqueta}, identificador ${n.id}${est ? `, estado ${ETIQUETA_ESTADO[est.estado] ?? est.estado}` : ""}`,
      style: `left:${n.x}px;top:${n.y}px;width:${ANCHO_NODO}px`,
    },
    h("div", { clase: "nd-cab" }, h("span", { clase: "nd-tit" }, d.etiqueta), h("span", { clase: "nd-id" }, n.id),
      h("button", { type: "button", clase: "nd-x", "aria-label": `Borrar nodo ${n.id}`, title: "Borrar nodo", onclick: () => borrarNodo(n.id) }, "×")),
    h("div", { clase: "nd-puertos" },
      h("div", { clase: "nd-col" }, d.entradas.map((p) => elPuerto(n, p, "in"))),
      h("div", { clase: "nd-col nd-col--sal" }, d.salidas.map((p) => elPuerto(n, p, "out")))),
    est ? h("p", { clase: `nd-badge nd-badge--${est.estado}`, title: est.detalle }, ETIQUETA_ESTADO[est.estado] ?? est.estado) : null,
    errores, faltas);
  }
  function renderNodos() {
    const enfocado = document.activeElement?.closest?.(".nd-nodo")?.dataset.id;
    for (const e of nodosEl.values()) e.remove();
    nodosEl.clear();
    for (const n of G.nodos) { const e = elNodo(n); nodosEl.set(n.id, e); mundo.append(e); }
    if (enfocado && nodosEl.has(enfocado) && !panel.contains(document.activeElement)) nodosEl.get(enfocado).focus({ preventScroll: true });
  }
  function posPuerto(id, dir, puerto) {
    const pt = nodosEl.get(id)?.querySelector(`.nd-puerto[data-dir="${dir}"][data-puerto="${CSS.escape(puerto)}"] .nd-pt`);
    if (!pt) return null;
    const r = pt.getBoundingClientRect(), m = mundo.getBoundingClientRect();
    return { x: (r.left + r.width / 2 - m.left) / vista.k, y: (r.top + r.height / 2 - m.top) / vista.k };
  }
  const curva = (a, b) => { const dx = Math.max(40, Math.abs(b.x - a.x) / 2); return `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`; };
  function renderCables() {
    for (const e of [...svg.querySelectorAll(".nd-cable")]) e.remove();
    G.conexiones.forEach((c, i) => {
      const a = posPuerto(c.desde, "out", c.puertoSalida), b = posPuerto(c.hasta, "in", c.puertoEntrada);
      if (!a || !b) return;
      const d = curva(a, b);
      const g = h("g", { svg: true, clase: `nd-cable${sel?.tipo === "cable" && sel.i === i ? " nd-sel" : ""}${probCables[i] ? " nd-cable--error" : ""}`, "data-i": i, tabindex: "0", role: "button",
        "aria-label": `Conexión de ${c.desde} (${c.puertoSalida}) a ${c.hasta} (${c.puertoEntrada}). Pulsa Suprimir para borrarla.` },
      h("path", { svg: true, clase: "nd-hit", d }), h("path", { svg: true, clase: "nd-vis", d }));
      g.addEventListener("keydown", (e) => { if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); borrarCable(i); } });
      g.addEventListener("focus", () => { if (!(sel?.tipo === "cable" && sel.i === i)) { sel = { tipo: "cable", i }; marcarSeleccion(); renderPanel(); } });
      svg.append(g);
    });
  }
  function marcarSeleccion() {
    for (const [id, e] of nodosEl) e.classList.toggle("nd-sel", sel?.tipo === "nodo" && sel.id === id);
    for (const g of svg.querySelectorAll(".nd-cable")) g.classList.toggle("nd-sel", sel?.tipo === "cable" && Number(g.dataset.i) === sel.i);
  }
  function seleccionar(s) {
    sel = s; marcarSeleccion(); renderPanel();
  }

  // ---- panel de propiedades ----
  function campoParametro(n, p) {
    const id = `nd-p-${n.id}-${p.id}`;
    const v = n.parametros[p.id];
    let control;
    if (p.tipo === "opcion") control = h("select", { id, "data-param": p.id }, h("option", { value: "" }, "— por defecto —"), p.opciones.map((o) => h("option", { value: o, selected: v === o }, o)));
    else if (p.tipo === "booleano") control = h("input", { id, type: "checkbox", "data-param": p.id, checked: v === true });
    else if (p.tipo === "numero") control = h("input", { id, type: "number", "data-param": p.id, min: p.min, max: p.maxNumero, step: "any", value: v ?? "" });
    else if ((p.max ?? 4000) > 300) control = h("textarea", { id, "data-param": p.id, rows: "5", maxlength: p.max ?? 4000 }, typeof v === "string" ? v : "");
    else control = h("input", { id, type: "text", "data-param": p.id, maxlength: p.max ?? 4000, value: typeof v === "string" ? v : "" });
    return h("label", { for: id }, `${p.etiqueta}${p.requerido ? " *" : ""}`, control);
  }
  function fijarParametro(n, p, el) {
    let v;
    if (p.tipo === "booleano") v = el.checked;
    else if (p.tipo === "numero") v = el.value === "" ? undefined : Number(el.value);
    else v = el.value === "" ? undefined : el.value;
    if (v === undefined || (typeof v === "number" && !Number.isFinite(v))) delete n.parametros[p.id]; else n.parametros[p.id] = v;
  }
  let antesParam = null;
  function renderPanel() {
    panel.textContent = "";
    if (sel?.tipo === "cable") {
      const c = G.conexiones[sel.i];
      if (!c) { sel = null; return renderPanel(); }
      panel.append(h("h3", {}, "Conexión"), h("p", { clase: "nx-pequeno" }, `${c.desde} (${c.puertoSalida}) → ${c.hasta} (${c.puertoEntrada})`),
        btn("Borrar conexión", () => borrarCable(sel.i), { id: "nd-borrar-cable" }));
      return;
    }
    if (sel?.tipo !== "nodo" || !nodo(sel.id)) {
      panel.append(h("h3", {}, "Propiedades"), h("p", { clase: "nx-pequeno" }, "Elige un nodo (clic o Tab) para ver y editar sus parámetros, conectarlo con el menú o borrarlo."),
        h("p", { clase: "nx-pequeno" }, `Nodos: ${G.nodos.length} · conexiones: ${G.conexiones.length}${trabajo ? ` · último trabajo: ${trabajo.estado}${trabajo.desactualizado ? " (el flujo se editó después)" : ""}` : ""}.`));
      return;
    }
    const n = nodo(sel.id), d = def(n), est = estados[n.id];
    const params = d.parametros.map((p) => campoParametro(n, p));
    // Conectar con menú (alternativa accesible al arrastre).
    const sOrigen = h("select", { id: "nd-m-salida", "aria-label": "Salida de este nodo" }, d.salidas.map((p) => h("option", { value: p.id }, `${p.etiqueta} (${p.tipo})`)));
    const sDestino = h("select", { id: "nd-m-destino", "aria-label": "Nodo destino" }, G.nodos.filter((x) => x.id !== n.id).map((x) => h("option", { value: x.id }, `${def(x).etiqueta} · ${x.id}`)));
    const sEntrada = h("select", { id: "nd-m-entrada", "aria-label": "Entrada del destino" });
    const llenarEntradas = () => {
      sEntrada.textContent = "";
      const dest = nodo(sDestino.value);
      if (dest) for (const p of def(dest).entradas) sEntrada.append(h("option", { value: p.id }, `${p.etiqueta} (${p.tipo})`));
    };
    sDestino.addEventListener("change", llenarEntradas); llenarEntradas();
    const menu = d.salidas.length ? h("div", { clase: "nd-menu" }, h("h4", {}, "Conectar con menú"),
      h("label", { for: "nd-m-salida" }, "Salida", sOrigen), h("label", { for: "nd-m-destino" }, "Nodo destino", sDestino), h("label", { for: "nd-m-entrada" }, "Entrada", sEntrada),
      btn("Conectar", () => { if (sDestino.value && sEntrada.value && sOrigen.value) conectar(n.id, sOrigen.value, sDestino.value, sEntrada.value); }, { id: "nd-m-conectar" }))
      : h("p", { clase: "nx-pequeno" }, "Este nodo no tiene salidas.");
    const suyas = G.conexiones.map((c, i) => ({ c, i })).filter(({ c }) => c.desde === n.id || c.hasta === n.id);
    const lista = suyas.length ? h("ul", { clase: "nd-lista" }, suyas.map(({ c, i }) => h("li", {}, `${c.desde} (${c.puertoSalida}) → ${c.hasta} (${c.puertoEntrada}) `,
      h("button", { type: "button", clase: "nx-boton", "aria-label": `Quitar conexión de ${c.desde} a ${c.hasta}`, onclick: () => borrarCable(i) }, "Quitar")))) : h("p", { clase: "nx-pequeno" }, "Sin conexiones.");
    panel.append(...[h("h3", {}, d.etiqueta), h("p", { clase: "nx-pequeno" }, `${n.id} · ${d.descripcion}`),
      !d.ejecutable ? h("p", { clase: "nd-msg nd-msg--incompleto" }, d.motivoNoEjecutable ?? "No ejecutable en este entorno.") : null,
      est ? h("p", { clase: `nd-badge nd-badge--${est.estado}` }, `${ETIQUETA_ESTADO[est.estado] ?? est.estado}: ${est.detalle}`) : null,
      params.length ? h("div", { clase: "nd-params nx-form" }, params) : h("p", { clase: "nx-pequeno" }, "Este nodo no tiene parámetros."),
      menu, h("h4", {}, "Conexiones"), lista, btn("Borrar nodo", () => borrarNodo(n.id), { id: "nd-borrar-nodo", clase: "nx-boton--peligro" })].filter(Boolean));
  }
  panel.addEventListener("focusin", (e) => { if (e.target.matches?.("[data-param]")) antesParam = serializar(); });
  panel.addEventListener("input", (e) => {
    const el = e.target;
    if (!el.matches?.("[data-param]") || sel?.tipo !== "nodo") return;
    const n = nodo(sel.id), p = def(n).parametros.find((x) => x.id === el.dataset.param);
    if (n && p) { fijarParametro(n, p, el); sucio = true; estados = {}; actualizarBotones(); nodosEl.get(n.id)?.querySelectorAll(".nd-msg--incompleto").forEach((m) => m.remove()); }
  });
  panel.addEventListener("change", (e) => {
    if (!e.target.matches?.("[data-param]")) return;
    if (antesParam !== null && antesParam !== serializar()) empujar(antesParam);
    antesParam = null;
    renderNodos(); renderCables();
  });

  // ---- puntero: mover nodos, conectar, desplazar ----
  function arrastrar(e, alMover, alSoltar) {
    const id = e.pointerId, x0 = e.clientX, y0 = e.clientY;
    let movido = false;
    const mv = (ev) => { if (ev.pointerId !== id) return; const dx = ev.clientX - x0, dy = ev.clientY - y0; if (!movido && Math.hypot(dx, dy) < 4) return; movido = true; alMover(dx, dy, ev); };
    const fin = (ev) => { if (ev.pointerId !== id) return; window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", fin); window.removeEventListener("pointercancel", fin); alSoltar(movido, ev); };
    window.addEventListener("pointermove", mv); window.addEventListener("pointerup", fin); window.addEventListener("pointercancel", fin);
  }
  const aMundo = (ev) => { const m = mundo.getBoundingClientRect(); return { x: (ev.clientX - m.left) / vista.k, y: (ev.clientY - m.top) / vista.k }; };

  function iniciarArrastreNodo(e, el) {
    const n = nodo(el.dataset.id);
    if (!n) return;
    seleccionar({ tipo: "nodo", id: n.id });
    const antes = serializar(), x0 = n.x, y0 = n.y;
    arrastrar(e, (dx, dy) => {
      n.x = Math.round(x0 + dx / vista.k); n.y = Math.round(y0 + dy / vista.k);
      el.style.left = `${n.x}px`; el.style.top = `${n.y}px`; renderCables();
    }, (movido) => { if (movido) { empujar(antes); sucio = true; estados = {}; renderNodos(); renderCables(); renderPanel(); } });
  }
  function resolverDestino(origen, destino) {
    // `destino` es un puerto (de otro sentido) o un nodo: en un nodo se usa el primer puerto compatible y libre.
    if (destino.puerto) {
      if (destino.dir === origen.dir) return conectarError("Conecta una salida (derecha) con una entrada (izquierda).", destino.nodo);
      return origen.dir === "out" ? conectar(origen.nodo, origen.puerto, destino.nodo, destino.puerto) : conectar(destino.nodo, destino.puerto, origen.nodo, origen.puerto);
    }
    const dn = nodo(destino.nodo), on = nodo(origen.nodo);
    if (!dn || dn.id === on.id) return false;
    let ultimoError = null;
    if (origen.dir === "out") {
      for (const p of def(dn).entradas) { const err = errorConexion(on.id, origen.puerto, dn.id, p.id); if (!err) return conectar(on.id, origen.puerto, dn.id, p.id); ultimoError ??= err; }
    } else {
      for (const p of def(dn).salidas) { const err = errorConexion(dn.id, p.id, on.id, origen.puerto); if (!err) return conectar(dn.id, p.id, on.id, origen.puerto); ultimoError ??= err; }
    }
    return conectarError(ultimoError ?? "Ese nodo no tiene un puerto compatible.", dn.id);
  }
  function conectarError(msg, nodoId) {
    limpiarProblemas(false);
    probNodos[nodoId] = [{ gravedad: "error", mensaje: msg, transitorio: true }];
    decir(`No se pudo conectar: ${msg}`, "error"); renderNodos(); renderCables();
    return false;
  }
  function clicPuerto(nodoId, dir, puerto) {
    limpiarProblemas(false);
    if (armado && armado.nodo === nodoId && armado.dir === dir && armado.puerto === puerto) { armado = null; decir("Selección de puerto cancelada."); renderNodos(); renderCables(); return; }
    if (armado && armado.dir !== dir) { const o = armado; resolverDestino(o, { nodo: nodoId, dir, puerto }); return; }
    armado = { nodo: nodoId, dir, puerto };
    decir(`${dir === "out" ? "Salida" : "Entrada"} «${puerto}» de «${nodoId}» elegida. Elige ahora ${dir === "out" ? "una entrada" : "una salida"} de otro nodo (Esc cancela).`);
    renderNodos(); renderCables();
  }
  function iniciarConexion(e, elPuerto) {
    e.preventDefault();
    const origen = { nodo: elPuerto.dataset.nodo, dir: elPuerto.dataset.dir, puerto: elPuerto.dataset.puerto };
    seleccionar({ tipo: "nodo", id: origen.nodo });
    const a = posPuerto(origen.nodo, origen.dir, origen.puerto);
    let resaltado = null;
    arrastrar(e, (_dx, _dy, ev) => {
      const p = aMundo(ev);
      temp.hidden = false; temp.removeAttribute("hidden");
      temp.setAttribute("d", origen.dir === "out" ? curva(a, p) : curva(p, a));
      const bajo = document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.(".nd-puerto");
      if (resaltado && resaltado !== bajo) resaltado.classList.remove("nd-objetivo");
      resaltado = bajo && bajo.dataset.dir !== origen.dir ? bajo : null;
      resaltado?.classList.add("nd-objetivo");
    }, (movido, ev) => {
      temp.setAttribute("d", ""); temp.setAttribute("hidden", "");
      resaltado?.classList.remove("nd-objetivo");
      if (!movido) { clicPuerto(origen.nodo, origen.dir, origen.puerto); return; }
      const bajo = document.elementFromPoint(ev.clientX, ev.clientY);
      const p = bajo?.closest?.(".nd-puerto");
      const nd = bajo?.closest?.(".nd-nodo");
      limpiarProblemas(false);
      if (p) resolverDestino(origen, { nodo: p.dataset.nodo, dir: p.dataset.dir, puerto: p.dataset.puerto });
      else if (nd && lienzo.contains(nd)) resolverDestino(origen, { nodo: nd.dataset.id });
      else { decir("Conexión cancelada: suelta sobre una entrada o un nodo."); renderNodos(); renderCables(); }
    });
  }
  function iniciarPan(e) {
    const x0 = vista.x, y0 = vista.y;
    if (sel || armado) { sel = null; armado = null; renderNodos(); renderCables(); renderPanel(); }
    arrastrar(e, (dx, dy) => { vista.x = x0 + dx; vista.y = y0 + dy; aplicarVista(); }, () => {});
  }
  lienzo.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const t = e.target;
    if (t.closest?.(".nd-x")) return;
    const puerto = t.closest?.(".nd-puerto");
    if (puerto) { iniciarConexion(e, puerto); return; }
    const cable = t.closest?.(".nd-cable");
    if (cable) { seleccionar({ tipo: "cable", i: Number(cable.dataset.i) }); return; }
    const el = t.closest?.(".nd-nodo");
    if (el && t.closest(".nd-cab")) { iniciarArrastreNodo(e, el); return; }
    if (el) { seleccionar({ tipo: "nodo", id: el.dataset.id }); return; }
    iniciarPan(e);
  });
  lienzo.addEventListener("wheel", (e) => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); const r = lienzo.getBoundingClientRect(); zoom(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  lienzo.addEventListener("focusin", (e) => {
    const el = e.target.closest?.(".nd-nodo");
    if (el && e.target === el && !(sel?.tipo === "nodo" && sel.id === el.dataset.id)) seleccionar({ tipo: "nodo", id: el.dataset.id });
  });
  lienzo.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && armado) { armado = null; decir("Selección de puerto cancelada."); renderNodos(); renderCables(); return; }
    const el = e.target.closest?.(".nd-nodo");
    if (!el || e.target !== el) return;
    const n = nodo(el.dataset.id);
    if (!n) return;
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); borrarNodo(n.id); return; }
    const paso = e.shiftKey ? 40 : 10;
    const mov = { ArrowLeft: [-paso, 0], ArrowRight: [paso, 0], ArrowUp: [0, -paso], ArrowDown: [0, paso] }[e.key];
    if (mov) { e.preventDefault(); mutar(() => { n.x += mov[0]; n.y += mov[1]; }); renderNodos(); renderCables(); }
  });
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && raiz.contains(document.activeElement) && !document.activeElement.matches?.("input, textarea, select")) { e.preventDefault(); deshacer(); }
  });
  window.addEventListener("beforeunload", (e) => { if (sucio) { e.preventDefault(); e.returnValue = ""; } });
  window.addEventListener("resize", () => renderCables());

  // ---- servidor ----
  async function llamar(ruta, cuerpo) {
    const r = await fetch(`${D.api}${ruta}`, { method: cuerpo === undefined ? "GET" : "POST", credentials: "same-origin", headers: { "x-csrf": csrf, ...(cuerpo !== undefined ? { "content-type": "application/json" } : {}) }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
    const j = await r.json().catch(() => ({}));
    return { ok: r.ok, estado: r.status, j };
  }
  async function guardar() {
    if (ocupado) return false;
    ocupado = true; actualizarBotones(); decir("Guardando…");
    try {
      const r = await llamar("/grafo", { version, nombre: G.nombre, nodos: G.nodos, conexiones: G.conexiones });
      if (r.ok) {
        version = r.j.version; sucio = false; estados = r.j.estado?.nodos ?? {}; trabajo = r.j.estado?.trabajo ?? null; limpiarProblemas(true); probCables = {};
        renderTodo();
        decir(r.j.listo ? `Guardado (versión ${version}). El grafo está completo.` : `Guardado como borrador (versión ${version}): faltan datos en algunos nodos (marcados en amarillo); esos nodos no se ejecutarán.`, "ok");
        return true;
      }
      if (r.estado === 422) {
        limpiarProblemas(true);
        for (const p of r.j.problemas ?? []) {
          if (p.conexion !== undefined) probCables[p.conexion] = true;
          if (p.nodo && p.gravedad === "error") (probNodos[p.nodo] ??= []).push({ gravedad: "error", mensaje: p.mensaje });
        }
        const globales = (r.j.problemas ?? []).filter((p) => !p.nodo && p.gravedad === "error").map((p) => p.mensaje);
        renderTodo();
        decir(`No se ha guardado: el grafo no es válido. ${globales.join(" ")}`.trim(), "error");
      } else if (r.estado === 409) {
        decir(r.j.error || "El flujo cambió en otra pestaña; no se ha guardado.", "error", btn("Recargar", () => location.reload(), { id: "nd-recargar" }));
      } else decir(r.j.error || `Error ${r.estado} al guardar.`, "error");
      return false;
    } catch (x) { decir(`No se pudo guardar: ${x.message}`, "error"); return false; } finally { ocupado = false; actualizarBotones(); }
  }
  async function ejecutar() {
    if (ocupado) return;
    if (sucio && !(await guardar())) return;
    ocupado = true; actualizarBotones(); decir("Enviando a la cola…");
    try {
      const r = await llamar("/ejecutar", { version });
      if (!r.ok) { decir(r.j.error || `Error ${r.estado} al ejecutar.`, "error"); return; }
      decir("Flujo en cola. Los estados se actualizan aquí cuando el trabajo avance.");
      await seguir(r.j.trabajoId);
    } catch (x) { decir(`No se pudo ejecutar: ${x.message}`, "error"); } finally { ocupado = false; actualizarBotones(); }
  }
  async function seguir(trabajoId) {
    const fin = Date.now() + 15 * 60_000;
    while (Date.now() < fin) {
      const r = await llamar("/estado");
      if (r.ok) {
        const t = r.j.trabajo;
        if (!sucio) { estados = r.j.nodos; trabajo = t; renderNodos(); renderCables(); renderPanel(); }
        if (t && t.id === trabajoId) {
          if (t.estado === "completado") { const cuenta = (e) => Object.values(estados).filter((x) => x.estado === e).length; decir(`Terminado: ${cuenta("ejecutado")} nodos ejecutados, ${cuenta("pendiente-motor")} pendientes de motor, ${cuenta("bloqueado")} bloqueados.`, "ok"); return; }
          if (t.estado === "fallido" || t.estado === "cancelado") { decir(`El trabajo terminó con error: ${t.mensaje || t.estado}`, "error"); return; }
          decir(t.estado === "en-cola" ? "En cola…" : "Ejecutándose…");
        }
      }
      await new Promise((ok) => setTimeout(ok, 1000));
    }
    decir("Sigo sin ver el final del trabajo; mira «Mis renders».", "error");
  }

  renderTodo();
  // El lienzo ya está en el DOM: ahora sí se pueden medir los puertos.
  requestAnimationFrame(() => { if (G.nodos.length) ajustar(); else renderCables(); });
  decir(`Editor listo: ${G.nodos.length} nodos, ${G.conexiones.length} conexiones.`);
  raiz.dataset.listo = "1";
})();
