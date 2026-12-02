// Cabecera visual de un modelo: su demostrativo con licencia (model.preview) o, si no tiene,
// una composición tipográfica con el nombre de la familia. Nunca una imagen inventada.

import type { CatalogItem } from "../../lib/contracts.ts";

const HUES = [222, 248, 266, 205, 284, 236];
function hueFor(text: string) {
  let h = 0;
  for (const c of text) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return HUES[h % HUES.length];
}

export function ModelArt({ model, large = false }: { model: CatalogItem; large?: boolean }) {
  if (model.preview) {
    const isVideo = /\.(mp4|webm|mov)$/i.test(model.preview);
    return (
      <div className={`model-art ${large ? "is-large" : ""}`}>
        {isVideo
          ? <video src={model.preview} muted loop playsInline autoPlay preload="metadata" aria-hidden="true" />
          : <img src={model.preview} alt="" loading="lazy" decoding="async" />}
        {model.previewCredit && <span className="model-art-credit" title={model.previewCredit}>{model.previewCredit}</span>}
      </div>
    );
  }
  const hue = hueFor(model.family || model.vendor);
  return (
    <div className={`model-art model-art-type ${large ? "is-large" : ""}`} style={{ ["--hue" as string]: hue }} aria-hidden="true">
      <span className="model-art-family">{model.family}</span>
      <span className="model-art-vendor">{model.vendor}</span>
    </div>
  );
}
