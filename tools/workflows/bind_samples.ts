// Genera los grafos ENLAZADOS (lib/tools/bindings.ts) con entradas de ejemplo para cada herramienta, más los grafos
// auxiliares de traducción y detección de personas, para que comfy-validate.yml los envíe a POST /prompt de ComfyUI.
// Uso: node --experimental-strip-types tools/workflows/bind_samples.ts <carpeta-de-salida>
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { loadCatalog } from "../../lib/models/env.ts";
import { bindingFor } from "../../lib/tools/bindings.ts";
import { auxSamples, sampleCases } from "../../lib/tools/samples.ts";

const out = process.argv[2];
if (!out) {
  console.error("Indica la carpeta de salida.");
  process.exit(2);
}
await mkdir(out, { recursive: true });
let count = 0;
for (const { name, tool, model, input } of sampleCases(loadCatalog())) {
  const binding = bindingFor(tool, model.id)!;
  const template = JSON.parse(await readFile(join("workflows", "tools", `${binding.template(tool)}.api.json`), "utf8"));
  const bound = binding.bind(template, input);
  await writeFile(join(out, `enlazado__${name}.api.json`), `${JSON.stringify(bound.graph, null, 2)}\n`);
  count++;
}
for (const { name, graph } of auxSamples()) {
  await writeFile(join(out, `${name}.api.json`), `${JSON.stringify(graph, null, 2)}\n`);
  count++;
}
console.log(`${count} grafos enlazados escritos en ${out}`);
