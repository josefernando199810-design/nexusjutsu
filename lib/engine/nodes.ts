// Nodos personalizados de ComfyUI que Nexusjutsu instala. Solo se instala lo que tiene un commit COMPLETO fijado
// (SHA de 40 caracteres): el ZIP se pide a codeload.github.com/<repo>/zip/<sha>, y un SHA identifica el contenido.
// Un nodo sin commit fijado NO se instala (se registra como omitido): nunca se ejecuta código sin verificar.
//
// Cómo fijar uno: ejecutar el workflow "comfy-validate" (su resumen lista el SHA que resolvió cada nodo pendiente),
// comprobar que valida, y copiar el SHA completo a `commit` poniendo `verified: true`.

export type EngineNode = {
  id: string; // carpeta dentro de custom_nodes
  name: string;
  repo: string; // propietario/repositorio de GitHub
  commit: string | null; // SHA completo (40 hex) o null si todavía no está fijado
  commitHint: string | null; // SHA abreviado conocido del informe de pruebas; NO sirve para instalar
  verified: boolean; // true solo si el commit completo se comprobó en la validación de Actions
  subdir: string | null; // carpeta del repositorio que contiene el nodo (null = raíz)
  tier: "core" | "legacy"; // legacy: herramientas heredadas basadas en H3 (solo si la región lo permite)
  tools: string[]; // herramientas (ids de lib/contracts.ts o rutas heredadas) que lo necesitan
  note?: string;
};

export const FULL_SHA = /^[0-9a-f]{40}$/;

export const ENGINE_NODES: readonly EngineNode[] = [
  // TODO(fijar-commit): ninguno de los siguientes tiene SHA completo comprobado todavía.
  {
    id: "comfyui-websocket-reconnect-fix", name: "ComfyUI WebSocket Reconnect Fix", repo: "D3voz/comfyui-websocket-reconnect-fix",
    commit: null, commitHint: null, verified: false, subdir: null, tier: "legacy", tools: ["legacy:all"],
    note: "No añade nodos; mantiene el progreso en vivo cuando el proxy reconecta. Solo para las herramientas heredadas.",
  },
  {
    id: "SolarRenderer", name: "SolarRenderer", repo: "Enderfga/SolarRenderer",
    commit: null, commitHint: null, verified: false, subdir: "comfyui", tier: "legacy", tools: ["legacy:picture"],
  },
  {
    id: "ComfyUI-MiniMaxH3-Context-Loop", name: "MiniMax H3 Context Loop (0.7.3 o superior)", repo: "ethanfel/ComfyUI-MiniMaxH3-Context-Loop",
    commit: null, commitHint: null, verified: false, subdir: null, tier: "legacy", tools: ["legacy:simple", "legacy:advanced", "legacy:object", "legacy:face"],
  },
  {
    id: "ComfyUI-Fantastic-MiniMaxH3-PromptBuilder", name: "Fantastic MiniMax H3 PromptBuilder", repo: "Adudeguyman/ComfyUI-Fantastic-MiniMaxH3-PromptBuilder",
    commit: null, commitHint: "01b6d8d", verified: false, subdir: null, tier: "legacy", tools: ["legacy:simple", "legacy:advanced", "legacy:object", "legacy:face"],
  },
  {
    id: "ComfyUI-KJNodes", name: "KJNodes", repo: "kijai/ComfyUI-KJNodes",
    commit: null, commitHint: null, verified: false, subdir: null, tier: "legacy", tools: ["legacy:simple", "legacy:advanced", "legacy:object", "legacy:mask", "legacy:picture"],
    note: "Versión probada: 1.5.2.",
  },
  {
    id: "comfyui_controlnet_aux", name: "ControlNet Aux", repo: "Fannovel16/comfyui_controlnet_aux",
    commit: null, commitHint: null, verified: false, subdir: null, tier: "legacy", tools: ["legacy:picture", "legacy:control"],
  },
  {
    id: "ComfyUI-VideoHelperSuite", name: "Video Helper Suite", repo: "Kosinkadink/ComfyUI-VideoHelperSuite",
    commit: null, commitHint: "115de7a", verified: false, subdir: null, tier: "legacy", tools: ["legacy:all"],
  },
  {
    id: "comfyui-h3-oneclick-swap", name: "H3 Oneclick Swap", repo: "D3voz/comfyui-h3-oneclick-swap",
    commit: null, commitHint: null, verified: false, subdir: null, tier: "legacy", tools: ["legacy:simple", "legacy:advanced", "legacy:object", "legacy:people", "legacy:face", "legacy:montage"],
  },
  {
    id: "ComfyUI-H3-FaceRefine", name: "H3 FaceRefine", repo: "Carasibana/ComfyUI-H3-FaceRefine",
    commit: null, commitHint: "79a97ce", verified: false, subdir: null, tier: "legacy", tools: ["legacy:face"],
    note: "Necesita ultralytics, scipy e insightface (con un ONNX Runtime) en su requirements.txt.",
  },
  {
    id: "ComfyUI-Impact-Pack", name: "Impact Pack", repo: "ltdrdata/ComfyUI-Impact-Pack",
    commit: null, commitHint: null, verified: false, subdir: null, tier: "legacy", tools: ["legacy:face"],
    note: "Versión probada: 8.28.3.",
  },
  {
    id: "comfyui-image-detail-contrast", name: "Image Detail Contrast", repo: "D3voz/comfyui-image-detail-contrast",
    commit: null, commitHint: null, verified: false, subdir: null, tier: "legacy", tools: ["legacy:color"],
  },
  {
    id: "Orion4D_FXMax", name: "Orion4D FXMax", repo: "orion4d/Orion4D_FXMax",
    commit: null, commitHint: null, verified: false, subdir: null, tier: "legacy", tools: ["legacy:color"],
  },
];

export function isPinned(node: EngineNode): node is EngineNode & { commit: string } {
  return node.commit !== null && FULL_SHA.test(node.commit);
}

export function nodeZipUrl(node: EngineNode & { commit: string }): string {
  return `https://codeload.github.com/${node.repo}/zip/${node.commit}`;
}

// `legacyAllowed`: la región permite las herramientas basadas en H3 (la licencia excluye EE. UU., UE, Reino Unido y Corea).
export function nodesToInstall(legacyAllowed: boolean): { install: (EngineNode & { commit: string })[]; skipped: { node: EngineNode; reason: string }[] } {
  const install: (EngineNode & { commit: string })[] = [];
  const skipped: { node: EngineNode; reason: string }[] = [];
  for (const node of ENGINE_NODES) {
    if (node.tier === "legacy" && !legacyAllowed) skipped.push({ node, reason: "La región actual no permite las herramientas basadas en H3." });
    else if (!isPinned(node)) skipped.push({ node, reason: "Sin commit fijado todavía (pendiente de validar en Actions)." });
    else install.push(node);
  }
  return { install, skipped };
}
