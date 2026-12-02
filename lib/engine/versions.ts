// Versiones FIJADAS del motor. Cambiarlas exige repetir la validación de workflows (.github/workflows/comfy-validate.yml).

// Etiqueta de la versión de ComfyUI cuyo ZIP portable para NVIDIA se instala.
// Debe ser >= 0.41.2: MiniMax H3 nativo, SAM 3.1 y TextGenerate llegaron en esa versión, y las plantillas nuevas
// (comfyui-workflow-templates-json) usan nodos que no existen en versiones anteriores.
// IMPORTANTE: esta etiqueta es el mínimo documentado; súbela cuando la validación de Actions confirme una versión más nueva.
export const COMFYUI_TAG = "v0.41.2";
export const COMFYUI_REPO = "comfyanonymous/ComfyUI";
// Nombre del asset del release (paquete portable de Windows con CUDA).
export const COMFYUI_PORTABLE_ASSET = "ComfyUI_windows_portable_nvidia.7z";
// SHA-256 del asset anterior, FIJADO en el código (64 hex en minúsculas) o null. Si está fijado prevalece sobre el
// digest que publica la API de GitHub: un asset sustituido en el release (los assets son mutables) no se instala aunque
// GitHub publique su nuevo digest. El workflow comfy-validate imprime el digest actual para fijarlo aquí.
export const COMFYUI_PORTABLE_SHA256: string | null = null;

// comfy-api-proxy: lo necesita @comfyorg/sdk. patch_proxy.py está escrito exactamente para esta versión.
export const PROXY_VERSION = "0.1.6";

// Puertos por defecto SOLO para un ComfyUI externo (desarrollo). El motor gestionado usa puertos aleatorios en
// MANAGED_PORT_RANGE en cada arranque (lib/engine/supervisor.ts).
export const DEFAULT_COMFY_PORT = 8188;
export const DEFAULT_PROXY_PORT = 8189;
export const ENGINE_HOST = "127.0.0.1";
export const MANAGED_PORT_RANGE = [20000, 60000] as const;
// Dirección que nunca conecta (puerto 0): la usan los clientes mientras el motor gestionado no tiene puertos asignados.
export const UNASSIGNED_ENGINE_URL = "http://127.0.0.1:0";
