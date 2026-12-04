// Nexusjutsu · laboratorio — JavaScript común (mejora progresiva: sin JS todo funciona con formularios).
// Expone window.Nx: csrf, api() (fetch JSON con token CSRF), subirArchivo(), escuchar() (SSE) y vivo() (progreso de trabajos).
(() => {
  "use strict";
  const csrf = document.querySelector('meta[name="nx-csrf"]')?.content ?? "";
  async function api(url, opciones = {}) {
    const r = await fetch(url, { method: opciones.metodo ?? (opciones.datos !== undefined ? "POST" : "GET"), headers: { "x-csrf": csrf, ...(opciones.datos !== undefined ? { "content-type": "application/json" } : {}) }, body: opciones.datos !== undefined ? JSON.stringify(opciones.datos) : undefined, credentials: "same-origin" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
    return j;
  }
  async function subirArchivo(archivo, tipos) {
    const r = await fetch(`/api/subidas${tipos ? `?tipo=${encodeURIComponent(tipos)}` : ""}`, { method: "POST", headers: { "x-csrf": csrf, "x-nombre": encodeURIComponent(archivo.name), "content-type": "application/octet-stream" }, body: archivo, credentials: "same-origin" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
    return j;
  }
  function escuchar(url, alEvento) {
    const fuente = new EventSource(url);
    fuente.onmessage = (e) => { try { alEvento(JSON.parse(e.data)); } catch { /* evento no JSON */ } };
    return () => fuente.close();
  }
  // Confirmación de acciones destructivas: <button data-confirmar="¿Seguro?">
  document.addEventListener("submit", (e) => {
    const b = e.submitter ?? e.target.querySelector("[data-confirmar]");
    const texto = b?.dataset?.confirmar;
    if (texto && !window.confirm(texto)) e.preventDefault();
  });
  // Campos de subida: <input type="file" data-subir="imagen" data-destino="idDelCampoOculto">
  document.addEventListener("change", async (e) => {
    const input = e.target;
    if (!(input instanceof HTMLInputElement) || input.type !== "file" || !input.dataset.subir) return;
    const destino = document.getElementById(input.dataset.destino || "");
    const estado = document.getElementById(`${input.id}-estado`);
    const f = input.files?.[0];
    if (!f || !destino) return;
    if (estado) estado.textContent = "Subiendo…";
    try {
      const r = await subirArchivo(f, input.dataset.subir);
      destino.value = r.id;
      destino.dispatchEvent(new Event("change", { bubbles: true }));
      if (estado) estado.textContent = `Subido: ${r.nombre}`;
    } catch (err) {
      if (estado) estado.textContent = `No se pudo subir: ${err.message}`;
    }
  });
  // Progreso en vivo: elementos con data-trabajo="<id>" se actualizan con /api/trabajos/eventos.
  function vivo() {
    const nodos = document.querySelectorAll("[data-trabajo]");
    if (!nodos.length || !window.EventSource) return;
    escuchar("/api/trabajos/eventos", (ev) => {
      for (const n of document.querySelectorAll(`[data-trabajo="${CSS.escape(ev.id)}"]`)) {
        const est = n.querySelector("[data-estado]"); if (est) est.textContent = ev.estadoTexto || ev.estado;
        const bar = n.querySelector("[data-barra]"); if (bar && ev.progreso !== null) bar.style.width = `${Math.round(ev.progreso * 100)}%`;
        const eta = n.querySelector("[data-etapa]"); if (eta) eta.textContent = ev.etapa || "";
        const msg = n.querySelector("[data-mensaje]"); if (msg) msg.textContent = ev.mensaje || "";
        if (["completado", "fallido", "cancelado", "pendiente-validacion"].includes(ev.estado) && n.dataset.recargar !== undefined) location.reload();
      }
    });
  }
  window.Nx = { csrf, api, subirArchivo, escuchar };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", vivo); else vivo();
})();
