// Regenera docs/lab/diseno/demo.html desde los componentes del laboratorio.
// Uso: node --experimental-strip-types docs/lab/diseno/generar-demo.ts
import { writeFileSync } from "node:fs";
import { generarDemo } from "../../../lib/lab/diseno/demo.ts";
writeFileSync(new URL("./demo.html", import.meta.url), generarDemo());
console.log("docs/lab/diseno/demo.html generado");
