// Nexusjutsu · laboratorio — editor visual de nodos (lienzo) de «Automatización» de Motion Graphics.
// Mejora progresiva: sin JavaScript sigue la lista de nodos y los formularios de edición del servidor. Aquí NO hay librerías.
// La validación de este archivo es solo AYUDA al usuario; el servidor (POST /api/motion/flujos/:id/grafo) valida de nuevo y manda.
// Datos: <script type="application/json" id="nd-datos"> (catálogo de tipos, compatibilidad de puertos, grafo, versión, estado por nodo).
// Todo texto del usuario se pinta con textContent (nunca innerHTML).
// Uso en PC, tablet y teléfono: ratón, teclado y gestos (Pointer Events: un dedo desplaza, dos dedos hacen zoom). Selección múltiple,
// duplicar, deshacer/rehacer, autoguardado con borrador local (localStorage) y guardado con versión (el servidor manda).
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
  let sucio = false, sel = null, armado = null, ocupado = false, siguiendo = false;
  let multi = new Set();            // ids de los nodos seleccionados (selección múltiple); `sel` es el elemento principal (nodo o cable)
  let modoSel = false;              // modo «Seleccionar» (táctil): tocar alterna nodos y arrastrar el fondo dibuja un rectángulo
  let conflicto = false;            // el servidor devolvió 409: se detiene el autoguardado hasta recargar
  let reenfocando = false;          // el foco lo devuelve el propio render (no es una elección del usuario)
  let apuntando = false;            // hay un puntero pulsado sobre el lienzo (evita que el foco cambie la selección)
  let gesto = null;                 // gesto de un dedo/ratón en curso (para cancelarlo al empezar un pellizco)
  const AUTO_MS = 2000, CLAVE_AUTO = "nx-nodos-autoguardado", PREFIJO_BORRADOR = `nx-nodos-borrador:${D.flujoId}:`;
  let autoActivo = (() => { try { return localStorage.getItem(CLAVE_AUTO) !== "0"; } catch { return true; } })();
  let temporizadorAuto = null;
  let vista = { x: 24, y: 24, k: 1 };
  let probNodos = {}, probCables = {};   // id de nodo -> [{gravedad, mensaje, transitorio}] ; índice de conexión -> true
  const historial = [], rehacerPila = [];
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
  const bRehacer = btn("Rehacer", () => rehacer(), { id: "nd-rehacer" });
  const bSeleccionar = btn("Seleccionar", () => conmutarModoSel(), { id: "nd-modo-sel", aria: "Modo seleccionar: tocar alterna nodos y arrastrar el fondo dibuja un rectángulo" });
  const bDuplicar = btn("Duplicar", () => duplicarSeleccion(), { id: "nd-duplicar" });
  const bBorrarSel = btn("Borrar selección", () => borrarSeleccion(), { id: "nd-borrar-sel" });
  const bPaleta = btn("Paleta", () => conmutarHoja("paleta"), { id: "nd-paleta-abrir", clase: "nd-solo-movil", aria: "Mostrar u ocultar la paleta de nodos" });
  const bPanel = btn("Panel", () => conmutarHoja("panel"), { id: "nd-panel-abrir", aria: "Mostrar u ocultar el panel de propiedades" });
  const indicador = h("span", { clase: "nd-indicador", id: "nd-indicador", role: "status", "aria-live": "polite", "data-estado": "guardado" }, "Guardado");
  const cAuto = h("input", { type: "checkbox", id: "nd-auto", checked: autoActivo });
  cAuto.addEventListener("change", () => { autoActivo = cAuto.checked; try { localStorage.setItem(CLAVE_AUTO, autoActivo ? "1" : "0"); } catch { /* sin almacenamiento */ } if (autoActivo) programarAuto(); else clearTimeout(temporizadorAuto); decir(autoActivo ? "Autoguardado activado." : "Autoguardado desactivado: guarda con el botón.", "info"); });
  const etiquetaAuto = h("label", { clase: "nd-auto", for: "nd-auto" }, cAuto, " Autoguardado");
  const bGuardar = btn("Guardar", () => guardar(), { clase: "nx-boton--primario", id: "nd-guardar" });
  const bEjecutar = btn("Ejecutar", () => ejecutar(), { id: "nd-ejecutar" });
  // Flujos de «Secuencia»: la ejecución corre en el servidor nodo a nodo; se puede reanudar (tras un corte o una pausa por falta de motor) y detener.
  const bReanudar = btn("Reanudar", () => reanudar(), { id: "nd-reanudar" });
  const bDetener = btn("Detener", () => detener(), { id: "nd-detener" });
  bReanudar.hidden = true; bDetener.hidden = true;
  const barra = h("div", { clase: "nd-barra", role: "toolbar", "aria-label": "Acciones del editor" },
    bGuardar, bEjecutar, bReanudar, bDetener, bDeshacer, bRehacer, indicador, etiquetaAuto,
    bSeleccionar, bDuplicar, bBorrarSel, bPaleta, bPanel,
    btn("−", () => zoom(1 / 1.2), { aria: "Alejar", id: "nd-alejar" }), btn("+", () => zoom(1.2), { aria: "Acercar", id: "nd-acercar" }), btn("Ajustar", () => ajustar(), { id: "nd-ajustar" }));
  const paleta = h("div", { clase: "nd-paleta", id: "nd-paleta", role: "group", "aria-label": "Añadir nodo" },
    h("span", { clase: "nx-pequeno" }, "Añadir nodo:"),
    h("button", { type: "button", clase: "nx-boton nd-solo-movil nd-cerrar", id: "nd-paleta-cerrar", onclick: () => conmutarHoja("paleta", false) }, "Cerrar"),
    // Los tipos se agrupan por categoría («Motion Graphics», «Secuencia»); sin categoría = Motion Graphics.
    [...new Set(D.catalogo.map((t) => t.categoria || "Motion Graphics"))].map((g) => h("div", { clase: "nd-grupo", role: "group", "aria-label": `Nodos de ${g}`, "data-categoria": g },
      h("span", { clase: "nd-grupo-tit" }, g),
      D.catalogo.filter((t) => (t.categoria || "Motion Graphics") === g).map((t) => h("button", { type: "button", clase: "nd-chip", "data-tipo": t.id, title: t.descripcion, onclick: () => anadir(t.id) }, `+ ${t.etiqueta}`)))));
  const svg = h("svg", { svg: true, clase: "nd-cables", "aria-hidden": "false" });
  const temp = h("path", { svg: true, clase: "nd-temp", d: "", hidden: true });
  svg.append(temp);
  const mundo = h("div", { clase: "nd-mundo" }, svg);
  const rect = h("div", { clase: "nd-rect", hidden: true });
  const lienzo = h("div", { clase: "nd-lienzo", id: "nd-lienzo", role: "group", "aria-label": "Lienzo de nodos. Arrastra para mover; usa el panel para conectar con el teclado." }, mundo, rect);
  const avisoBorrador = h("div", { clase: "nd-aviso", id: "nd-borrador", hidden: true, role: "alert" });
  const panel = h("aside", { clase: "nd-panel", "aria-label": "Propiedades" });
  raiz.append(
    h("p", { clase: "nx-pequeno" }, "Arrastra desde el círculo de una salida (derecha) hasta una entrada (izquierda). Con teclado o pantalla táctil: elige un nodo y usa «Conectar con menú» del panel. Mayús o Ctrl + clic añade nodos a la selección; Mayús + arrastrar el fondo dibuja un rectángulo (en pantalla táctil, usa «Seleccionar»); dos dedos hacen zoom. Con el autoguardado activado los cambios válidos se guardan solos tras 2 s sin tocar nada."),
    barra, estadoEl, avisoBorrador, paleta, h("div", { clase: "nd-cuerpo", id: "nd-cuerpo" }, lienzo, panel));

  function decir(texto, tipo = "info", extra) {
    estadoEl.textContent = texto;
    estadoEl.className = `nd-estado-global nx-pequeno nd-estado-global--${tipo}`;
    if (extra) estadoEl.append(" ", extra);
  }

  // ---- historial (deshacer / rehacer) ----
  // Una acción nueva vacía la pila de rehacer; deshacer/rehacer se pasan el estado actual entre sí.
  function empujar(antes) { historial.push(antes); if (historial.length > 60) historial.shift(); rehacerPila.length = 0; actualizarBotones(); }
  function aplicarSnapshot(txt, mensaje) {
    restaurar(txt);
    marcarSucio(); estados = {}; limpiarProblemas(false);
    multi = new Set([...multi].filter((id) => nodo(id)));
    if (sel?.tipo === "nodo" && !nodo(sel.id)) sel = multi.size ? { tipo: "nodo", id: [...multi][0] } : null;
    if (sel?.tipo === "cable" && !G.conexiones[sel.i]) sel = null;
    armado = null;
    renderTodo(); decir(mensaje);
  }
  function deshacer() {
    const antes = historial.pop();
    if (antes === undefined) return;
    rehacerPila.push(serializar());
    aplicarSnapshot(antes, "Cambio deshecho.");
  }
  function rehacer() {
    const despues = rehacerPila.pop();
    if (despues === undefined) return;
    historial.push(serializar());
    aplicarSnapshot(despues, "Cambio rehecho.");
  }
  /** Aplica un cambio al grafo con historial y limpia estados/errores desactualizados. */
  function mutar(fn) {
    const antes = serializar();
    fn();
    empujar(antes);
    marcarSucio(); estados = {}; limpiarProblemas(false);
    actualizarBotones();
  }
  function limpiarProblemas(todo) {
    if (todo) { probNodos = {}; probCables = {}; return; }
    for (const k of Object.keys(probNodos)) { probNodos[k] = probNodos[k].filter((p) => !p.transitorio); if (!probNodos[k].length) delete probNodos[k]; }
  }
  function actualizarBotones() {
    bDeshacer.disabled = historial.length === 0;
    bRehacer.disabled = rehacerPila.length === 0;
    bDuplicar.disabled = multi.size === 0;
    bBorrarSel.disabled = multi.size === 0;
    bGuardar.disabled = ocupado;
    bEjecutar.disabled = ocupado || siguiendo;
    bReanudar.hidden = !(trabajo && trabajo.reanudable && !siguiendo);
    bReanudar.disabled = ocupado;
    bDetener.hidden = !siguiendo;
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
    seleccionar({ tipo: "nodo", id: nuevo.id }, true);
    renderTodo();
    nodosEl.get(nuevo.id)?.focus({ preventScroll: true });
    decir(`Nodo «${nuevo.id}» añadido.`, "ok");
  }
  function borrarNodo(id) {
    mutar(() => { G.nodos = G.nodos.filter((n) => n.id !== id); G.conexiones = G.conexiones.filter((c) => c.desde !== id && c.hasta !== id); });
    desel(); armado = null; renderTodo(); decir(`Nodo «${id}» borrado con sus conexiones.`, "ok");
    lienzo.focus({ preventScroll: true });
  }
  /** Borra en grupo todos los nodos seleccionados (y sus conexiones) como una sola acción deshacible. */
  function borrarSeleccion() {
    const ids = new Set(multi);
    if (!ids.size) return;
    mutar(() => { G.nodos = G.nodos.filter((n) => !ids.has(n.id)); G.conexiones = G.conexiones.filter((c) => !ids.has(c.desde) && !ids.has(c.hasta)); });
    desel(); armado = null; renderTodo(); decir(`${ids.size} ${ids.size === 1 ? "nodo borrado" : "nodos borrados"} con sus conexiones.`, "ok");
    lienzo.focus({ preventScroll: true });
  }
  /**
   * Duplica los nodos seleccionados: ids nuevos válidos, parámetros copiados, desplazados, y las conexiones INTERNAS entre los
   * seleccionados se repiten entre las copias. Nunca se crea una conexión hacia una entrada ya ocupada ni se superan los límites.
   */
  function duplicarSeleccion() {
    const origen = G.nodos.filter((n) => multi.has(n.id));
    if (!origen.length) { decir("Selecciona primero uno o más nodos para duplicarlos.", "error"); return; }
    if (G.nodos.length + origen.length > D.limites.nodos) { decir(`No se puede duplicar: un flujo admite como máximo ${D.limites.nodos} nodos.`, "error"); return; }
    const interiores = G.conexiones.filter((c) => multi.has(c.desde) && multi.has(c.hasta));
    if (G.conexiones.length + interiores.length > D.limites.conexiones) { decir(`No se puede duplicar: un flujo admite como máximo ${D.limites.conexiones} conexiones.`, "error"); return; }
    const nuevos = [];
    mutar(() => {
      const mapa = new Map();
      for (const n of origen) {
        const copiaN = { id: idNuevo(n.tipo), tipo: n.tipo, x: Math.min(D.limiteCoord ?? 50000, n.x + 40), y: Math.min(D.limiteCoord ?? 50000, n.y + 40), parametros: copia(n.parametros) };
        G.nodos.push(copiaN); mapa.set(n.id, copiaN.id); nuevos.push(copiaN.id);
      }
      const ocupadas = new Set(G.conexiones.map((c) => `${c.hasta}\u0000${c.puertoEntrada}`));
      for (const c of interiores) {
        const hasta = mapa.get(c.hasta), clave = `${hasta}\u0000${c.puertoEntrada}`;
        if (ocupadas.has(clave)) continue;
        ocupadas.add(clave);
        G.conexiones.push({ desde: mapa.get(c.desde), puertoSalida: c.puertoSalida, hasta, puertoEntrada: c.puertoEntrada });
      }
    });
    multi = new Set(nuevos); sel = { tipo: "nodo", id: nuevos[nuevos.length - 1] };
    renderTodo(); decir(`${nuevos.length} ${nuevos.length === 1 ? "nodo duplicado" : "nodos duplicados"}.`, "ok");
  }
  function borrarCable(i) {
    const c = G.conexiones[i];
    if (!c) return;
    mutar(() => G.conexiones.splice(i, 1));
    desel(); renderTodo(); decir(`Conexión «${c.desde}» → «${c.hasta}» borrada.`, "ok");
  }

  // ---- selección ----
  function desel() { sel = null; multi = new Set(); }
  function seleccionarNodos(ids, primario) { multi = new Set(ids); sel = ids.length ? { tipo: "nodo", id: primario ?? ids[ids.length - 1] } : null; }
  function conmutarNodo(id) {
    const nuevo = new Set(multi);
    if (nuevo.has(id)) nuevo.delete(id); else nuevo.add(id);
    seleccionarNodos([...nuevo], nuevo.has(id) ? id : [...nuevo].pop());
    marcarSeleccion(); renderPanel(); actualizarBotones();
  }
  function conmutarModoSel() {
    modoSel = !modoSel;
    raiz.classList.toggle("nd-modo-sel", modoSel);
    bSeleccionar.setAttribute("aria-pressed", String(modoSel));
    decir(modoSel ? "Modo seleccionar: toca nodos para añadirlos o quitarlos; arrastra el fondo para dibujar un rectángulo." : "Modo seleccionar desactivado.");
  }
  bSeleccionar.setAttribute("aria-pressed", "false");
  // Hojas inferiores (paleta y panel) en pantallas estrechas; en las anchas el panel se pliega y la paleta siempre se ve.
  function conmutarHoja(cual, abrir) {
    const clase = cual === "paleta" ? "nd-paleta-abierta" : "nd-panel-abierto";
    const ahora = abrir ?? !raiz.classList.contains(clase);
    raiz.classList.toggle(clase, ahora);
    if (cual === "paleta") bPaleta.setAttribute("aria-expanded", String(ahora)); else bPanel.setAttribute("aria-expanded", String(ahora));
    if (ahora && cual === "paleta") raiz.classList.remove("nd-panel-abierto");
    if (ahora && cual === "panel") raiz.classList.remove("nd-paleta-abierta");
    requestAnimationFrame(() => renderCables());
  }
  const estrecho = () => window.matchMedia("(max-width: 719px)").matches;
  // En pantallas anchas el panel arranca visible (clase nd-panel-abierto = visible); en estrechas arranca plegado.
  if (!estrecho()) { raiz.classList.add("nd-panel-abierto"); }
  bPanel.setAttribute("aria-expanded", String(raiz.classList.contains("nd-panel-abierto"))); bPaleta.setAttribute("aria-expanded", "false");

  // ---- guardado automático y borrador local ----
  const TEXTO_IND = { guardado: "Guardado", guardando: "Guardando…", "sin-guardar": "Cambios sin guardar", conflicto: "Conflicto" };
  function indicar(estado, detalle) {
    indicador.dataset.estado = estado; indicador.textContent = TEXTO_IND[estado];
    if (detalle) indicador.title = detalle; else indicador.removeAttribute("title");
  }
  const claveBorrador = (v) => `${PREFIJO_BORRADOR}${v}`;
  function guardarBorrador() { try { localStorage.setItem(claveBorrador(version), JSON.stringify({ t: Date.now(), version, grafo: serializar() })); } catch { /* sin almacenamiento: solo se pierde la recuperación */ } }
  function borrarBorradores() { try { for (const k of Object.keys(localStorage)) if (k.startsWith(PREFIJO_BORRADOR)) localStorage.removeItem(k); } catch { /* nada */ } }
  /** Cualquier cambio del grafo pasa por aquí: marca sucio, guarda el borrador local y arma el autoguardado. */
  function marcarSucio() {
    sucio = true;
    guardarBorrador();
    indicar(conflicto ? "conflicto" : "sin-guardar");
    programarAuto();
  }
  function programarAuto() {
    clearTimeout(temporizadorAuto);
    if (!autoActivo || conflicto || !sucio) return;
    temporizadorAuto = setTimeout(autoguardar, AUTO_MS);
  }
  /** Errores «duros» que el servidor rechazaría (422): el autoguardado solo se hace si no hay ninguno. Los datos incompletos sí se guardan (borrador). */
  function erroresCliente() {
    const errs = [], ids = new Set();
    if (G.nodos.length > D.limites.nodos) errs.push(`Más de ${D.limites.nodos} nodos.`);
    if (G.conexiones.length > D.limites.conexiones) errs.push(`Más de ${D.limites.conexiones} conexiones.`);
    for (const n of G.nodos) {
      if (!/^[a-z][a-z0-9-]{0,39}$/.test(n.id) || ids.has(n.id)) errs.push(`Identificador no válido o repetido: ${n.id}.`);
      ids.add(n.id);
      const d = def(n);
      if (!d) { errs.push(`Tipo desconocido: ${n.tipo}.`); continue; }
      if (!Number.isFinite(n.x) || !Number.isFinite(n.y) || Math.abs(n.x) > 50000 || Math.abs(n.y) > 50000) errs.push(`Posición fuera de rango en ${n.id}.`);
      for (const [k, v] of Object.entries(n.parametros)) {
        const p = d.parametros.find((x) => x.id === k);
        if (!p) { errs.push(`Parámetro desconocido «${k}» en ${n.id}.`); continue; }
        if (p.tipo === "numero" && (typeof v !== "number" || !Number.isFinite(v) || (p.min !== undefined && v < p.min) || (p.maxNumero !== undefined && v > p.maxNumero))) errs.push(`Número fuera de rango en ${n.id}.`);
        else if (p.tipo === "opcion" && !(p.opciones ?? []).includes(v)) errs.push(`Opción no válida en ${n.id}.`);
        else if (p.tipo === "booleano" && typeof v !== "boolean") errs.push(`Valor no válido en ${n.id}.`);
        else if ((p.tipo === "texto") && (typeof v !== "string" || v.length > (p.max ?? 4000))) errs.push(`Texto demasiado largo en ${n.id}.`);
      }
    }
    const ocup = new Set();
    for (const c of G.conexiones) {
      const a = nodo(c.desde), b = nodo(c.hasta);
      const so = a && def(a)?.salidas.find((p) => p.id === c.puertoSalida), en = b && def(b)?.entradas.find((p) => p.id === c.puertoEntrada);
      if (!a || !b || a === b || !so || !en || !compatibles(so.tipo, en.tipo)) { errs.push(`Conexión no válida ${c.desde} → ${c.hasta}.`); continue; }
      const k = `${c.hasta}\u0000${c.puertoEntrada}`;
      if (ocup.has(k)) errs.push(`Entrada ocupada dos veces en ${c.hasta}.`);
      ocup.add(k);
    }
    if (!errs.length) { // ciclos (Kahn)
      const grado = new Map(G.nodos.map((n) => [n.id, 0]));
      for (const c of G.conexiones) grado.set(c.hasta, grado.get(c.hasta) + 1);
      const cola = [...grado].filter(([, g]) => g === 0).map(([id]) => id);
      let vistos = 0;
      while (cola.length) { const id = cola.shift(); vistos++; for (const c of G.conexiones) if (c.desde === id) { const g = grado.get(c.hasta) - 1; grado.set(c.hasta, g); if (g === 0) cola.push(c.hasta); } }
      if (vistos !== G.nodos.length) errs.push("Hay un ciclo en el grafo.");
    }
    return errs;
  }
  async function autoguardar() {
    temporizadorAuto = null;
    if (!autoActivo || conflicto || !sucio) return;
    if (ocupado || gesto) { temporizadorAuto = setTimeout(autoguardar, AUTO_MS); return; }   // espera a que acabe el guardado/gesto en curso
    const errs = erroresCliente();
    if (errs.length) { indicar("sin-guardar", `No se autoguarda: ${errs[0]}`); decir(`Autoguardado en pausa: el grafo aún no es válido (${errs[0]}). El borrador local está a salvo.`); return; }
    await guardar({ auto: true });
  }
  function ofrecerBorrador() {
    let mejor = null;
    try {
      for (const k of Object.keys(localStorage)) {
        if (!k.startsWith(PREFIJO_BORRADOR)) continue;
        let o; try { o = JSON.parse(localStorage.getItem(k)); } catch { localStorage.removeItem(k); continue; }
        if (!o || typeof o.grafo !== "string" || !Number.isInteger(o.version)) { localStorage.removeItem(k); continue; }
        if (!mejor || o.version > mejor.version) mejor = o;
      }
    } catch { return; }
    if (!mejor) return;
    let g; try { g = JSON.parse(mejor.grafo); if (!Array.isArray(g.nodos) || !Array.isArray(g.conexiones)) throw new Error("forma"); } catch { borrarBorradores(); return; }
    if (mejor.grafo === serializar()) { borrarBorradores(); return; }
    const hora = new Date(mejor.t).toLocaleString();
    const vieja = mejor.version !== version;
    avisoBorrador.textContent = "";
    avisoBorrador.append(h("span", {}, `Hay un borrador sin guardar de ${hora}${vieja ? ` (de la versión ${mejor.version}; ahora el flujo está en la ${version}: al restaurarlo sustituirá lo que ves)` : ""}. `),
      btn("Restaurar borrador", () => {
        const antes = serializar();
        try { restaurar(mejor.grafo); } catch { return; }
        empujar(antes); desel(); estados = {}; marcarSucio(); avisoBorrador.hidden = true; renderTodo(); requestAnimationFrame(ajustar); decir("Borrador restaurado. Revisa el grafo y guarda cuando quieras.", "ok");
      }, { id: "nd-borrador-restaurar" }),
      btn("Descartar", () => { borrarBorradores(); avisoBorrador.hidden = true; decir("Borrador descartado."); }, { id: "nd-borrador-descartar" }));
    avisoBorrador.hidden = false;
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
      clase: `nd-nodo${multi.has(n.id) ? " nd-sel" : ""}${probNodos[n.id]?.some((p) => p.gravedad === "error") ? " nd-con-error" : ""}${est ? ` nd-est-${est.estado}` : ""}`,
      "data-id": n.id, tabindex: "0", role: "group", "aria-label": `Nodo ${d.etiqueta}, identificador ${n.id}${est ? `, estado ${ETIQUETA_ESTADO[est.estado] ?? est.estado}` : ""}${multi.has(n.id) ? ", seleccionado" : ""}`,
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
    if (enfocado && nodosEl.has(enfocado) && !panel.contains(document.activeElement)) { reenfocando = true; nodosEl.get(enfocado).focus({ preventScroll: true }); reenfocando = false; }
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
    for (const [id, e] of nodosEl) e.classList.toggle("nd-sel", multi.has(id));
    for (const g of svg.querySelectorAll(".nd-cable")) g.classList.toggle("nd-sel", sel?.tipo === "cable" && Number(g.dataset.i) === sel.i);
  }
  function seleccionar(s) {
    sel = s; multi = s?.tipo === "nodo" ? new Set([s.id]) : new Set();
    marcarSeleccion(); renderPanel(); actualizarBotones();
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
  const cerrarHoja = () => h("button", { type: "button", clase: "nx-boton nd-solo-movil nd-cerrar", onclick: () => conmutarHoja("panel", false) }, "Cerrar");
  function renderPanel() {
    panel.textContent = "";
    if (sel?.tipo === "cable") {
      const c = G.conexiones[sel.i];
      if (!c) { sel = null; return renderPanel(); }
      panel.append(cerrarHoja(), h("h3", {}, "Conexión"), h("p", { clase: "nx-pequeno" }, `${c.desde} (${c.puertoSalida}) → ${c.hasta} (${c.puertoEntrada})`),
        btn("Borrar conexión", () => borrarCable(sel.i), { id: "nd-borrar-cable" }));
      return;
    }
    if (multi.size > 1) {
      panel.append(cerrarHoja(), h("h3", {}, `${multi.size} nodos seleccionados`), h("p", { clase: "nx-pequeno" }, [...multi].join(", ")),
        h("p", { clase: "nx-pequeno" }, "Arrastra uno para mover todo el grupo. Ctrl+D duplica; Supr borra."),
        btn("Duplicar selección", () => duplicarSeleccion(), { id: "nd-duplicar-panel" }),
        btn("Borrar selección", () => borrarSeleccion(), { id: "nd-borrar-panel", clase: "nx-boton--peligro" }),
        btn("Quitar selección", () => { desel(); marcarSeleccion(); renderPanel(); actualizarBotones(); }, { id: "nd-desel" }));
      return;
    }
    if (sel?.tipo !== "nodo" || !nodo(sel.id)) {
      panel.append(cerrarHoja(), h("h3", {}, "Propiedades"), h("p", { clase: "nx-pequeno" }, "Elige un nodo (clic o Tab) para ver y editar sus parámetros, conectarlo con el menú o borrarlo."),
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
    panel.append(...[cerrarHoja(), h("h3", {}, d.etiqueta), h("p", { clase: "nx-pequeno" }, `${n.id} · ${d.descripcion}`),
      !d.ejecutable ? h("p", { clase: "nd-msg nd-msg--incompleto" }, d.motivoNoEjecutable ?? "No ejecutable en este entorno.") : null,
      est ? h("p", { clase: `nd-badge nd-badge--${est.estado}` }, `${ETIQUETA_ESTADO[est.estado] ?? est.estado}: ${est.detalle}`) : null,
      params.length ? h("div", { clase: "nd-params nx-form" }, params) : h("p", { clase: "nx-pequeno" }, "Este nodo no tiene parámetros."),
      menu, h("h4", {}, "Conexiones"), lista, btn("Duplicar nodo", () => duplicarSeleccion(), { id: "nd-duplicar-nodo" }), btn("Borrar nodo", () => borrarNodo(n.id), { id: "nd-borrar-nodo", clase: "nx-boton--peligro" })].filter(Boolean));
  }
  panel.addEventListener("focusin", (e) => { if (e.target.matches?.("[data-param]")) antesParam = serializar(); });
  panel.addEventListener("input", (e) => {
    const el = e.target;
    if (!el.matches?.("[data-param]") || sel?.tipo !== "nodo") return;
    const n = nodo(sel.id), p = def(n).parametros.find((x) => x.id === el.dataset.param);
    if (n && p) { fijarParametro(n, p, el); marcarSucio(); estados = {}; actualizarBotones(); nodosEl.get(n.id)?.querySelectorAll(".nd-msg--incompleto").forEach((m) => m.remove()); }
  });
  panel.addEventListener("change", (e) => {
    if (!e.target.matches?.("[data-param]")) return;
    if (antesParam !== null && antesParam !== serializar()) empujar(antesParam);
    antesParam = null;
    renderNodos(); renderCables();
  });

  // ---- puntero: mover nodos, conectar, desplazar ----
  /** Gesto de un puntero (ratón, dedo o lápiz). `alAbortar` se llama si otro gesto lo cancela (p. ej. empieza un pellizco). */
  function arrastrar(e, alMover, alSoltar, alAbortar) {
    const id = e.pointerId, x0 = e.clientX, y0 = e.clientY;
    let movido = false;
    const quitar = () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", fin); window.removeEventListener("pointercancel", fin); if (gesto === g) gesto = null; };
    const mv = (ev) => { if (ev.pointerId !== id) return; const dx = ev.clientX - x0, dy = ev.clientY - y0; if (!movido && Math.hypot(dx, dy) < 4) return; movido = true; alMover(dx, dy, ev); };
    const fin = (ev) => { if (ev.pointerId !== id) return; quitar(); alSoltar(movido, ev); };
    const g = { abortar: () => { quitar(); (alAbortar ?? ((m) => alSoltar(m)))(movido); } };
    gesto = g;
    window.addEventListener("pointermove", mv); window.addEventListener("pointerup", fin); window.addEventListener("pointercancel", fin);
  }
  const aMundo = (ev) => { const m = mundo.getBoundingClientRect(); return { x: (ev.clientX - m.left) / vista.k, y: (ev.clientY - m.top) / vista.k }; };
  const aditivo = (e) => e.shiftKey || e.ctrlKey || e.metaKey || modoSel;

  /** Mueve el nodo pulsado, o todo el grupo si pertenece a una selección múltiple. Sin movimiento, un clic aditivo alterna la selección. */
  function iniciarArrastreNodo(e, el) {
    const n = nodo(el.dataset.id);
    if (!n) return;
    const suma = aditivo(e), estabaEnGrupo = multi.has(n.id);
    if (suma && !estabaEnGrupo) { seleccionarNodos([...multi, n.id], n.id); marcarSeleccion(); renderPanel(); actualizarBotones(); }
    else if (!suma && !estabaEnGrupo) seleccionar({ tipo: "nodo", id: n.id });
    const grupo = G.nodos.filter((x) => multi.has(x.id)).map((x) => ({ n: x, x0: x.x, y0: x.y }));
    const antes = serializar();
    const poner = (dx, dy) => { for (const g of grupo) { g.n.x = Math.round(g.x0 + dx / vista.k); g.n.y = Math.round(g.y0 + dy / vista.k); const ne = nodosEl.get(g.n.id); if (ne) { ne.style.left = `${g.n.x}px`; ne.style.top = `${g.n.y}px`; } } renderCables(); };
    const soltar = (movido) => {
      if (movido) { empujar(antes); marcarSucio(); estados = {}; renderNodos(); renderCables(); renderPanel(); return; }
      // Sin arrastre: clic aditivo sobre un nodo ya seleccionado lo quita; clic normal sobre un grupo deja solo ese nodo.
      if (suma && estabaEnGrupo) conmutarNodo(n.id);
      else if (!suma && estabaEnGrupo && multi.size > 1) seleccionar({ tipo: "nodo", id: n.id });
    };
    arrastrar(e, poner, soltar, (movido) => { if (movido) soltar(true); });
  }
  /** Rectángulo de selección (Mayús + arrastrar el fondo, o modo «Seleccionar»). Se SUMA a la selección actual. */
  function iniciarRectangulo(e) {
    const r0 = lienzo.getBoundingClientRect();
    const x0 = e.clientX, y0 = e.clientY, previa = [...multi];
    const caja = (ev) => ({ l: Math.min(x0, ev.clientX), t: Math.min(y0, ev.clientY), w: Math.abs(ev.clientX - x0), h: Math.abs(ev.clientY - y0) });
    const quitarRect = () => { rect.hidden = true; rect.setAttribute("hidden", ""); };
    arrastrar(e, (_dx, _dy, ev) => {
      const c = caja(ev);
      rect.hidden = false; rect.removeAttribute("hidden");
      rect.style.left = `${c.l - r0.left}px`; rect.style.top = `${c.t - r0.top}px`; rect.style.width = `${c.w}px`; rect.style.height = `${c.h}px`;
    }, (movido, ev) => {
      quitarRect();
      if (!movido) { if (!e.shiftKey) { desel(); armado = null; renderNodos(); renderCables(); renderPanel(); actualizarBotones(); } return; }
      const c = caja(ev), dentro = [];
      for (const [id, ne] of nodosEl) { const b = ne.getBoundingClientRect(); if (b.right >= c.l && b.left <= c.l + c.w && b.bottom >= c.t && b.top <= c.t + c.h) dentro.push(id); }
      const todos = [...new Set([...previa, ...dentro])];
      seleccionarNodos(todos, dentro[dentro.length - 1] ?? todos[todos.length - 1]);
      marcarSeleccion(); renderPanel(); actualizarBotones();
      decir(`${todos.length} ${todos.length === 1 ? "nodo seleccionado" : "nodos seleccionados"}.`);
    }, quitarRect);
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
    }, () => { temp.setAttribute("d", ""); temp.setAttribute("hidden", ""); resaltado?.classList.remove("nd-objetivo"); });
  }
  function iniciarPan(e) {
    const x0 = vista.x, y0 = vista.y;
    arrastrar(e, (dx, dy) => { vista.x = x0 + dx; vista.y = y0 + dy; aplicarVista(); }, (movido) => {
      // Un toque sobre el fondo (sin arrastrar) quita la selección.
      if (!movido && (sel || armado || multi.size)) { desel(); armado = null; renderNodos(); renderCables(); renderPanel(); actualizarBotones(); }
    });
  }

  // ---- táctil: pellizco con dos punteros (zoom centrado en el punto medio) ----
  const toques = new Map();   // pointerId -> {x, y} en pantalla, solo dedos/lápiz
  let pinch = null, rafPinch = 0;
  function medidaToques() {
    const [a, b] = [...toques.values()], r = lienzo.getBoundingClientRect();
    return { d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), cx: (a.x + b.x) / 2 - r.left, cy: (a.y + b.y) / 2 - r.top };
  }
  function iniciarPinch() {
    gesto?.abortar();
    const m = medidaToques();
    pinch = { d0: m.d, k0: vista.k, wx: (m.cx - vista.x) / vista.k, wy: (m.cy - vista.y) / vista.k };
    temp.setAttribute("d", ""); temp.setAttribute("hidden", "");
  }
  function moverPinch() {
    const m = medidaToques();
    const k = Math.min(2, Math.max(0.4, pinch.k0 * (m.d / pinch.d0)));
    vista.k = k; vista.x = m.cx - pinch.wx * k; vista.y = m.cy - pinch.wy * k;   // el punto del mundo bajo los dedos los sigue (zoom + desplazamiento)
    aplicarVista();
    if (!rafPinch) rafPinch = requestAnimationFrame(() => { rafPinch = 0; renderCables(); });
  }
  const finToque = (e) => { toques.delete(e.pointerId); if (toques.size < 2) pinch = null; };
  window.addEventListener("pointermove", (e) => { if (!toques.has(e.pointerId)) return; toques.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pinch && toques.size === 2) moverPinch(); });
  window.addEventListener("pointerup", finToque); window.addEventListener("pointercancel", finToque);
  const sueltaPuntero = () => setTimeout(() => { apuntando = false; }, 0);
  window.addEventListener("pointerup", sueltaPuntero); window.addEventListener("pointercancel", sueltaPuntero);

  lienzo.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    apuntando = true;
    if (e.pointerType !== "mouse") {
      toques.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (toques.size === 2) { e.preventDefault(); iniciarPinch(); return; }
      if (toques.size > 2) return;
    }
    const t = e.target;
    if (t.closest?.(".nd-x")) return;
    const puerto = t.closest?.(".nd-puerto");
    if (puerto) { iniciarConexion(e, puerto); return; }
    const cable = t.closest?.(".nd-cable");
    if (cable) { seleccionar({ tipo: "cable", i: Number(cable.dataset.i) }); return; }
    const el = t.closest?.(".nd-nodo");
    if (el && t.closest(".nd-cab")) { iniciarArrastreNodo(e, el); return; }
    if (el) { if (aditivo(e)) conmutarNodo(el.dataset.id); else seleccionar({ tipo: "nodo", id: el.dataset.id }); return; }
    if (e.shiftKey || modoSel) { iniciarRectangulo(e); return; }
    iniciarPan(e);
  });
  lienzo.addEventListener("wheel", (e) => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); const r = lienzo.getBoundingClientRect(); zoom(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  lienzo.addEventListener("focusin", (e) => {
    const el = e.target.closest?.(".nd-nodo");
    if (el && e.target === el && !apuntando && !reenfocando && !multi.has(el.dataset.id)) seleccionar({ tipo: "nodo", id: el.dataset.id });
  });
  lienzo.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && armado) { armado = null; decir("Selección de puerto cancelada."); renderNodos(); renderCables(); return; }
    if (e.key === "Escape" && multi.size) { desel(); marcarSeleccion(); renderPanel(); actualizarBotones(); return; }
    const el = e.target.closest?.(".nd-nodo");
    if (!el || e.target !== el) return;
    const n = nodo(el.dataset.id);
    if (!n) return;
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); if (multi.size > 1 && multi.has(n.id)) borrarSeleccion(); else borrarNodo(n.id); return; }
    const paso = e.shiftKey ? 40 : 10;
    const mov = { ArrowLeft: [-paso, 0], ArrowRight: [paso, 0], ArrowUp: [0, -paso], ArrowDown: [0, paso] }[e.key];
    if (mov) { e.preventDefault(); const grupo = multi.size > 1 && multi.has(n.id) ? G.nodos.filter((x) => multi.has(x.id)) : [n]; mutar(() => { for (const x of grupo) { x.x += mov[0]; x.y += mov[1]; } }); renderNodos(); renderCables(); }
  });
  document.addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey) || document.activeElement?.matches?.("input, textarea, select")) return;
    const k = e.key.toLowerCase();
    // Deshacer/rehacer también valen con el foco en la página (al desactivarse un botón se pierde el foco); el resto, solo dentro del editor.
    if (!raiz.contains(document.activeElement) && !(document.activeElement === document.body && (k === "z" || k === "y"))) return;
    if (k === "z" && e.shiftKey) { e.preventDefault(); rehacer(); }
    else if (k === "z") { e.preventDefault(); deshacer(); }
    else if (k === "y") { e.preventDefault(); rehacer(); }
    else if (k === "d") { e.preventDefault(); duplicarSeleccion(); }
    else if (k === "a" && !e.shiftKey) { e.preventDefault(); seleccionarNodos(G.nodos.map((n) => n.id)); marcarSeleccion(); renderPanel(); actualizarBotones(); }
  });
  window.addEventListener("beforeunload", (e) => { if (sucio) { e.preventDefault(); e.returnValue = ""; } });
  window.addEventListener("resize", () => renderCables());

  // ---- servidor ----
  async function llamar(ruta, cuerpo) {
    const r = await fetch(`${D.api}${ruta}`, { method: cuerpo === undefined ? "GET" : "POST", credentials: "same-origin", headers: { "x-csrf": csrf, ...(cuerpo !== undefined ? { "content-type": "application/json" } : {}) }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
    const j = await r.json().catch(() => ({}));
    return { ok: r.ok, estado: r.status, j };
  }
  async function guardar(op = {}) {
    if (ocupado) return false;
    clearTimeout(temporizadorAuto); temporizadorAuto = null;
    const auto = op.auto === true;
    const instantanea = serializar();
    ocupado = true; actualizarBotones(); indicar("guardando"); if (!auto) decir("Guardando…");
    try {
      const r = await llamar("/grafo", { version, nombre: G.nombre, nodos: G.nodos, conexiones: G.conexiones });
      if (r.ok) {
        version = r.j.version; conflicto = false;
        sucio = serializar() !== instantanea;      // si el usuario siguió editando durante el guardado, eso sigue sin guardar
        borrarBorradores();
        if (sucio) { guardarBorrador(); indicar("sin-guardar"); programarAuto(); } else indicar("guardado");
        if (!sucio) { estados = r.j.estado?.nodos ?? {}; trabajo = r.j.estado?.trabajo ?? null; }
        limpiarProblemas(true); probCables = {};
        // Autoguardado: no se rehace el panel (el usuario puede estar escribiendo en él).
        if (auto) { renderNodos(); renderCables(); } else renderTodo();
        decir(auto ? `Guardado automático (versión ${version}).` : r.j.listo ? `Guardado (versión ${version}). El grafo está completo.` : `Guardado como borrador (versión ${version}): faltan datos en algunos nodos (marcados en amarillo); esos nodos no se ejecutarán.`, "ok");
        return true;
      }
      if (r.estado === 422) {
        limpiarProblemas(true);
        for (const p of r.j.problemas ?? []) {
          if (p.conexion !== undefined) probCables[p.conexion] = true;
          if (p.nodo && p.gravedad === "error") (probNodos[p.nodo] ??= []).push({ gravedad: "error", mensaje: p.mensaje });
        }
        const globales = (r.j.problemas ?? []).filter((p) => !p.nodo && p.gravedad === "error").map((p) => p.mensaje);
        guardarBorrador(); indicar("sin-guardar", "El servidor rechazó el grafo; el borrador local se conserva.");
        if (auto) { renderNodos(); renderCables(); } else renderTodo();
        decir(`No se ha guardado: el grafo no es válido (el borrador local se conserva). ${globales.join(" ")}`.trim(), "error");
      } else if (r.estado === 409 && r.j.ejecutando) {
        // El flujo se está ejecutando: no es un conflicto de versión. Los cambios locales se conservan (borrador) y se podrá guardar al terminar.
        clearTimeout(temporizadorAuto); temporizadorAuto = null;
        guardarBorrador(); indicar("sin-guardar", "El flujo se está ejecutando; tus cambios siguen sin guardar.");
        decir((auto ? "Autoguardado en pausa: " : "No se ha guardado: ") + (r.j.error || "El flujo se está ejecutando: detenlo o espera a que termine.") + " Tus cambios locales se conservan; pulsa Guardar cuando termine.", "error");
      } else if (r.estado === 409) {
        conflicto = true; clearTimeout(temporizadorAuto); temporizadorAuto = null;
        guardarBorrador(); indicar("conflicto", "Otra pestaña guardó antes; el autoguardado se ha detenido.");
        decir((auto ? "Autoguardado detenido: " : "") + (r.j.error || "El flujo cambió en otra pestaña; no se ha guardado."), "error", btn("Recargar", () => location.reload(), { id: "nd-recargar" }));
      } else { indicar("sin-guardar"); decir(r.j.error || `Error ${r.estado} al guardar.`, "error"); }
      return false;
    } catch (x) { indicar("sin-guardar"); decir(`No se pudo guardar: ${x.message}`, "error"); return false; } finally { ocupado = false; actualizarBotones(); }
  }
  const esSecuencia = () => G.nodos.some((n) => String(n.tipo).startsWith("sq-"));
  const CONFIRMAR_SECUENCIA = "¿Ejecutar este flujo de secuencia? Creará y generará imágenes con ComfyUI en tu equipo (usa la GPU, la cola y el gestor de recursos) y montará un vídeo con ffmpeg. Si falta ComfyUI se pausa con el motivo y se puede reanudar.";
  async function ejecutar() {
    if (ocupado) return;
    if (esSecuencia() && !window.confirm(CONFIRMAR_SECUENCIA)) return;
    if (sucio && !(await guardar())) return;
    ocupado = true; actualizarBotones(); decir("Enviando a la cola…");
    let id = null;
    try {
      const r = await llamar("/ejecutar", { version });
      if (!r.ok) { decir(r.j.error || `Error ${r.estado} al ejecutar.`, "error"); return; }
      id = r.j.trabajoId;
      decir(r.j.secuencia ? "Flujo de secuencia en marcha. Los estados se actualizan aquí nodo a nodo." : "Flujo en cola. Los estados se actualizan aquí cuando el trabajo avance.");
    } catch (x) { decir(`No se pudo ejecutar: ${x.message}`, "error"); return; } finally { ocupado = false; actualizarBotones(); }
    await seguir(id);
  }
  async function reanudar() {
    if (ocupado || siguiendo) return;
    ocupado = true; actualizarBotones();
    let id = null;
    try {
      const r = await llamar("/reanudar", {});
      if (!r.ok) { decir(r.j.error || `Error ${r.estado} al reanudar.`, "error"); return; }
      id = r.j.trabajoId; decir("Ejecución reanudada.");
    } catch (x) { decir(`No se pudo reanudar: ${x.message}`, "error"); return; } finally { ocupado = false; actualizarBotones(); }
    await seguir(id);
  }
  async function detener() {
    try { const r = await llamar("/detener", {}); decir(r.ok ? "Deteniendo: lo ya guardado se conserva; «Reanudar» continúa donde se quedó." : (r.j.error || `Error ${r.estado} al detener.`), r.ok ? "info" : "error"); } catch (x) { decir(`No se pudo detener: ${x.message}`, "error"); }
  }
  async function seguir(trabajoId) {
    if (siguiendo) return;
    siguiendo = true; actualizarBotones();
    try {
      // Una secuencia puede tardar mucho (GPU): se sigue hasta 6 h; el resto de flujos, 15 min.
      const fin = Date.now() + (esSecuencia() ? 6 * 3600_000 : 15 * 60_000);
      while (Date.now() < fin) {
        const r = await llamar("/estado");
        if (r.ok) {
          const t = r.j.trabajo;
          if (!sucio) { estados = r.j.nodos; trabajo = t; renderNodos(); renderCables(); renderPanel(); actualizarBotones(); }
          if (t && t.id === trabajoId) {
            if (t.estado === "completado") { const cuenta = (e) => Object.values(estados).filter((x) => x.estado === e).length; decir(`Terminado: ${cuenta("ejecutado")} nodos ejecutados, ${cuenta("pendiente-motor")} pendientes de motor, ${cuenta("bloqueado")} bloqueados.`, "ok"); return; }
            if (t.estado === "pausado") { decir(`Pausado: ${t.mensaje || "falta algún motor"} (usa «Reanudar» cuando esté disponible).`, "error"); return; }
            if (t.estado === "fallido" || t.estado === "cancelado") { decir(`El trabajo terminó con error: ${t.mensaje || t.estado}`, "error"); return; }
            decir(t.estado === "en-cola" ? "En cola…" : "Ejecutándose…");
          }
        }
        await new Promise((ok) => setTimeout(ok, 1000));
      }
      decir("Sigo sin ver el final del trabajo; mira «Mis renders».", "error");
    } finally { siguiendo = false; actualizarBotones(); }
  }

  window.addEventListener("pagehide", () => { if (sucio) guardarBorrador(); });
  renderTodo();
  ofrecerBorrador();
  // El lienzo ya está en el DOM: ahora sí se pueden medir los puertos.
  requestAnimationFrame(() => { if (G.nodos.length) ajustar(); else renderCables(); });
  if (D.estado?.secuencia && D.estado.viva && trabajo?.id) void seguir(trabajo.id);   // una ejecución de secuencia sigue en marcha en el servidor
  decir(`Editor listo: ${G.nodos.length} nodos, ${G.conexiones.length} conexiones.`);
  raiz.dataset.listo = "1";
})();
