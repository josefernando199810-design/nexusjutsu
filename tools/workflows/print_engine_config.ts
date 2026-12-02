// Imprime en JSON las versiones fijadas del motor (lib/engine) para que el workflow de validación use exactamente las mismas.
// Uso: node --experimental-strip-types tools/workflows/print_engine_config.ts > engine-config.json
import { ENGINE_NODES, isPinned } from "../../lib/engine/nodes.ts";
import { COMFYUI_PORTABLE_ASSET, COMFYUI_PORTABLE_SHA256, COMFYUI_REPO, COMFYUI_TAG, PROXY_VERSION } from "../../lib/engine/versions.ts";

console.log(
  JSON.stringify(
    {
      comfyuiRepo: COMFYUI_REPO,
      comfyuiTag: COMFYUI_TAG,
      portableAsset: COMFYUI_PORTABLE_ASSET,
      portableSha256: COMFYUI_PORTABLE_SHA256,
      proxyVersion: PROXY_VERSION,
      nodes: ENGINE_NODES.map((node) => ({ id: node.id, repo: node.repo, commit: node.commit, commitHint: node.commitHint, subdir: node.subdir, tier: node.tier, pinned: isPinned(node) })),
    },
    null,
    2,
  ),
);
