import assert from "node:assert/strict";
import test from "node:test";
import { analizarFiltrosFfmpeg } from "../../lib/lab/pruebas-pc/fases-auditoria.ts";

test("la auditoría reconoce las listas de FFmpeg con dos y tres indicadores", () => {
  const salida = [
    "Filters:",
    "  T. = Timeline support",
    "  .S xfade             VV->V      Cross fade one video with another video.",
    "  .. zoompan           V->V       Apply Zoom & Pan effect.",
    " ..C subtitles         V->V       Render text subtitles.",
  ].join("\r\n");
  assert.deepEqual([...analizarFiltrosFfmpeg(salida)], ["xfade", "zoompan", "subtitles"]);
});
