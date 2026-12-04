// Enrutador ffmpeg ↔ Remotion (puro, sin procesos): cada operación va al motor esperado y, sin Remotion, las operaciones de
// Remotion quedan «no disponibles» con motivo (nunca ffmpeg en silencio salvo equivalencia declarada).
import { test } from "node:test";
import assert from "node:assert/strict";
import { OPERACIONES, decidirMotor, motorDeHerramienta, type Operacion, type TablaOperaciones } from "../../lib/lab/motion/remotion/index.ts";

const CON = { remotion: true };
const SIN = { remotion: false, motivoRemotion: "falta remotion/node_modules." };
const DE_REMOTION: Operacion[] = ["animacion-tipografica", "composicion-capas", "grafico-animado", "transicion-compleja"];
const DE_FFMPEG: Operacion[] = ["cortar", "concatenar", "audio", "codificar", "multiplexar", "subtitulos-simples", "encode-final", "transicion-simple"];

test("cada operación va al motor esperado cuando Remotion está disponible", () => {
  for (const op of DE_REMOTION) assert.equal(decidirMotor(op, CON).motor, "remotion", op);
  for (const op of DE_FFMPEG) assert.equal(decidirMotor(op, CON).motor, "ffmpeg", op);
  assert.equal(Object.keys(OPERACIONES).length, DE_REMOTION.length + DE_FFMPEG.length);
});

test("las operaciones de ffmpeg no dependen de Remotion", () => {
  for (const op of DE_FFMPEG) { const d = decidirMotor(op, SIN); assert.equal(d.motor, "ffmpeg", op); assert.equal(d.usoEquivalente, false); assert.equal(d.motivo, null); }
});

test("sin Remotion, sus operaciones quedan no disponibles con motivo y no pasan a ffmpeg", () => {
  for (const op of DE_REMOTION) {
    const d = decidirMotor(op, SIN);
    assert.equal(d.motor, null, op);
    assert.match(d.motivo ?? "", /no está disponible: falta remotion\/node_modules\./);
    assert.match(d.motivo ?? "", /No se sustituye por ffmpeg/);
  }
});

test("solo pasa a ffmpeg si la tabla declara equivalencia de calidad", () => {
  const tabla: TablaOperaciones = { ...OPERACIONES, "transicion-compleja": { ...OPERACIONES["transicion-compleja"], ffmpegEquivalente: true } };
  const d = decidirMotor("transicion-compleja", SIN, tabla);
  assert.equal(d.motor, "ffmpeg");
  assert.equal(d.usoEquivalente, true);
  assert.equal(decidirMotor("animacion-tipografica", SIN, tabla).motor, null);
  assert.equal(decidirMotor("transicion-compleja", CON, tabla).usoEquivalente, false);
});

test("una operación desconocida se rechaza", () => {
  assert.throws(() => decidirMotor("inventada" as Operacion, CON), /Operación desconocida/);
});

test("herramientas: ffmpeg es el motor por defecto y explícito", () => {
  for (const h of ["historias", "publicidad", "creativa"] as const) {
    const d = motorDeHerramienta(h, "ffmpeg", SIN);
    assert.equal(d.motor, "ffmpeg"); assert.equal(d.explicito, true);
  }
});

test("herramientas: Remotion pedido sin Remotion → no disponible con motivo (nunca ffmpeg)", () => {
  for (const h of ["publicidad", "creativa"] as const) {
    const d = motorDeHerramienta(h, "remotion", SIN);
    assert.equal(d.motor, null);
    assert.match(d.motivo ?? "", /Remotion no está disponible: falta remotion\/node_modules\./);
  }
  assert.equal(motorDeHerramienta("creativa", "remotion", CON).motor, "remotion");
  assert.equal(motorDeHerramienta("publicidad", "remotion", CON).operacion, "composicion-capas");
  assert.equal(motorDeHerramienta("creativa", "remotion", CON).operacion, "animacion-tipografica");
});

test("herramientas: auto usa la tabla; historias solo ffmpeg", () => {
  assert.equal(motorDeHerramienta("creativa", "auto", CON).motor, "remotion");
  assert.equal(motorDeHerramienta("creativa", "auto", SIN).motor, null);
  assert.equal(motorDeHerramienta("historias", "auto", CON).motor, "ffmpeg");
  const h = motorDeHerramienta("historias", "remotion", CON);
  assert.equal(h.motor, null);
  assert.match(h.motivo ?? "", /Historias animadas aún no tiene versión con Remotion/);
});
