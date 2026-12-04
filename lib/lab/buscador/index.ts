// Buscador de recursos y modelos en internet (Hugging Face, Civitai, Registro de ComfyUI; extensible con `Proveedor`).
export { crearBuscador, crearConfigArchivo, crearConfigMemoria, ETIQUETA_TIPO, TIPOS_FILTRO, validarConsulta, type Buscador, type Solicitud, type InfoProveedor } from "./servicio.ts";
export { analizarCivitai, analizarHuggingFace, analizarRegistroComfy, CIVITAI, HUGGING_FACE, PROVEEDORES_INTEGRADOS, REGISTRO_COMFY } from "./analizadores.ts";
export { clasificarLicencia, exigeCasillaLicencia } from "./licencia.ts";
export { interpretarBase } from "./base.ts";
export * from "./tipos.ts";
