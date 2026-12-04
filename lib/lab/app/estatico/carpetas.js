// Carpetas vigiladas — mejora progresiva: muestra solo los campos del destino elegido (flujo o tipo de trabajo). Sin JS, todo se ve.
(() => {
  "use strict";
  for (const f of document.querySelectorAll("form[data-carpetas]")) {
    const actualizar = () => {
      const d = f.querySelector('input[name="destino"]:checked')?.value ?? "flujo";
      for (const e of f.querySelectorAll("[data-destino]")) e.hidden = e.dataset.destino !== d;
    };
    f.addEventListener("change", actualizar);
    actualizar();
  }
})();
