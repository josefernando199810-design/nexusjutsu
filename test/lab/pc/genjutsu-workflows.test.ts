// Fase 11 de la auditoría local: las plantillas de lib/lab/genjutsu/workflows frente al /object_info REAL de ComfyUI (nodos y paquetes instalados).
// Solo LECTURA: no ejecuta ningún grafo (la ejecución con modelos es genjutsu-real.test.ts, T55+ en curso). Sin ComfyUI se OMITE con motivo.
import test from "node:test";
import assert from "node:assert/strict";
import { cargarPlantilla, clasesDe, idsDePlantillas, leerManifiesto } from "../../../lib/lab/genjutsu/workflows/index.ts";
import { MOTIVO_SIN_COMFY, objectInfoReal } from "./ayudantes-pc.ts";

const info = await objectInfoReal();
const skip = info ? false : MOTIVO_SIN_COMFY;

test("manifiesto: cada plantilla existe y declara sus nodos", () => {
  for (const id of idsDePlantillas()) { const g = cargarPlantilla(id); assert.ok(Object.keys(g).length > 0, id); }
  assert.ok(leerManifiesto().workflows.length > 0);
});

for (const w of leerManifiesto().workflows) {
  test(`REAL ComfyUI · plantilla «${w.id}»: sus nodos están instalados`, { skip }, () => {
    const faltan = clasesDe(cargarPlantilla(w.id)).filter((k) => !(k in info!));
    const paquetes = [...new Set(w.nodos.filter((n) => faltan.includes(n.clase)).map((n) => `${n.paquete} (${n.repo})`))];
    assert.deepEqual(faltan, [], `Faltan los nodos ${faltan.join(", ")}: instala ${paquetes.join(", ") || "el paquete correspondiente"}.`);
  });
}
