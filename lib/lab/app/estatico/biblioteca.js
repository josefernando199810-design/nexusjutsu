// Bibliotecas: al subir una imagen de referencia, avisa con un texto accesible (cliente.js hace la subida real).
(() => {
  "use strict";
  document.addEventListener("change", (e) => {
    const t = e.target;
    if (t instanceof HTMLInputElement && t.type === "hidden" && t.name === "imagen" && t.value) t.dataset.listo = "1";
  });
})();
