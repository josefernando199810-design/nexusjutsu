// Versiones FIJADAS del motor. Cambiarlas exige repetir la validación de workflows (.github/workflows/comfy-validate.yml).

// Etiqueta de la versión de ComfyUI cuyo ZIP portable para NVIDIA se instala.
// Debe ser >= 0.41.2: MiniMax H3 nativo, SAM 3.1 y TextGenerate llegaron en esa versión, y las plantillas nuevas
// (comfyui-workflow-templates-json) usan nodos que no existen en versiones anteriores.
// Solo las versiones menores (v0.45.0, v0.46.0, v0.47.0…) publican paquete portable: v0.41.2 no tiene release.
// v0.47.0: todos los grafos de workflows/tools validados contra esta versión en GitHub Actions (comfy-validate).
export const COMFYUI_TAG = "v0.47.0";
export const COMFYUI_REPO = "comfyanonymous/ComfyUI";
// Nombre del asset del release (paquete portable de Windows con CUDA).
export const COMFYUI_PORTABLE_ASSET = "ComfyUI_windows_portable_nvidia.7z";
// SHA-256 del asset anterior, FIJADO en el código (64 hex en minúsculas) o null. Si está fijado prevalece sobre el
// digest que publica la API de GitHub: un asset sustituido en el release (los assets son mutables) no se instala aunque
// GitHub publique su nuevo digest. El workflow comfy-validate imprime el digest actual para fijarlo aquí.
// Digest publicado por GitHub para ComfyUI_windows_portable_nvidia.7z de v0.47.0 (2 107 960 067 bytes), leído el
// 2026-12-02 en el job comfy-validate. La variante _nvidia_cu126.7z (controladores más antiguos) tiene el digest
// 62c91355ce9e69615ed3d9eac1fa84e59c1935d5a678610dd7f628121c4b82d9; hoy no se usa.
export const COMFYUI_PORTABLE_SHA256: string | null = "8ab3f3f22161689436befe60fcc127a306577ab4eec3b524d0ef6ecd1aed8153";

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
